import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource } from 'typeorm';
import { AuctionStatus } from '../auctions/auction.entity';
import { NotificationType } from '../notifications/notification.entity';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { OutboxEventStatus } from './outbox-event.entity';
import { OutboxEventType } from './outbox-event.types';
import { OutboxRelayService } from './outbox-relay.service';

describe('OutboxRelayService', () => {
  let service: OutboxRelayService;

  const dataSource = {
    query: jest.fn(),
  };

  const auctionsQueue = {
    add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    remove: jest.fn().mockResolvedValue(null),
  };

  const notificationsService: { create: jest.Mock } = {
    create: jest.fn((userId, type, message, relatedAuctionId) =>
      Promise.resolve({ id: `notif-${userId}-${type}`, userId, type, message, relatedAuctionId }),
    ),
  };

  const notificationsGateway = {
    sendNotificationToUser: jest.fn(),
  };

  const redis = {
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OutboxRelayService,
        { provide: DataSource, useValue: dataSource },
        { provide: getQueueToken('auctions'), useValue: auctionsQueue },
        { provide: NotificationsService, useValue: notificationsService },
        { provide: NotificationsGateway, useValue: notificationsGateway },
        { provide: 'REDIS_CLIENT', useValue: redis },
      ],
    }).compile();

    service = module.get<OutboxRelayService>(OutboxRelayService);
  });

  it('claims pending rows with FOR UPDATE SKIP LOCKED', async () => {
    dataSource.query.mockResolvedValueOnce([{ id: 'evt-1' }]);

    const claimed = await service.claimPendingEvents(25);

    expect(claimed).toEqual([{ id: 'evt-1' }]);
    const [sql, params] = dataSource.query.mock.calls[0];
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(params).toEqual([OutboxEventStatus.PENDING, 25, OutboxEventStatus.PROCESSING]);
  });

  it('unwraps TypeORM PostgresDriver [rows, rowCount] tuples for UPDATE ... RETURNING', async () => {
    dataSource.query.mockResolvedValueOnce([[{ id: 'evt-pg-1' }], 1]);
    expect(await service.claimPendingEvents(10)).toEqual([{ id: 'evt-pg-1' }]);

    dataSource.query.mockResolvedValueOnce([[], 0]);
    expect(await service.claimPendingEvents(10)).toEqual([]);

    dataSource.query.mockResolvedValueOnce([[{ id: 'stale-1' }, { id: 'stale-2' }], 2]);
    expect(await service.requeueStaleProcessingEvents()).toBe(2);

    dataSource.query.mockResolvedValueOnce([[], 0]);
    expect(await service.requeueStaleProcessingEvents()).toBe(0);
  });

  it('processes zero rows cleanly when Postgres returns [[], 0] without triggering markFailed', async () => {
    dataSource.query
      .mockResolvedValueOnce([[], 0]) // requeueStaleProcessingEvents
      .mockResolvedValueOnce([[], 0]); // claimPendingEvents

    const summary = await service.processPendingEvents(50);

    expect(summary).toEqual({ claimed: 0, processed: 0, retried: 0, deadLettered: 0 });
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(notificationsService.create).not.toHaveBeenCalled();
  });

  it('dispatches BidPlaced events (job reschedule + outbid + seller notifications) and marks processed', async () => {
    const extendedEnd = Date.now() + 30_000;
    const prevEnd = Date.now() + 5_000;
    dataSource.query
      .mockResolvedValueOnce([]) // requeueStaleProcessingEvents
      .mockResolvedValueOnce([
        {
          id: 'evt-bid-1',
          eventType: OutboxEventType.BID_PLACED,
          attempts: 1,
          maxAttempts: 5,
          payload: {
            auctionId: 'a-1',
            auctionTitle: 'Vintage Watch',
            sellerId: 'seller-1',
            outbidUserId: 'bidder-old',
            amount: 125,
            prevEndTimeMs: prevEnd,
            extendedEndTimeMs: extendedEnd,
          },
        },
      ]) // claimPendingEvents
      .mockResolvedValueOnce([]); // markProcessed

    const summary = await service.processPendingEvents(10);

    expect(summary).toEqual({ claimed: 1, processed: 1, retried: 0, deadLettered: 0 });
    expect(auctionsQueue.remove).toHaveBeenCalledWith(`auction-a-1-${prevEnd}`);
    expect(auctionsQueue.add).toHaveBeenCalledWith(
      'endAuction',
      { auctionId: 'a-1' },
      expect.objectContaining({ jobId: `auction-a-1-${extendedEnd}` }),
    );
    expect(notificationsService.create).toHaveBeenCalledWith(
      'bidder-old',
      NotificationType.OUTBID,
      'You have been outbid on "Vintage Watch".',
      'a-1',
    );
    expect(notificationsService.create).toHaveBeenCalledWith(
      'seller-1',
      NotificationType.NEW_BID,
      'New bid of $125.00 placed on "Vintage Watch".',
      'a-1',
    );
    const [markSql, markParams] = dataSource.query.mock.calls[2];
    expect(markSql).toContain('processedAt');
    expect(markParams).toEqual([OutboxEventStatus.PROCESSED, 'evt-bid-1']);
  });

  it('clears the failed step marker and schedules exponential backoff retry on transient failure', async () => {
    dataSource.query
      .mockResolvedValueOnce([]) // requeueStaleProcessingEvents
      .mockResolvedValueOnce([
        {
          id: 'evt-retry-1',
          eventType: OutboxEventType.AUCTION_ENDED,
          attempts: 2,
          maxAttempts: 5,
          payload: {
            auctionId: 'a-2',
            auctionTitle: 'Camera',
            sellerId: 'seller-1',
            status: AuctionStatus.SOLD,
            winnerId: 'winner-1',
            winnerAmount: 300,
            losingBidderIds: ['loser-1'],
          },
        },
      ])
      .mockResolvedValueOnce([]); // markFailed

    notificationsService.create
      .mockResolvedValueOnce({ id: 'notif-winner' })
      .mockRejectedValueOnce(new Error('DB timeout'));

    const summary = await service.processPendingEvents(10);

    expect(summary).toEqual({ claimed: 1, processed: 0, retried: 1, deadLettered: 0 });
    expect(redis.del).toHaveBeenCalledWith('outbox:step:evt-retry-1:notify_seller_sold_seller-1');
    const [failSql, failParams] = dataSource.query.mock.calls[2];
    expect(failSql).toContain('nextAttemptAt');
    expect(failParams[0]).toBe(OutboxEventStatus.PENDING);
    expect(failParams[2]).toContain('DB timeout');
    expect(failParams[3]).toBe('evt-retry-1');
  });

  it('moves an event to dead_letter when attempts reach maxAttempts', async () => {
    dataSource.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'evt-dead-1',
          eventType: OutboxEventType.AUCTION_CANCELLED,
          attempts: 5,
          maxAttempts: 5,
          payload: {
            auctionId: 'a-3',
            auctionTitle: 'Sculpture',
            sellerId: 'seller-1',
            prevEndTimeMs: null,
            bidderIds: ['b-1'],
            cancelledBy: 'admin',
          },
        },
      ])
      .mockResolvedValueOnce([]);

    notificationsService.create.mockRejectedValueOnce(new Error('permanent failure'));

    const summary = await service.processPendingEvents(10);

    expect(summary).toEqual({ claimed: 1, processed: 0, retried: 0, deadLettered: 1 });
    const [, failParams] = dataSource.query.mock.calls[2];
    expect(failParams).toEqual([OutboxEventStatus.DEAD_LETTER, 'permanent failure', 'evt-dead-1']);
  });

  it('skips already-completed steps when Redis marker exists on retry', async () => {
    redis.set
      .mockResolvedValueOnce(null) // outbid already done
      .mockResolvedValueOnce('OK'); // seller notification still pending

    dataSource.query
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'evt-idem-1',
          eventType: OutboxEventType.BID_PLACED,
          attempts: 2,
          maxAttempts: 5,
          payload: {
            auctionId: 'a-4',
            auctionTitle: 'Lamp',
            sellerId: 'seller-1',
            outbidUserId: 'old-bidder',
            amount: 50,
            prevEndTimeMs: null,
            extendedEndTimeMs: null,
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const summary = await service.processPendingEvents(10);

    expect(summary).toEqual({ claimed: 1, processed: 1, retried: 0, deadLettered: 0 });
    expect(notificationsService.create).toHaveBeenCalledTimes(1);
    expect(notificationsService.create).toHaveBeenCalledWith(
      'seller-1',
      NotificationType.NEW_BID,
      'New bid of $50.00 placed on "Lamp".',
      'a-4',
    );
  });

  it('computes capped exponential backoff', () => {
    expect(service.computeBackoffMs(1)).toBe(2_000);
    expect(service.computeBackoffMs(2)).toBe(4_000);
    expect(service.computeBackoffMs(3)).toBe(8_000);
    expect(service.computeBackoffMs(20)).toBe(10 * 60 * 1000);
    expect(service.computeBackoffMs(NaN)).toBe(2_000);
    expect(service.computeBackoffMs(undefined as any)).toBe(2_000);
  });
});
