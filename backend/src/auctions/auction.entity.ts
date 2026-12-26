import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  JoinColumn,
  Check,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Bid } from '../bids/bid.entity';
import { Category } from '../categories/category.entity';
import { WatchlistItem } from '../watchlist/watchlist.entity';

export enum AuctionStatus {
  PENDING = 'pending',
  ACTIVE = 'active',
  SOLD = 'sold',
  CANCELLED = 'cancelled',
}

export enum AuctionCondition {
  NEW = 'new',
  LIKE_NEW = 'like_new',
  GOOD = 'good',
  FAIR = 'fair',
  POOR = 'poor',
}

export enum AuctionType {
  TIMED = 'timed',
  MANUAL = 'manual',
}

export enum PaymentStatus {
  NONE = 'none',
  PENDING = 'pending',
  PAID = 'paid',
  FAILED = 'failed',
}

@Entity('auctions')
@Check('CHK_auctions_starting_price_positive', '"startingPrice" > 0')
@Check('CHK_auctions_current_price_gte_start', '"currentPrice" >= "startingPrice"')
@Check('CHK_auctions_min_bid_increment_positive', '"minBidIncrement" > 0')
@Check('CHK_auctions_reserve_price_positive', '"reservePrice" IS NULL OR "reservePrice" > 0')
@Check(
  'CHK_auctions_buy_now_price_valid',
  '"buyNowPrice" IS NULL OR "buyNowPrice" >= "startingPrice"',
)
@Check('CHK_auctions_end_after_start', '"endTime" > "startTime"')
@Check('CHK_auctions_bids_count_non_negative', '"bidsCount" >= 0')
@Check('CHK_auctions_watcher_count_non_negative', '"watcherCount" >= 0')
@Check('CHK_auctions_view_count_non_negative', '"viewCount" >= 0')
@Check('CHK_auctions_anti_snipe_count_non_negative', '"antiSnipeExtensionCount" >= 0')
@Check('CHK_auctions_max_anti_snipe_non_negative', '"maxAntiSnipeExtensions" >= 0')
@Check(
  'CHK_auctions_anti_snipe_within_max',
  '"antiSnipeExtensionCount" <= "maxAntiSnipeExtensions"',
)
@Index('IDX_auctions_status_endTime', ['status', 'endTime'])
// BUG-23: Index createdAt for efficient ORDER BY in default listing sort
@Index('idx_auction_created_at', ['createdAt'])
@Index('idx_auction_creator_status', ['creator', 'status'])
@Index('idx_auction_creator_created_at', ['creator', 'createdAt'])
@Index('idx_auction_category_status', ['category', 'status'])
@Index('idx_auction_status_start_time', ['status', 'startTime'])
@Index('idx_auction_status_created_at', ['status', 'createdAt'])
@Index('idx_auction_status_current_price', ['status', 'currentPrice'])
@Index('IDX_auctions_bidsCount', ['bidsCount'])
export class Auction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  title: string;

  @Column('text')
  description: string;

  @Column('simple-json', { default: '[]' })
  images: string[];

  @ManyToOne(() => Category, (category) => category.auctions, {
    nullable: true,
    eager: false,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'categoryId' })
  category: Category;

  @Column({ type: 'uuid', nullable: true })
  categoryId: string | null;

  @Column({
    type: 'enum',
    enum: AuctionCondition,
    default: AuctionCondition.GOOD,
  })
  condition: AuctionCondition;

  @Column('decimal', { precision: 10, scale: 2 })
  startingPrice: number;

  @Column('decimal', { precision: 10, scale: 2 })
  currentPrice: number;

  @Column('decimal', { precision: 10, scale: 2, default: 1 })
  minBidIncrement: number;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  reservePrice: number | null;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  buyNowPrice: number | null;

  @Column({ default: false })
  isReserveMet: boolean;

  @Column({ type: 'varchar', nullable: true })
  videoUrl: string | null;

  @Column({ type: 'enum', enum: AuctionType, default: AuctionType.TIMED })
  auctionType: AuctionType;

  @Column({ type: 'enum', enum: AuctionStatus, default: AuctionStatus.ACTIVE })
  status: AuctionStatus;

  @Column({ type: 'enum', enum: PaymentStatus, default: PaymentStatus.NONE })
  paymentStatus: PaymentStatus;

  @Column({ type: 'timestamptz' })
  startTime: Date;

  @Column({ type: 'timestamptz' })
  endTime: Date;

  @ManyToOne(() => User, (user) => user.auctions, { onDelete: 'CASCADE' })
  creator: User;

  @OneToMany(() => Bid, (bid) => bid.auction, { cascade: true })
  bids: Bid[];

  @OneToMany(() => WatchlistItem, (item) => item.auction)
  watchlistItems: WatchlistItem[];

  @ManyToOne(() => User, { nullable: true, eager: false, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'winnerId' })
  winner: User | null;

  @Column({ type: 'uuid', nullable: true })
  @Index('idx_auction_winner_id')
  winnerId: string | null;

  @Column({ default: 0 })
  viewCount: number;

  @Column({ default: 0 })
  watcherCount: number;

  @Column({ default: 0 })
  bidsCount: number;

  @Column({ default: 0 })
  antiSnipeExtensionCount: number;

  @Column({ default: 10 })
  maxAntiSnipeExtensions: number;

  @Column({ nullable: true })
  location: string;

  @Column({ type: 'text', nullable: true })
  shippingInfo: string;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
