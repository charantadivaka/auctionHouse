import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AuctionsService } from './auctions.service';
import { AuctionsGateway } from './auctions.gateway';

export const IDEMPOTENCY_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

@Processor('auctions')
export class AuctionProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuctionProcessor.name);

  constructor(
    private readonly auctionsService: AuctionsService,
    private readonly auctionsGateway: AuctionsGateway,
    @InjectQueue('auctions') private readonly auctionsQueue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.auctionsQueue.upsertJobScheduler(
        'reconcile-auctions-sweeper',
        { every: 30_000 },
        { name: 'reconcileAuctions', data: {} },
      );
      await this.auctionsQueue.upsertJobScheduler(
        'cleanup-expired-idempotency-keys',
        { every: IDEMPOTENCY_CLEANUP_INTERVAL_MS },
        { name: 'cleanupExpiredIdempotencyKeys', data: {} },
      );
      await this.auctionsService.restoreScheduledJobs();
      await this.auctionsQueue.add(
        'reconcileAuctions',
        {},
        { jobId: `reconcile-startup-${Date.now()}` },
      );
    } catch (error: any) {
      this.logger.warn(`Failed to initialize auction reconciliation sweeper: ${error.message}`);
    }
  }

  async process(job: Job<any, any, string>): Promise<void> {
    // BUG-14: Wrap in try/catch so BullMQ marks the job as failed on errors
    try {
      if (job.name === 'endAuction') {
        this.logger.log(`Processing endAuction job for auction ${job.data.auctionId}`);
        const endedAuction = await this.auctionsService.endAuction(job.data.auctionId);
        if (endedAuction && this.auctionsGateway?.server) {
          this.auctionsGateway.server
            .to(`auction-${job.data.auctionId}`)
            .emit('auctionEnded', endedAuction);
        }
      } else if (job.name === 'activateAuction') {
        // FEAT-01: Activate a PENDING auction when its startTime arrives
        this.logger.log(`Activating pending auction ${job.data.auctionId}`);
        const didActivate = await this.auctionsService.activateAuction(job.data.auctionId);
        if (didActivate && this.auctionsGateway?.server) {
          const activated = await this.auctionsService
            .findOnePublic(job.data.auctionId)
            .catch(() => null);
          if (activated) {
            this.auctionsGateway.server
              .to(`auction-${job.data.auctionId}`)
              .emit('auctionActivated', activated);
          }
        }
      } else if (job.name === 'reconcileAuctions') {
        const { activated, ended } = await this.auctionsService.reconcileAuctions();
        if (this.auctionsGateway?.server) {
          for (const auction of activated) {
            this.auctionsGateway.server
              .to(`auction-${auction.id}`)
              .emit('auctionActivated', auction);
          }
          for (const auction of ended) {
            this.auctionsGateway.server.to(`auction-${auction.id}`).emit('auctionEnded', auction);
          }
        }
      } else if (job.name === 'cleanupExpiredIdempotencyKeys') {
        const deleted = await this.auctionsService.cleanupExpiredIdempotencyKeys();
        if (deleted > 0) {
          this.logger.log(`Cleaned up ${deleted} expired idempotency key(s)`);
        }
      }
    } catch (error: any) {
      this.logger.error(
        `Failed processing job "${job.name}" (id: ${job.id}): ${error.message}`,
        error.stack,
      );
      // Re-throw so BullMQ marks the job as failed and can retry
      throw error;
    }
  }
}
