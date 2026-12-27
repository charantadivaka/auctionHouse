import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { DataSource } from 'typeorm';
import { MetricsService } from '../common/observability/metrics.service';
import { AuctionStatus } from '../auctions/auction.entity';
import { NotificationType } from '../notifications/notification.entity';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { OutboxEvent, OutboxEventStatus } from './outbox-event.entity';
import {
  AuctionCancelledOutboxPayload,
  AuctionEndedOutboxPayload,
  BidPlacedOutboxPayload,
  OutboxEventType,
} from './outbox-event.types';

const OUTBOX_STEP_MARKER_TTL_SECONDS = 24 * 60 * 60;
const OUTBOX_MAX_BACKOFF_MS = 10 * 60 * 1000;
const OUTBOX_BASE_BACKOFF_MS = 2_000;
const STALE_PROCESSING_AFTER_MS = 5 * 60 * 1000;

/**
 * TypeORM's PostgresQueryRunner returns `[rows, rowCount]` for UPDATE/DELETE ... RETURNING
 * queries instead of a flat rows array. Unwrap that tuple safely when present.
 */
function extractReturnedRows<T>(raw: unknown): T[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length === 2 && Array.isArray(raw[0]) && typeof raw[1] === 'number') {
    return raw[0] as T[];
  }
  return raw as T[];
}

@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);

  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue('auctions') private readonly auctionsQueue: Queue,
    private readonly notificationsService: NotificationsService,
    private readonly notificationsGateway: NotificationsGateway,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
    @Optional() private readonly metricsService?: MetricsService,
  ) {}

  computeBackoffMs(attempts: number): number {
    const safeAttempts = Number.isFinite(attempts) && attempts > 0 ? Math.floor(attempts) : 1;
    const exponent = Math.max(0, safeAttempts - 1);
    return Math.min(OUTBOX_BASE_BACKOFF_MS * 2 ** exponent, OUTBOX_MAX_BACKOFF_MS);
  }

  async claimPendingEvents(limit: number = 50): Promise<OutboxEvent[]> {
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    const raw = await this.dataSource.query(
      `
      WITH claimed AS (
        SELECT "id"
        FROM "outbox_events"
        WHERE "status" = $1
          AND "nextAttemptAt" <= now()
        ORDER BY "nextAttemptAt" ASC, "createdAt" ASC
        LIMIT $2
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "outbox_events" e
      SET "status" = $3,
          "attempts" = e."attempts" + 1,
          "updatedAt" = now()
      FROM claimed
      WHERE e."id" = claimed."id"
      RETURNING e.*
      `,
      [OutboxEventStatus.PENDING, safeLimit, OutboxEventStatus.PROCESSING],
    );
    return extractReturnedRows<OutboxEvent>(raw);
  }

  async requeueStaleProcessingEvents(
    staleAfterMs: number = STALE_PROCESSING_AFTER_MS,
  ): Promise<number> {
    const cutoff = new Date(Date.now() - staleAfterMs);
    const raw = await this.dataSource.query(
      `
      UPDATE "outbox_events"
      SET "status" = CASE
            WHEN "attempts" >= "maxAttempts" THEN $1::outbox_events_status_enum
            ELSE $2::outbox_events_status_enum
          END,
          "lastError" = COALESCE("lastError", 'Processing lease expired before completion'),
          "nextAttemptAt" = now(),
          "updatedAt" = now()
      WHERE "status" = $3::outbox_events_status_enum
        AND "updatedAt" <= $4
      RETURNING "id"
      `,
      [
        OutboxEventStatus.DEAD_LETTER,
        OutboxEventStatus.PENDING,
        OutboxEventStatus.PROCESSING,
        cutoff,
      ],
    );
    return extractReturnedRows<{ id: string }>(raw).length;
  }

  async processPendingEvents(limit: number = 50): Promise<{
    claimed: number;
    processed: number;
    retried: number;
    deadLettered: number;
  }> {
    await this.requeueStaleProcessingEvents().catch((err: any) => {
      this.logger.warn(`Failed to requeue stale outbox events: ${err.message}`);
    });

    const events = await this.claimPendingEvents(limit);
    let processed = 0;
    let retried = 0;
    let deadLettered = 0;

    for (const event of events) {
      try {
        await this.dispatchEvent(event);
        await this.markProcessed(event.id);
        processed += 1;
      } catch (err: any) {
        const message = err instanceof Error ? err.message : String(err);
        const isDeadLetter = event.attempts >= event.maxAttempts;
        await this.markFailed(event, message, isDeadLetter);
        if (isDeadLetter) {
          deadLettered += 1;
          this.logger.error(
            `Outbox event ${event.id} (${event.eventType}) moved to dead_letter after ${event.attempts} attempts: ${message}`,
          );
        } else {
          retried += 1;
          this.logger.warn(
            `Outbox event ${event.id} (${event.eventType}) failed attempt ${event.attempts}/${event.maxAttempts}: ${message}`,
          );
        }
      }
    }

    this.metricsService?.recordOutboxBatch({ processed, retried, deadLettered });

    return {
      claimed: events.length,
      processed,
      retried,
      deadLettered,
    };
  }

  private async runStepOnce(
    eventId: string,
    step: string,
    action: () => Promise<void>,
  ): Promise<void> {
    const markerKey = `outbox:step:${eventId}:${step}`;
    let claimed = true;
    if (this.redis) {
      const setRes = await this.redis
        .set(markerKey, '1', 'EX', OUTBOX_STEP_MARKER_TTL_SECONDS, 'NX')
        .catch(() => 'OK');
      claimed = setRes === 'OK';
    }
    if (!claimed) {
      return;
    }
    try {
      await action();
    } catch (error) {
      if (this.redis) {
        await this.redis.del(markerKey).catch(() => null);
      }
      throw error;
    }
  }

  private async markProcessed(eventId: string): Promise<void> {
    await this.dataSource.query(
      `
      UPDATE "outbox_events"
      SET "status" = $1::outbox_events_status_enum,
          "processedAt" = now(),
          "lastError" = NULL,
          "updatedAt" = now()
      WHERE "id" = $2
      `,
      [OutboxEventStatus.PROCESSED, eventId],
    );
  }

  private async markFailed(
    event: OutboxEvent,
    errorMessage: string,
    isDeadLetter: boolean,
  ): Promise<void> {
    if (isDeadLetter) {
      await this.dataSource.query(
        `
        UPDATE "outbox_events"
        SET "status" = $1::outbox_events_status_enum,
            "lastError" = $2,
            "updatedAt" = now()
        WHERE "id" = $3
        `,
        [OutboxEventStatus.DEAD_LETTER, errorMessage.slice(0, 2000), event.id],
      );
      return;
    }

    const nextAttemptAt = new Date(Date.now() + this.computeBackoffMs(event.attempts));
    await this.dataSource.query(
      `
      UPDATE "outbox_events"
      SET "status" = $1::outbox_events_status_enum,
          "nextAttemptAt" = $2,
          "lastError" = $3,
          "updatedAt" = now()
      WHERE "id" = $4
      `,
      [OutboxEventStatus.PENDING, nextAttemptAt, errorMessage.slice(0, 2000), event.id],
    );
  }

  private async dispatchEvent(event: OutboxEvent): Promise<void> {
    switch (event.eventType) {
      case OutboxEventType.BID_PLACED:
        await this.handleBidPlaced(event.id, event.payload as unknown as BidPlacedOutboxPayload);
        return;
      case OutboxEventType.AUCTION_ENDED:
        await this.handleAuctionEnded(
          event.id,
          event.payload as unknown as AuctionEndedOutboxPayload,
        );
        return;
      case OutboxEventType.AUCTION_CANCELLED:
        await this.handleAuctionCancelled(
          event.id,
          event.payload as unknown as AuctionCancelledOutboxPayload,
        );
        return;
      default:
        throw new Error(`Unsupported outbox event type: ${event.eventType}`);
    }
  }

  private async handleBidPlaced(eventId: string, payload: BidPlacedOutboxPayload): Promise<void> {
    if (payload.extendedEndTimeMs !== null) {
      await this.runStepOnce(eventId, 'reschedule_end_job', async () => {
        if (payload.prevEndTimeMs !== null) {
          await this.auctionsQueue
            .remove(`auction-${payload.auctionId}-${payload.prevEndTimeMs}`)
            .catch(() => null);
        }
        await this.auctionsQueue.remove(`auction-${payload.auctionId}`).catch(() => null);
        const delay = Math.max(0, payload.extendedEndTimeMs! - Date.now());
        await this.auctionsQueue.add(
          'endAuction',
          { auctionId: payload.auctionId },
          { delay, jobId: `auction-${payload.auctionId}-${payload.extendedEndTimeMs}` },
        );
      });
    }

    if (payload.outbidUserId) {
      await this.runStepOnce(eventId, `notify_outbid_${payload.outbidUserId}`, async () => {
        const notif = await this.notificationsService.create(
          payload.outbidUserId!,
          NotificationType.OUTBID,
          `You have been outbid on "${payload.auctionTitle}".`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(payload.outbidUserId!, notif);
      });
    }

    if (payload.sellerId) {
      await this.runStepOnce(eventId, `notify_seller_${payload.sellerId}`, async () => {
        const notif = await this.notificationsService.create(
          payload.sellerId!,
          NotificationType.NEW_BID,
          `New bid of $${Number(payload.amount).toFixed(2)} placed on "${payload.auctionTitle}".`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(payload.sellerId!, notif);
      });
    }
  }

  private async handleAuctionEnded(
    eventId: string,
    payload: AuctionEndedOutboxPayload,
  ): Promise<void> {
    if (payload.status === AuctionStatus.SOLD && payload.winnerId) {
      await this.runStepOnce(eventId, `notify_winner_${payload.winnerId}`, async () => {
        const notif = await this.notificationsService.create(
          payload.winnerId!,
          NotificationType.AUCTION_WON,
          `Congratulations! You won "${payload.auctionTitle}" for $${payload.winnerAmount}.`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(payload.winnerId!, notif);
      });

      if (payload.sellerId) {
        await this.runStepOnce(eventId, `notify_seller_sold_${payload.sellerId}`, async () => {
          const notif = await this.notificationsService.create(
            payload.sellerId!,
            NotificationType.AUCTION_WON,
            `Your item "${payload.auctionTitle}" has sold to a bidder for $${payload.winnerAmount}.`,
            payload.auctionId,
          );
          this.notificationsGateway.sendNotificationToUser(payload.sellerId!, notif);
        });
      }
    } else if (payload.status === AuctionStatus.CANCELLED && payload.sellerId) {
      await this.runStepOnce(eventId, `notify_seller_unsold_${payload.sellerId}`, async () => {
        const notif = await this.notificationsService.create(
          payload.sellerId!,
          NotificationType.AUCTION_ENDING,
          `Your auction "${payload.auctionTitle}" ended without a winner.`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(payload.sellerId!, notif);
      });
    }

    for (const bidderId of payload.losingBidderIds || []) {
      if (!bidderId) continue;
      await this.runStepOnce(eventId, `notify_loser_${bidderId}`, async () => {
        const notif = await this.notificationsService.create(
          bidderId,
          NotificationType.AUCTION_LOST,
          `The auction "${payload.auctionTitle}" has ended. You did not win this time.`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(bidderId, notif);
      });
    }
  }

  private async handleAuctionCancelled(
    eventId: string,
    payload: AuctionCancelledOutboxPayload,
  ): Promise<void> {
    await this.runStepOnce(eventId, 'remove_auction_jobs', async () => {
      if (payload.prevEndTimeMs !== null) {
        await this.auctionsQueue
          .remove(`auction-${payload.auctionId}-${payload.prevEndTimeMs}`)
          .catch(() => null);
      }
      await this.auctionsQueue.remove(`auction-${payload.auctionId}`).catch(() => null);
      await this.auctionsQueue.remove(`activate-auction-${payload.auctionId}`).catch(() => null);
    });

    if (payload.sellerId) {
      await this.runStepOnce(eventId, `notify_seller_cancelled_${payload.sellerId}`, async () => {
        const notif = await this.notificationsService.create(
          payload.sellerId!,
          NotificationType.AUCTION_ENDING,
          `Your auction "${payload.auctionTitle}" was cancelled by an administrator.`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(payload.sellerId!, notif);
      });
    }

    for (const bidderId of payload.bidderIds || []) {
      if (!bidderId) continue;
      await this.runStepOnce(eventId, `notify_bidder_cancelled_${bidderId}`, async () => {
        const notif = await this.notificationsService.create(
          bidderId,
          NotificationType.AUCTION_LOST,
          `The auction "${payload.auctionTitle}" you bid on was cancelled by an administrator.`,
          payload.auctionId,
        );
        this.notificationsGateway.sendNotificationToUser(bidderId, notif);
      });
    }
  }
}
