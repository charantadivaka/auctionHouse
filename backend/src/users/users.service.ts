import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { User } from './user.entity';
import { Follow } from './follow.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Auction)
    private auctionsRepository: Repository<Auction>,
    @InjectRepository(Bid)
    private bidsRepository: Repository<Bid>,
    @InjectRepository(Follow)
    private followRepository: Repository<Follow>,
    private dataSource: DataSource,
  ) {}

  async findAll(page: number = 1, limit: number = 20) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [users, total] = await this.usersRepository.findAndCount({
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        avatarUrl: true,
        sellerRating: true,
        totalRatingsCount: true,
        totalSales: true,
        totalPurchases: true,
        createdAt: true,
        followersCount: true,
        followingCount: true,
      },
    });
    return {
      data: users,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async findOne(id: string): Promise<User> {
    const user = await this.usersRepository.findOneBy({ id });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  async updateProfile(id: string, dto: UpdateProfileDto): Promise<User> {
    const user = await this.findOne(id);

    if (dto.name !== undefined) user.name = dto.name;
    if (dto.bio !== undefined) user.bio = dto.bio;
    if (dto.location !== undefined) user.location = dto.location;
    if (dto.phone !== undefined) user.phone = dto.phone;
    if (dto.avatarUrl !== undefined) user.avatarUrl = dto.avatarUrl;

    return this.usersRepository.save(user);
  }

  async getDashboardStats(id: string) {
    const user = await this.usersRepository.findOneBy({ id });
    if (!user) throw new NotFoundException('User not found');

    const [activeListings, soldListings, activeBids, wonAuctions] = await Promise.all([
      this.auctionsRepository.count({
        where: { creator: { id }, status: AuctionStatus.ACTIVE },
      }),
      this.auctionsRepository.count({
        where: { creator: { id }, status: AuctionStatus.SOLD },
      }),
      this.bidsRepository.count({
        where: { bidder: { id }, auction: { status: AuctionStatus.ACTIVE } },
      }),
      this.bidsRepository.count({
        where: { bidder: { id }, isWinningBid: true },
      }),
    ]);

    return {
      activeListings,
      soldListings,
      activeBids,
      wonAuctions,
      totalSales: user.totalSales,
      totalPurchases: user.totalPurchases,
      sellerRating: user.sellerRating,
      totalRatingsCount: user.totalRatingsCount,
    };
  }

  async getAuctionHistory(userId: string, page: number = 1, limit: number = 10) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
    const [auctions, total] = await this.auctionsRepository.findAndCount({
      where: { creator: { id: userId } },
      relations: ['category'],
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    const sanitized = auctions.map(({ reservePrice: _rp, ...rest }) => ({
      ...rest,
      hasReservePrice: _rp !== null && _rp !== undefined,
    }));
    return {
      data: sanitized,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async followUser(followerId: string, followingId: string) {
    if (followerId === followingId) throw new BadRequestException('You cannot follow yourself');

    return this.dataSource.transaction(async (manager) => {
      const targetUser = await manager.findOneBy(User, { id: followingId });
      if (!targetUser) throw new NotFoundException('User not found');

      const existing = await manager.findOne(Follow, {
        where: { follower: { id: followerId }, following: { id: followingId } },
      });
      if (existing) throw new ConflictException('Already following this user');

      const follow = manager.create(Follow, {
        follower: { id: followerId } as User,
        following: { id: followingId } as User,
      });
      await manager.save(Follow, follow);

      await manager.increment(User, { id: followerId }, 'followingCount', 1);
      await manager.increment(User, { id: followingId }, 'followersCount', 1);

      return { message: 'Following successfully' };
    });
  }

  async unfollowUser(followerId: string, followingId: string) {
    return this.dataSource.transaction(async (manager) => {
      const result = await manager.delete(Follow, {
        follower: { id: followerId },
        following: { id: followingId },
      });
      if (!result.affected) {
        throw new NotFoundException('You are not following this user');
      }

      await manager
        .createQueryBuilder()
        .update(User)
        .set({ followingCount: () => 'GREATEST("followingCount" - 1, 0)' })
        .where('id = :id', { id: followerId })
        .execute();
      await manager
        .createQueryBuilder()
        .update(User)
        .set({ followersCount: () => 'GREATEST("followersCount" - 1, 0)' })
        .where('id = :id', { id: followingId })
        .execute();

      return { message: 'Unfollowed successfully' };
    });
  }

  async isFollowing(followerId: string, followingId: string): Promise<boolean> {
    const follow = await this.followRepository.findOne({
      where: { follower: { id: followerId }, following: { id: followingId } },
    });
    return !!follow;
  }

  sanitizePublicUser(user: User) {
    return {
      id: user.id,
      name: user.name,
      avatarUrl: user.avatarUrl ?? null,
      bio: user.bio ?? null,
      location: user.location ?? null,
      followersCount: user.followersCount ?? 0,
      followingCount: user.followingCount ?? 0,
      sellerRating: user.sellerRating ?? 0,
      totalRatingsCount: user.totalRatingsCount ?? 0,
      totalSales: user.totalSales ?? 0,
      totalPurchases: user.totalPurchases ?? 0,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt,
    };
  }

  private async getFollowList(
    where: Record<string, unknown>,
    relation: 'follower' | 'following',
    page = 1,
    limit = 20,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const [follows, total] = await this.followRepository.findAndCount({
      where,
      relations: [relation],
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    return {
      data: follows.map((f) => this.sanitizePublicUser(f[relation])),
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async getFollowers(userId: string, page = 1, limit = 20) {
    return this.getFollowList({ following: { id: userId } }, 'follower', page, limit);
  }

  async getFollowing(userId: string, page = 1, limit = 20) {
    return this.getFollowList({ follower: { id: userId } }, 'following', page, limit);
  }
}
