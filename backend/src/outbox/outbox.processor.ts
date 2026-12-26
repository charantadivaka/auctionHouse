import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { OutboxRelayService } from './outbox-relay.service';

export const OUTBOX_RELAY_INTERVAL_MS = 5_000;

@Processor('outbox')
export class OutboxProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    private readonly outboxRelayService: OutboxRelayService,
    @InjectQueue('outbox') private readonly outboxQueue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.outboxQueue.upsertJobScheduler(
        'outbox-relay-sweeper',
        { every: OUTBOX_RELAY_INTERVAL_MS },
        { name: 'relayOutbox', data: {} },
      );
      await this.outboxQueue.add(
        'relayOutbox',
        {},
        { jobId: `outbox-relay-startup-${Date.now()}` },
      );
    } catch (error: any) {
      this.logger.warn(`Failed to initialize outbox relay sweeper: ${error.message}`);
    }
  }

  async process(job: Job<any, any, string>): Promise<void> {
    if (job.name !== 'relayOutbox') {
      return;
    }
    try {
      const summary = await this.outboxRelayService.processPendingEvents(50);
      if (summary.claimed > 0) {
        this.logger.log(
          `Outbox relay batch: claimed=${summary.claimed}, processed=${summary.processed}, retried=${summary.retried}, deadLettered=${summary.deadLettered}`,
        );
      }
    } catch (error: any) {
      this.logger.error(`Outbox relay job failed (id: ${job.id}): ${error.message}`, error.stack);
      throw error;
    }
  }
}
