import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuctionStatus, PaymentStatus } from '../auctions/auction.entity';
import { PaymentIntentStatus } from './payment-intent.entity';
import { LedgerDirection, PaymentLedgerEntry } from './payment-ledger-entry.entity';
import {
  MockPaymentProvider,
  PAYMENT_PROVIDER,
  signWebhookPayload,
} from './payment-provider.interface';
import {
  canTransitionPaymentStatus,
  getLedgerLegsForTransition,
} from './payment-state-machine.util';
import { PaymentsService } from './payments.service';

const TEST_SECRET = 'test_webhook_secret_at_least_16_chars';

describe('PaymentsService & State Machine', () => {
  let service: PaymentsService;
  const dataSource = {
    createQueryRunner: jest.fn(),
    getRepository: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        MockPaymentProvider,
        { provide: PAYMENT_PROVIDER, useExisting: MockPaymentProvider },
        { provide: DataSource, useValue: dataSource },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'PAYMENT_WEBHOOK_SECRET' ? TEST_SECRET : undefined,
            ),
          },
        },
      ],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  it('enforces valid payment state transitions and rejects invalid/terminal ones', () => {
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.PENDING, PaymentIntentStatus.AUTHORIZED),
    ).toBe(true);
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.AUTHORIZED, PaymentIntentStatus.CAPTURED),
    ).toBe(true);
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.CAPTURED, PaymentIntentStatus.REFUNDED),
    ).toBe(true);
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.FAILED, PaymentIntentStatus.CAPTURED),
    ).toBe(false);
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.REFUNDED, PaymentIntentStatus.AUTHORIZED),
    ).toBe(false);
    expect(
      canTransitionPaymentStatus(PaymentIntentStatus.CAPTURED, PaymentIntentStatus.CAPTURED),
    ).toBe(false);
  });

  it('produces balanced debit/credit ledger pairs for every money-moving transition', () => {
    const pairs = [
      getLedgerLegsForTransition(PaymentIntentStatus.PENDING, PaymentIntentStatus.AUTHORIZED),
      getLedgerLegsForTransition(PaymentIntentStatus.AUTHORIZED, PaymentIntentStatus.CAPTURED),
      getLedgerLegsForTransition(PaymentIntentStatus.PENDING, PaymentIntentStatus.CAPTURED),
      getLedgerLegsForTransition(PaymentIntentStatus.AUTHORIZED, PaymentIntentStatus.REFUNDED),
      getLedgerLegsForTransition(PaymentIntentStatus.CAPTURED, PaymentIntentStatus.REFUNDED),
    ];
    for (const legs of pairs) {
      expect(legs).toHaveLength(2);
      expect(legs.filter((l) => l.direction === LedgerDirection.DEBIT)).toHaveLength(1);
      expect(legs.filter((l) => l.direction === LedgerDirection.CREDIT)).toHaveLength(1);
    }
  });

  it('rejects webhooks with invalid HMAC signatures', async () => {
    const payload = {
      eventId: 'evt-bad-sig',
      eventType: 'payment_intent.captured',
      providerIntentId: 'mock_pi_1',
    };
    await expect(
      service.processWebhook('mock', JSON.stringify(payload), 'deadbeef', payload),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('ignores duplicate webhook events idempotently', async () => {
    const payload = {
      eventId: 'evt-dup-1',
      eventType: 'payment_intent.captured',
      providerIntentId: 'mock_pi_1',
    };
    const rawBody = JSON.stringify(payload);
    const sig = signWebhookPayload(rawBody, TEST_SECRET);
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValueOnce({ id: 'existing-evt' }),
        save: jest.fn(),
        create: jest.fn((_e, x) => x),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    const res = await service.processWebhook('mock', rawBody, sig, payload);
    expect(res).toEqual({ processed: false, duplicate: true });
    expect(qr.rollbackTransaction).toHaveBeenCalled();
    expect(qr.manager.save).not.toHaveBeenCalled();
  });

  it('ignores out-of-order transitions without mutating state or ledger', async () => {
    const payload = {
      eventId: 'evt-out-of-order',
      eventType: 'payment_intent.authorized',
      providerIntentId: 'mock_pi_1',
    };
    const rawBody = JSON.stringify(payload);
    const sig = signWebhookPayload(rawBody, TEST_SECRET);
    const intent = {
      id: 'pi-1',
      auctionId: 'a-1',
      amountCents: '15000',
      currency: 'USD',
      status: PaymentIntentStatus.CAPTURED,
    };
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(intent),
        save: jest.fn((_e, x) => Promise.resolve(x)),
        create: jest.fn((_e, x) => x),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    const res = await service.processWebhook('mock', rawBody, sig, payload);
    expect(res).toEqual({ processed: false, ignored: true });
    expect(intent.status).toBe(PaymentIntentStatus.CAPTURED);
    expect(qr.manager.save).not.toHaveBeenCalledWith(PaymentLedgerEntry, expect.anything());
  });

  it('captures authorized payment, writes balanced ledger entries, and marks auction PAID', async () => {
    const payload = {
      eventId: 'evt-capture-1',
      eventType: 'payment_intent.captured',
      providerIntentId: 'mock_pi_1',
    };
    const rawBody = JSON.stringify(payload);
    const sig = signWebhookPayload(rawBody, TEST_SECRET);
    const intent = {
      id: 'pi-1',
      auctionId: 'a-1',
      amountCents: '15000',
      currency: 'USD',
      status: PaymentIntentStatus.AUTHORIZED,
    };
    const auction = {
      id: 'a-1',
      status: AuctionStatus.SOLD,
      paymentStatus: PaymentStatus.PENDING,
    };
    const savedLedger: any[] = [];
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(intent)
          .mockResolvedValueOnce(auction),
        save: jest.fn((entityClass, entity) => {
          if (entityClass === PaymentLedgerEntry) savedLedger.push(entity);
          return Promise.resolve(entity);
        }),
        create: jest.fn((_e, x) => x),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    const res = await service.processWebhook('mock', rawBody, sig, payload);
    expect(res.processed).toBe(true);
    expect(intent.status).toBe(PaymentIntentStatus.CAPTURED);
    expect(auction.paymentStatus).toBe(PaymentStatus.PAID);
    expect(savedLedger).toHaveLength(2);
    expect(savedLedger[0].transactionGroupId).toBe(savedLedger[1].transactionGroupId);
    expect(savedLedger).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          account: 'escrow',
          direction: LedgerDirection.DEBIT,
          amountCents: '15000',
        }),
        expect.objectContaining({
          account: 'seller_payable',
          direction: LedgerDirection.CREDIT,
          amountCents: '15000',
        }),
      ]),
    );
    expect(qr.commitTransaction).toHaveBeenCalled();
  });

  it('reports double-entry ledger balance for authorized participants', async () => {
    dataSource.getRepository
      .mockReturnValueOnce({
        findOne: jest.fn().mockResolvedValueOnce({
          id: 'a-1',
          winnerId: 'buyer-1',
          creator: { id: 'seller-1' },
        }),
      })
      .mockReturnValueOnce({
        findOne: jest.fn().mockResolvedValueOnce({ id: 'pi-1', auctionId: 'a-1' }),
      })
      .mockReturnValueOnce({
        find: jest.fn().mockResolvedValueOnce([
          { direction: LedgerDirection.DEBIT, amountCents: '15000' },
          { direction: LedgerDirection.CREDIT, amountCents: '15000' },
        ]),
      });

    const ledger = await service.getAuctionLedger('a-1', 'buyer-1', 'user');
    expect(ledger.totalDebitCents).toBe('15000');
    expect(ledger.totalCreditCents).toBe('15000');
    expect(ledger.balanced).toBe(true);
  });
});
