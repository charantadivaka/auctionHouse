import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Bid } from './bid.entity';

@Injectable()
export class BidsService {
  constructor(
    @InjectRepository(Bid)
    private bidsRepository: Repository<Bid>,
  ) {}

  async findByAuction(auctionId: string, page: number = 1, limit: number = 20) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [bids, total] = await this.bidsRepository.findAndCount({
      where: { auction: { id: auctionId } },
      relations: ['bidder'],
      order: { amount: 'DESC', createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: bids.map((b) => ({
        ...b,
        bidder: b.bidder
          ? { id: b.bidder.id, name: b.bidder.name, avatarUrl: b.bidder.avatarUrl }
          : null,
      })),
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
