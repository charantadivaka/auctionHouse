jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiTags: noop,
    ApiOperation: noop,
  };
});

import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  let controller: HealthController;
  let dataSource: { query: jest.Mock };
  let pingMock: jest.Mock;

  beforeEach(async () => {
    dataSource = { query: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    pingMock = jest.fn().mockResolvedValue('PONG');

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: DataSource, useValue: dataSource },
        {
          provide: getQueueToken('auctions'),
          useValue: { client: Promise.resolve({ ping: pingMock }) },
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('returns ok status when both database and Redis are healthy', async () => {
    const res = await controller.check();
    expect(res).toEqual(
      expect.objectContaining({
        status: 'ok',
        database: 'up',
        redis: 'up',
      }),
    );
  });

  it('throws ServiceUnavailableException when database query fails', async () => {
    dataSource.query.mockRejectedValueOnce(new Error('DB down'));
    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });

  it('throws ServiceUnavailableException when Redis ping fails', async () => {
    pingMock.mockRejectedValueOnce(new Error('Redis down'));
    await expect(controller.check()).rejects.toThrow(ServiceUnavailableException);
  });

  it('returns serverTime ISO string and epochMs for clock sync', () => {
    const before = Date.now();
    const res = controller.getServerTime();
    const after = Date.now();
    expect(res.epochMs).toBeGreaterThanOrEqual(before);
    expect(res.epochMs).toBeLessThanOrEqual(after);
    expect(new Date(res.serverTime).getTime()).toBe(res.epochMs);
  });

  it('splits liveness and readiness probes and rejects readiness while draining', async () => {
    expect(controller.checkLiveness()).toEqual(expect.objectContaining({ status: 'ok' }));
    expect(await controller.checkReadiness()).toEqual(
      expect.objectContaining({ status: 'ok', database: 'up', redis: 'up' }),
    );

    controller.beforeApplicationShutdown();
    await expect(controller.checkReadiness()).rejects.toThrow(ServiceUnavailableException);
    expect(controller.checkLiveness().status).toBe('ok');
  });
});
