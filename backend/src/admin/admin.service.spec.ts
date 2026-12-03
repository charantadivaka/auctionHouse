import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { DataSource } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { User, UserRole } from '../users/user.entity';
import { Auction, AuctionStatus } from '../auctions/auction.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { AuctionsGateway } from '../auctions/auctions.gateway';

describe('AdminService (P1 guards)', () => {
  let service: AdminService;

  const usersRepo = {
    count: jest.fn(),
    find: jest.fn(),
    findAndCount: jest.fn(),
    findOneBy: jest.fn(),
    save: jest.fn((x) => Promise.resolve(x)),
  };

  const auctionsRepo = {
    count: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const queue = {
    remove: jest.fn().mockResolvedValue(null),
  };

  const dataSource = {
    createQueryRunner: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: getRepositoryToken(Auction), useValue: auctionsRepo },
        { provide: DataSource, useValue: dataSource },
        { provide: getQueueToken('auctions'), useValue: queue },
        { provide: NotificationsService, useValue: { create: jest.fn() } },
        { provide: NotificationsGateway, useValue: { sendNotificationToUser: jest.fn() } },
        {
          provide: AuctionsGateway,
          useValue: { server: { to: jest.fn().mockReturnThis(), emit: jest.fn() } },
        },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should reject cancelling an already SOLD auction', async () => {
    const qr = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {
        findOne: jest.fn().mockResolvedValue({
          id: 'auction-1',
          status: AuctionStatus.SOLD,
        }),
        save: jest.fn(),
      },
    };
    dataSource.createQueryRunner.mockReturnValueOnce(qr);

    await expect(service.cancelAuction('auction-1')).rejects.toThrow(BadRequestException);
    expect(qr.rollbackTransaction).toHaveBeenCalled();
  });

  it('should clear refreshToken when suspending a non-admin user', async () => {
    usersRepo.findOneBy.mockResolvedValue({
      id: 'user-1',
      role: UserRole.USER,
      isActive: true,
      refreshToken: 'hashed-token',
    });

    const result = await service.toggleUserStatus('user-1');
    expect(result.isActive).toBe(false);
    expect(usersRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false, refreshToken: null }),
    );
  });
});
