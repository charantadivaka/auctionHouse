import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RatingsService } from './ratings.service';
import { Rating } from './rating.entity';
import { User } from '../users/user.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';

describe('RatingsService (P1/P2 SQL aggregation)', () => {
  let service: RatingsService;

  const dataSource = {
    transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RatingsService,
        {
          provide: getRepositoryToken(Rating),
          useValue: { findAndCount: jest.fn(), findOne: jest.fn() },
        },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(Auction), useValue: {} },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<RatingsService>(RatingsService);
  });

  it('should compute average rating via SQL aggregation inside transaction', async () => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({ cnt: '4', avg: '4.25' }),
    };
    const manager = {
      findOne: jest
        .fn()
        .mockResolvedValueOnce({
          id: 'auc-1',
          status: AuctionStatus.SOLD,
          winnerId: 'buyer-1',
          creator: { id: 'seller-1' },
        })
        .mockResolvedValueOnce(null),
      create: jest.fn((_e, x) => x),
      save: jest.fn().mockResolvedValue({ id: 'rat-1', stars: 5 }),
      createQueryBuilder: jest.fn(() => qb),
      update: jest.fn().mockResolvedValue(undefined),
    };
    dataSource.transaction.mockImplementation((cb) => cb(manager));

    await service.create('buyer-1', {
      sellerId: 'seller-1',
      auctionId: 'auc-1',
      stars: 5,
      comment: 'Great seller',
    });

    expect(manager.update).toHaveBeenCalledWith(
      User,
      { id: 'seller-1' },
      { totalRatingsCount: 4, sellerRating: 4.25 },
    );
  });
});
