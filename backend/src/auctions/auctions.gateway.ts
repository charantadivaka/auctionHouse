import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Inject, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Redis } from 'ioredis';
import { AuctionsService } from './auctions.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '../users/user.entity';
import { Auction } from './auction.entity';
import {
  extractWsToken,
  isWsTokenExpired,
  verifyWsAccessToken,
  WS_USER_BANNED_KEY_PREFIX,
} from '../common/utils/ws-auth.util';
import {
  checkWsRateLimit,
  cleanupWsRateLimit,
  LocalRateEntry,
} from '../common/utils/ws-rate-limit.util';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@WebSocketGateway()
export class AuctionsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly bidRateLimit = new Map<string, LocalRateEntry>();

  constructor(
    private readonly auctionsService: AuctionsService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(Auction)
    private readonly auctionsRepository: Repository<Auction>,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  async handleConnection(client: Socket) {
    const token = extractWsToken(client);
    if (!token) {
      // Allow anonymous connections for viewing auctions
      return;
    }

    try {
      const payload = verifyWsAccessToken(this.jwtService, this.configService, token);
      const user = await this.usersRepository.findOne({
        where: { id: payload.sub },
        select: ['id', 'isActive', 'isEmailVerified', 'role'],
      });
      if (!user || !user.isActive || !user.isEmailVerified) {
        client.emit('authError', { message: 'Account is inactive or unverified' });
        return;
      }
      client.data.user = {
        sub: user.id,
        role: user.role,
        ...(typeof payload.exp === 'number' ? { exp: payload.exp } : {}),
      };
    } catch {
      client.emit('authError', { message: 'Invalid or expired token' });
    }
  }

  handleDisconnect(client: Socket) {
    cleanupWsRateLimit(this.bidRateLimit, 'ws_rate:bid', client.id, client.data.user?.sub);
  }

  private checkBidRateLimit(key: string): Promise<boolean> {
    return checkWsRateLimit(this.redis, this.bidRateLimit, `ws_rate:bid:${key}`, 10, 10);
  }

  @SubscribeMessage('joinAuction')
  async handleJoinAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) {
      client.emit('bidError', { message: 'Invalid auction ID' });
      return;
    }
    try {
      const exists = await this.auctionsRepository.existsBy({ id: auctionId });
      if (!exists) {
        client.emit('bidError', { message: 'Auction not found' });
        return;
      }
      client.join(`auction-${auctionId}`);
    } catch {
      client.emit('bidError', { message: 'Failed to join auction room' });
    }
  }

  @SubscribeMessage('leaveAuction')
  handleLeaveAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) return;
    client.leave(`auction-${auctionId}`);
  }

  @SubscribeMessage('placeBid')
  async handlePlaceBid(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { auctionId: string; amount: number; idempotencyKey?: string },
  ) {
    if (!client.data.user) {
      client.emit('bidError', { message: 'You must be logged in to bid' });
      return;
    }

    if (isWsTokenExpired(client.data.user)) {
      delete client.data.user;
      client.emit('authError', { message: 'Session expired. Please reconnect.' });
      return;
    }

    if (
      typeof this.redis?.get === 'function' &&
      (await this.redis
        .get(`${WS_USER_BANNED_KEY_PREFIX}${client.data.user.sub}`)
        .catch(() => null)) === '1'
    ) {
      delete client.data.user;
      client.emit('authError', { message: 'Account is inactive or suspended' });
      return;
    }

    if (!(await this.checkBidRateLimit(client.data.user.sub || client.id))) {
      client.emit('bidError', { message: 'Too many bid requests. Please slow down.' });
      return;
    }

    if (
      !data ||
      typeof data.auctionId !== 'string' ||
      !UUID_REGEX.test(data.auctionId) ||
      typeof data.amount !== 'number' ||
      !isFinite(data.amount) ||
      data.amount <= 0 ||
      data.amount > 99_999_999.99 ||
      (data.idempotencyKey !== undefined && typeof data.idempotencyKey !== 'string')
    ) {
      client.emit('bidError', { message: 'Invalid auction ID or bid amount' });
      return;
    }

    try {
      const { auction: updatedAuction, replayed } = await this.auctionsService.placeBidWithMeta(
        data.auctionId,
        client.data.user.sub, // Using sub (userId) from JWT, not from client payload
        data.amount,
        { idempotencyKey: data.idempotencyKey },
      );
      if (replayed) {
        client.emit('bidPlaced', updatedAuction);
      } else {
        this.server.to(`auction-${data.auctionId}`).emit('bidPlaced', updatedAuction);
      }
    } catch (error: any) {
      client.emit('bidError', { message: error.message });
    }
  }
}
