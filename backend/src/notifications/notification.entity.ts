import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  Index,
  JoinColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';

export enum NotificationType {
  OUTBID = 'outbid',
  AUCTION_ENDING = 'auction_ending',
  AUCTION_WON = 'auction_won',
  AUCTION_LOST = 'auction_lost',
  PAYMENT_STATUS = 'payment_status',
  NEW_BID = 'new_bid',
}

@Entity('notifications')
@Index(['user', 'isRead'])
@Index('idx_notification_user_created_at', ['user', 'createdAt'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, (user) => user.notifications, { onDelete: 'CASCADE' })
  user: User;

  @Column({ type: 'enum', enum: NotificationType })
  type: NotificationType;

  @Column()
  message: string;

  @ManyToOne(() => Auction, { nullable: true, eager: false, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'relatedAuctionId' })
  relatedAuction: Auction | null;

  @Column({ type: 'uuid', nullable: true })
  @Index('idx_notification_related_auction_id')
  relatedAuctionId: string | null;

  @Column({ default: false })
  isRead: boolean;

  @CreateDateColumn()
  createdAt: Date;
}
