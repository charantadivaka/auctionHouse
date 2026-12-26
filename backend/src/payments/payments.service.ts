import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { Auction, AuctionStatus, PaymentStatus } from '../auctions/auction.entity';
import { UserRole } from '../users/user.entity';
import { PaymentIntent, PaymentIntentStatus } from './payment-intent.entity';
import { LedgerDirection, PaymentLedgerEntry } from './payment-ledger-entry.entity';
import { PaymentWebhookEvent } from './payment-webhook-event.entity';
import { PAYMENT_PROVIDER, PaymentProvider } from './payment-provider.interface';
import {
  canTransitionPaymentStatus,
  getLedgerLegsForTransition,
  mapWebhookEventToStatus,
} from './payment-state-machine.util';

export interface PaymentWebhookPayload {
  eventId: string;
  eventType: string;
  providerIntentId: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProvider,
  ) {}

  async createIntentForAuction(auctionId: string, buyerId: string) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator'],
      });
      if (!auction) throw new NotFoundException('Auction not found');
      if (auction.status !== AuctionStatus.SOLD) {
        throw new BadRequestException('Payment intents can only be created for sold auctions');
      }
      if (auction.winnerId !== buyerId) {
        throw new ForbiddenException('Only the winning bidder can initiate payment');
      }

      const existing = await queryRunner.manager.findOne(PaymentIntent, {
        where: { auctionId, buyerId },
      });
      if (existing) {
        await queryRunner.commitTransaction();
        return existing;
      }

      const amountCents = Math.round(Number(auction.currentPrice) * 100);
      const created = await this.paymentProvider.createIntent({
        auctionId,
        buyerId,
        amountCents,
        currency: 'USD',
      });

      const intent = queryRunner.manager.create(PaymentIntent, {
        id: randomUUID(),
        auctionId,
        buyerId,
        sellerId: auction.creator.id,
        provider: this.paymentProvider.name,
        providerIntentId: created.providerIntentId,
        amountCents: String(amountCents),
        currency: 'USD',
        status: PaymentIntentStatus.PENDING,
      });
      const saved = await queryRunner.manager.save(PaymentIntent, intent);
      await queryRunner.commitTransaction();

      return { ...saved, clientSecret: created.clientSecret };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async processWebhook(
    provider: string,
    rawBody: string,
    signatureHeader: string | undefined,
    payload: PaymentWebhookPayload,
  ): Promise<{ processed: boolean; duplicate?: boolean; ignored?: boolean; auction?: Auction }> {
    if (provider !== this.paymentProvider.name) {
      throw new BadRequestException(`Unsupported payment provider: ${provider}`);
    }
    if (!this.paymentProvider.verifyWebhookSignature(rawBody, signatureHeader)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    if (!payload?.eventId || !payload?.eventType || !payload?.providerIntentId) {
      throw new BadRequestException(
        'Webhook payload missing eventId, eventType, or providerIntentId',
      );
    }

    const targetStatus = mapWebhookEventToStatus(payload.eventType);
    if (!targetStatus) {
      return { processed: false, ignored: true };
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let updatedAuction: Auction | undefined;
    try {
      // Idempotency guard: duplicate (provider, eventId) is ignored safely
      const existingEvent = await queryRunner.manager.findOne(PaymentWebhookEvent, {
        where: { provider, eventId: payload.eventId },
      });
      if (existingEvent) {
        await queryRunner.rollbackTransaction();
        return { processed: false, duplicate: true };
      }

      const intent = await queryRunner.manager.findOne(PaymentIntent, {
        where: { providerIntentId: payload.providerIntentId },
        lock: { mode: 'pessimistic_write', tables: ['payment_intents'] },
      });
      if (!intent) {
        throw new NotFoundException('Payment intent not found');
      }

      await queryRunner.manager.save(
        PaymentWebhookEvent,
        queryRunner.manager.create(PaymentWebhookEvent, {
          id: randomUUID(),
          provider,
          eventId: payload.eventId,
          eventType: payload.eventType,
          payload: payload as unknown as Record<string, unknown>,
        }),
      );

      // Ignore invalid or out-of-order state transitions without failing the webhook ack
      if (!canTransitionPaymentStatus(intent.status, targetStatus)) {
        await queryRunner.commitTransaction();
        return { processed: false, ignored: true };
      }

      const previousStatus = intent.status;
      intent.status = targetStatus;
      await queryRunner.manager.save(PaymentIntent, intent);

      const legs = getLedgerLegsForTransition(previousStatus, targetStatus);
      if (legs.length > 0) {
        const groupId = randomUUID();
        for (const leg of legs) {
          await queryRunner.manager.save(
            PaymentLedgerEntry,
            queryRunner.manager.create(PaymentLedgerEntry, {
              id: randomUUID(),
              paymentIntentId: intent.id,
              transactionGroupId: groupId,
              account: leg.account,
              direction: leg.direction,
              amountCents: intent.amountCents,
              currency: intent.currency,
            }),
          );
        }
      }

      if (
        targetStatus === PaymentIntentStatus.CAPTURED ||
        targetStatus === PaymentIntentStatus.FAILED
      ) {
        const auction = await queryRunner.manager.findOne(Auction, {
          where: { id: intent.auctionId },
          lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        });
        if (auction) {
          auction.paymentStatus =
            targetStatus === PaymentIntentStatus.CAPTURED
              ? PaymentStatus.PAID
              : PaymentStatus.FAILED;
          updatedAuction = await queryRunner.manager.save(Auction, auction);
        }
      }

      await queryRunner.commitTransaction();
      return { processed: true, auction: updatedAuction };
    } catch (error: any) {
      await queryRunner.rollbackTransaction();
      const pgCode = error?.driverError?.code || error?.code;
      if (pgCode === '23505') {
        return { processed: false, duplicate: true };
      }
      throw error;
    } finally {
      await queryRunner.release();
    }
  }

  async getAuctionLedger(auctionId: string, requesterId: string, requesterRole: string) {
    const auction = await this.dataSource.getRepository(Auction).findOne({
      where: { id: auctionId },
      relations: ['creator'],
    });
    if (!auction) throw new NotFoundException('Auction not found');

    const isParticipant =
      requesterRole === UserRole.ADMIN ||
      auction.creator?.id === requesterId ||
      auction.winnerId === requesterId;
    if (!isParticipant) {
      throw new ForbiddenException('You are not authorized to view this payment ledger');
    }

    const intent = await this.dataSource.getRepository(PaymentIntent).findOne({
      where: { auctionId },
    });
    if (!intent) {
      return {
        paymentIntent: null,
        entries: [],
        totalDebitCents: '0',
        totalCreditCents: '0',
        balanced: true,
      };
    }

    const entries = await this.dataSource.getRepository(PaymentLedgerEntry).find({
      where: { paymentIntentId: intent.id },
      order: { createdAt: 'ASC' },
    });

    let totalDebit = BigInt(0);
    let totalCredit = BigInt(0);
    for (const entry of entries) {
      const amt = BigInt(entry.amountCents);
      if (entry.direction === LedgerDirection.DEBIT) {
        totalDebit += amt;
      } else {
        totalCredit += amt;
      }
    }

    return {
      paymentIntent: intent,
      entries,
      totalDebitCents: totalDebit.toString(),
      totalCreditCents: totalCredit.toString(),
      balanced: totalDebit === totalCredit,
    };
  }
}
