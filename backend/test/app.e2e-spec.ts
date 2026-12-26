import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { getQueueToken } from '@nestjs/bullmq';
import { HealthController } from '../src/health/health.controller';
import { AuctionsController } from '../src/auctions/auctions.controller';
import { AuctionsService } from '../src/auctions/auctions.service';
import { AuctionsGateway } from '../src/auctions/auctions.gateway';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../src/common/guards/optional-jwt-auth.guard';
import { RolesGuard } from '../src/common/guards/roles.guard';
import { AdminController } from '../src/admin/admin.controller';
import { AdminService } from '../src/admin/admin.service';
import { UserRole } from '../src/users/user.entity';

describe('API Pipeline & Guards (E2E)', () => {
  let app: INestApplication;

  const dataSourceMock = { query: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
  const queueMock = { client: Promise.resolve({ ping: jest.fn().mockResolvedValue('PONG') }) };
  const auctionsServiceMock = {
    findAll: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, limit: 12, totalPages: 0 }),
    findOne: jest.fn().mockResolvedValue({ id: '11111111-1111-4111-8111-111111111111' }),
    create: jest.fn(),
    remove: jest.fn().mockResolvedValue(undefined),
    placeBidWithMeta: jest.fn(),
    placeProxyBid: jest.fn(),
    getMyProxyBid: jest.fn(),
    buyNow: jest.fn(),
    markAsPaid: jest.fn().mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      status: 'sold',
      paymentStatus: 'paid',
    }),
  };
  const auctionsGatewayServerMock = { to: jest.fn().mockReturnThis(), emit: jest.fn() };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [HealthController, AuctionsController, AdminController],
      providers: [
        { provide: DataSource, useValue: dataSourceMock },
        { provide: getQueueToken('auctions'), useValue: queueMock },
        { provide: AuctionsService, useValue: auctionsServiceMock },
        { provide: AuctionsGateway, useValue: { server: auctionsGatewayServerMock } },
        {
          provide: AdminService,
          useValue: {
            getStats: jest.fn().mockResolvedValue({ totalUsers: 1 }),
            getAuditLogs: jest.fn().mockResolvedValue({
              data: [],
              total: 0,
              page: 1,
              limit: 20,
              totalPages: 0,
            }),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: any) => {
          const req = ctx.switchToHttp().getRequest();
          if (!req.headers.authorization) return false;
          req.user = {
            id: 'user-1',
            role: req.headers['x-test-role'] === 'admin' ? UserRole.ADMIN : UserRole.USER,
          };
          return true;
        },
      })
      .overrideGuard(OptionalJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns 200 when DB and Redis are healthy', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('up');
    expect(res.body.redis).toBe('up');
  });

  it('GET /auctions/:id rejects malformed UUIDs with 400 via ParseUUIDPipe', async () => {
    await request(app.getHttpServer()).get('/auctions/not-a-valid-uuid').expect(400);
  });

  it('POST /auctions rejects unauthenticated requests via JwtAuthGuard', async () => {
    await request(app.getHttpServer()).post('/auctions').send({}).expect(403);
  });

  it('GET /admin/stats blocks non-admin users via RolesGuard', async () => {
    await request(app.getHttpServer())
      .get('/admin/stats')
      .set('Authorization', 'Bearer mock')
      .expect(403);

    await request(app.getHttpServer())
      .get('/admin/stats')
      .set('Authorization', 'Bearer mock')
      .set('x-test-role', 'admin')
      .expect(200);
  });

  it('GET /admin/audit-logs blocks non-admins and returns paginated audit logs for admins', async () => {
    await request(app.getHttpServer())
      .get('/admin/audit-logs')
      .set('Authorization', 'Bearer mock')
      .expect(403);

    const res = await request(app.getHttpServer())
      .get('/admin/audit-logs?page=1&limit=20')
      .set('Authorization', 'Bearer mock')
      .set('x-test-role', 'admin')
      .expect(200);

    expect(res.body).toEqual({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    });
  });

  it('DELETE /auctions/:id emits auctionEnded to room after deleting', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    await request(app.getHttpServer())
      .delete(`/auctions/${auctionId}`)
      .set('Authorization', 'Bearer mock')
      .expect(200);

    expect(auctionsServiceMock.remove).toHaveBeenCalledWith(auctionId, 'user-1', UserRole.USER);
    expect(auctionsGatewayServerMock.to).toHaveBeenCalledWith(`auction-${auctionId}`);
    expect(auctionsGatewayServerMock.emit).toHaveBeenCalledWith('auctionEnded', {
      id: auctionId,
      status: 'cancelled',
    });
  });

  it('POST /auctions/:id/pay emits paymentUpdated to room after marking as paid', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    const res = await request(app.getHttpServer())
      .post(`/auctions/${auctionId}/pay`)
      .set('Authorization', 'Bearer mock')
      .expect(200);

    expect(auctionsServiceMock.markAsPaid).toHaveBeenCalledWith(auctionId, 'user-1');
    expect(res.body.paymentStatus).toBe('paid');
    expect(auctionsGatewayServerMock.to).toHaveBeenCalledWith(`auction-${auctionId}`);
    expect(auctionsGatewayServerMock.emit).toHaveBeenCalledWith('paymentUpdated', {
      id: auctionId,
      status: 'sold',
      paymentStatus: 'paid',
    });
  });

  it('POST /auctions/:id/bid forwards Idempotency-Key and skips broadcast on replay', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    const cached = { id: auctionId, currentPrice: 120, bidsCount: 1 };
    auctionsGatewayServerMock.to.mockClear();
    auctionsGatewayServerMock.emit.mockClear();
    auctionsServiceMock.placeBidWithMeta.mockResolvedValueOnce({
      auction: cached,
      replayed: true,
    });

    const res = await request(app.getHttpServer())
      .post(`/auctions/${auctionId}/bid`)
      .set('Authorization', 'Bearer mock')
      .set('Idempotency-Key', 'req-key-123')
      .send({ amount: 120 })
      .expect(201);

    expect(auctionsServiceMock.placeBidWithMeta).toHaveBeenCalledWith(auctionId, 'user-1', 120, {
      idempotencyKey: 'req-key-123',
    });
    expect(res.headers['idempotency-replayed']).toBe('true');
    expect(res.body).toEqual(cached);
    expect(auctionsGatewayServerMock.to).not.toHaveBeenCalled();
  });

  it('POST /auctions/:id/proxy-bid broadcasts bidPlaced and GET /proxy-bid/mine returns caller max bid', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    const result = {
      auction: { id: auctionId, currentPrice: 110, bidsCount: 2 },
      bidPlaced: true,
      myProxyBid: { auctionId, maxAmount: 250, isActive: true, isLeading: true },
    };
    auctionsServiceMock.placeProxyBid.mockResolvedValueOnce(result);
    auctionsServiceMock.getMyProxyBid.mockResolvedValueOnce(result.myProxyBid);

    const postRes = await request(app.getHttpServer())
      .post(`/auctions/${auctionId}/proxy-bid`)
      .set('Authorization', 'Bearer mock')
      .send({ maxAmount: 250 })
      .expect(201);

    expect(postRes.body).toEqual(result);
    expect(auctionsGatewayServerMock.to).toHaveBeenCalledWith(`auction-${auctionId}`);
    expect(auctionsGatewayServerMock.emit).toHaveBeenCalledWith('bidPlaced', result.auction);

    const mineRes = await request(app.getHttpServer())
      .get(`/auctions/${auctionId}/proxy-bid/mine`)
      .set('Authorization', 'Bearer mock')
      .expect(200);

    expect(mineRes.body).toEqual(result.myProxyBid);
  });

  it('POST /auctions/:id/buy-now closes auction and emits auctionEnded', async () => {
    const auctionId = '11111111-1111-4111-8111-111111111111';
    const sold = { id: auctionId, status: 'sold', currentPrice: 500, winnerId: 'user-1' };
    auctionsServiceMock.buyNow.mockResolvedValueOnce(sold);

    const res = await request(app.getHttpServer())
      .post(`/auctions/${auctionId}/buy-now`)
      .set('Authorization', 'Bearer mock')
      .expect(200);

    expect(res.body).toEqual(sold);
    expect(auctionsGatewayServerMock.to).toHaveBeenCalledWith(`auction-${auctionId}`);
    expect(auctionsGatewayServerMock.emit).toHaveBeenCalledWith('auctionEnded', sold);
  });
});
