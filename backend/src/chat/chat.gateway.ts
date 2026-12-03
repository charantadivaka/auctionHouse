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
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ChatService } from './chat.service';
import { User } from '../users/user.entity';

const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

@WebSocketGateway({
  cors: { origin: frontendUrl, credentials: true },
  namespace: '/chat',
})
export class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  // Track online users: userId -> Set<socketId>
  private onlineUsers: Map<string, Set<string>> = new Map();

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly chatService: ChatService,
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
          select: ['id', 'name', 'isActive'],
        });
        if (!user || !user.isActive) {
          return;
        }
        client.data.user = { sub: user.id, name: user.name };

        // Track online status
        if (!this.onlineUsers.has(user.id)) {
          this.onlineUsers.set(user.id, new Set());
        }
        this.onlineUsers.get(user.id)?.add(client.id);
        this.server.emit('userOnline', { userId: user.id });
      }
    } catch {}
  }

  handleDisconnect(client: Socket) {
    if (client.data.user) {
      const userId = client.data.user.sub;
      const sockets = this.onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(client.id);
        if (sockets.size === 0) {
          this.onlineUsers.delete(userId);
          this.server.emit('userOffline', { userId });
        }
      }
    }
  }

  isUserOnline(userId: string): boolean {
    return (this.onlineUsers.get(userId)?.size ?? 0) > 0;
  }

  @SubscribeMessage('joinChatRoom')
  async handleJoin(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    client.join(`chat-${auctionId}`);
    // Send last 50 messages on join
    const messages = await this.chatService.getMessages(auctionId);
    client.emit('chatHistory', messages);
  }

  @SubscribeMessage('leaveChatRoom')
  handleLeave(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    client.leave(`chat-${auctionId}`);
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
    if (!data.content?.trim()) return;

    try {
      const msg = await this.chatService.saveMessage(
        data.auctionId,
        client.data.user.sub,
        data.content.trim(),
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
    if (!client.data.user || !data?.auctionId) return;
    client.to(`chat-${data.auctionId}`).emit('userTyping', {
      userId: client.data.user.sub,
      userName: client.data.user.name || 'User',
      isTyping: Boolean(data.isTyping),
    });
  }
}
