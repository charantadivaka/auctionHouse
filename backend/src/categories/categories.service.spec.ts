import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CategoriesService } from './categories.service';
import { Category } from './category.entity';

describe('CategoriesService (P2 Redis caching)', () => {
  let service: CategoriesService;

  const repo = {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    create: jest.fn((x) => x),
    save: jest.fn((x) => Promise.resolve({ id: 'cat-1', ...x })),
    upsert: jest.fn(),
  };

  const redis = {
    get: jest.fn(),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CategoriesService,
        { provide: getRepositoryToken(Category), useValue: repo },
        { provide: 'REDIS_CLIENT', useValue: redis },
      ],
    }).compile();

    service = module.get<CategoriesService>(CategoriesService);
  });

  it('should return cached categories on Redis hit without querying DB', async () => {
    const cached = [{ id: 'cat-1', name: 'Art', slug: 'art' }];
    redis.get.mockResolvedValueOnce(JSON.stringify(cached));

    const result = await service.findAll();
    expect(result).toEqual(cached);
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('should fall back to DB if Redis throws and populate cache on miss', async () => {
    const dbCats = [{ id: 'cat-1', name: 'Electronics', slug: 'electronics' }];
    redis.get.mockRejectedValueOnce(new Error('Redis down'));
    repo.find.mockResolvedValueOnce(dbCats);

    const result = await service.findAll();
    expect(result).toEqual(dbCats);
    expect(repo.find).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalled();
  });

  it('should invalidate categories cache on create()', async () => {
    repo.findOne.mockResolvedValueOnce(null);
    await service.create({ name: 'Books', slug: 'books' });
    expect(redis.del).toHaveBeenCalledWith('categories:all');
  });
});
