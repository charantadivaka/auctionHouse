import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { WatchlistItem } from './watchlist.entity';
import { Auction } from '../auctions/auction.entity';

@Injectable()
export class WatchlistService {
  constructor(
    @InjectRepository(WatchlistItem)
    private watchlistRepository: Repository<WatchlistItem>,
    @InjectRepository(Auction)
    private auctionsRepository: Repository<Auction>,
    private dataSource: DataSource,
  ) {}

  async add(userId: string, auctionId: string): Promise<WatchlistItem> {
    return this.dataSource.transaction(async (manager) => {
      const auction = await manager.findOneBy(Auction, { id: auctionId });
      if (!auction) throw new NotFoundException('Auction not found');

      const existing = await manager.findOne(WatchlistItem, {
        where: { user: { id: userId }, auction: { id: auctionId } },
      });

      if (existing) {
        throw new ConflictException('Auction is already in your watchlist');
      }

      const item = manager.create(WatchlistItem, {
        user: { id: userId },
        auction: { id: auctionId },
      });

      const saved = await manager.save(WatchlistItem, item);
      await manager.increment(Auction, { id: auctionId }, 'watcherCount', 1);
      return saved;
    });
  }

  async remove(userId: string, auctionId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const item = await manager.findOne(WatchlistItem, {
        where: { user: { id: userId }, auction: { id: auctionId } },
      });

      if (!item) {
        throw new NotFoundException('Auction is not in your watchlist');
      }

      await manager.remove(WatchlistItem, item);
      await manager
        .createQueryBuilder()
        .update(Auction)
        .set({ watcherCount: () => 'GREATEST("watcherCount" - 1, 0)' })
        .where('id = :id', { id: auctionId })
        .execute();
    });
  }

  // FEAT-03/BUG-12: Efficient single-item check without loading entire list
  async isWatchlisted(userId: string, auctionId: string): Promise<boolean> {
    const item = await this.watchlistRepository.findOne({
      where: { user: { id: userId }, auction: { id: auctionId } },
    });
    return !!item;
  }

  async getUserWatchlist(userId: string, page: number = 1, limit: number = 12) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 12));
    const [items, total] = await this.watchlistRepository.findAndCount({
      where: { user: { id: userId } },
      relations: ['auction', 'auction.creator'],
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: items.map((i) => {
        if (!i.auction) return i.auction;
        const { reservePrice: _rp, ...safeAuction } = i.auction as any;
        return {
          ...safeAuction,
          hasReservePrice:
            i.auction.reservePrice !== null && i.auction.reservePrice !== undefined,
          creator: i.auction.creator
            ? {
                id: i.auction.creator.id,
                name: i.auction.creator.name,
                avatarUrl: i.auction.creator.avatarUrl ?? null,
                sellerRating: i.auction.creator.sellerRating ?? 0,
              }
            : null,
        };
      }),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }
}
