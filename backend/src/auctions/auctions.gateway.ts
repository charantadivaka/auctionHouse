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

// Read FRONTEND_URL at module-load time so the decorator gets the correct value
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';

@WebSocketGateway({
  cors: {
    origin: frontendUrl,
    credentials: true,
  },
})
export class AuctionsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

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

  handleDisconnect(_client: Socket) {}

  @SubscribeMessage('joinAuction')
  handleJoinAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
    client.join(`auction-${auctionId}`);
  }

  @SubscribeMessage('leaveAuction')
  handleLeaveAuction(@ConnectedSocket() client: Socket, @MessageBody() auctionId: string) {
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
