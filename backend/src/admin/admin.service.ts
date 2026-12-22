import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  Optional,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, ILike, IsNull } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { User, UserRole } from '../users/user.entity';
import { RefreshToken } from '../auth/refresh-token.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { NotificationType } from '../notifications/notification.entity';
import { AuctionsGateway } from '../auctions/auctions.gateway';
import { sanitizeAuction } from '../common/utils/auction-sanitizer.util';
import { escapeLikePattern } from '../common/utils/sql.util';
import { WS_USER_BANNED_KEY_PREFIX } from '../common/utils/ws-auth.util';

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Auction)
    private auctionsRepository: Repository<Auction>,
    private dataSource: DataSource,
    // BUG-07: Inject queue so we can remove scheduled endAuction jobs on cancel
    @InjectQueue('auctions') private auctionsQueue: Queue,
    private notificationsService: NotificationsService,
    private notificationsGateway: NotificationsGateway,
    private auctionsGateway: AuctionsGateway,
    @Optional() @Inject('REDIS_CLIENT') private readonly redis?: Redis,
  ) {}

  async getStats() {
    const totalUsers = await this.usersRepository.count();
    const totalAuctions = await this.auctionsRepository.count();

    const activeAuctions = await this.auctionsRepository.count({
      where: { status: AuctionStatus.ACTIVE },
    });
    const soldAuctions = await this.auctionsRepository.count({
      where: { status: AuctionStatus.SOLD },
    });

    const recentUsers = await this.usersRepository.find({
      order: { createdAt: 'DESC' },
      take: 5,
      select: ['id', 'name', 'email', 'createdAt', 'isActive'],
    });

    return {
      totalUsers,
      totalAuctions,
      activeAuctions,
      soldAuctions,
      recentUsers,
    };
  }

  async getAllUsers(page: number = 1, limit: number = 20, search?: string) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const trimmedSearch = search?.trim();
    const escapedSearch = trimmedSearch ? escapeLikePattern(trimmedSearch) : '';
    const where = escapedSearch
      ? [{ name: ILike(`%${escapedSearch}%`) }, { email: ILike(`%${escapedSearch}%`) }]
      : undefined;

    const [users, total] = await this.usersRepository.findAndCount({
      ...(where ? { where } : {}),
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
      // BUG-05: Exclude password at DB level as defense-in-depth
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        isEmailVerified: true,
        avatarUrl: true,
        sellerRating: true,
        totalRatingsCount: true,
        totalSales: true,
        totalPurchases: true,
        createdAt: true,
        updatedAt: true,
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

  async toggleUserStatus(userId: string): Promise<{ isActive: boolean }> {
    const user = await this.usersRepository.findOneBy({ id: userId });
    if (!user) throw new NotFoundException('User not found');
    // BUG-18: Use ForbiddenException (user exists, operation is not permitted)
    if (user.role === UserRole.ADMIN)
      throw new ForbiddenException('Cannot change status of admin users');

    user.isActive = !user.isActive;
    if (!user.isActive) {
      user.refreshToken = null;
      if (typeof this.dataSource?.getRepository === 'function') {
        await this.dataSource
          .getRepository(RefreshToken)
          .update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() });
      }
      if (this.redis) {
        await this.redis
          .set(`${WS_USER_BANNED_KEY_PREFIX}${user.id}`, '1', 'EX', 86400)
          .catch(() => null);
      }
      (this.notificationsGateway?.server as any)
        ?.in?.(`user-${user.id}`)
        ?.disconnectSockets?.(true);
    } else if (this.redis) {
      await this.redis.del(`${WS_USER_BANNED_KEY_PREFIX}${user.id}`).catch(() => null);
    }
    await this.usersRepository.save(user);

    return { isActive: user.isActive };
  }

  async cancelAuction(auctionId: string): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let saved: Auction;
    let prevEndTimeMs: number | null = null;

    try {
      const auction = await queryRunner.manager.findOne(Auction, {
        where: { id: auctionId },
        lock: { mode: 'pessimistic_write', tables: ['auctions'] },
        relations: ['creator'],
      });
      if (!auction) throw new NotFoundException('Auction not found');
      if (auction.status === AuctionStatus.SOLD) {
        throw new BadRequestException('Cannot cancel an auction that has already been sold');
      }
      if (auction.status === AuctionStatus.CANCELLED) {
        await queryRunner.rollbackTransaction();
        return;
      }

      prevEndTimeMs = auction.endTime ? new Date(auction.endTime).getTime() : null;
      auction.status = AuctionStatus.CANCELLED;
      saved = await queryRunner.manager.save(Auction, auction);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Remove scheduled BullMQ jobs after DB commit
    if (prevEndTimeMs !== null) {
      await this.auctionsQueue.remove(`auction-${auctionId}-${prevEndTimeMs}`).catch(() => null);
    }
    await this.auctionsQueue.remove(`auction-${auctionId}`).catch(() => null);
    await this.auctionsQueue.remove(`activate-auction-${auctionId}`).catch(() => null);

    // Notify connected clients via WebSocket
    if (this.auctionsGateway?.server) {
      this.auctionsGateway.server
        .to(`auction-${auctionId}`)
        .emit('auctionEnded', sanitizeAuction(saved));
    }

    if (saved.creator?.id) {
      try {
        const notif = await this.notificationsService.create(
          saved.creator.id,
          NotificationType.AUCTION_ENDING,
          `Your auction "${saved.title}" was cancelled by an administrator.`,
          saved.id,
        );
        this.notificationsGateway.sendNotificationToUser(saved.creator.id, notif);
      } catch {
        // Notification failure should not block admin action
      }
    }

    if (typeof this.dataSource?.getRepository === 'function') {
      try {
        const qb = this.dataSource
          .getRepository(Bid)
          .createQueryBuilder('bid')
          .select('DISTINCT bid.bidderId', 'bidderId')
          .where('bid.auctionId = :auctionId', { auctionId: saved.id });

        if (saved.creator?.id) {
          qb.andWhere('bid.bidderId != :creatorId', { creatorId: saved.creator.id });
        }

        const bidderRows: Array<{ bidderId: string }> = await qb.getRawMany();
        for (const row of bidderRows) {
          if (!row.bidderId) continue;
          try {
            const bidderNotif = await this.notificationsService.create(
              row.bidderId,
              NotificationType.AUCTION_LOST,
              `The auction "${saved.title}" you bid on was cancelled by an administrator.`,
              saved.id,
            );
            this.notificationsGateway.sendNotificationToUser(row.bidderId, bidderNotif);
          } catch {
            // Individual bidder notification failure should not skip remaining bidders
          }
        }
      } catch {
        // Notification query failure should not block admin action
      }
    }
  }
}
