import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { Notification, NotificationType } from './notification.entity';

describe('NotificationsService', () => {
  let service: NotificationsService;

  const repo = {
    create: jest.fn((x) => x),
    save: jest.fn((x) => Promise.resolve(x)),
    count: jest.fn(),
    findAndCount: jest.fn(),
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
});
