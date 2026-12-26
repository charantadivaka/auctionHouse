import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

export function buildSwaggerDocument(app: INestApplication): OpenAPIObject {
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
    .addTag('categories', 'Auction categories')
    .addTag('chat', 'Live auction chat messages')
    .addTag('users', 'User profiles & social features')
    .addTag('notifications', 'User notifications')
    .addTag('ratings', 'Seller ratings & reviews')
    .addTag('watchlist', 'Auction watchlist')
    .addTag('uploads', 'Media uploads')
    .addTag('admin', 'Admin-only operations')
    .addTag('payments', 'Payment intents, webhooks, and double-entry ledger')
    .addTag('health', 'Service health checks')
    .build();

  return SwaggerModule.createDocument(app, swaggerConfig);
}
