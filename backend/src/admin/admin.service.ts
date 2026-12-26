import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { Redis } from 'ioredis';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, ILike, IsNull } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { User, UserRole } from '../users/user.entity';
import { RefreshToken } from '../auth/refresh-token.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { Bid } from '../bids/bid.entity';
import { AuditLog } from './audit-log.entity';
import { AdminAuditLogsQueryDto } from './dto/admin-audit-logs-query.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { AuctionsGateway } from '../auctions/auctions.gateway';
import { enqueueOutboxEvent } from '../outbox/outbox.helper';
import { OUTBOX_AGGREGATE_AUCTION, OutboxEventType } from '../outbox/outbox-event.types';
import { OutboxRelayService } from '../outbox/outbox-relay.service';
import { sanitizeAuction } from '../common/utils/auction-sanitizer.util';
import { escapeLikePattern } from '../common/utils/sql.util';
import { WS_USER_BANNED_KEY_PREFIX } from '../common/utils/ws-auth.util';

export interface AdminActionMeta {
  actorId?: string | null;
  reason?: string | null;
  ipAddress?: string | null;
}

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
    @Optional() private readonly outboxRelayService?: OutboxRelayService,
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

  async toggleUserStatus(
    userId: string,
    meta: AdminActionMeta = {},
  ): Promise<{ isActive: boolean }> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let nextIsActive = false;
    try {
      const user = await queryRunner.manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw new NotFoundException('User not found');
      // BUG-18: Use ForbiddenException (user exists, operation is not permitted)
      if (user.role === UserRole.ADMIN)
        throw new ForbiddenException('Cannot change status of admin users');

      const previousIsActive = user.isActive;
      nextIsActive = !user.isActive;
      user.isActive = nextIsActive;
      if (!nextIsActive) {
        user.refreshToken = null;
        await queryRunner.manager.update(
          RefreshToken,
          { userId: user.id, revokedAt: IsNull() },
          { revokedAt: new Date() },
        );
      }

      await queryRunner.manager.save(User, user);

      const auditEntry = queryRunner.manager.create(AuditLog, {
        id: randomUUID(),
        actorId: meta.actorId ?? null,
        action: 'user.status_toggled',
        targetType: 'user',
        targetId: user.id,
        beforeState: { isActive: previousIsActive },
        afterState: { isActive: nextIsActive },
        reason: meta.reason?.trim() || null,
        ipAddress: meta.ipAddress?.slice(0, 64) || null,
      });
      await queryRunner.manager.save(AuditLog, auditEntry);

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Apply Redis ban marker and disconnect active sockets only after DB commit succeeds
    if (!nextIsActive) {
      if (this.redis) {
        await this.redis
          .set(`${WS_USER_BANNED_KEY_PREFIX}${userId}`, '1', 'EX', 86400)
          .catch(() => null);
      }
      (this.notificationsGateway?.server as any)?.in?.(`user-${userId}`)?.disconnectSockets?.(true);
    } else if (this.redis) {
      await this.redis.del(`${WS_USER_BANNED_KEY_PREFIX}${userId}`).catch(() => null);
    }

    return { isActive: nextIsActive };
  }

  async cancelAuction(auctionId: string, meta: AdminActionMeta = {}): Promise<void> {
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

      const previousStatus = auction.status;
      prevEndTimeMs = auction.endTime ? new Date(auction.endTime).getTime() : null;
      auction.status = AuctionStatus.CANCELLED;
      saved = await queryRunner.manager.save(Auction, auction);

      let bidderIds: string[] = [];
      if (typeof queryRunner.manager.createQueryBuilder === 'function') {
        const qb = queryRunner.manager
          .createQueryBuilder(Bid, 'bid')
          .select('DISTINCT bid.bidderId', 'bidderId')
          .where('bid.auctionId = :auctionId', { auctionId: saved.id });
        if (saved.creator?.id) {
          qb.andWhere('bid.bidderId != :creatorId', { creatorId: saved.creator.id });
        }
        const bidderRows: Array<{ bidderId: string }> = await qb.getRawMany();
        bidderIds = bidderRows.map((row) => row.bidderId).filter(Boolean);
      }

      await enqueueOutboxEvent(queryRunner.manager, {
        aggregateType: OUTBOX_AGGREGATE_AUCTION,
        aggregateId: saved.id,
        eventType: OutboxEventType.AUCTION_CANCELLED,
        payload: {
          auctionId: saved.id,
          auctionTitle: saved.title,
          sellerId: saved.creator?.id ?? null,
          prevEndTimeMs,
          bidderIds,
          cancelledBy: 'admin',
        },
      });

      const auditEntry = queryRunner.manager.create(AuditLog, {
        id: randomUUID(),
        actorId: meta.actorId ?? null,
        action: 'auction.cancelled',
        targetType: 'auction',
        targetId: saved.id,
        beforeState: { status: previousStatus },
        afterState: { status: AuctionStatus.CANCELLED },
        reason: meta.reason?.trim() || null,
        ipAddress: meta.ipAddress?.slice(0, 64) || null,
      });
      await queryRunner.manager.save(AuditLog, auditEntry);

      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw error;
    } finally {
      await queryRunner.release();
    }

    // Notify connected clients via WebSocket immediately
    if (this.auctionsGateway?.server) {
      this.auctionsGateway.server
        .to(`auction-${auctionId}`)
        .emit('auctionEnded', sanitizeAuction(saved));
    }

    // Opportunistic immediate drain after commit; failures are safely retried by OutboxProcessor
    await this.outboxRelayService?.processPendingEvents().catch(() => null);
  }

  async getAuditLogs(query: AdminAuditLogsQueryDto) {
    const safePage = Math.max(1, Number(query.page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const where: Record<string, string> = {};
    if (query.action?.trim()) where.action = query.action.trim();
    if (query.targetType?.trim()) where.targetType = query.targetType.trim();
    if (query.targetId) where.targetId = query.targetId;
    if (query.actorId) where.actorId = query.actorId;

    const [data, total] = await this.dataSource.getRepository(AuditLog).findAndCount({
      ...(Object.keys(where).length > 0 ? { where } : {}),
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }
}
