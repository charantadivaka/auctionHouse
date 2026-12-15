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
import helmet from 'helmet';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const configService = app.get(ConfigService);
  const trustProxy = parseTrustProxySetting(
    configService.get<string>('TRUST_PROXY'),
    configService.get<string>('NODE_ENV'),
  );
  app.set('trust proxy', trustProxy);

  // Enable shutdown hooks for graceful exit (e.g. BullMQ, TypeORM)
  app.enableShutdownHooks();

  // Security: Helmet sets various HTTP headers to protect against well known vulnerabilities.
  // CSP is configured explicitly for the API server responses.
  // Note: the Next.js frontend has its own CSP configured in next.config.js headers().
  app.use(
    helmet({
      // COEP disabled because the API serves Cloudinary image URLs referenced cross-origin.
      // Re-evaluate when a credentialless COEP policy is adopted.
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https://res.cloudinary.com', 'https://ui-avatars.com'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: [],
        },
      },
    }),
  );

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

  const port = configService.get<number>('APP_PORT', 3001);

  // Swagger API docs — only in non-production environments
  if (configService.get<string>('NODE_ENV') !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('AuctionHouse API')
      .setDescription(
        'Real-time bidding marketplace API. Use the Authorize button to set your JWT token.',
      )
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', in: 'header' }, 'JWT')
      .addTag('auth', 'Authentication & authorization')
      .addTag('auctions', 'Auction management & bidding')
      .addTag('bids', 'Bid history')
      .addTag('users', 'User profiles & social features')
      .addTag('notifications', 'User notifications')
      .addTag('watchlist', 'Auction watchlist')
      .addTag('admin', 'Admin-only operations')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true, // keeps the JWT across page refreshes
      },
    });

    Logger.log('Swagger docs available at http://localhost:' + port + '/api/docs', 'Bootstrap');
  }

  await app.listen(port);

  Logger.log(`Backend is running on http://localhost:${port}`, 'Bootstrap');
}
bootstrap();
