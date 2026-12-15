jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiProperty: noop,
    ApiPropertyOptional: noop,
  };
});

import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { User } from './user.entity';
import { Follow } from './follow.entity';
import { Auction } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';

describe('UsersService', () => {
  let service: UsersService;

  const usersRepo = {
    findAndCount: jest.fn(),
    findOneBy: jest.fn(),
    save: jest.fn((u) => Promise.resolve(u)),
  };

  const auctionsRepo = {
    count: jest.fn(),
    findAndCount: jest.fn(),
  };

  const bidsRepo = {
    count: jest.fn(),
  };

  const followRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    findAndCount: jest.fn(),
  };

  const makeManager = () => {
    const qb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    return {
      findOneBy: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn((_entity, x) => x),
      save: jest.fn((_entity, x) => Promise.resolve(x)),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      remove: jest.fn().mockResolvedValue(undefined),
      increment: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(() => qb),
    };
  };

  let txManager: ReturnType<typeof makeManager>;
  const dataSource = {
    transaction: jest.fn(async (cb: (m: any) => any) => cb(txManager)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    txManager = makeManager();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: getRepositoryToken(Bid), useValue: bidsRepo },
        { provide: getRepositoryToken(Follow), useValue: followRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('findAll returns paginated users with safe field selection', async () => {
    usersRepo.findAndCount.mockResolvedValue([[{ id: 'u1', name: 'Alice' }], 1]);

    const res = await service.findAll(0, 500);

    expect(usersRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 100,
        select: expect.objectContaining({ id: true, email: true, role: true }),
      }),
    );
    expect(res).toEqual({
      data: [{ id: 'u1', name: 'Alice' }],
      total: 1,
      page: 1,
      limit: 100,
      totalPages: 1,
    });
  });

  it('findOne throws NotFoundException when user does not exist', async () => {
    usersRepo.findOneBy.mockResolvedValue(null);
    await expect(service.findOne('missing')).rejects.toThrow(NotFoundException);
  });

  it('updateProfile updates only provided fields', async () => {
    usersRepo.findOneBy.mockResolvedValue({
      id: 'u1',
      name: 'Old Name',
      bio: 'Old Bio',
      location: 'NYC',
      phone: '111',
      avatarUrl: null,
    });

    const saved = await service.updateProfile('u1', { name: 'New Name', location: 'LA' });
    expect(saved.name).toBe('New Name');
    expect(saved.bio).toBe('Old Bio');
    expect(saved.location).toBe('LA');
  });

  it('updateProfile clears avatarUrl when null is passed and UpdateProfileDto accepts empty/null avatarUrl', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true });
    const parsedEmpty = await pipe.transform(
      { name: '  Alice  ', avatarUrl: '   ' },
      { type: 'body', metatype: UpdateProfileDto },
    );
    expect(parsedEmpty).toEqual({ name: 'Alice', avatarUrl: null });

    await expect(
      pipe.transform({ avatarUrl: 'not-a-url' }, { type: 'body', metatype: UpdateProfileDto }),
    ).rejects.toThrow(BadRequestException);

    usersRepo.findOneBy.mockResolvedValue({
      id: 'u1',
      name: 'Alice',
      bio: null,
      location: null,
      phone: null,
      avatarUrl: 'https://example.com/old.jpg',
    });

    const saved = await service.updateProfile('u1', parsedEmpty);
    expect(saved.avatarUrl).toBeNull();
  });

  it('getDashboardStats aggregates auction, bid, and user stats', async () => {
    usersRepo.findOneBy.mockResolvedValue({
      id: 'u1',
      totalSales: 5,
      totalPurchases: 3,
      sellerRating: 4.8,
      totalRatingsCount: 10,
    });
    auctionsRepo.count.mockResolvedValueOnce(2).mockResolvedValueOnce(5);
    bidsRepo.count.mockResolvedValueOnce(4).mockResolvedValueOnce(3);

    const stats = await service.getDashboardStats('u1');
    expect(stats).toEqual({
      activeListings: 2,
      soldListings: 5,
      activeBids: 4,
      wonAuctions: 3,
      totalSales: 5,
      totalPurchases: 3,
      sellerRating: 4.8,
      totalRatingsCount: 10,
    });
  });

  it('getAuctionHistory strips reservePrice and sets hasReservePrice', async () => {
    auctionsRepo.findAndCount.mockResolvedValue([
      [
        { id: 'a1', title: 'Watch', reservePrice: 500 },
        { id: 'a2', title: 'Book', reservePrice: null },
      ],
      2,
    ]);

    const res = await service.getAuctionHistory('u1', 1, 10);
    expect(res.data[0]).not.toHaveProperty('reservePrice');
    expect(res.data[0].hasReservePrice).toBe(true);
    expect(res.data[1].hasReservePrice).toBe(false);
  });

  it('followUser validates self-follow, missing target, duplicate, and creates follow', async () => {
    await expect(service.followUser('u1', 'u1')).rejects.toThrow(BadRequestException);

    txManager.findOneBy.mockResolvedValueOnce(null);
    await expect(service.followUser('u1', 'u2')).rejects.toThrow(NotFoundException);

    txManager.findOneBy.mockResolvedValueOnce({ id: 'u2' });
    txManager.findOne.mockResolvedValueOnce({ id: 'f1' });
    await expect(service.followUser('u1', 'u2')).rejects.toThrow(ConflictException);

    txManager.findOneBy.mockResolvedValueOnce({ id: 'u2' });
    txManager.findOne.mockResolvedValueOnce(null);
    const res = await service.followUser('u1', 'u2');
    expect(res).toEqual({ message: 'Following successfully' });
    expect(txManager.increment).toHaveBeenCalledWith(User, { id: 'u1' }, 'followingCount', 1);
    expect(txManager.increment).toHaveBeenCalledWith(User, { id: 'u2' }, 'followersCount', 1);
  });

  it('unfollowUser throws NotFoundException without decrementing counters when delete affects 0 rows', async () => {
    txManager.delete.mockResolvedValueOnce({ affected: 0 });
    await expect(service.unfollowUser('u1', 'u2')).rejects.toThrow(NotFoundException);
    expect(txManager.createQueryBuilder).not.toHaveBeenCalled();

    txManager.delete.mockResolvedValueOnce({ affected: 1 });
    const res = await service.unfollowUser('u1', 'u2');
    expect(txManager.delete).toHaveBeenCalledWith(Follow, {
      follower: { id: 'u1' },
      following: { id: 'u2' },
    });
    expect(txManager.createQueryBuilder).toHaveBeenCalledTimes(2);
    expect(res).toEqual({ message: 'Unfollowed successfully' });
  });

  it('getFollowers and getFollowing return paginated, sanitized public user summaries', async () => {
    followRepo.findAndCount.mockResolvedValueOnce([
      [
        {
          follower: {
            id: 'u2',
            name: 'Bob',
            email: 'bob@secret.com',
            password: 'hash',
            isEmailVerified: true,
          },
        },
      ],
      1,
    ]);
    const followers = await service.getFollowers('u1', 1, 10);
    expect(followers.total).toBe(1);
    expect(followers.page).toBe(1);
    expect(followers.limit).toBe(10);
    expect(followers.totalPages).toBe(1);
    expect(followers.data[0]).not.toHaveProperty('email');
    expect(followers.data[0]).not.toHaveProperty('password');
    expect(followers.data[0].name).toBe('Bob');

    followRepo.findAndCount.mockResolvedValueOnce([
      [{ following: { id: 'u3', name: 'Cara', email: 'cara@secret.com', isEmailVerified: true } }],
      1,
    ]);
    const following = await service.getFollowing('u1', 2, 200);
    expect(followRepo.findAndCount).toHaveBeenLastCalledWith(
      expect.objectContaining({
        skip: 100,
        take: 100,
      }),
    );
    expect(following.data[0]).not.toHaveProperty('email');
    expect(following.data[0].name).toBe('Cara');
  });
});
