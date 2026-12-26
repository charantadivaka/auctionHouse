import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { Notification, NotificationType } from './notification.entity';
import { encodeCursor } from '../common/utils/cursor.util';

describe('NotificationsService', () => {
  let service: NotificationsService;

  const repo = {
    create: jest.fn((x) => x),
    save: jest.fn((x) => Promise.resolve(x)),
    count: jest.fn(),
    findAndCount: jest.fn(),
    createQueryBuilder: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getRepositoryToken(Notification), useValue: repo },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  it('returns unread notification count for a user', async () => {
    repo.count.mockResolvedValue(4);
    const count = await service.getUnreadCount('user-1');
    expect(repo.count).toHaveBeenCalledWith({
      where: { user: { id: 'user-1' }, isRead: false },
    });
    expect(count).toBe(4);
  });

  it('returns paginated notifications with metadata', async () => {
    const items = [{ id: 'n-1', message: 'You were outbid' }];
    repo.findAndCount.mockResolvedValue([items, 25]);

    const res = await service.findByUser('user-1', true, 2, 10);

    expect(repo.findAndCount).toHaveBeenCalledWith({
      where: { user: { id: 'user-1' }, isRead: false },
      order: { createdAt: 'DESC' },
      skip: 10,
      take: 10,
    });
    expect(res).toEqual({
      data: items,
      total: 25,
      page: 2,
      limit: 10,
      totalPages: 3,
    });
  });

  it('throws NotFoundException when marking missing notification as read', async () => {
    repo.findOne.mockResolvedValue(null);
    await expect(service.markAsRead('missing', 'user-1')).rejects.toThrow(NotFoundException);
  });

  it('coerces falsy relatedAuctionId to null when creating notifications', async () => {
    await service.create('user-1', NotificationType.NEW_BID, 'New bid', '');
    expect(repo.create).toHaveBeenCalledWith({
      user: { id: 'user-1' },
      type: NotificationType.NEW_BID,
      message: 'New bid',
      relatedAuctionId: null,
    });
  });

  it('supports keyset cursor pagination on findByUser()', async () => {
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    const id3 = '33333333-3333-4333-8333-333333333333';
    const qb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        { id: id2, createdAt: new Date('2026-12-01T10:00:00Z') },
        { id: id3, createdAt: new Date('2026-12-01T09:00:00Z') },
      ]),
    };
    repo.createQueryBuilder.mockReturnValueOnce(qb);

    const cursor = encodeCursor({ v: '2026-12-01T11:00:00.000Z', id: id1 });
    const res = await service.findByUser('user-1', true, 1, 1, cursor);

    expect(qb.andWhere).toHaveBeenCalledWith('notification.isRead = false');
    expect(res.hasMore).toBe(true);
    expect(res.data).toHaveLength(1);
    expect(res.nextCursor).toBeTruthy();
  });
});
