import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { WatchlistService } from './watchlist.service';
import { WatchlistItem } from './watchlist.entity';
import { Auction } from '../auctions/auction.entity';

describe('WatchlistService (P1/P2 transactional safety)', () => {
  let service: WatchlistService;

  const dataSource = {
    transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WatchlistService,
        {
          provide: getRepositoryToken(WatchlistItem),
          useValue: { findOne: jest.fn(), findAndCount: jest.fn() },
        },
        { provide: getRepositoryToken(Auction), useValue: {} },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<WatchlistService>(WatchlistService);
  });

  it('should save WatchlistItem before incrementing watcherCount in transaction', async () => {
    const callOrder: string[] = [];
    const manager = {
      findOneBy: jest.fn().mockResolvedValue({ id: 'auc-1' }),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((_e, x) => x),
      save: jest.fn().mockImplementation(async (_e, x) => {
        callOrder.push('save');
        return { id: 'wl-1', ...x };
      }),
      increment: jest.fn().mockImplementation(async () => {
        callOrder.push('increment');
      }),
    };
    dataSource.transaction.mockImplementation((cb) => cb(manager));

    await service.add('user-1', 'auc-1');
    expect(callOrder).toEqual(['save', 'increment']);
  });

  it('should throw ConflictException without incrementing if already watchlisted', async () => {
    const manager = {
      findOneBy: jest.fn().mockResolvedValue({ id: 'auc-1' }),
      findOne: jest.fn().mockResolvedValue({ id: 'wl-existing' }),
      increment: jest.fn(),
    };
    dataSource.transaction.mockImplementation((cb) => cb(manager));

    await expect(service.add('user-1', 'auc-1')).rejects.toThrow(ConflictException);
    expect(manager.increment).not.toHaveBeenCalled();
  });

  it('should throw NotFoundException without decrementing watcherCount when delete affects 0 rows', async () => {
    const manager = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      createQueryBuilder: jest.fn(),
    };
    dataSource.transaction.mockImplementation((cb) => cb(manager));

    await expect(service.remove('user-1', 'auc-1')).rejects.toThrow(NotFoundException);
    expect(manager.delete).toHaveBeenCalledWith(WatchlistItem, {
      user: { id: 'user-1' },
      auction: { id: 'auc-1' },
    });
    expect(manager.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('should decrement watcherCount only when delete removes 1 watchlist item', async () => {
    const qb = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const manager = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => qb),
    };
    dataSource.transaction.mockImplementation((cb) => cb(manager));

    await service.remove('user-1', 'auc-1');
    expect(qb.execute).toHaveBeenCalledTimes(1);
  });
});
