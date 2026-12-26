import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  Index,
  Check,
} from 'typeorm';
import { PaymentIntent } from './payment-intent.entity';

export enum LedgerDirection {
  DEBIT = 'debit',
  CREDIT = 'credit',
}

@Entity('payment_ledger_entries')
@Check('CHK_payment_ledger_amount_positive', '"amountCents" > 0')
@Index('idx_payment_ledger_intent_id', ['paymentIntentId'])
@Index('idx_payment_ledger_group_id', ['transactionGroupId'])
export class PaymentLedgerEntry {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  paymentIntentId: string;

  @ManyToOne(() => PaymentIntent, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'paymentIntentId' })
  paymentIntent: PaymentIntent;

  @Column({ type: 'uuid' })
  transactionGroupId: string;

  @Column({ type: 'varchar', length: 64 })
  account: string;

  @Column({
    type: 'enum',
    enum: LedgerDirection,
    enumName: 'payment_ledger_direction_enum',
  })
  direction: LedgerDirection;

  @Column({ type: 'bigint' })
  amountCents: string;

  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
