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
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ChatService } from './chat.service';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';
import {
  extractWsToken,
  isWsTokenExpired,
  isWsUserActive,
  verifyWsAccessToken,
} from '../common/utils/ws-auth.util';
import {
  checkWsRateLimit,
  cleanupWsRateLimit,
  LocalRateEntry,
} from '../common/utils/ws-rate-limit.util';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@WebSocketGateway({
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  // Track online users: userId -> Set<socketId>
  private onlineUsers: Map<string, Set<string>> = new Map();
  private messageRateLimit: Map<string, LocalRateEntry> = new Map();

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly chatService: ChatService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(Auction)
    private readonly auctionsRepository: Repository<Auction>,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  async handleConnection(client: Socket) {
    const token = extractWsToken(client);
    if (!token) {
      return;
    }

    try {
      const payload = verifyWsAccessToken(this.jwtService, this.configService, token);
      const user = await this.usersRepository.findOne({
        where: { id: payload.sub },
        select: ['id', 'name', 'avatarUrl', 'isActive', 'isEmailVerified'],
      });
      if (!user || !user.isActive || !user.isEmailVerified) {
        client.emit('authError', { message: 'Account is inactive or unverified' });
        return;
      }
      client.data.user = {
        sub: user.id,
        name: user.name,
        avatarUrl: user.avatarUrl ?? null,
        ...(typeof payload.exp === 'number' ? { exp: payload.exp } : {}),
      };

      // Track online status without broadcasting globally across unrelated users
      if (!this.onlineUsers.has(user.id)) {
        this.onlineUsers.set(user.id, new Set());
      }
      this.onlineUsers.get(user.id)?.add(client.id);
      client.data.chatRooms = new Set<string>();
    } catch {
      client.emit('authError', { message: 'Invalid or expired token' });
    }
  }

  handleDisconnect(client: Socket) {
    cleanupWsRateLimit(this.messageRateLimit, 'ws_rate:chat', client.id, client.data.user?.sub);
    if (client.data.user) {
      const userId = client.data.user.sub;
      const sockets = this.onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) {
          this.onlineUsers.delete(userId);
          const rooms: Set<string> | undefined = client.data.chatRooms;
          if (rooms) {
            for (const room of rooms) {
              this.server.to(room).emit('userOffline', { userId });
            }
          }
        }
      }
    }
  }

  private checkMessageRateLimit(key: string): Promise<boolean> {
    return checkWsRateLimit(this.redis, this.messageRateLimit, `ws_rate:chat:${key}`, 15, 10);
  }

  isUserOnline(userId: string): boolean {
    return (this.onlineUsers.get(userId)?.size ?? 0) > 0;
  }

  private async ensureActiveSession(client: Socket, errorEvent = 'chatError'): Promise<boolean> {
    if (!client.data.user) {
      client.emit(errorEvent, { message: 'Must be logged in to view chat' });
      return false;
    }
    if (isWsTokenExpired(client.data.user)) {
      delete client.data.user;
      client.emit('authError', { message: 'Session expired. Please reconnect.' });
      return false;
    }
    const active = await isWsUserActive(client.data.user.sub, this.usersRepository, this.redis);
    if (!active) {
      delete client.data.user;
      client.emit('authError', { message: 'Account is inactive or suspended' });
      return false;
    }
    return true;
  }

  @SubscribeMessage('joinChatRoom')
  async handleJoin(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (!(await this.ensureActiveSession(client, 'chatError'))) {
      return;
    }
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) {
      client.emit('chatError', { message: 'Invalid auction ID' });
      return;
    }
    try {
      const exists = await this.auctionsRepository.existsBy({ id: auctionId });
      if (!exists) {
        client.emit('chatError', { message: 'Auction not found' });
        return;
      }
      const room = `chat-${auctionId}`;
      client.join(room);
      if (client.data.chatRooms instanceof Set) {
        client.data.chatRooms.add(room);
      }
      client.to(room).emit('userOnline', { userId: client.data.user.sub });
      // Send last 50 messages on join
      const messages = await this.chatService.getMessages(auctionId);
      client.emit('chatHistory', messages);
    } catch {
      client.emit('chatError', { message: 'Failed to load chat history' });
    }
  }

  @SubscribeMessage('leaveChatRoom')
  handleLeave(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    if (typeof auctionId !== 'string' || !UUID_REGEX.test(auctionId)) return;
    const room = `chat-${auctionId}`;
    client.leave(room);
    if (client.data.chatRooms instanceof Set) {
      client.data.chatRooms.delete(room);
    }
    if (client.data.user) {
      client.to(room).emit('userOffline', { userId: client.data.user.sub });
    }
  }

  @SubscribeMessage('sendMessage')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { auctionId: string; content: string },
  ) {
    if (!client.data.user) {
      client.emit('chatError', { message: 'Must be logged in to chat' });
      return;
    }
    if (!(await this.ensureActiveSession(client, 'chatError'))) {
      return;
    }
    if (!(await this.checkMessageRateLimit(client.data.user.sub || client.id))) {
      client.emit('chatError', { message: 'Sending messages too quickly. Please wait.' });
      return;
    }
    if (
      !data ||
      typeof data.auctionId !== 'string' ||
      !UUID_REGEX.test(data.auctionId) ||
      typeof data.content !== 'string'
    ) {
      client.emit('chatError', { message: 'Invalid message payload' });
      return;
    }

    const trimmed = data.content.trim();
    if (!trimmed) return;
    if (trimmed.length > 1000) {
      client.emit('chatError', { message: 'Message cannot exceed 1000 characters' });
      return;
    }

    try {
      const msg = await this.chatService.saveMessage(
        data.auctionId,
        client.data.user.sub,
        trimmed,
        {
          id: client.data.user.sub,
          name: client.data.user.name,
          avatarUrl: client.data.user.avatarUrl ?? null,
        },
      );
      this.server.to(`chat-${data.auctionId}`).emit('newMessage', msg);
    } catch (error) {
      client.emit('chatError', { message: 'Failed to send message. Auction might not exist.' });
    }
  }

  @SubscribeMessage('typing')
  handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { auctionId: string; isTyping: boolean },
  ) {
    if (!client.data.user || !data?.auctionId || !UUID_REGEX.test(data.auctionId)) return;
    if (isWsTokenExpired(client.data.user)) {
      delete client.data.user;
      client.emit('authError', { message: 'Session expired. Please reconnect.' });
      return;
    }
    client.to(`chat-${data.auctionId}`).emit('userTyping', {
      userId: client.data.user.sub,
      userName: client.data.user.name || 'User',
      isTyping: Boolean(data.isTyping),
    });
  }
}
