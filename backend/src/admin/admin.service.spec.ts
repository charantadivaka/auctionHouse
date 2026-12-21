import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { User, UserRole } from '../users/user.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { AuctionsGateway } from '../auctions/auctions.gateway';

describe('AdminService (P1 guards)', () => {
  let service: AdminService;

  const usersRepo = {
    count: jest.fn(),
    find: jest.fn(),
    findAndCount: jest.fn(),
    findOneBy: jest.fn(),
    save: jest.fn((x) => Promise.resolve(x)),
  };

  const auctionsRepo = {
    count: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const queue = {
    remove: jest.fn().mockResolvedValue(null),
  };

  const dataSource = {
    createQueryRunner: jest.fn(),
  };

  const auctionsGateway = {
    server: { to: jest.fn().mockReturnThis(), emit: jest.fn() },
  };

  const redis = {
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };

  const notificationsGateway = {
    sendNotificationToUser: jest.fn(),
    server: { in: jest.fn().mockReturnThis(), disconnectSockets: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: DataSource, useValue: dataSource },
        { provide: getQueueToken('auctions'), useValue: queue },
        { provide: NotificationsService, useValue: { create: jest.fn() } },
        { provide: NotificationsGateway, useValue: notificationsGateway },
        { provide: AuctionsGateway, useValue: auctionsGateway },
        { provide: 'REDIS_CLIENT', useValue: redis },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should reject cancelling an already SOLD auction', async () => {
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue({
          id: 'auction-1',
          status: AuctionStatus.SOLD,
        }),
        save: jest.fn(),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    await expect(service.cancelAuction('auction-1')).rejects.toThrow(BadRequestException);
    expect(qr.rollbackTransaction).toHaveBeenCalled();
  });

  it('should lock only auctions table and sanitize creator PII and reservePrice in WS broadcast on cancel', async () => {
    const endTime = new Date(Date.now() + 60_000);
    const activeAuction = {
      id: 'auction-1',
      title: 'Luxury Watch',
      status: AuctionStatus.ACTIVE,
      reservePrice: 500,
      endTime,
      creator: {
        id: 'seller-1',
        name: 'Seller Name',
        email: 'seller-private@example.com',
        phone: '+15551234567',
        avatarUrl: null,
        sellerRating: 4.8,
        totalRatingsCount: 12,
        isEmailVerified: true,
        createdAt: new Date('2025-01-01T00:00:00Z'),
      },
    };
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(activeAuction),
        save: jest.fn((_e, entity) => Promise.resolve(entity)),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    await service.cancelAuction('auction-1');

    expect(qr.manager.findOne).toHaveBeenCalledWith(
      Auction,
      expect.objectContaining({
        where: { id: 'auction-1' },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator'],
      }),
    );
    expect(qr.commitTransaction).toHaveBeenCalled();
    expect(auctionsGateway.server.to).toHaveBeenCalledWith('auction-auction-1');
    expect(auctionsGateway.server.emit).toHaveBeenCalledWith(
      'auctionEnded',
      expect.objectContaining({
        id: 'auction-1',
        status: AuctionStatus.CANCELLED,
        hasReservePrice: true,
        creator: {
          id: 'seller-1',
          name: 'Seller Name',
          avatarUrl: null,
          sellerRating: 4.8,
          totalRatingsCount: 12,
          isEmailVerified: true,
          createdAt: new Date('2025-01-01T00:00:00Z'),
        },
      }),
    );
    const emittedPayload = auctionsGateway.server.emit.mock.calls[0][1];
    expect(emittedPayload.reservePrice).toBeUndefined();
    expect(emittedPayload.creator.email).toBeUndefined();
    expect(emittedPayload.creator.phone).toBeUndefined();
  });

  it('should clear refreshToken, set Redis ban key, and disconnect sockets when suspending a non-admin user', async () => {
    usersRepo.findOneBy.mockResolvedValue({
      id: 'user-1',
      role: UserRole.USER,
      isActive: true,
      refreshToken: 'hashed-token',
    });

    const result = await service.toggleUserStatus('user-1');
    expect(result.isActive).toBe(false);
    expect(usersRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false, refreshToken: null }),
    );
    expect(redis.set).toHaveBeenCalledWith('user:banned:user-1', '1', 'EX', 86400);
    expect(notificationsGateway.server.in).toHaveBeenCalledWith('user-user-1');
    expect(notificationsGateway.server.disconnectSockets).toHaveBeenCalledWith(true);

    usersRepo.findOneBy.mockResolvedValueOnce({
      id: 'user-1',
      role: UserRole.USER,
      isActive: false,
      refreshToken: null,
    });
    const unban = await service.toggleUserStatus('user-1');
    expect(unban.isActive).toBe(true);
    expect(redis.del).toHaveBeenCalledWith('user:banned:user-1');
  });

  it('searches users by name or email with escaped LIKE wildcards and safe select', async () => {
    usersRepo.findAndCount.mockResolvedValue([[{ id: 'u-1', name: 'Alice_1' }], 1]);

    const res = await service.getAllUsers(2, 10, '  Alice_1%  ');

    expect(usersRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { name: expect.objectContaining({ value: '%Alice\\_1\\%%' }) },
          { email: expect.objectContaining({ value: '%Alice\\_1\\%%' }) },
        ],
        skip: 10,
        take: 10,
        select: expect.objectContaining({ id: true, email: true, name: true }),
      }),
    );
    expect(res).toEqual({
      data: [{ id: 'u-1', name: 'Alice_1' }],
      total: 1,
      page: 2,
      limit: 10,
      totalPages: 1,
    });
  });

  it('lists all users without a where filter when search is blank', async () => {
    usersRepo.findAndCount.mockResolvedValue([[], 0]);

    await service.getAllUsers(1, 20, '   ');

    const callArg = usersRepo.findAndCount.mock.calls[0][0];
    expect(callArg.where).toBeUndefined();
    expect(callArg.skip).toBe(0);
    expect(callArg.take).toBe(20);
  });
});
