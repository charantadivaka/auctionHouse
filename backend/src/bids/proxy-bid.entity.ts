import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Unique,
  Check,
} from 'typeorm';
import { Auction } from '../auctions/auction.entity';
import { User } from '../users/user.entity';

@Entity('proxy_bids')
@Unique('UQ_proxy_bids_auction_bidder', ['auctionId', 'bidderId'])
@Check('CHK_proxy_bids_max_amount_positive', '"maxAmount" > 0')
@Index('idx_proxy_bids_auction_active_max', ['auctionId', 'maxAmount', 'updatedAt'], {
  where: '"isActive" = true',
})
export class ProxyBid {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  auctionId: string;

  @ManyToOne(() => Auction, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'auctionId' })
  auction: Auction;

  @Column({ type: 'uuid' })
  bidderId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bidderId' })
  bidder: User;

  @Column('decimal', { precision: 10, scale: 2 })
  maxAmount: number;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
