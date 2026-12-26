import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AuctionsService } from './auctions.service';
import { Auction, AuctionStatus, AuctionType, PaymentStatus } from './auction.entity';
import { encodeCursor } from '../common/utils/cursor.util';
import { IdempotencyKey } from '../bids/idempotency-key.entity';
import { ProxyBid } from '../bids/proxy-bid.entity';
import { OutboxEvent } from '../outbox/outbox-event.entity';
import { OutboxEventType } from '../outbox/outbox-event.types';
import { OutboxRelayService } from '../outbox/outbox-relay.service';
import { User } from '../users/user.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { CloudinaryService } from '../uploads/cloudinary.service';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const makeAuction = (overrides: Partial<Auction> = {}): Auction =>
  ({
    id: 'auction-1',
    title: 'Test Auction',
    description: 'Description',
    images: [],
    startingPrice: 100,
    currentPrice: 100,
    minBidIncrement: 10,
    reservePrice: null,
    isReserveMet: false,
    status: AuctionStatus.ACTIVE,
    auctionType: AuctionType.TIMED,
    paymentStatus: PaymentStatus.NONE,
    startTime: new Date(),
    endTime: new Date(Date.now() + 3600000),
    creator: { id: 'seller-1', name: 'Seller' } as any,
    bids: [],
    watchlistItems: [],
    winnerId: null,
    viewCount: 0,
    watcherCount: 0,
    location: null,
    shippingInfo: null,
    videoUrl: null,
    condition: 'good' as any,
    category: null,
    categoryId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as any;

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('AuctionsService', () => {
  let service: AuctionsService;

  const repo = {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    findAndCount: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    increment: jest.fn(),
    createQueryBuilder: jest.fn(() => ({
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    })),
  };

  const queue = {
    add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    remove: jest.fn().mockResolvedValue(null),
  };

  const dataSource = {
    getRepository: jest.fn(() => ({
      count: jest.fn().mockResolvedValue(0),
      findOneBy: jest.fn().mockResolvedValue({ id: 'cat-1' }),
      increment: jest.fn().mockResolvedValue(undefined),
    })),
    createQueryRunner: jest.fn(() => ({
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn(),
        save: jest.fn(),
        create: jest.fn(),
      },
    })),
  };

  const notificationsService = {
    create: jest.fn().mockResolvedValue({}),
  };

  const notificationsGateway = {
    sendNotificationToUser: jest.fn(),
    server: { to: jest.fn().mockReturnThis(), emit: jest.fn() },
  };

  const redis = {
    set: jest.fn().mockResolvedValue('OK'),
  };

  const cloudinaryService = {
    deleteImageByUrl: jest.fn().mockResolvedValue(undefined),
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

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuctionsService,
        { provide: getRepositoryToken(Auction), useValue: repo },
        { provide: DataSource, useValue: dataSource },
        { provide: getQueueToken('auctions'), useValue: queue },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: NotificationsGateway, useValue: notificationsGateway },
        { provide: 'REDIS_CLIENT', useValue: redis },
        { provide: CloudinaryService, useValue: cloudinaryService },
        { provide: OutboxRelayService, useValue: outboxRelayService },
      ],
    }).compile();

    service = module.get<AuctionsService>(AuctionsService);
  });

  // ── create() ───────────────────────────────────────────────────────────────

  describe('create()', () => {
    it('should throw BadRequestException if endTime is in the past', async () => {
      await expect(
        service.create(
          {
            title: 'T',
            description: 'D',
            startingPrice: 10,
            endTime: new Date(Date.now() - 1000).toISOString(),
            auctionType: AuctionType.TIMED,
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if auction duration exceeds 365 days', async () => {
      await expect(
        service.create(
          {
            title: 'T',
            description: 'D',
            startingPrice: 10,
            endTime: new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString(),
            auctionType: AuctionType.TIMED,
          } as any,
          'user-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if startTime is in the past', async () => {
      await expect(
        service.create(
          {
            title: 'T',
            description: 'D',
            startingPrice: 10,
            startTime: new Date(Date.now() - 120_000).toISOString(),
            endTime: new Date(Date.now() + 3600_000).toISOString(),
            auctionType: AuctionType.TIMED,
          } as any,
          'user-1',
        ),
      ).rejects.toThrow('Start time cannot be in the past');
    });
  });

  // ── findOne() ─────────────────────────────────────────────────────────────

  describe('findOne()', () => {
    it('should throw NotFoundException if auction does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.findOne('bad-id')).rejects.toThrow(NotFoundException);
    });

    it('should increment viewCount on successful fetch', async () => {
      const auction = makeAuction();
      repo.findOne.mockResolvedValue(auction);
      repo.increment.mockResolvedValue(undefined);
      await service.findOne(auction.id, 'viewer-1', '127.0.0.1');
      expect(repo.increment).toHaveBeenCalledWith({ id: auction.id }, 'viewCount', 1);
    });

    it('should deduplicate repeated views for the same viewer via Redis', async () => {
      const auction = makeAuction();
      repo.findOne.mockResolvedValue(auction);
      redis.set.mockResolvedValueOnce(null);

      await service.findOne(auction.id, 'viewer-1', '127.0.0.1');
      expect(redis.set).toHaveBeenCalledWith(
        `auction:view:${auction.id}:user:viewer-1`,
        '1',
        'EX',
        1800,
        'NX',
      );
      expect(repo.increment).not.toHaveBeenCalled();
    });

    it('findOneInternal() should not mutate creator entity fields', async () => {
      const creatorObj = { id: 'seller-1', name: 'Seller', email: 'secret@example.com' };
      const auction = makeAuction({ creator: creatorObj as any });
      repo.findOne.mockResolvedValue(auction);

      const internal = await service.findOneInternal(auction.id);
      expect((internal.creator as any).email).toBe('secret@example.com');
    });
  });

  // ── markAsPaid() ──────────────────────────────────────────────────────────

  describe('markAsPaid()', () => {
    const setupMarkAsPaidQr = (auction: Auction | null) => {
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValue(auction),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      return qr;
    };

    it('should throw BadRequestException if auction is not sold', async () => {
      const qr = setupMarkAsPaidQr(makeAuction({ status: AuctionStatus.ACTIVE }));
      await expect(service.markAsPaid('auction-1', 'winner-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if caller is not the winner', async () => {
      const qr = setupMarkAsPaidQr(
        makeAuction({ status: AuctionStatus.SOLD, winnerId: 'actual-winner' }),
      );
      await expect(service.markAsPaid('auction-1', 'wrong-user')).rejects.toThrow(
        ForbiddenException,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('should throw BadRequestException if auction is already paid', async () => {
      const qr = setupMarkAsPaidQr(
        makeAuction({
          status: AuctionStatus.SOLD,
          winnerId: 'winner-1',
          paymentStatus: PaymentStatus.PAID,
        }),
      );
      await expect(service.markAsPaid('auction-1', 'winner-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('should lock row, mark auction as paid, and emit persisted notification', async () => {
      const auction = makeAuction({ status: AuctionStatus.SOLD, winnerId: 'winner-1' });
      const qr = setupMarkAsPaidQr(auction);
      const persistedNotif = { id: 'notif-1', type: 'payment_status', isRead: false };
      notificationsService.create.mockResolvedValueOnce(persistedNotif);

      const result = await service.markAsPaid('auction-1', 'winner-1');
      expect(qr.manager.findOne).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({
          lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        }),
      );
      expect(result.paymentStatus).toBe(PaymentStatus.PAID);
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
      expect(notificationsGateway.sendNotificationToUser).toHaveBeenCalledWith(
        'seller-1',
        persistedNotif,
      );
    });
  });

  // ── manualEndAuction() ────────────────────────────────────────────────────

  describe('manualEndAuction()', () => {
    it('should throw ForbiddenException if caller is not the creator', async () => {
      repo.findOne.mockResolvedValue(makeAuction({ auctionType: AuctionType.MANUAL }));
      await expect(service.manualEndAuction('auction-1', 'wrong-user')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should throw BadRequestException if auction is not manual type', async () => {
      repo.findOne.mockResolvedValue(makeAuction({ auctionType: AuctionType.TIMED }));
      await expect(service.manualEndAuction('auction-1', 'seller-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  // ── P0 business logic & privacy regression tests ──────────────────────────

  describe('placeBid() P0 guards', () => {
    it('should reject bids on expired timed auctions instead of reviving them', async () => {
      const expiredAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.TIMED,
        endTime: new Date(Date.now() - 5000),
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', isActive: true })
            .mockResolvedValueOnce(expiredAuction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(service.placeBid('auction-1', 'bidder-1', 150)).rejects.toThrow(
        BadRequestException,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('should reject bids from suspended users', async () => {
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce({ id: 'bidder-1', isActive: false }),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(service.placeBid('auction-1', 'bidder-1', 150)).rejects.toThrow(
        ForbiddenException,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('should not schedule an endAuction job for MANUAL auctions on bid', async () => {
      const manualAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        endTime: new Date(Date.now() + 5000),
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', isActive: true })
            .mockResolvedValueOnce(manualAuction)
            .mockResolvedValueOnce(null),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(manualAuction);

      await service.placeBid('auction-1', 'bidder-1', 100);
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });
  });

  describe('endAuction() P0 guards', () => {
    it('should not close a timed auction if endTime was extended into the future', async () => {
      const extendedAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.TIMED,
        endTime: new Date(Date.now() + 25000),
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(extendedAuction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const res = await service.endAuction('auction-1');
      expect(res).toBeNull();
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.commitTransaction).not.toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalled();
    });
  });

  describe('reservePrice & creator PII sanitization', () => {
    it('should hide reservePrice and creator email from non-creators in findOne()', async () => {
      const auction = makeAuction({
        reservePrice: 999,
        creator: {
          id: 'seller-1',
          name: 'Seller',
          email: 'secret@example.com',
          phone: '555-1234',
        } as any,
      });
      repo.findOne.mockResolvedValue(auction);
      repo.increment.mockResolvedValue(undefined);

      const result: any = await service.findOne('auction-1', 'other-user');
      expect(result.reservePrice).toBeUndefined();
      expect(result.hasReservePrice).toBe(true);
      expect(result.creator.email).toBeUndefined();
      expect(result.creator.phone).toBeUndefined();
    });

    it('should include reservePrice for the auction creator in findOne()', async () => {
      const auction = makeAuction({
        reservePrice: 999,
        creator: { id: 'seller-1', name: 'Seller', email: 'secret@example.com' } as any,
      });
      repo.findOne.mockResolvedValue(auction);

      const result: any = await service.findOne('auction-1', 'seller-1');
      expect(result.reservePrice).toBe(999);
      expect(result.hasReservePrice).toBe(true);
    });
  });

  // ── P1 validation & bait-and-switch guards ────────────────────────────────

  describe('P1 placeBid() & update() guards', () => {
    it('should reject bids with more than 2 decimal places or above max limit', async () => {
      await expect(service.placeBid('auction-1', 'bidder-1', 100.123)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.placeBid('auction-1', 'bidder-1', 100_000_000)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should block modifying listing title/description after bids exist', async () => {
      const auction = makeAuction({ title: 'Rolex Watch', description: 'Authentic watch' });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn().mockResolvedValueOnce(2),
          findOneBy: jest.fn(),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(
        service.update('auction-1', { title: 'Brick Instead' }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
    });

    it('should record BidPlaced outbox event inside transaction on valid bid', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'bidder-1',
              name: 'Bidder',
              avatarUrl: null,
              isActive: true,
            })
            .mockResolvedValueOnce(auction)
            .mockResolvedValueOnce(null),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(auction);

      await service.placeBid('auction-1', 'bidder-1', 100);
      expect(qr.manager.save).toHaveBeenCalledWith(
        OutboxEvent,
        expect.objectContaining({
          aggregateType: 'auction',
          aggregateId: 'auction-1',
          eventType: OutboxEventType.BID_PLACED,
          payload: expect.objectContaining({
            auctionId: 'auction-1',
            sellerId: 'seller-1',
            amount: 100,
          }),
        }),
      );
      expect(outboxRelayService.processPendingEvents).toHaveBeenCalled();
    });
  });

  describe('Integer-cents currency math', () => {
    it('should accept exact 0.10 + 0.20 = 0.30 minimum bid without IEEE-754 rounding errors', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        startingPrice: '0.10' as any,
        currentPrice: '0.10' as any,
        minBidIncrement: '0.20' as any,
      });
      const existingBid = {
        id: 'bid-0',
        amount: '0.10',
        bidder: { id: 'other-bidder' },
      };
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'bidder-1',
              name: 'Bidder',
              avatarUrl: null,
              isActive: true,
            })
            .mockResolvedValueOnce(auction)
            .mockResolvedValueOnce(existingBid),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(auction);

      const res: any = await service.placeBid('auction-1', 'bidder-1', 0.3);
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(res.currentPrice).toBe(0.3);
    });

    it('should cancel auction in endAuction() when highest bid is 1 cent below reservePrice', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        reservePrice: '100.00' as any,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce(auction)
            .mockResolvedValueOnce({
              id: 'bid-1',
              amount: '99.99',
              bidder: { id: 'bidder-1' },
            }),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const res = await service.endAuction('auction-1', { force: true });
      expect(res?.status).toBe(AuctionStatus.CANCELLED);
    });

    it('should set status to SOLD and paymentStatus to PENDING when highest bid wins', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        paymentStatus: PaymentStatus.NONE,
      });
      const winningBid = {
        id: 'bid-win-1',
        amount: '150.00',
        isWinningBid: false,
        bidder: { id: 'winner-1' },
      };
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction).mockResolvedValueOnce(winningBid),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          increment: jest.fn().mockResolvedValue(undefined),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const res = await service.endAuction('auction-1', { force: true });
      expect(res?.status).toBe(AuctionStatus.SOLD);
      expect(res?.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(res?.winnerId).toBe('winner-1');
      expect(winningBid.isWinningBid).toBe(true);
      expect(qr.manager.increment).toHaveBeenCalledWith(User, { id: 'seller-1' }, 'totalSales', 1);
      expect(qr.manager.increment).toHaveBeenCalledWith(
        User,
        { id: 'winner-1' },
        'totalPurchases',
        1,
      );
      expect(qr.manager.increment.mock.calls.map((c) => c[1].id)).toEqual(['seller-1', 'winner-1']);
      expect(qr.manager.save).toHaveBeenCalledWith(
        OutboxEvent,
        expect.objectContaining({
          aggregateType: 'auction',
          aggregateId: 'auction-1',
          eventType: OutboxEventType.AUCTION_ENDED,
          payload: expect.objectContaining({
            status: AuctionStatus.SOLD,
            winnerId: 'winner-1',
            winnerAmount: 150,
          }),
        }),
      );
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(outboxRelayService.processPendingEvents).toHaveBeenCalled();
    });

    it('should roll back endAuction() if updating seller/winner counters fails', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        paymentStatus: PaymentStatus.NONE,
        creator: { id: 'user-z', name: 'Seller' } as any,
      });
      const winningBid = {
        id: 'bid-win-2',
        amount: '200.00',
        isWinningBid: false,
        bidder: { id: 'user-a' },
      };
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction).mockResolvedValueOnce(winningBid),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          increment: jest.fn().mockRejectedValueOnce(new Error('DB write failure')),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(service.endAuction('auction-1', { force: true })).rejects.toThrow(
        'DB write failure',
      );
      // Sorted lock order: 'user-a' before 'user-z'
      expect(qr.manager.increment).toHaveBeenCalledWith(
        User,
        { id: 'user-a' },
        'totalPurchases',
        1,
      );
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.commitTransaction).not.toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
    });
  });

  describe('findAll() sorting & filters', () => {
    it('should order most_bids by auction.bidsCount instead of correlated subquery', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.findAll({ sort: 'most_bids' });
      expect(qb.orderBy).toHaveBeenCalledWith('auction.bidsCount', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('auction.createdAt', 'DESC');
    });

    it('should not override explicit status filter when sort=ending_soon', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.findAll({ status: AuctionStatus.PENDING, sort: 'ending_soon' });
      expect(qb.andWhere).toHaveBeenCalledTimes(1);
      expect(qb.andWhere).toHaveBeenCalledWith('auction.status = :status', {
        status: AuctionStatus.PENDING,
      });
      expect(qb.orderBy).toHaveBeenCalledWith('auction.auctionType', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('auction.endTime', 'ASC');
    });

    it('should apply minPrice filter when minPrice is 0', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.findAll({ minPrice: 0, maxPrice: 500 });
      expect(qb.andWhere).toHaveBeenCalledWith('auction.currentPrice >= :minPrice', {
        minPrice: 0,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('auction.currentPrice <= :maxPrice', {
        maxPrice: 500,
      });
    });

    it('should escape %, _, and \\ wildcards in ILIKE search and seller filters', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      await service.findAll({ search: ' 50%_watch\\ ', seller: 'Bob_100%' });
      expect(qb.andWhere).toHaveBeenCalledWith('creator.name ILIKE :seller', {
        seller: '%Bob\\_100\\%%',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('auction."searchVector" @@ websearch_to_tsquery'),
        expect.objectContaining({
          tsSearch: '50%_watch\\',
          rawSearch: '50%_watch\\',
          likeSearch: '%50\\%\\_watch\\\\%',
        }),
      );
      expect(qb.orderBy).toHaveBeenCalledWith(
        expect.stringContaining('ts_rank_cd(auction."searchVector"'),
        'DESC',
      );
    });

    it('supports keyset cursor pagination on findAll() without OFFSET', async () => {
      const id1 = '11111111-1111-4111-8111-111111111111';
      const id2 = '22222222-2222-4222-8222-222222222222';
      const id3 = '33333333-3333-4333-8333-333333333333';
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
        getMany: jest
          .fn()
          .mockResolvedValue([
            makeAuction({ id: id2, currentPrice: 200 }),
            makeAuction({ id: id3, currentPrice: 300 }),
          ]),
      };
      repo.createQueryBuilder.mockReturnValueOnce(qb);

      const cursor = encodeCursor({ v: 100, id: id1 });
      const res: any = await service.findAll({ sort: 'price_asc', limit: 1, cursor });

      expect(qb.skip).not.toHaveBeenCalled();
      expect(qb.take).toHaveBeenCalledWith(2);
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(auction.currentPrice > :cursorVal OR (auction.currentPrice = :cursorVal AND auction.id > :cursorId))',
        { cursorVal: 100, cursorId: id1 },
      );
      expect(res.hasMore).toBe(true);
      expect(res.data).toHaveLength(1);
      expect(res.nextCursor).toBeTruthy();
    });
  });

  describe('activateAuction()', () => {
    it('should lock row and activate PENDING auction whose startTime has passed', async () => {
      const pendingAuction = makeAuction({
        status: AuctionStatus.PENDING,
        startTime: new Date(Date.now() - 1000),
        endTime: new Date(Date.now() + 60_000),
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(pendingAuction),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const activated = await service.activateAuction('auction-1');
      expect(activated).toBe(true);
      expect(qr.manager.findOne).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({ lock: { mode: 'pessimistic_write', tables: ['auctions'] } }),
      );
      expect(pendingAuction.status).toBe(AuctionStatus.ACTIVE);
      expect(qr.commitTransaction).toHaveBeenCalled();
    });

    it('should not activate a PENDING auction whose startTime is still in the future', async () => {
      const futureAuction = makeAuction({
        status: AuctionStatus.PENDING,
        startTime: new Date(Date.now() + 30_000),
        endTime: new Date(Date.now() + 90_000),
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(futureAuction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const activated = await service.activateAuction('auction-1');
      expect(activated).toBe(false);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalledWith(
        'activateAuction',
        { auctionId: futureAuction.id },
        expect.objectContaining({ jobId: `activate-auction-${futureAuction.id}` }),
      );
    });
  });

  describe('image cleanup on update() and remove()', () => {
    it('deletes only removed images when update() replaces images array', async () => {
      const auction = makeAuction({
        images: ['https://example.com/keep.jpg', 'https://example.com/remove.jpg'],
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn().mockResolvedValueOnce(0),
          findOneBy: jest.fn(),
          save: jest.fn().mockResolvedValueOnce({
            ...auction,
            images: ['https://example.com/keep.jpg', 'https://example.com/new.jpg'],
          }),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await service.update(
        'auction-1',
        { images: ['https://example.com/keep.jpg', 'https://example.com/new.jpg'] },
        'seller-1',
      );

      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledTimes(1);
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledWith(
        'https://example.com/remove.jpg',
      );
    });

    it('deletes all auction images after remove() commits', async () => {
      const auction = makeAuction({
        images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn().mockResolvedValueOnce(0),
          remove: jest.fn().mockResolvedValueOnce(auction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await service.remove('auction-1', 'seller-1', 'user');

      expect(qr.manager.findOne).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({
          where: { id: 'auction-1' },
          lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        }),
      );
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledTimes(2);
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledWith('https://example.com/a.jpg');
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledWith('https://example.com/b.jpg');
    });

    it('rolls back remove() and skips job/image cleanup when bids exist for non-admin', async () => {
      const auction = makeAuction({
        images: ['https://example.com/a.jpg'],
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn().mockResolvedValueOnce(1),
          remove: jest.fn(),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(service.remove('auction-1', 'seller-1', 'user')).rejects.toThrow(
        BadRequestException,
      );

      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.commitTransaction).not.toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
      expect(qr.manager.remove).not.toHaveBeenCalled();
      expect(queue.remove).not.toHaveBeenCalled();
      expect(cloudinaryService.deleteImageByUrl).not.toHaveBeenCalled();
    });

    it('allows admin to remove() an auction even if it has bids or is sold', async () => {
      const auction = makeAuction({
        status: AuctionStatus.SOLD,
        images: ['https://example.com/a.jpg'],
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn(),
          remove: jest.fn().mockResolvedValueOnce(auction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await service.remove('auction-1', 'admin-1', 'admin');

      expect(qr.manager.count).not.toHaveBeenCalled();
      expect(qr.manager.remove).toHaveBeenCalledWith(Auction, auction);
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(queue.remove).toHaveBeenCalledTimes(3);
      expect(cloudinaryService.deleteImageByUrl).toHaveBeenCalledWith('https://example.com/a.jpg');
    });
  });

  describe('reconcileAuctions()', () => {
    it('activates overdue PENDING auctions and closes overdue TIMED auctions', async () => {
      const overduePending = makeAuction({ id: 'p-1', status: AuctionStatus.PENDING });
      const overdueActive = makeAuction({ id: 'a-1', status: AuctionStatus.ACTIVE });
      repo.find.mockResolvedValueOnce([overduePending]).mockResolvedValueOnce([overdueActive]);

      const activateSpy = jest.spyOn(service, 'activateAuction').mockResolvedValueOnce(true);
      const findPublicSpy = jest
        .spyOn(service, 'findOnePublic')
        .mockResolvedValueOnce({ ...overduePending, status: AuctionStatus.ACTIVE } as any);
      const endSpy = jest
        .spyOn(service, 'endAuction')
        .mockResolvedValueOnce({ ...overdueActive, status: AuctionStatus.CANCELLED } as any);

      const result = await service.reconcileAuctions();

      expect(activateSpy).toHaveBeenCalledWith('p-1');
      expect(findPublicSpy).toHaveBeenCalledWith('p-1');
      expect(endSpy).toHaveBeenCalledWith('a-1');
      expect(result.activated).toHaveLength(1);
      expect(result.ended).toHaveLength(1);
    });
  });

  describe('update() category sync, row locking, and post-bid endTime guards', () => {
    const setupUpdateQr = (
      auction: Auction | null,
      options: { bidsCount?: number; category?: any } = {},
    ) => {
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest.fn().mockResolvedValueOnce(auction),
          count: jest.fn().mockResolvedValueOnce(options.bidsCount ?? 0),
          findOneBy: jest.fn().mockResolvedValueOnce(options.category ?? null),
          save: jest.fn().mockImplementation(async (_e, entity) => entity),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      return qr;
    };

    it('acquires pessimistic_write lock on auctions row and commits on valid update', async () => {
      const auction = makeAuction();
      const qr = setupUpdateQr(auction);

      const result = await service.update('auction-1', { title: 'Updated Title' }, 'seller-1');

      expect(qr.manager.findOne).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({
          where: { id: 'auction-1' },
          lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        }),
      );
      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(qr.rollbackTransaction).not.toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
      expect(result.title).toBe('Updated Title');
    });

    it('rolls back transaction and skips image/queue side effects when update is rejected', async () => {
      const auction = makeAuction({
        creator: { id: 'seller-1', name: 'Seller' } as any,
        images: ['https://example.com/keep.jpg', 'https://example.com/remove.jpg'],
      });
      const qr = setupUpdateQr(auction, { bidsCount: 1 });

      await expect(
        service.update('auction-1', { images: ['https://example.com/keep.jpg'] }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);

      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.commitTransaction).not.toHaveBeenCalled();
      expect(qr.release).toHaveBeenCalled();
      expect(cloudinaryService.deleteImageByUrl).not.toHaveBeenCalled();
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('commits transaction before calling endAuction when endTime is moved into the past', async () => {
      const startTime = new Date(Date.now() - 3600_000);
      const pastEnd = new Date(Date.now() - 5000);
      const auction = makeAuction({
        startTime,
        endTime: new Date(Date.now() + 3600_000),
      });
      const qr = setupUpdateQr(auction, { bidsCount: 0 });
      const callOrder: string[] = [];
      qr.commitTransaction.mockImplementation(() => {
        callOrder.push('commit');
      });
      const endSpy = jest.spyOn(service, 'endAuction').mockImplementation(async () => {
        callOrder.push('endAuction');
        return { ...auction, status: AuctionStatus.CANCELLED } as any;
      });

      const result = await service.update(
        'auction-1',
        { endTime: pastEnd.toISOString() },
        'seller-1',
      );

      expect(endSpy).toHaveBeenCalledWith('auction-1', { force: true });
      expect(callOrder).toEqual(['commit', 'endAuction']);
      expect(result.status).toBe(AuctionStatus.CANCELLED);
    });

    it('syncs both category relation and categoryId when categoryId is updated', async () => {
      const auction = makeAuction({
        category: { id: 'cat-old', name: 'Old' } as any,
        categoryId: 'cat-old',
      });
      const newCategory = { id: 'cat-new', name: 'Watches' };
      const qr = setupUpdateQr(auction, { bidsCount: 0, category: newCategory });

      const result = await service.update('auction-1', { categoryId: 'cat-new' }, 'seller-1');

      expect(qr.manager.save).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({
          category: newCategory,
          categoryId: 'cat-new',
        }),
      );
      expect(result.categoryId).toBe('cat-new');
    });

    it('clears category, location, shippingInfo, and videoUrl when set to null on bidless auction', async () => {
      const auction = makeAuction({
        category: { id: 'cat-old', name: 'Old' } as any,
        categoryId: 'cat-old',
        location: 'NYC',
        shippingInfo: 'FedEx',
        videoUrl: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
      });
      const qr = setupUpdateQr(auction, { bidsCount: 0 });

      const result = await service.update(
        'auction-1',
        { categoryId: null, location: null, shippingInfo: null, videoUrl: null },
        'seller-1',
      );

      expect(qr.manager.save).toHaveBeenCalledWith(
        Auction,
        expect.objectContaining({
          category: null,
          categoryId: null,
          location: null,
          shippingInfo: null,
          videoUrl: null,
        }),
      );
      expect(result.categoryId).toBeNull();
      expect(result.location).toBeNull();
      expect(result.shippingInfo).toBeNull();
      expect(result.videoUrl).toBeNull();
    });

    it('rejects shortening endTime on a timed auction once bids exist', async () => {
      const futureEnd = new Date(Date.now() + 3600_000);
      const shorterFutureEnd = new Date(Date.now() + 60_000);
      const auction = makeAuction({
        auctionType: AuctionType.TIMED,
        endTime: futureEnd,
      });
      const qr = setupUpdateQr(auction, { bidsCount: 1 });

      await expect(
        service.update('auction-1', { endTime: shorterFutureEnd.toISOString() }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('rejects modifying endTime on a manual auction once bids exist', async () => {
      const auction = makeAuction({
        auctionType: AuctionType.MANUAL,
        endTime: new Date(Date.now() + 3600_000),
      });
      const extendedEnd = new Date(Date.now() + 7200_000);
      const qr = setupUpdateQr(auction, { bidsCount: 1 });

      await expect(
        service.update('auction-1', { endTime: extendedEnd.toISOString() }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('allows extending endTime on a timed auction when bids exist and reschedules job', async () => {
      const prevEnd = new Date(Date.now() + 3600_000);
      const extendedEnd = new Date(Date.now() + 7200_000);
      const auction = makeAuction({
        auctionType: AuctionType.TIMED,
        endTime: prevEnd,
      });
      const qr = setupUpdateQr(auction, { bidsCount: 2 });

      await service.update('auction-1', { endTime: extendedEnd.toISOString() }, 'seller-1');

      expect(qr.commitTransaction).toHaveBeenCalled();
      expect(queue.remove).toHaveBeenCalledWith(`auction-auction-1-${prevEnd.getTime()}`);
      expect(queue.add).toHaveBeenCalledWith(
        'endAuction',
        { auctionId: 'auction-1' },
        expect.objectContaining({
          jobId: `auction-auction-1-${extendedEnd.getTime()}`,
        }),
      );
    });
  });

  describe('placeBidWithMeta() idempotency', () => {
    it('rejects blank or invalid idempotency keys before opening a transaction', async () => {
      await expect(
        service.placeBidWithMeta('auction-1', 'bidder-1', 100, { idempotencyKey: '   ' }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.placeBidWithMeta('auction-1', 'bidder-1', 100, {
          idempotencyKey: 'bad key with spaces',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
    });

    it('stores the idempotency record inside the transaction on the first bid', async () => {
      const manualAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(manualAuction)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null),
          delete: jest.fn().mockResolvedValue({ affected: 0 }),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(manualAuction);

      const res = await service.placeBidWithMeta('auction-1', 'bidder-1', 100, {
        idempotencyKey: 'bid-key-001',
      });

      expect(res.replayed).toBe(false);
      expect(qr.manager.save).toHaveBeenCalledWith(
        IdempotencyKey,
        expect.objectContaining({
          userId: 'bidder-1',
          scope: 'place_bid',
          key: 'bid-key-001',
          auctionId: 'auction-1',
        }),
      );
      expect(qr.commitTransaction).toHaveBeenCalled();
    });

    it('replays cached response without creating a second bid or sending notifications', async () => {
      const manualAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
      });
      const cachedPayload = { id: 'auction-1', currentPrice: 100, bidsCount: 1 };
      const hash = (service as any).hashPlaceBidRequest('auction-1', 10000);
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(manualAuction)
            .mockResolvedValueOnce({
              requestHash: hash,
              responsePayload: cachedPayload,
            }),
          delete: jest.fn().mockResolvedValue({ affected: 0 }),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const res = await service.placeBidWithMeta('auction-1', 'bidder-1', 100, {
        idempotencyKey: 'bid-key-001',
      });

      expect(res).toEqual({ auction: cachedPayload, replayed: true });
      expect(qr.rollbackTransaction).toHaveBeenCalled();
      expect(qr.manager.save).not.toHaveBeenCalled();
      expect(outboxRelayService.processPendingEvents).not.toHaveBeenCalled();
      expect(notificationsService.create).not.toHaveBeenCalled();
    });

    it('throws ConflictException when reusing an idempotency key with a different bid amount', async () => {
      const manualAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(manualAuction)
            .mockResolvedValueOnce({
              requestHash: 'different-request-hash',
              responsePayload: { id: 'auction-1' },
            }),
          delete: jest.fn().mockResolvedValue({ affected: 0 }),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(
        service.placeBidWithMeta('auction-1', 'bidder-1', 150, { idempotencyKey: 'bid-key-001' }),
      ).rejects.toThrow(ConflictException);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('recovers from 23505 unique race by returning the committed idempotent response', async () => {
      const manualAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
      });
      const cachedPayload = { id: 'auction-1', currentPrice: 100, bidsCount: 1 };
      const hash = (service as any).hashPlaceBidRequest('auction-1', 10000);
      const uniqueErr = Object.assign(new Error('duplicate key'), { code: '23505' });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(manualAuction)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null),
          delete: jest.fn().mockResolvedValue({ affected: 0 }),
          save: jest.fn((entityClass, entity) =>
            entityClass === IdempotencyKey ? Promise.reject(uniqueErr) : Promise.resolve(entity),
          ),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      dataSource.getRepository.mockReturnValueOnce({
        count: jest.fn(),
        findOneBy: jest.fn(),
        increment: jest.fn(),
        findOne: jest.fn().mockResolvedValueOnce({
          requestHash: hash,
          responsePayload: cachedPayload,
        }),
      } as any);

      const res = await service.placeBidWithMeta('auction-1', 'bidder-1', 100, {
        idempotencyKey: 'bid-key-race',
      });

      expect(res).toEqual({ auction: cachedPayload, replayed: true });
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });

    it('cleanupExpiredIdempotencyKeys() deletes expired rows and returns affected count', async () => {
      const deleteMock = jest.fn().mockResolvedValueOnce({ affected: 7 });
      dataSource.getRepository.mockReturnValueOnce({
        delete: deleteMock,
      } as any);

      const deleted = await service.cleanupExpiredIdempotencyKeys();
      expect(deleted).toBe(7);
      expect(deleteMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('anti-snipe cap & proxy auto-bidding', () => {
    it('extends endTime and increments antiSnipeExtensionCount when below cap', async () => {
      const soonEnd = new Date(Date.now() + 10_000);
      const timedAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.TIMED,
        endTime: soonEnd,
        antiSnipeExtensionCount: 2,
        maxAntiSnipeExtensions: 5,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(timedAuction)
            .mockResolvedValueOnce(null),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(timedAuction);

      await service.placeBid('auction-1', 'bidder-1', 100);
      expect(timedAuction.antiSnipeExtensionCount).toBe(3);
      expect(timedAuction.endTime.getTime()).toBeGreaterThan(soonEnd.getTime());
    });

    it('stops extending endTime once maxAntiSnipeExtensions is reached', async () => {
      const soonEnd = new Date(Date.now() + 10_000);
      const cappedAuction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.TIMED,
        endTime: soonEnd,
        antiSnipeExtensionCount: 3,
        maxAntiSnipeExtensions: 3,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'bidder-1', name: 'Bidder', isActive: true })
            .mockResolvedValueOnce(cappedAuction)
            .mockResolvedValueOnce(null),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(cappedAuction);

      await service.placeBid('auction-1', 'bidder-1', 100);
      expect(cappedAuction.antiSnipeExtensionCount).toBe(3);
      expect(cappedAuction.endTime.getTime()).toBe(soonEnd.getTime());
    });

    it('auto-counters a manual bid when the current leader has a higher active proxy bid', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        startingPrice: 100,
        currentPrice: 100,
        minBidIncrement: 10,
        bidsCount: 1,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'challenger', name: 'Bob', isActive: true })
            .mockResolvedValueOnce(auction)
            .mockResolvedValueOnce({
              id: 'bid-1',
              amount: 100,
              bidder: { id: 'leader', name: 'Alice', avatarUrl: null },
            })
            .mockResolvedValueOnce({
              id: 'proxy-1',
              auctionId: 'auction-1',
              bidderId: 'leader',
              maxAmount: 200,
              isActive: true,
            }),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(auction);

      const res: any = await service.placeBid('auction-1', 'challenger', 130);
      expect(res.currentPrice).toBe(140);
      expect(res.bidsCount).toBe(3);
      expect(res.latestBid.bidder.id).toBe('leader');
      expect(res.maxAmount).toBeUndefined();
      expect(qr.manager.save).toHaveBeenCalledWith(
        OutboxEvent,
        expect.objectContaining({
          eventType: OutboxEventType.BID_PLACED,
          payload: expect.objectContaining({
            outbidUserId: 'challenger',
            amount: 140,
          }),
        }),
      );
    });

    it('placeProxyBid defends an existing higher proxy bid and never leaks maxAmount on auction', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        startingPrice: 100,
        currentPrice: 100,
        minBidIncrement: 10,
        bidsCount: 1,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'challenger', name: 'Bob', isActive: true })
            .mockResolvedValueOnce(auction)
            .mockResolvedValueOnce({
              id: 'bid-1',
              amount: 100,
              bidder: { id: 'leader', name: 'Alice', avatarUrl: null },
            })
            .mockResolvedValueOnce(null) // no existing own proxy
            .mockResolvedValueOnce({
              id: 'proxy-leader',
              auctionId: 'auction-1',
              bidderId: 'leader',
              maxAmount: 250,
              isActive: true,
            }),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);
      repo.findOne.mockResolvedValue(auction);

      const res = await service.placeProxyBid('auction-1', 'challenger', 180);
      expect(res.bidPlaced).toBe(true);
      expect(res.auction.currentPrice).toBe(190);
      expect((res.auction as any).maxAmount).toBeUndefined();
      expect(res.myProxyBid).toEqual(
        expect.objectContaining({
          auctionId: 'auction-1',
          maxAmount: 180,
          isActive: true,
          isLeading: false,
        }),
      );
      expect(qr.manager.save).toHaveBeenCalledWith(
        ProxyBid,
        expect.objectContaining({ bidderId: 'challenger', maxAmount: 180 }),
      );
    });

    it('create() rejects buyNowPrice below startingPrice or reservePrice', async () => {
      const endTime = new Date(Date.now() + 3600_000).toISOString();
      await expect(
        service.create(
          {
            title: 'Watch',
            description: 'Vintage watch description',
            startingPrice: 200,
            buyNowPrice: 150,
            endTime,
          } as any,
          'seller-1',
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create(
          {
            title: 'Watch',
            description: 'Vintage watch description',
            startingPrice: 100,
            reservePrice: 300,
            buyNowPrice: 250,
            endTime,
          } as any,
          'seller-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('buyNow() closes auction atomically, deactivates proxies, updates sorted stats, and emits AuctionEnded outbox event', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.TIMED,
        startingPrice: 100,
        currentPrice: 150,
        buyNowPrice: 500,
        bidsCount: 2,
        creator: { id: 'seller-z', name: 'Seller' } as any,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'buyer-a', name: 'Buyer', isActive: true })
            .mockResolvedValueOnce(auction),
          update: jest.fn().mockResolvedValueOnce({ affected: 1 }),
          increment: jest.fn().mockResolvedValue(undefined),
          save: jest.fn((_e, x) => Promise.resolve(x)),
          create: jest.fn((_e, x) => x),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      const res: any = await service.buyNow('auction-1', 'buyer-a');
      expect(res.status).toBe(AuctionStatus.SOLD);
      expect(res.currentPrice).toBe(500);
      expect(res.winnerId).toBe('buyer-a');
      expect(res.isReserveMet).toBe(true);
      expect(qr.manager.update).toHaveBeenCalledWith(
        ProxyBid,
        { auctionId: 'auction-1', isActive: true },
        { isActive: false },
      );
      expect(qr.manager.increment.mock.calls.map((c) => c[1].id)).toEqual(['buyer-a', 'seller-z']);
      expect(qr.manager.save).toHaveBeenCalledWith(
        OutboxEvent,
        expect.objectContaining({
          eventType: OutboxEventType.AUCTION_ENDED,
          payload: expect.objectContaining({
            status: AuctionStatus.SOLD,
            winnerId: 'buyer-a',
            winnerAmount: 500,
          }),
        }),
      );
      expect(qr.commitTransaction).toHaveBeenCalled();
    });

    it('buyNow() rejects purchase once currentPrice has reached buyNowPrice', async () => {
      const auction = makeAuction({
        status: AuctionStatus.ACTIVE,
        auctionType: AuctionType.MANUAL,
        startingPrice: 100,
        currentPrice: 500,
        buyNowPrice: 500,
      });
      const qr = {
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        rollbackTransaction: jest.fn(),
        release: jest.fn(),
        manager: {
          findOne: jest
            .fn()
            .mockResolvedValueOnce({ id: 'buyer-a', name: 'Buyer', isActive: true })
            .mockResolvedValueOnce(auction),
          save: jest.fn(),
          create: jest.fn(),
        },
      };
      dataSource.createQueryRunner.mockReturnValueOnce(qr);

      await expect(service.buyNow('auction-1', 'buyer-a')).rejects.toThrow(BadRequestException);
      expect(qr.rollbackTransaction).toHaveBeenCalled();
    });
  });
});
