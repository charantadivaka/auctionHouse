import { PaymentIntentStatus } from './payment-intent.entity';
import { LedgerDirection } from './payment-ledger-entry.entity';

const ALLOWED_TRANSITIONS: Record<PaymentIntentStatus, ReadonlyArray<PaymentIntentStatus>> = {
  [PaymentIntentStatus.PENDING]: [
    PaymentIntentStatus.AUTHORIZED,
    PaymentIntentStatus.CAPTURED,
    PaymentIntentStatus.FAILED,
  ],
  [PaymentIntentStatus.AUTHORIZED]: [
    PaymentIntentStatus.CAPTURED,
    PaymentIntentStatus.REFUNDED,
    PaymentIntentStatus.FAILED,
  ],
  [PaymentIntentStatus.CAPTURED]: [PaymentIntentStatus.REFUNDED],
  [PaymentIntentStatus.REFUNDED]: [],
  [PaymentIntentStatus.FAILED]: [],
};

export function canTransitionPaymentStatus(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
): boolean {
  if (from === to) return false;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function mapWebhookEventToStatus(eventType: string): PaymentIntentStatus | null {
  switch (eventType) {
    case 'payment_intent.authorized':
      return PaymentIntentStatus.AUTHORIZED;
    case 'payment_intent.captured':
      return PaymentIntentStatus.CAPTURED;
    case 'payment_intent.refunded':
      return PaymentIntentStatus.REFUNDED;
    case 'payment_intent.failed':
      return PaymentIntentStatus.FAILED;
    default:
      return null;
  }
}

export interface BalancedLedgerPair {
  account: string;
  direction: LedgerDirection;
}

/**
 * Returns the balanced double-entry debit/credit legs for a valid payment transition.
 */
export function getLedgerLegsForTransition(
  from: PaymentIntentStatus,
  to: PaymentIntentStatus,
): BalancedLedgerPair[] {
  if (to === PaymentIntentStatus.AUTHORIZED && from === PaymentIntentStatus.PENDING) {
    return [
      { account: 'buyer_card', direction: LedgerDirection.DEBIT },
      { account: 'escrow', direction: LedgerDirection.CREDIT },
    ];
  }
  if (to === PaymentIntentStatus.CAPTURED) {
    if (from === PaymentIntentStatus.AUTHORIZED) {
      return [
        { account: 'escrow', direction: LedgerDirection.DEBIT },
        { account: 'seller_payable', direction: LedgerDirection.CREDIT },
      ];
    }
    if (from === PaymentIntentStatus.PENDING) {
      return [
        { account: 'buyer_card', direction: LedgerDirection.DEBIT },
        { account: 'seller_payable', direction: LedgerDirection.CREDIT },
      ];
    }
  }
  if (to === PaymentIntentStatus.REFUNDED) {
    if (from === PaymentIntentStatus.AUTHORIZED) {
      return [
        { account: 'escrow', direction: LedgerDirection.DEBIT },
        { account: 'buyer_card', direction: LedgerDirection.CREDIT },
      ];
    }
    if (from === PaymentIntentStatus.CAPTURED) {
      return [
        { account: 'seller_payable', direction: LedgerDirection.DEBIT },
        { account: 'buyer_card', direction: LedgerDirection.CREDIT },
      ];
    }
  }
  return [];
}
