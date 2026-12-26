import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { AuctionProcessor, IDEMPOTENCY_CLEANUP_INTERVAL_MS } from './auction.processor';
import { AuctionsService } from './auctions.service';
import { AuctionsGateway } from './auctions.gateway';

describe('AuctionProcessor', () => {
  let processor: AuctionProcessor;
  const auctionsService = {
    endAuction: jest.fn(),
    activateAuction: jest.fn(),
    findOnePublic: jest.fn(),
    reconcileAuctions: jest.fn(),
    restoreScheduledJobs: jest.fn(),
    cleanupExpiredIdempotencyKeys: jest.fn().mockResolvedValue(0),
  };
  const roomEmitter = { emit: jest.fn() };
  const auctionsGateway = {
    server: { to: jest.fn(() => roomEmitter) },
  };
  const auctionsQueue = {
    upsertJobScheduler: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuctionProcessor,
        { provide: AuctionsService, useValue: auctionsService },
        { provide: AuctionsGateway, useValue: auctionsGateway },
        { provide: getQueueToken('auctions'), useValue: auctionsQueue },
      ],
    }).compile();

    processor = module.get<AuctionProcessor>(AuctionProcessor);
  });

  it('registers repeatable reconciliation sweeper and restores jobs on bootstrap', async () => {
    await processor.onApplicationBootstrap();

    expect(auctionsQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'reconcile-auctions-sweeper',
      { every: 30_000 },
      { name: 'reconcileAuctions', data: {} },
    );
    expect(auctionsQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'cleanup-expired-idempotency-keys',
      { every: IDEMPOTENCY_CLEANUP_INTERVAL_MS },
      { name: 'cleanupExpiredIdempotencyKeys', data: {} },
    );
    expect(auctionsService.restoreScheduledJobs).toHaveBeenCalled();
    expect(auctionsQueue.add).toHaveBeenCalledWith(
      'reconcileAuctions',
      {},
      expect.objectContaining({ jobId: expect.stringContaining('reconcile-startup-') }),
    );
  });

  it('emits auctionActivated only when activateAuction returns true', async () => {
    auctionsService.activateAuction.mockResolvedValueOnce(false);
    await processor.process({
      id: 'j1',
      name: 'activateAuction',
      data: { auctionId: 'a1' },
    } as any);
    expect(roomEmitter.emit).not.toHaveBeenCalled();

    auctionsService.activateAuction.mockResolvedValueOnce(true);
    auctionsService.findOnePublic.mockResolvedValueOnce({ id: 'a1', status: 'active' });
    await processor.process({
      id: 'j2',
      name: 'activateAuction',
      data: { auctionId: 'a1' },
    } as any);
    expect(auctionsGateway.server.to).toHaveBeenCalledWith('auction-a1');
    expect(roomEmitter.emit).toHaveBeenCalledWith('auctionActivated', {
      id: 'a1',
      status: 'active',
    });
  });

  it('broadcasts activated and ended auctions during reconcileAuctions job', async () => {
    auctionsService.reconcileAuctions.mockResolvedValueOnce({
      activated: [{ id: 'a-act', status: 'active' }],
      ended: [{ id: 'a-end', status: 'sold' }],
    });

    await processor.process({ id: 'j3', name: 'reconcileAuctions', data: {} } as any);

    expect(auctionsGateway.server.to).toHaveBeenCalledWith('auction-a-act');
    expect(roomEmitter.emit).toHaveBeenCalledWith('auctionActivated', {
      id: 'a-act',
      status: 'active',
    });
    expect(auctionsGateway.server.to).toHaveBeenCalledWith('auction-a-end');
    expect(roomEmitter.emit).toHaveBeenCalledWith('auctionEnded', {
      id: 'a-end',
      status: 'sold',
    });
  });

  it('invokes cleanupExpiredIdempotencyKeys on cleanup job', async () => {
    auctionsService.cleanupExpiredIdempotencyKeys.mockResolvedValueOnce(3);
    await processor.process({
      id: 'j4',
      name: 'cleanupExpiredIdempotencyKeys',
      data: {},
    } as any);
    expect(auctionsService.cleanupExpiredIdempotencyKeys).toHaveBeenCalledTimes(1);
  });
});
