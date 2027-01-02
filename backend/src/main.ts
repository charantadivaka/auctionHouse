import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CategoriesService } from './categories/categories.service';
import { CorsIoAdapter } from './common/adapters/cors-io.adapter';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { createCorsOriginValidator, parseAllowedOrigins } from './common/utils/cors.util';
import { parseTrustProxySetting } from './common/utils/proxy.util';
import { createSecurityHeadersMiddlewares } from './common/utils/helmet.util';
import { SwaggerModule } from '@nestjs/swagger';
import { buildSwaggerDocument } from './openapi-builder';
import { StructuredLoggerService } from './common/observability/structured-logger.service';

async function bootstrap() {
  const logger = new StructuredLoggerService();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger });

  const configService = app.get(ConfigService);
  const trustProxy = parseTrustProxySetting(
    configService.get<string>('TRUST_PROXY'),
    configService.get<string>('NODE_ENV'),
  );
  app.set('trust proxy', trustProxy);

  // Enable shutdown hooks for graceful exit (e.g. BullMQ, TypeORM)
  app.enableShutdownHooks();

  // Security: Helmet sets HTTP security headers (with cross-origin CORP for /uploads assets
  // and environment-aware CSP for API vs non-prod Swagger UI).
  // Note: the Next.js frontend has its own CSP configured in next.config.js headers().
  for (const middleware of createSecurityHeadersMiddlewares({
    nodeEnv: configService.get<string>('NODE_ENV'),
    backendUrl: configService.get<string>('BACKEND_URL'),
  })) {
    app.use(middleware);
  }

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());

  const allowedOrigins = parseAllowedOrigins(
    configService.get<string>('FRONTEND_URL', 'http://localhost:3000'),
    configService.get<string>('CORS_ORIGINS'),
  );

  app.enableCors({
    origin: createCorsOriginValidator(allowedOrigins),
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept'],
  });

  // Configure Socket.IO CORS & Redis Pub/Sub adapter dynamically after ConfigModule loads .env
  const wsAdapter = new CorsIoAdapter(app);
  try {
    await wsAdapter.connectToRedis();
  } catch (e: any) {
    Logger.warn(`Socket.IO Redis adapter skipped: ${e.message}`, 'Bootstrap');
  }
  app.useWebSocketAdapter(wsAdapter);

  // FEAT-02: Seed default categories on every startup (idempotent)
  try {
    const categoriesService = app.get(CategoriesService);
    await categoriesService.seedDefaultCategories();
    Logger.log('Default categories seeded successfully', 'Bootstrap');
  } catch (e: any) {
    Logger.warn(`Category seeding skipped: ${e.message}`, 'Bootstrap');
  }

const port = Number(
  process.env.PORT ?? configService.get<number>('APP_PORT', 3001),
);
  // Swagger API docs — only in non-production environments
  if (configService.get<string>('NODE_ENV') !== 'production') {
    const document = buildSwaggerDocument(app);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true, // keeps the JWT across page refreshes
      },
    });

    Logger.log('Swagger docs available at http://localhost:' + port + '/api/docs', 'Bootstrap');
  }

  await app.listen(port, '0.0.0.0');

  Logger.log(`Backend is running on http://localhost:${port}`, 'Bootstrap');
}
bootstrap();
