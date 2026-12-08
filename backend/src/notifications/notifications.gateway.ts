import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '../users/user.entity';
import { extractWsToken, verifyWsAccessToken } from '../common/utils/ws-auth.util';

@WebSocketGateway({
  namespace: '/notifications',
})
export class NotificationsGateway implements OnGatewayConnection {
  @WebSocketServer()
  server: Server;

  constructor(
    private jwtService: JwtService,
    private configService: ConfigService,
    @InjectRepository(User)
    private usersRepository: Repository<User>,
  ) {}

  async handleConnection(client: Socket) {
    const token = extractWsToken(client);
    if (!token) {
      client.emit('authError', { message: 'Authentication required' });
      client.disconnect();
      return;
    }

    try {
      const payload = verifyWsAccessToken(this.jwtService, this.configService, token);
      const user = await this.usersRepository.findOne({
        where: { id: payload.sub },
        select: ['id', 'isActive', 'isEmailVerified'],
      });
      if (!user || !user.isActive || !user.isEmailVerified) {
        client.emit('authError', { message: 'Account is inactive or unverified' });
        client.disconnect();
        return;
      }
      client.data.user = { sub: user.id };
      // Join a private room for this user to receive personal notifications
      client.join(`user-${user.id}`);
    } catch {
      client.emit('authError', { message: 'Invalid or expired token' });
      client.disconnect();
    }
  }

  // Method to be called by other services to emit notifications
  sendNotificationToUser(userId: string, notification: any) {
    this.server.to(`user-${userId}`).emit('newNotification', notification);
  }
}
