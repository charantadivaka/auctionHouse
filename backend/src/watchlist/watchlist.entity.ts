import {
  Entity,
  PrimaryGeneratedColumn,
  ManyToOne,
  CreateDateColumn,
  Unique,
  Index,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';

@Entity('watchlist_items')
@Unique(['user', 'auction'])
@Index('idx_watchlist_user_created_at', ['user', 'createdAt'])
@Index('idx_watchlist_auction', ['auction'])
export class WatchlistItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => User, (user) => user.watchlistItems, { onDelete: 'CASCADE' })
  user: User;

  @ManyToOne(() => Auction, (auction) => auction.watchlistItems, {
    onDelete: 'CASCADE',
  })
  auction: Auction;

  @CreateDateColumn()
  createdAt: Date;
}
