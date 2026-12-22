import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BidsService } from './bids.service';
import { Bid } from './bid.entity';

describe('BidsService', () => {
  let service: BidsService;

  const bidsRepo = {
    findAndCount: jest.fn(),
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
});
