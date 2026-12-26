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
export const CHAT_PRESENCE_KEY_PREFIX = 'chat:presence:';
export const CHAT_PRESENCE_TTL_SECONDS = 90;

export const CHAT_PRESENCE_HEARTBEAT_LUA = `
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
return 1
`.trim();

export const CHAT_PRESENCE_REMOVE_LUA = `
redis.call('HDEL', KEYS[1], ARGV[1])
local entries = redis.call('HGETALL', KEYS[1])
local cutoff = tonumber(ARGV[2])
local live = 0
for i = 1, #entries, 2 do
  local field = entries[i]
  local ts = tonumber(entries[i + 1]) or 0
  if ts < cutoff then
    redis.call('HDEL', KEYS[1], field)
  else
    live = live + 1
  end
end
if live == 0 then
  redis.call('DEL', KEYS[1])
else
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
end
return live
`.trim();

export const CHAT_PRESENCE_COUNT_LUA = `
local entries = redis.call('HGETALL', KEYS[1])
local cutoff = tonumber(ARGV[1])
local live = 0
for i = 1, #entries, 2 do
  local field = entries[i]
  local ts = tonumber(entries[i + 1]) or 0
  if ts < cutoff then
    redis.call('HDEL', KEYS[1], field)
  else
    live = live + 1
  end
end
if live == 0 then
  redis.call('DEL', KEYS[1])
end
return live
`.trim();

@WebSocketGateway({
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  // In-memory fallback used only when Redis is absent or temporarily unavailable
  private fallbackOnlineUsers: Map<string, Set<string>> = new Map();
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

      // Track online presence in Redis (with TTL heartbeats) so presence spans replicas
      await this.markSocketOnline(user.id, client.id);
      client.data.chatRooms = new Set<string>();
    } catch {
      client.emit('authError', { message: 'Invalid or expired token' });
    }
  }

  async handleDisconnect(client: Socket) {
    cleanupWsRateLimit(this.messageRateLimit, 'ws_rate:chat', client.id, client.data.user?.sub);
    if (client.data.user) {
      const userId = client.data.user.sub;
      const isNowOffline = await this.markSocketOffline(userId, client.id);
      if (isNowOffline) {
        const rooms: Set<string> | undefined = client.data.chatRooms;
        if (rooms) {
          for (const room of rooms) {
            this.server.to(room).emit('userOffline', { userId });
          }
        }
      }
    }
  }

  private async markSocketOnline(userId: string, socketId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.eval(
          CHAT_PRESENCE_HEARTBEAT_LUA,
          1,
          `${CHAT_PRESENCE_KEY_PREFIX}${userId}`,
          socketId,
          String(Date.now()),
          String(CHAT_PRESENCE_TTL_SECONDS),
        );
        return;
      } catch {
        // Fall back cleanly to local map when Redis is unavailable
      }
    }

    if (!this.fallbackOnlineUsers.has(userId)) {
      this.fallbackOnlineUsers.set(userId, new Set());
    }
    this.fallbackOnlineUsers.get(userId)?.add(socketId);
  }

  private async markSocketOffline(userId: string, socketId: string): Promise<boolean> {
    if (this.redis) {
      try {
        const cutoff = Date.now() - CHAT_PRESENCE_TTL_SECONDS * 1000;
        const liveCount = await this.redis.eval(
          CHAT_PRESENCE_REMOVE_LUA,
          1,
          `${CHAT_PRESENCE_KEY_PREFIX}${userId}`,
          socketId,
          String(cutoff),
          String(CHAT_PRESENCE_TTL_SECONDS),
        );
        return Number(liveCount) === 0;
      } catch {
        // Fall back cleanly to local map when Redis is unavailable
      }
    }

    const sockets = this.fallbackOnlineUsers.get(userId);
    if (!sockets) {
      return false;
    }
    sockets.delete(socketId);
    if (sockets.size === 0) {
      this.fallbackOnlineUsers.delete(userId);
      return true;
    }
    return false;
  }

  private checkMessageRateLimit(key: string): Promise<boolean> {
    return checkWsRateLimit(this.redis, this.messageRateLimit, `ws_rate:chat:${key}`, 15, 10);
  }

  async isUserOnline(userId: string): Promise<boolean> {
    if (this.redis) {
      try {
        const cutoff = Date.now() - CHAT_PRESENCE_TTL_SECONDS * 1000;
        const liveCount = await this.redis.eval(
          CHAT_PRESENCE_COUNT_LUA,
          1,
          `${CHAT_PRESENCE_KEY_PREFIX}${userId}`,
          String(cutoff),
        );
        return Number(liveCount) > 0;
      } catch {
        // Fall back cleanly to local map when Redis is unavailable
      }
    }
    return (this.fallbackOnlineUsers.get(userId)?.size ?? 0) > 0;
  }

  @SubscribeMessage('heartbeat')
  async handleHeartbeat(@ConnectedSocket() client: Socket) {
    if (!client.data.user) return;
    if (isWsTokenExpired(client.data.user)) {
      delete client.data.user;
      client.emit('authError', { message: 'Session expired. Please reconnect.' });
      return;
    }
    await this.markSocketOnline(client.data.user.sub, client.id);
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
      await this.markSocketOnline(client.data.user.sub, client.id);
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
      await this.markSocketOnline(client.data.user.sub, client.id);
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
