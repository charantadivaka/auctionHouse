import {
  BeforeApplicationShutdown,
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController implements BeforeApplicationShutdown {
  private isDraining = false;

  constructor(
    private readonly dataSource: DataSource,
    @InjectQueue('auctions') private readonly auctionsQueue: Queue,
  ) {}

  beforeApplicationShutdown(): void {
    this.isDraining = true;
  }

  @ApiOperation({ summary: 'Process liveness probe' })
  @Get('live')
  checkLiveness() {
    return {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @ApiOperation({ summary: 'Service readiness probe (DB, Redis, and drain status)' })
  @Get('ready')
  async checkReadiness() {
    return this.check();
  }

  @ApiOperation({ summary: 'Service liveness and readiness health check' })
  @Get()
  async check() {
    if (this.isDraining) {
      throw new ServiceUnavailableException({
        status: 'draining',
        database: 'unknown',
        redis: 'unknown',
        timestamp: new Date().toISOString(),
      });
    }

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
