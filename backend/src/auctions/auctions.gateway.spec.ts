import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuctionsGateway } from './auctions.gateway';
import { AuctionsService } from './auctions.service';
import { User } from '../users/user.entity';

describe('AuctionsGateway (P1 validation & rate limiting)', () => {
  let gateway: AuctionsGateway;

  const auctionsService = {
    placeBid: jest
      .fn()
      .mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111', currentPrice: 200 }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuctionsGateway,
        { provide: AuctionsService, useValue: auctionsService },
        { provide: JwtService, useValue: { verify: jest.fn() } },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: getRepositoryToken(User), useValue: { findOne: jest.fn() } },
      ],
    }).compile();

    gateway = module.get<AuctionsGateway>(AuctionsGateway);
    gateway.server = { to: jest.fn().mockReturnThis(), emit: jest.fn() } as any;
  });

  it('should reject invalid UUID or negative bid amounts via bidError', async () => {
    const client: any = { id: 'sock-1', data: { user: { sub: 'u-1' } }, emit: jest.fn() };
    await gateway.handlePlaceBid(client, { auctionId: 'not-a-uuid', amount: 100 });
    expect(client.emit).toHaveBeenCalledWith('bidError', {
      message: 'Invalid auction ID or bid amount',
    });
    expect(auctionsService.placeBid).not.toHaveBeenCalled();
  });

  it('should rate limit more than 10 bids within 10 seconds', async () => {
    const client: any = { id: 'sock-2', data: { user: { sub: 'u-rate' } }, emit: jest.fn() };
    const validUuid = '11111111-1111-4111-8111-111111111111';

    for (let i = 0; i < 10; i++) {
      await gateway.handlePlaceBid(client, { auctionId: validUuid, amount: 100 + i });
    }
    expect(auctionsService.placeBid).toHaveBeenCalledTimes(10);

    await gateway.handlePlaceBid(client, { auctionId: validUuid, amount: 200 });
    expect(client.emit).toHaveBeenCalledWith('bidError', {
      message: 'Too many bid requests. Please slow down.',
    });
    expect(auctionsService.placeBid).toHaveBeenCalledTimes(10);
  });
});
