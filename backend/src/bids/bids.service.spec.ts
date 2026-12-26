import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BidsService } from './bids.service';
import { Bid } from './bid.entity';
import { encodeCursor } from '../common/utils/cursor.util';

describe('BidsService', () => {
  let service: BidsService;

  const bidsRepo = {
    findAndCount: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [BidsService, { provide: getRepositoryToken(Bid), useValue: bidsRepo }],
    }).compile();

    service = module.get<BidsService>(BidsService);
  });

  it('findByAuction sanitizes bidder details and clamps pagination bounds', async () => {
    bidsRepo.findAndCount.mockResolvedValue([
      [
        {
          id: 'b1',
          amount: 150,
          bidder: {
            id: 'u1',
            name: 'Alice',
            avatarUrl: 'https://cdn/a.png',
            email: 'secret@x.com',
          },
        },
        { id: 'b2', amount: 120, bidder: null },
      ],
      2,
    ]);

    const res = await service.findByAuction('auction-1', -2, 500);

    expect(bidsRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { auction: { id: 'auction-1' } },
        order: { amount: 'DESC', createdAt: 'DESC' },
        skip: 0,
        take: 100,
      }),
    );
    expect(res.page).toBe(1);
    expect(res.limit).toBe(100);
    expect(res.data[0].bidder).toEqual({
      id: 'u1',
      name: 'Alice',
      avatarUrl: 'https://cdn/a.png',
    });
    expect(res.data[1].bidder).toBeNull();
  });

  it('findByUser strips reservePrice from auction and handles missing auction relation', async () => {
    bidsRepo.findAndCount.mockResolvedValue([
      [
        { id: 'b1', amount: 300, auction: { id: 'a1', title: 'Watch', reservePrice: 250 } },
        { id: 'b2', amount: 50, auction: null },
      ],
      12,
    ]);

    const res = await service.findByUser('u1', 2, 5);

    expect(bidsRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { bidder: { id: 'u1' } },
        skip: 5,
        take: 5,
      }),
    );
    expect(res.totalPages).toBe(3);
    expect(res.data[0].auction).not.toHaveProperty('reservePrice');
    expect(res.data[0].auction).toEqual(
      expect.objectContaining({ id: 'a1', title: 'Watch', hasReservePrice: true }),
    );
    expect(res.data[1].auction).toBeNull();
  });

  it('findByAuction supports keyset cursor pagination with nextCursor and hasMore', async () => {
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    const id3 = '33333333-3333-4333-8333-333333333333';
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([
        { id: id2, amount: 140, createdAt: new Date('2026-12-01T10:00:00Z'), bidder: null },
        { id: id3, amount: 120, createdAt: new Date('2026-12-01T09:59:00Z'), bidder: null },
      ]),
    };
    bidsRepo.createQueryBuilder.mockReturnValueOnce(qb);

    const cursor = encodeCursor({ v: 150, t: '2026-12-01T10:01:00.000Z', id: id1 });
    const res: any = await service.findByAuction('auction-1', 1, 1, cursor);

    expect(qb.take).toHaveBeenCalledWith(2);
    expect(res.hasMore).toBe(true);
    expect(res.data).toHaveLength(1);
    expect(res.data[0].id).toBe(id2);
    expect(res.nextCursor).toBeTruthy();
  });
});
