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
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuctionsService } from './auctions.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '../users/user.entity';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@WebSocketGateway()
export class AuctionsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly bidRateLimit = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly auctionsService: AuctionsService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const rawToken =
        client.handshake.auth?.token ||
        (client.handshake.headers.authorization?.startsWith('Bearer ')
          ? client.handshake.headers.authorization.split(' ')[1]
          : client.handshake.headers.authorization);

      if (rawToken) {
        const token = rawToken.startsWith('Bearer ') ? rawToken.split(' ')[1] : rawToken;
        const payload = this.jwtService.verify(token, {
          secret: this.configService.get('JWT_SECRET'),
        });
        const user = await this.usersRepository.findOne({
          where: { id: payload.sub },
          select: ['id', 'isActive', 'role'],
        });
        if (user && user.isActive) {
          client.data.user = { sub: user.id, role: user.role };
        }
      }
    } catch (e) {
      // Allow anonymous connections for just viewing
    }
  }

  handleDisconnect(client: Socket) {
    this.bidRateLimit.delete(client.id);
  }

  private checkBidRateLimit(key: string): boolean {
    const now = Date.now();
    const entry = this.bidRateLimit.get(key);
    if (!entry || entry.resetAt <= now) {
      this.bidRateLimit.set(key, { count: 1, resetAt: now + 10_000 });
      return true;
    }
    if (entry.count >= 10) {
      return false;
    }
    entry.count += 1;
    return true;
  }

  @SubscribeMessage('joinAuction')
  handleJoinAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) return;
    client.join(`auction-${auctionId}`);
  }

  @SubscribeMessage('leaveAuction')
  handleLeaveAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) return;
    client.leave(`auction-${auctionId}`);
  }

  @SubscribeMessage('placeBid')
  async handlePlaceBid(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { auctionId: string; amount: number },
  ) {
    if (!client.data.user) {
      client.emit('bidError', { message: 'You must be logged in to bid' });
      return;
    }

    if (!this.checkBidRateLimit(client.data.user.sub || client.id)) {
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
      data.amount > 99_999_999.99
    ) {
      client.emit('bidError', { message: 'Invalid auction ID or bid amount' });
      return;
    }

    try {
      const updatedAuction = await this.auctionsService.placeBid(
        data.auctionId,
        client.data.user.sub, // Using sub (userId) from JWT, not from client payload
        data.amount,
      );
      this.server.to(`auction-${data.auctionId}`).emit('bidPlaced', updatedAuction);
    } catch (error: any) {
      client.emit('bidError', { message: error.message });
    }
  }
}
