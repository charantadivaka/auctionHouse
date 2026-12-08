import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';
import { User } from '../users/user.entity';

describe('ChatGateway (WS auth)', () => {
  let gateway: ChatGateway;
  let jwtService: { verify: jest.Mock };
  let usersRepo: { findOne: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    jwtService = { verify: jest.fn() };
    usersRepo = { findOne: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        { provide: ChatService, useValue: { getMessages: jest.fn(), saveMessage: jest.fn() } },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: getRepositoryToken(User), useValue: usersRepo },
      ],
    }).compile();

    gateway = module.get<ChatGateway>(ChatGateway);
    gateway.server = { emit: jest.fn(), to: jest.fn().mockReturnThis() } as any;
  });

  it('should emit authError and not mark user online for non-access tokens', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'otp_challenge' });
    const client: any = {
      id: 'chat-sock-1',
      handshake: { auth: { token: 'Bearer challenge-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.data.user).toBeUndefined();
    expect(client.emit).toHaveBeenCalledWith('authError', { message: 'Invalid or expired token' });
    expect(gateway.isUserOnline('u-1')).toBe(false);
  });

  it('should authenticate valid access token without global userOnline broadcast and scope presence to room', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'access' });
    usersRepo.findOne.mockResolvedValue({
      id: 'u-1',
      name: 'Alice',
      isActive: true,
      isEmailVerified: true,
    });
    const roomEmit = jest.fn();
    const client: any = {
      id: 'chat-sock-2',
      handshake: { auth: { token: 'Bearer access-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
      join: jest.fn(),
      to: jest.fn(() => ({ emit: roomEmit })),
    };

    await gateway.handleConnection(client);
    expect(client.data.user).toEqual({ sub: 'u-1', name: 'Alice' });
    expect(gateway.isUserOnline('u-1')).toBe(true);
    expect(gateway.server.emit).not.toHaveBeenCalled();

    const auctionId = '11111111-1111-4111-8111-111111111111';
    await gateway.handleJoin(client, auctionId);
    expect(client.to).toHaveBeenCalledWith(`chat-${auctionId}`);
    expect(roomEmit).toHaveBeenCalledWith('userOnline', { userId: 'u-1' });
  });
});
