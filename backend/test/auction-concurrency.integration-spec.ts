import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import type { Redis } from 'ioredis';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { MailService } from '../src/mail/mail.service';
import { User, UserRole } from '../src/users/user.entity';
import { Auction } from '../src/auctions/auction.entity';
import { Bid } from '../src/bids/bid.entity';
import { Notification } from '../src/notifications/notification.entity';
import { WatchlistItem } from '../src/watchlist/watchlist.entity';
import { checkWsRateLimit, LocalRateEntry } from '../src/common/utils/ws-rate-limit.util';

process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'integration_test_jwt_secret_minimum_32_characters_long';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || 'integration_test_refresh_secret_minimum_32_chars';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
if (!process.env.REDIS_HOST || process.env.REDIS_HOST === 'localhost') {
  process.env.REDIS_HOST = '127.0.0.1';
}

describe('Postgres & Redis Integration + Concurrency (E2E)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let redis: Redis;
  let jwtService: JwtService;
  let configService: ConfigService;

  const runId = randomBytes(4).toString('hex');
  const createdUserIds: string[] = [];
  const createdAuctionIds: string[] = [];
  const createdRedisKeys: string[] = [];

  const mailMock = {
    sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
    sendOtp: jest.fn().mockResolvedValue(undefined),
    sendPasswordReset: jest.fn().mockResolvedValue(undefined),
  };

  const signAccessToken = (user: User): string => {
    const secret = configService.get<string>('JWT_SECRET');
    return jwtService.sign(
      { sub: user.id, email: user.email, role: user.role, type: 'access' },
      { secret, expiresIn: '15m' },
    );
  };

  const createVerifiedUser = async (name: string, email: string): Promise<User> => {
    const repo = dataSource.getRepository(User);
    const password = await bcrypt.hash('TestPass123!', 10);
    const saved = await repo.save(
      repo.create({
        name,
        email,
        password,
        role: UserRole.USER,
        isActive: true,
        isEmailVerified: true,
      }),
    );
    createdUserIds.push(saved.id);
    return saved;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue(mailMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    dataSource = app.get(DataSource);
    redis = app.get<Redis>('REDIS_CLIENT');
    jwtService = app.get(JwtService);
    configService = app.get(ConfigService);
  }, 90000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      if (createdAuctionIds.length > 0) {
        await dataSource
          .getRepository(Auction)
          .createQueryBuilder()
          .delete()
          .where('id IN (:...ids)', { ids: createdAuctionIds })
          .execute()
          .catch(() => null);
      }
      if (createdUserIds.length > 0) {
        await dataSource
          .getRepository(User)
          .createQueryBuilder()
          .delete()
          .where('id IN (:...ids)', { ids: createdUserIds })
          .execute()
          .catch(() => null);
      }
    }
    if (redis && createdRedisKeys.length > 0) {
      await redis.del(...createdRedisKeys).catch(() => null);
    }
    if (app) {
      await app.close();
    }
  }, 60000);

  it('GET /health reports database and Redis up', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        status: 'ok',
        database: 'up',
        redis: 'up',
      }),
    );
  });

  it('completes register -> verify-email -> login -> verify-otp against real Postgres and Redis', async () => {
    const email = `reg-${runId}@example.com`;
    const regRes = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'Integration User', email, password: 'Password123!' })
      .expect(201);

    expect(regRes.body.email).toBe(email);
    expect(mailMock.sendVerificationEmail).toHaveBeenCalledTimes(1);

    const registered = await dataSource.getRepository(User).findOneBy({ email });
    expect(registered).toBeTruthy();
    createdUserIds.push(registered!.id);
    expect(registered!.isEmailVerified).toBe(false);

    // Unverified login must fail
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(401);

    // Extract verification token from mailed link
    const verifyUrl = new URL(mailMock.sendVerificationEmail.mock.calls[0][1]);
    const token = verifyUrl.searchParams.get('token');
    expect(token).toBeTruthy();

    await request(app.getHttpServer())
      .post('/auth/verify-email')
      .send({ email, token })
      .expect(200);

    // Step 1 login sends OTP via Redis
    const loginRes = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(200);

    expect(loginRes.body.requiresOtp).toBe(true);
    expect(mailMock.sendOtp).toHaveBeenCalledTimes(1);
    const otpCode = mailMock.sendOtp.mock.calls[0][1];

    // Step 2 OTP verify sets HttpOnly refresh cookie + returns access JWT
    const otpRes = await request(app.getHttpServer())
      .post('/auth/verify-otp')
      .send({ email, otp: otpCode, challengeToken: loginRes.body.challengeToken })
      .expect(200);

    expect(otpRes.body.token).toBeTruthy();
    const rawCookies = otpRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(rawCookies)
      ? rawCookies.join(';')
      : String(rawCookies || '');
    expect(cookieHeader).toContain('refreshToken=');

    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${otpRes.body.token}`)
      .expect(200);
  });

  it('validates PaginationQueryDto and serializes concurrent bids safely with pessimistic locking', async () => {
    const seller = await createVerifiedUser('Seller', `seller-${runId}@example.com`);
    const bidderA = await createVerifiedUser('Bidder A', `biddera-${runId}@example.com`);
    const bidderB = await createVerifiedUser('Bidder B', `bidderb-${runId}@example.com`);

    const sellerToken = signAccessToken(seller);
    const tokenA = signAccessToken(bidderA);
    const tokenB = signAccessToken(bidderB);

    // Pagination DTO validation check via AllExceptionsFilter
    await request(app.getHttpServer()).get('/auctions?page=0&limit=10').expect(400);

    const endTime = new Date(Date.now() + 3600_000).toISOString();
    const createRes = await request(app.getHttpServer())
      .post('/auctions')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        title: `Concurrent Watch ${runId}`,
        description: 'Testing Postgres pessimistic_write row locking under concurrent bids.',
        startingPrice: 100,
        minBidIncrement: 10,
        reservePrice: 150,
        endTime,
      })
      .expect(201);

    const auctionId = createRes.body.id;
    createdAuctionIds.push(auctionId);

    // Reserve price hidden from non-seller, exposed to seller
    const publicView = await request(app.getHttpServer())
      .get(`/auctions/${auctionId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(publicView.body.reservePrice).toBeUndefined();
    expect(publicView.body.hasReservePrice).toBe(true);

    // 1. Concurrent equal opening bids ($100 vs $100) -> strictly 1 succeeds, 1 rejected (400)
    const [resA, resB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/auctions/${auctionId}/bid`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ amount: 100 }),
      request(app.getHttpServer())
        .post(`/auctions/${auctionId}/bid`)
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ amount: 100 }),
    ]);

    const equalStatuses = [resA.status, resB.status].sort();
    expect(equalStatuses).toEqual([201, 400]);

    // 2. Concurrent burst of escalating bids ($120, $130, $140, $150, $160)
    const burstAmounts = [120, 130, 140, 150, 160];
    const burstResponses = await Promise.all(
      burstAmounts.map((amount, idx) =>
        request(app.getHttpServer())
          .post(`/auctions/${auctionId}/bid`)
          .set('Authorization', `Bearer ${idx % 2 === 0 ? tokenA : tokenB}`)
          .send({ amount }),
      ),
    );

    expect(burstResponses.every((r) => r.status === 201 || r.status === 400)).toBe(true);
    const burstSuccessCount = burstResponses.filter((r) => r.status === 201).length;
    expect(burstSuccessCount).toBeGreaterThanOrEqual(1);

    const dbAuction = await dataSource.getRepository(Auction).findOneBy({ id: auctionId });
    const dbBids = await dataSource.getRepository(Bid).find({
      where: { auction: { id: auctionId } },
      order: { amount: 'DESC' },
    });

    expect(dbBids.length).toBe(1 + burstSuccessCount);
    expect(dbAuction!.bidsCount).toBe(dbBids.length);
    expect(Number(dbAuction!.currentPrice)).toBe(Number(dbBids[0].amount));
    expect(dbAuction!.isReserveMet).toBe(Number(dbAuction!.currentPrice) >= 150);

    // Watchlist atomic watcherCount check against real Postgres
    await request(app.getHttpServer())
      .post(`/watchlist/${auctionId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);
    let watchedAuction = await dataSource.getRepository(Auction).findOneBy({ id: auctionId });
    expect(watchedAuction!.watcherCount).toBe(1);

    await request(app.getHttpServer())
      .delete(`/watchlist/${auctionId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    watchedAuction = await dataSource.getRepository(Auction).findOneBy({ id: auctionId });
    expect(watchedAuction!.watcherCount).toBe(0);
    const remainingWatchlist = await dataSource
      .getRepository(WatchlistItem)
      .count({ where: { auction: { id: auctionId } } });
    expect(remainingWatchlist).toBe(0);

    // Notifications unread-count & pagination check (seller received NEW_BID notifications)
    const unreadRes = await request(app.getHttpServer())
      .get('/notifications/unread-count')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(unreadRes.body.count).toBeGreaterThanOrEqual(1);

    const notifPage = await request(app.getHttpServer())
      .get('/notifications?page=1&limit=10')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(Array.isArray(notifPage.body.data)).toBe(true);
    expect(notifPage.body.total).toBe(unreadRes.body.count);

    await request(app.getHttpServer())
      .patch('/notifications/read-all')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);

    const unreadAfter = await request(app.getHttpServer())
      .get('/notifications/unread-count')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);
    expect(unreadAfter.body.count).toBe(0);
    expect(
      await dataSource
        .getRepository(Notification)
        .count({ where: { user: { id: seller.id }, isRead: false } }),
    ).toBe(0);
  });

  it('enforces WS rate limits against real Redis with TTL expiration', async () => {
    const key = `ws_rate:integration:${runId}`;
    createdRedisKeys.push(key);
    const localMap = new Map<string, LocalRateEntry>();

    expect(await checkWsRateLimit(redis, localMap, key, 3, 15)).toBe(true);
    expect(await checkWsRateLimit(redis, localMap, key, 3, 15)).toBe(true);
    expect(await checkWsRateLimit(redis, localMap, key, 3, 15)).toBe(true);
    expect(await checkWsRateLimit(redis, localMap, key, 3, 15)).toBe(false);

    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(15);
  });
});
