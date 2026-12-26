import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  CHAT_PRESENCE_COUNT_LUA,
  CHAT_PRESENCE_HEARTBEAT_LUA,
  CHAT_PRESENCE_KEY_PREFIX,
  CHAT_PRESENCE_REMOVE_LUA,
  CHAT_PRESENCE_TTL_SECONDS,
  ChatGateway,
} from './chat.gateway';
import { ChatService } from './chat.service';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';

describe('ChatGateway (WS auth)', () => {
  let gateway: ChatGateway;
  let jwtService: { verify: jest.Mock };
  let usersRepo: { findOne: jest.Mock };
  let auctionsRepo: { existsBy: jest.Mock };
  let chatService: { getMessages: jest.Mock; saveMessage: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    jwtService = { verify: jest.fn() };
    usersRepo = { findOne: jest.fn() };
    auctionsRepo = { existsBy: jest.fn().mockResolvedValue(true) };
    chatService = {
      getMessages: jest.fn().mockResolvedValue([]),
      saveMessage: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        { provide: ChatService, useValue: chatService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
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
    expect(await gateway.isUserOnline('u-1')).toBe(false);
  });

  it('should authenticate valid access token without global userOnline broadcast and scope presence to room', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'access' });
    usersRepo.findOne.mockResolvedValue({
      id: 'u-1',
      name: 'Alice',
      avatarUrl: null,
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
    expect(client.data.user).toEqual({ sub: 'u-1', name: 'Alice', avatarUrl: null });
    expect(await gateway.isUserOnline('u-1')).toBe(true);
    expect(gateway.server.emit).not.toHaveBeenCalled();

    const auctionId = '11111111-1111-4111-8111-111111111111';
    await gateway.handleJoin(client, auctionId);
    expect(auctionsRepo.existsBy).toHaveBeenCalledWith({ id: auctionId });
    expect(client.join).toHaveBeenCalledWith(`chat-${auctionId}`);
    expect(client.to).toHaveBeenCalledWith(`chat-${auctionId}`);
    expect(roomEmit).toHaveBeenCalledWith('userOnline', { userId: 'u-1' });
  });

  it('should reject joinChatRoom when auction does not exist', async () => {
    auctionsRepo.existsBy.mockResolvedValue(false);
    usersRepo.findOne.mockResolvedValue({ id: 'u-1', isActive: true, isEmailVerified: true });
    const client: any = {
      id: 'chat-sock-3',
      data: { user: { sub: 'u-1', name: 'Alice' }, chatRooms: new Set() },
      emit: jest.fn(),
      join: jest.fn(),
      to: jest.fn(),
    };
    const auctionId = '11111111-1111-4111-8111-111111111111';

    await gateway.handleJoin(client, auctionId);
    expect(client.join).not.toHaveBeenCalled();
    expect(chatService.getMessages).not.toHaveBeenCalled();
    expect(client.emit).toHaveBeenCalledWith('chatError', { message: 'Auction not found' });
  });

  it('should pass connected sender info to ChatService.saveMessage', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    const savedMsg = {
      id: 'msg-1',
      content: 'Hello',
      sender: { id: 'u-1', name: 'Alice', avatarUrl: 'https://cdn/a.png' },
    };
    usersRepo.findOne.mockResolvedValue({ id: 'u-1', isActive: true, isEmailVerified: true });
    chatService.saveMessage.mockResolvedValue(savedMsg);

    const client: any = {
      id: 'chat-sock-4',
      data: { user: { sub: 'u-1', name: 'Alice', avatarUrl: 'https://cdn/a.png' } },
      emit: jest.fn(),
    };

    await gateway.handleMessage(client, { auctionId, content: ' Hello ' });
    expect(chatService.saveMessage).toHaveBeenCalledWith(auctionId, 'u-1', 'Hello', {
      id: 'u-1',
      name: 'Alice',
      avatarUrl: 'https://cdn/a.png',
    });
    expect(gateway.server.to).toHaveBeenCalledWith(`chat-${auctionId}`);
  });

  it('should block banned users and expired sessions on sendMessage', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';

    usersRepo.findOne.mockResolvedValueOnce({
      id: 'u-banned',
      isActive: false,
      isEmailVerified: true,
    });
    const bannedClient: any = {
      id: 'chat-sock-5',
      data: { user: { sub: 'u-banned', name: 'Banned' } },
      emit: jest.fn(),
    };
    await gateway.handleMessage(bannedClient, { auctionId, content: 'Hello' });
    expect(bannedClient.emit).toHaveBeenCalledWith('authError', {
      message: 'Account is inactive or suspended',
    });
    expect(bannedClient.data.user).toBeUndefined();
    expect(chatService.saveMessage).not.toHaveBeenCalled();

    const expiredClient: any = {
      id: 'chat-sock-6',
      data: {
        user: { sub: 'u-1', name: 'Alice', exp: Math.floor(Date.now() / 1000) - 10 },
      },
      emit: jest.fn(),
    };
    await gateway.handleMessage(expiredClient, { auctionId, content: 'Hello' });
    expect(expiredClient.emit).toHaveBeenCalledWith('authError', {
      message: 'Session expired. Please reconnect.',
    });
    expect(expiredClient.data.user).toBeUndefined();
    expect(chatService.saveMessage).not.toHaveBeenCalled();
  });

  it('tracks distributed chat presence in Redis with TTL heartbeats and multi-replica disconnect safety', async () => {
    const redis = { eval: jest.fn() };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChatGateway,
        { provide: ChatService, useValue: chatService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: 'REDIS_CLIENT', useValue: redis },
      ],
    }).compile();

    const redisGateway = module.get<ChatGateway>(ChatGateway);
    const roomEmit = jest.fn();
    redisGateway.server = { emit: jest.fn(), to: jest.fn(() => ({ emit: roomEmit })) } as any;

    jwtService.verify.mockReturnValue({ sub: 'u-dist', type: 'access' });
    usersRepo.findOne.mockResolvedValue({
      id: 'u-dist',
      name: 'Alice',
      avatarUrl: null,
      isActive: true,
      isEmailVerified: true,
    });

    const client: any = {
      id: 'sock-a',
      handshake: { auth: { token: 'Bearer tok' }, headers: {} },
      data: {},
      emit: jest.fn(),
    };

    redis.eval.mockResolvedValueOnce(1);
    await redisGateway.handleConnection(client);
    expect(redis.eval).toHaveBeenCalledWith(
      CHAT_PRESENCE_HEARTBEAT_LUA,
      1,
      `${CHAT_PRESENCE_KEY_PREFIX}u-dist`,
      'sock-a',
      expect.any(String),
      String(CHAT_PRESENCE_TTL_SECONDS),
    );

    redis.eval.mockResolvedValueOnce(1);
    await redisGateway.handleHeartbeat(client);
    expect(redis.eval).toHaveBeenCalledTimes(2);

    redis.eval.mockResolvedValueOnce(1);
    expect(await redisGateway.isUserOnline('u-dist')).toBe(true);
    expect(redis.eval).toHaveBeenLastCalledWith(
      CHAT_PRESENCE_COUNT_LUA,
      1,
      `${CHAT_PRESENCE_KEY_PREFIX}u-dist`,
      expect.any(String),
    );

    client.data.chatRooms = new Set(['chat-a1']);
    // Another replica still holds an active socket -> do NOT emit userOffline
    redis.eval.mockResolvedValueOnce(1);
    await redisGateway.handleDisconnect(client);
    expect(redis.eval).toHaveBeenLastCalledWith(
      CHAT_PRESENCE_REMOVE_LUA,
      1,
      `${CHAT_PRESENCE_KEY_PREFIX}u-dist`,
      'sock-a',
      expect.any(String),
      String(CHAT_PRESENCE_TTL_SECONDS),
    );
    expect(roomEmit).not.toHaveBeenCalled();

    // Last live socket disconnects -> emit userOffline to room
    redis.eval.mockResolvedValueOnce(0);
    await redisGateway.handleDisconnect(client);
    expect(redisGateway.server.to).toHaveBeenCalledWith('chat-a1');
    expect(roomEmit).toHaveBeenCalledWith('userOffline', { userId: 'u-dist' });
  });
});
