import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Rating } from './rating.entity';
import { User } from '../users/user.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { CreateRatingDto } from './dto/create-rating.dto';

@Injectable()
export class RatingsService {
  constructor(
    @InjectRepository(Rating)
    private ratingsRepository: Repository<Rating>,
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Auction)
    private auctionsRepository: Repository<Auction>,
    private dataSource: DataSource,
  ) {}

  async create(reviewerId: string, dto: CreateRatingDto): Promise<Rating> {
    if (reviewerId === dto.sellerId) {
      throw new BadRequestException('You cannot rate yourself');
    }

    return this.dataSource.transaction(async (manager) => {
      const auction = await manager.findOne(Auction, {
        where: { id: dto.auctionId },
        relations: ['creator'],
      });

      if (!auction) throw new NotFoundException('Auction not found');
      if (auction.status !== AuctionStatus.SOLD)
        throw new BadRequestException('Auction is not sold yet');
      if (auction.winnerId !== reviewerId)
        throw new ForbiddenException('Only the winner can review the seller for this auction');
      if (auction.creator.id !== dto.sellerId) throw new BadRequestException('Seller ID mismatch');

      const existing = await manager.findOne(Rating, {
        where: { reviewer: { id: reviewerId }, auction: { id: dto.auctionId } },
      });

      if (existing) {
        throw new ConflictException('You have already rated this seller for this auction');
      }

      const rating = manager.create(Rating, {
        reviewer: { id: reviewerId },
        seller: { id: dto.sellerId },
        auction: { id: dto.auctionId },
        stars: dto.stars,
        comment: dto.comment,
      });

      const savedRating = await manager.save(Rating, rating);

      // Compute seller's updated average rating via SQL aggregation inside the transaction
      const stats = await manager
        .createQueryBuilder(Rating, 'r')
        .select('COUNT(r.id)', 'cnt')
        .addSelect('COALESCE(AVG(r.stars), 0)', 'avg')
        .where('r.sellerId = :sellerId', { sellerId: dto.sellerId })
        .getRawOne();

      const totalRatingsCount = parseInt(stats?.cnt ?? '0', 10);
      const sellerRating = Number(parseFloat(stats?.avg ?? '0').toFixed(2));

      await manager.update(User, { id: dto.sellerId }, { totalRatingsCount, sellerRating });

      return savedRating;
    });
  }

  async getMyRatingForAuction(reviewerId: string, auctionId: string) {
    return this.ratingsRepository.findOne({
      where: { reviewer: { id: reviewerId }, auction: { id: auctionId } },
    });
  }

  async getBySeller(sellerId: string, page: number = 1, limit: number = 10) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
    const [ratings, total] = await this.ratingsRepository.findAndCount({
      where: { seller: { id: sellerId } },
      relations: ['reviewer', 'auction'],
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data: ratings.map((r) => {
        let safeAuction = r.auction as any;
        if (safeAuction) {
          const { reservePrice: _rp, ...restAuction } = safeAuction;
          safeAuction = {
            ...restAuction,
            hasReservePrice:
              r.auction.reservePrice !== null && r.auction.reservePrice !== undefined,
          };
        }
        return {
          ...r,
          auction: safeAuction,
          reviewer: { id: r.reviewer.id, name: r.reviewer.name, avatarUrl: r.reviewer.avatarUrl },
        };
      }),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }
}
