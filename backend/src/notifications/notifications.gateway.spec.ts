import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { NotificationsGateway } from './notifications.gateway';
import { User } from '../users/user.entity';

describe('NotificationsGateway (WS auth)', () => {
  let gateway: NotificationsGateway;
  let jwtService: { verify: jest.Mock };
  let usersRepo: { findOne: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    jwtService = { verify: jest.fn() };
    usersRepo = { findOne: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsGateway,
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: getRepositoryToken(User), useValue: usersRepo },
      ],
    }).compile();

    gateway = module.get<NotificationsGateway>(NotificationsGateway);
    gateway.server = { to: jest.fn().mockReturnThis(), emit: jest.fn() } as any;
  });

  it('should emit authError and disconnect unauthenticated clients', async () => {
    const client: any = {
      id: 'notif-sock-1',
      handshake: { auth: { token: '' }, headers: {} },
      data: {},
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.emit).toHaveBeenCalledWith('authError', { message: 'Authentication required' });
    expect(client.disconnect).toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });

  it('should emit authError and disconnect otp_challenge tokens', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'otp_challenge' });
    const client: any = {
      id: 'notif-sock-2',
      handshake: { auth: { token: 'Bearer challenge-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.emit).toHaveBeenCalledWith('authError', { message: 'Invalid or expired token' });
    expect(client.disconnect).toHaveBeenCalled();
    expect(usersRepo.findOne).not.toHaveBeenCalled();
  });

  it('should join user room for valid access token', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'access' });
    usersRepo.findOne.mockResolvedValue({
      id: 'u-1',
      isActive: true,
      isEmailVerified: true,
    });
    const client: any = {
      id: 'notif-sock-3',
      handshake: { auth: { token: 'Bearer access-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.data.user).toEqual({ sub: 'u-1' });
    expect(client.join).toHaveBeenCalledWith('user-u-1');
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});
