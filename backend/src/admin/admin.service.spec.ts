import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { User, UserRole } from '../users/user.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { AuditLog } from './audit-log.entity';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { OutboxEventType } from '../outbox/outbox-event.types';
import { OutboxRelayService } from '../outbox/outbox-relay.service';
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

  const dataSource: { createQueryRunner: jest.Mock; getRepository?: jest.Mock } = {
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

  const notificationsService: { create: jest.Mock } = {
    create: jest.fn((userId, type, message, relatedAuctionId) =>
      Promise.resolve({ id: `notif-${userId}`, userId, type, message, relatedAuctionId }),
    ),
  };

  const outboxRelayService = {
    processPendingEvents: jest.fn().mockResolvedValue({
      claimed: 0,
      processed: 0,
      retried: 0,
      deadLettered: 0,
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    dataSource.getRepository = undefined;
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: DataSource, useValue: dataSource },
        { provide: getQueueToken('auctions'), useValue: queue },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: NotificationsGateway, useValue: notificationsGateway },
        { provide: AuctionsGateway, useValue: auctionsGateway },
        { provide: 'REDIS_CLIENT', useValue: redis },
        { provide: OutboxRelayService, useValue: outboxRelayService },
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
        create: jest.fn((_e, entity) => entity),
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

  it('should clear refreshToken, record audit log, set Redis ban key, and disconnect sockets when suspending a non-admin user', async () => {
    const activeUser = {
      id: 'user-1',
      role: UserRole.USER,
      isActive: true,
      refreshToken: 'hashed-token',
    };
    const banQr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValueOnce(activeUser),
        update: jest.fn().mockResolvedValueOnce({ affected: 1 }),
        create: jest.fn((_e, entity) => entity),
        save: jest.fn((_e, entity) => Promise.resolve(entity)),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(banQr);

    const result = await service.toggleUserStatus('user-1', {
      actorId: 'admin-1',
      reason: 'Fraud suspicion',
      ipAddress: '127.0.0.1',
    });
    expect(result.isActive).toBe(false);
    expect(banQr.manager.save).toHaveBeenCalledWith(
      User,
      expect.objectContaining({ isActive: false, refreshToken: null }),
    );
    expect(banQr.manager.save).toHaveBeenCalledWith(
      AuditLog,
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'user.status_toggled',
        targetType: 'user',
        targetId: 'user-1',
        beforeState: { isActive: true },
        afterState: { isActive: false },
        reason: 'Fraud suspicion',
        ipAddress: '127.0.0.1',
      }),
    );
    expect(banQr.commitTransaction).toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith('user:banned:user-1', '1', 'EX', 86400);
    expect(notificationsGateway.server.in).toHaveBeenCalledWith('user-user-1');
    expect(notificationsGateway.server.disconnectSockets).toHaveBeenCalledWith(true);

    const bannedUser = {
      id: 'user-1',
      role: UserRole.USER,
      isActive: false,
      refreshToken: null,
    };
    const unbanQr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValueOnce(bannedUser),
        update: jest.fn(),
        create: jest.fn((_e, entity) => entity),
        save: jest.fn((_e, entity) => Promise.resolve(entity)),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(unbanQr);

    const unban = await service.toggleUserStatus('user-1', { actorId: 'admin-1' });
    expect(unban.isActive).toBe(true);
    expect(redis.del).toHaveBeenCalledWith('user:banned:user-1');
  });

  it('returns paginated and filtered audit logs', async () => {
    const findAndCount = jest.fn().mockResolvedValueOnce([[{ id: 'log-1' }], 1]);
    dataSource.getRepository = jest.fn((entity) =>
      entity === AuditLog ? { findAndCount } : undefined,
    );

    const res = await service.getAuditLogs({
      page: 2,
      limit: 10,
      action: 'auction.cancelled',
      targetType: 'auction',
    });

    expect(findAndCount).toHaveBeenCalledWith({
      where: { action: 'auction.cancelled', targetType: 'auction' },
      order: { createdAt: 'DESC' },
      skip: 10,
      take: 10,
    });
    expect(res).toEqual({
      data: [{ id: 'log-1' }],
      total: 1,
      page: 2,
      limit: 10,
      totalPages: 1,
    });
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

  it('records AuctionCancelled outbox event with distinct active bidders inside the transaction', async () => {
    const endTime = new Date(Date.now() + 60_000);
    const activeAuction = {
      id: 'auction-2',
      title: 'Vintage Camera',
      status: AuctionStatus.ACTIVE,
      endTime,
      creator: { id: 'seller-1', name: 'Seller' },
    };
    const qb = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ bidderId: 'bidder-1' }, { bidderId: 'bidder-2' }]),
    };
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue(activeAuction),
        createQueryBuilder: jest.fn().mockReturnValue(qb),
        create: jest.fn((_e, entity) => entity),
        save: jest.fn((_e, entity) => Promise.resolve(entity)),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    await service.cancelAuction('auction-2', {
      actorId: 'admin-1',
      reason: 'Counterfeit item',
      ipAddress: '10.0.0.1',
    });

    expect(qr.manager.createQueryBuilder).toHaveBeenCalledWith(Bid, 'bid');
    expect(qb.select).toHaveBeenCalledWith('DISTINCT bid.bidderId', 'bidderId');
    expect(qb.where).toHaveBeenCalledWith('bid.auctionId = :auctionId', {
      auctionId: 'auction-2',
    });
    expect(qb.andWhere).toHaveBeenCalledWith('bid.bidderId != :creatorId', {
      creatorId: 'seller-1',
    });
    expect(qr.manager.save).toHaveBeenCalledWith(
      OutboxEvent,
      expect.objectContaining({
        aggregateType: 'auction',
        aggregateId: 'auction-2',
        eventType: OutboxEventType.AUCTION_CANCELLED,
        payload: {
          auctionId: 'auction-2',
          auctionTitle: 'Vintage Camera',
          sellerId: 'seller-1',
          prevEndTimeMs: endTime.getTime(),
          bidderIds: ['bidder-1', 'bidder-2'],
          cancelledBy: 'admin',
        },
      }),
    );
    expect(qr.manager.save).toHaveBeenCalledWith(
      AuditLog,
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'auction.cancelled',
        targetType: 'auction',
        targetId: 'auction-2',
        beforeState: { status: AuctionStatus.ACTIVE },
        afterState: { status: AuctionStatus.CANCELLED },
        reason: 'Counterfeit item',
        ipAddress: '10.0.0.1',
      }),
    );
    expect(qr.commitTransaction).toHaveBeenCalled();
    expect(outboxRelayService.processPendingEvents).toHaveBeenCalled();
  });
});
