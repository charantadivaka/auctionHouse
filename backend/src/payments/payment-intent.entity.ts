import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Check,
} from 'typeorm';
import { Auction } from '../auctions/auction.entity';
import { User } from '../users/user.entity';

export enum PaymentIntentStatus {
  PENDING = 'pending',
  AUTHORIZED = 'authorized',
  CAPTURED = 'captured',
  REFUNDED = 'refunded',
  FAILED = 'failed',
}

@Entity('payment_intents')
@Check('CHK_payment_intents_amount_positive', '"amountCents" > 0')
@Index('idx_payment_intents_auction_id', ['auctionId'])
@Index('idx_payment_intents_buyer_id', ['buyerId'])
export class PaymentIntent {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  auctionId: string;

  @ManyToOne(() => Auction, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'auctionId' })
  auction: Auction;

  @Column({ type: 'uuid' })
  buyerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'buyerId' })
  buyer: User;

  @Column({ type: 'uuid' })
  sellerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'sellerId' })
  seller: User;

  @Column({ type: 'varchar', length: 32 })
  provider: string;

  @Column({ type: 'varchar', length: 128, unique: true })
  providerIntentId: string;

  @Column({ type: 'bigint' })
  amountCents: string;

  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency: string;

  @Column({
    type: 'enum',
    enum: PaymentIntentStatus,
    enumName: 'payment_intents_status_enum',
    default: PaymentIntentStatus.PENDING,
  })
  status: PaymentIntentStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
