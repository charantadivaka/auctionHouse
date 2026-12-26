import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification, NotificationType } from './notification.entity';
import { decodeCursor, encodeCursor } from '../common/utils/cursor.util';

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private notificationsRepository: Repository<Notification>,
  ) {}

  async create(
    userId: string,
    type: NotificationType,
    message: string,
    relatedAuctionId?: string | null,
  ): Promise<Notification> {
    const notification = this.notificationsRepository.create({
      user: { id: userId },
      type,
      message,
      relatedAuctionId: relatedAuctionId || null,
    });
    return this.notificationsRepository.save(notification);
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.notificationsRepository.count({
      where: { user: { id: userId }, isRead: false },
    });
  }

  async findByUser(
    userId: string,
    unreadOnly: boolean = false,
    page: number = 1,
    limit: number = 50,
    cursor?: string,
  ): Promise<{
    data: Notification[];
    total?: number;
    page?: number;
    limit: number;
    totalPages?: number;
    nextCursor?: string | null;
    hasMore?: boolean;
  }> {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));

    if (cursor) {
      const decoded = decodeCursor(cursor);
      const cursorCreatedAt = new Date(String(decoded.v));
      const qb = this.notificationsRepository
        .createQueryBuilder('notification')
        .where('notification.userId = :userId', { userId })
        .andWhere(
          '(notification.createdAt < :cursorCreatedAt OR (notification.createdAt = :cursorCreatedAt AND notification.id < :cursorId))',
          { cursorCreatedAt, cursorId: decoded.id },
        )
        .orderBy('notification.createdAt', 'DESC')
        .addOrderBy('notification.id', 'DESC')
        .take(safeLimit + 1);

      if (unreadOnly) {
        qb.andWhere('notification.isRead = false');
      }

      const rows = await qb.getMany();
      const hasMore = rows.length > safeLimit;
      const data = hasMore ? rows.slice(0, safeLimit) : rows;
      const last = data[data.length - 1];

      return {
        data,
        limit: safeLimit,
        nextCursor:
          hasMore && last
            ? encodeCursor({ v: new Date(last.createdAt).toISOString(), id: last.id })
            : null,
        hasMore,
      };
    }

    const safePage = Math.max(1, Number(page) || 1);
    const where: any = { user: { id: userId } };
    if (unreadOnly) {
      where.isRead = false;
    }
    const [data, total] = await this.notificationsRepository.findAndCount({
      where,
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

  async markAsRead(id: string, userId: string): Promise<void> {
    const notification = await this.notificationsRepository.findOne({
      where: { id, user: { id: userId } },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    notification.isRead = true;
    await this.notificationsRepository.save(notification);
  }

  async markAllAsRead(userId: string): Promise<void> {
    await this.notificationsRepository.update(
      { user: { id: userId }, isRead: false },
      { isRead: true },
    );
  }
}
