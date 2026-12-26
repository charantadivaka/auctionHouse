import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Bid } from './bid.entity';
import { decodeCursor, encodeCursor } from '../common/utils/cursor.util';

@Injectable()
export class BidsService {
  constructor(
    @InjectRepository(Bid)
    private bidsRepository: Repository<Bid>,
  ) {}

  async findByAuction(auctionId: string, page: number = 1, limit: number = 20, cursor?: string) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const mapBidder = (b: Bid) => ({
      ...b,
      bidder: b.bidder
        ? { id: b.bidder.id, name: b.bidder.name, avatarUrl: b.bidder.avatarUrl }
        : null,
    });

    if (cursor) {
      const decoded = decodeCursor(cursor);
      const cursorAmount = Number(decoded.v);
      const cursorCreatedAt = decoded.t ? new Date(decoded.t) : new Date(0);
      const qb = this.bidsRepository
        .createQueryBuilder('bid')
        .leftJoinAndSelect('bid.bidder', 'bidder')
        .where('bid.auctionId = :auctionId', { auctionId })
        .andWhere(
          '(bid.amount < :cursorAmount OR (bid.amount = :cursorAmount AND (bid.createdAt < :cursorCreatedAt OR (bid.createdAt = :cursorCreatedAt AND bid.id < :cursorId))))',
          { cursorAmount, cursorCreatedAt, cursorId: decoded.id },
        )
        .orderBy('bid.amount', 'DESC')
        .addOrderBy('bid.createdAt', 'DESC')
        .addOrderBy('bid.id', 'DESC')
        .take(safeLimit + 1);

      const rows = await qb.getMany();
      const hasMore = rows.length > safeLimit;
      const pageItems = hasMore ? rows.slice(0, safeLimit) : rows;
      const last = pageItems[pageItems.length - 1];

      return {
        data: pageItems.map(mapBidder),
        limit: safeLimit,
        nextCursor:
          hasMore && last
            ? encodeCursor({
                v: Number(last.amount),
                t: new Date(last.createdAt).toISOString(),
                id: last.id,
              })
            : null,
        hasMore,
      };
    }

    const safePage = Math.max(1, Number(page) || 1);
    const [bids, total] = await this.bidsRepository.findAndCount({
      where: { auction: { id: auctionId } },
      relations: ['bidder'],
      order: { amount: 'DESC', createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: bids.map(mapBidder),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async findByUser(userId: string, page: number = 1, limit: number = 20) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [bids, total] = await this.bidsRepository.findAndCount({
      where: { bidder: { id: userId } },
      relations: ['auction'],
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: bids.map((b) => {
        if (!b.auction) return b;
        const { reservePrice: _rp, ...safeAuction } = b.auction as any;
        return {
          ...b,
          auction: {
            ...safeAuction,
            hasReservePrice:
              b.auction.reservePrice !== null && b.auction.reservePrice !== undefined,
          },
        };
      }),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }
}
