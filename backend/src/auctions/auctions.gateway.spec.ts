import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuctionsGateway } from './auctions.gateway';
import { AuctionsService } from './auctions.service';
import { User } from '../users/user.entity';
import { Auction } from './auction.entity';

describe('AuctionsGateway (P1 validation & rate limiting)', () => {
  let gateway: AuctionsGateway;
  let jwtService: { verify: jest.Mock };
  let usersRepo: { findOne: jest.Mock };
  let auctionsRepo: { existsBy: jest.Mock };
  let redis: { eval: jest.Mock; get: jest.Mock };

  const auctionsService = {
    placeBidWithMeta: jest.fn().mockResolvedValue({
      auction: { id: '11111111-1111-4111-8111-111111111111', currentPrice: 200 },
      replayed: false,
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jwtService = { verify: jest.fn() };
    usersRepo = { findOne: jest.fn() };
    auctionsRepo = { existsBy: jest.fn().mockResolvedValue(true) };
    redis = {
      eval: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockResolvedValue(null),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuctionsGateway,
        { provide: AuctionsService, useValue: auctionsService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: { get: jest.fn(() => 'test-secret') } },
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: 'REDIS_CLIENT', useValue: redis },
      ],
    }).compile();

    gateway = module.get<AuctionsGateway>(AuctionsGateway);
    gateway.server = { to: jest.fn().mockReturnThis(), emit: jest.fn() } as any;
  });

  it('should emit authError and leave client unauthenticated for otp_challenge tokens', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'otp_challenge' });
    const client: any = {
      id: 'sock-auth-1',
      handshake: { auth: { token: 'Bearer challenge-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.data.user).toBeUndefined();
    expect(client.emit).toHaveBeenCalledWith('authError', { message: 'Invalid or expired token' });
    expect(usersRepo.findOne).not.toHaveBeenCalled();
  });

  it('should authenticate valid access tokens on connection', async () => {
    jwtService.verify.mockReturnValue({ sub: 'u-1', type: 'access' });
    usersRepo.findOne.mockResolvedValue({
      id: 'u-1',
      isActive: true,
      isEmailVerified: true,
      role: 'user',
    });
    const client: any = {
      id: 'sock-auth-2',
      handshake: { auth: { token: 'Bearer access-jwt' }, headers: {} },
      data: {},
      emit: jest.fn(),
    };

    await gateway.handleConnection(client);
    expect(client.data.user).toEqual({ sub: 'u-1', role: 'user' });
    expect(client.emit).not.toHaveBeenCalled();
  });

  it('should reject invalid UUID or negative bid amounts via bidError', async () => {
    const client: any = { id: 'sock-1', data: { user: { sub: 'u-1' } }, emit: jest.fn() };
    await gateway.handlePlaceBid(client, { auctionId: 'not-a-uuid', amount: 100 });
    expect(client.emit).toHaveBeenCalledWith('bidError', {
      message: 'Invalid auction ID or bid amount',
    });
    expect(auctionsService.placeBidWithMeta).not.toHaveBeenCalled();
  });

  it('should rate limit more than 10 bids within 10 seconds via Redis counter', async () => {
    const client: any = { id: 'sock-2', data: { user: { sub: 'u-rate' } }, emit: jest.fn() };
    const validUuid = '11111111-1111-4111-8111-111111111111';

    let counter = 0;
    redis.eval.mockImplementation(async () => ++counter);

    for (let i = 0; i < 10; i++) {
      await gateway.handlePlaceBid(client, { auctionId: validUuid, amount: 100 + i });
    }
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, 'ws_rate:bid:u-rate', '10');
    expect(auctionsService.placeBidWithMeta).toHaveBeenCalledTimes(10);

    await gateway.handlePlaceBid(client, { auctionId: validUuid, amount: 200 });
    expect(client.emit).toHaveBeenCalledWith('bidError', {
      message: 'Too many bid requests. Please slow down.',
    });
    expect(auctionsService.placeBidWithMeta).toHaveBeenCalledTimes(10);
  });

  it('should emit replayed idempotent bid only to the requesting socket', async () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const cachedAuction = { id: validUuid, currentPrice: 250 };
    auctionsService.placeBidWithMeta.mockResolvedValueOnce({
      auction: cachedAuction,
      replayed: true,
    });
    const client: any = { id: 'sock-idem', data: { user: { sub: 'u-1' } }, emit: jest.fn() };

    await gateway.handlePlaceBid(client, {
      auctionId: validUuid,
      amount: 250,
      idempotencyKey: 'ws-key-1',
    });

    expect(auctionsService.placeBidWithMeta).toHaveBeenCalledWith(validUuid, 'u-1', 250, {
      idempotencyKey: 'ws-key-1',
    });
    expect(client.emit).toHaveBeenCalledWith('bidPlaced', cachedAuction);
    expect(gateway.server.to).not.toHaveBeenCalled();
  });

  it('should reject joining an auction room that does not exist', async () => {
    auctionsRepo.existsBy.mockResolvedValue(false);
    const client: any = { id: 'sock-join-1', join: jest.fn(), emit: jest.fn() };
    const validUuid = '11111111-1111-4111-8111-111111111111';

    await gateway.handleJoinAuction(client, validUuid);
    expect(auctionsRepo.existsBy).toHaveBeenCalledWith({ id: validUuid });
    expect(client.join).not.toHaveBeenCalled();
    expect(client.emit).toHaveBeenCalledWith('bidError', { message: 'Auction not found' });
  });

  it('should allow joining an auction room when the auction exists', async () => {
    auctionsRepo.existsBy.mockResolvedValue(true);
    const client: any = { id: 'sock-join-2', join: jest.fn(), emit: jest.fn() };
    const validUuid = '11111111-1111-4111-8111-111111111111';

    await gateway.handleJoinAuction(client, validUuid);
    expect(client.join).toHaveBeenCalledWith(`auction-${validUuid}`);
    expect(client.emit).not.toHaveBeenCalled();
  });

  it('should reject placeBid when WS token is expired or user is banned in Redis', async () => {
    const validUuid = '11111111-1111-4111-8111-111111111111';
    const expiredClient: any = {
      id: 'sock-exp-1',
      data: { user: { sub: 'u-1', exp: Math.floor(Date.now() / 1000) - 5 } },
      emit: jest.fn(),
    };
    await gateway.handlePlaceBid(expiredClient, { auctionId: validUuid, amount: 150 });
    expect(expiredClient.emit).toHaveBeenCalledWith('authError', {
      message: 'Session expired. Please reconnect.',
    });
    expect(expiredClient.data.user).toBeUndefined();
    expect(auctionsService.placeBidWithMeta).not.toHaveBeenCalled();

    redis.get.mockResolvedValueOnce('1');
    const bannedClient: any = {
      id: 'sock-ban-1',
      data: { user: { sub: 'u-banned', exp: Math.floor(Date.now() / 1000) + 600 } },
      emit: jest.fn(),
    };
    await gateway.handlePlaceBid(bannedClient, { auctionId: validUuid, amount: 150 });
    expect(bannedClient.emit).toHaveBeenCalledWith('authError', {
      message: 'Account is inactive or suspended',
    });
    expect(auctionsService.placeBidWithMeta).not.toHaveBeenCalled();
  });
});
