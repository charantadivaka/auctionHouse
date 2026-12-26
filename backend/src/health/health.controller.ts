import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue('auctions') private readonly auctionsQueue: Queue,
  ) {}

  @ApiOperation({ summary: 'Service liveness and readiness health check' })
  @Get()
  async check() {
    let database = 'down';
    let redis = 'down';

    try {
      await this.dataSource.query('SELECT 1');
      database = 'up';
    } catch {
      database = 'down';
    }

    try {
      const client = (await this.auctionsQueue.client) as unknown as {
        ping: () => Promise<string>;
      };
      const pong = await client.ping();
      redis = pong === 'PONG' ? 'up' : 'down';
    } catch {
      redis = 'down';
    }

    const payload = {
      status: database === 'up' && redis === 'up' ? 'ok' : 'degraded',
      database,
      redis,
      timestamp: new Date().toISOString(),
    };

    if (payload.status !== 'ok') {
      throw new ServiceUnavailableException(payload);
    }

    return payload;
  }

  @ApiOperation({ summary: 'Return authoritative server timestamp for client clock sync' })
  @Get('time')
  getServerTime() {
    const epochMs = Date.now();
    return {
      serverTime: new Date(epochMs).toISOString(),
      epochMs,
    };
  }
}
