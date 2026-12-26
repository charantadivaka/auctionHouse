import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  Index,
  Check,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';

@Entity('bids')
@Check('CHK_bids_amount_positive', '"amount" > 0')
@Index(['auction', 'amount'])
@Index(['auction', 'createdAt'])
@Index(['bidder', 'createdAt'])
@Index('idx_bid_bidder_winning', ['bidder', 'isWinningBid'])
export class Bid {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('decimal', { precision: 10, scale: 2 })
  amount: number;

  @ManyToOne(() => User, (user) => user.bids, { eager: false, onDelete: 'CASCADE' })
  bidder: User;

  @ManyToOne(() => Auction, (auction) => auction.bids, { onDelete: 'CASCADE' })
  auction: Auction;

  @Column({ default: false })
  isWinningBid: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
