import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '../users/user.entity';

// Read FRONTEND_URL at module-load time so the decorator gets the correct value
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

@WebSocketGateway({
  cors: {
    origin: frontendUrl,
    credentials: true,
  },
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
          select: ['id', 'isActive'],
        });
        if (!user || !user.isActive) {
          client.disconnect();
          return;
        }
        client.data.user = { sub: user.id };
        // Join a private room for this user to receive personal notifications
        client.join(`user-${user.id}`);
      } else {
        client.disconnect();
      }
    } catch (e) {
      client.disconnect();
    }
  }

  // Method to be called by other services to emit notifications
  sendNotificationToUser(userId: string, notification: any) {
    this.server.to(`user-${userId}`).emit('newNotification', notification);
  }
}
