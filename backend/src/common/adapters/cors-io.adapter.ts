import { INestApplicationContext, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { Server, ServerOptions } from 'socket.io';
import { createCorsOriginValidator, parseAllowedOrigins } from '../utils/cors.util';

export class CorsIoAdapter extends IoAdapter {
  private readonly logger = new Logger(CorsIoAdapter.name);
  private readonly allowedOrigins: string[];
  private readonly configService: ConfigService;
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(app: INestApplicationContext) {
    super(app);
    this.configService = app.get(ConfigService);
    this.allowedOrigins = parseAllowedOrigins(
      this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000'),
      this.configService.get<string>('CORS_ORIGINS'),
    );
  }

  async connectToRedis(): Promise<void> {
    const host = this.configService.get<string>('REDIS_HOST', 'localhost');
    const port = this.configService.get<number>('REDIS_PORT', 6379);
    const password = this.configService.get<string>('REDIS_PASSWORD');

    const baseOpts = {
      host,
      port,
      ...(password ? { password } : {}),
      lazyConnect: true,
      maxRetriesPerRequest: null,
    };

    const pubClient = new Redis(baseOpts);
    const subClient = pubClient.duplicate();
    pubClient.on('error', (err) => this.logger.warn(`Redis WS pub error: ${err.message}`));
    subClient.on('error', (err) => this.logger.warn(`Redis WS sub error: ${err.message}`));

    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.pubClient = pubClient;
    this.subClient = subClient;
    this.adapterConstructor = createAdapter(pubClient, subClient);
    this.logger.log('Socket.IO Redis adapter connected');
  }

  async close(server: Server): Promise<void> {
    await super.close(server);
    await Promise.all([
      this.pubClient?.quit().catch(() => null),
      this.subClient?.quit().catch(() => null),
    ]);
  }

  createIOServer(port: number, options?: ServerOptions): any {
    const serverOptions = {
      ...(options ?? {}),
      cors: {
        origin: createCorsOriginValidator(this.allowedOrigins),
        credentials: true,
      },
    } as ServerOptions;
    const server = super.createIOServer(port, serverOptions);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
