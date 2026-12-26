import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { MetricsService } from './metrics.service';

export interface RequestContextStore {
  requestId: string;
  method: string;
  path: string;
}

export const requestContextStorage = new AsyncLocalStorage<RequestContextStore>();

export function getCurrentRequestId(): string | undefined {
  return requestContextStorage.getStore()?.requestId;
}

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  constructor(private readonly metricsService: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && incomingId.trim().length > 0 && incomingId.length <= 128
        ? incomingId.trim()
        : randomUUID();

    res.setHeader('x-request-id', requestId);
    const startNs = process.hrtime.bigint();
    const method = req.method;
    const path = req.originalUrl || req.url;

    requestContextStorage.run({ requestId, method, path }, () => {
      res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
        this.metricsService.recordHttpRequest(method, res.statusCode, durationMs);

        if (process.env.LOG_FORMAT === 'json' && path !== '/health/live' && path !== '/metrics') {
          process.stdout.write(
            `${JSON.stringify({
              level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
              timestamp: new Date().toISOString(),
              context: 'HTTP',
              requestId,
              method,
              path,
              statusCode: res.statusCode,
              durationMs: Math.round(durationMs * 100) / 100,
            })}\n`,
          );
        }
      });

      next();
    });
  }
}
