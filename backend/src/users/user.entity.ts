import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Check,
} from 'typeorm';
import { Auction } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { Notification } from '../notifications/notification.entity';
import { WatchlistItem } from '../watchlist/watchlist.entity';
import { Rating } from '../ratings/rating.entity';

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
}

@Entity('users')
@Check('CHK_users_total_sales_non_negative', '"totalSales" >= 0')
@Check('CHK_users_total_purchases_non_negative', '"totalPurchases" >= 0')
@Check('CHK_users_followers_count_non_negative', '"followersCount" >= 0')
@Check('CHK_users_following_count_non_negative', '"followingCount" >= 0')
@Check('CHK_users_total_ratings_count_non_negative', '"totalRatingsCount" >= 0')
@Index('idx_user_created_at', ['createdAt'])
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column({ unique: true })
  email: string;

  @Column({ select: false })
  password: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.USER })
  role: UserRole;

  @Column({ default: false })
  isEmailVerified: boolean;

  @Column({ default: true })
  isActive: boolean;

  @Column({ type: 'varchar', nullable: true })
  avatarUrl: string | null;

  @Column({ type: 'text', nullable: true })
  bio: string;

  @Column({ nullable: true })
  location: string;

  @Column({ nullable: true })
  phone: string;

  @Column({ type: 'varchar', nullable: true, select: false })
  resetPasswordToken: string | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  resetPasswordExpires: Date | null;

  @Column({ type: 'varchar', nullable: true, select: false })
  emailVerificationToken: string | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  emailVerificationExpires: Date | null;

  @Column({ type: 'varchar', nullable: true, select: false })
  refreshToken: string | null;

  @Column({ default: 0 })
  followersCount: number;

  @Column({ default: 0 })
  followingCount: number;

  @Column('decimal', { precision: 3, scale: 2, default: 0 })
  sellerRating: number;

  @Column({ default: 0 })
  totalRatingsCount: number;

  @Column({ default: 0 })
  totalSales: number;

  @Column({ default: 0 })
  totalPurchases: number;

  @OneToMany(() => Auction, (auction) => auction.creator)
  auctions: Auction[];

  @OneToMany(() => Bid, (bid) => bid.bidder)
  bids: Bid[];

  @OneToMany(() => Notification, (notification) => notification.user)
  notifications: Notification[];

  @OneToMany(() => WatchlistItem, (item) => item.user)
  watchlistItems: WatchlistItem[];

  @OneToMany(() => Rating, (rating) => rating.seller)
  ratingsReceived: Rating[];

  @OneToMany(() => Rating, (rating) => rating.reviewer)
  ratingsGiven: Rating[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
