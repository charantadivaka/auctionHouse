import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule } from '@nestjs/config';

import { Auction } from './auction.entity';
import { IdempotencyKey } from '../bids/idempotency-key.entity';
import { ProxyBid } from '../bids/proxy-bid.entity';
import { User } from '../users/user.entity';
import { AuctionsService } from './auctions.service';
import { AuctionsController } from './auctions.controller';
import { AuctionsGateway } from './auctions.gateway';
import { AuctionProcessor } from './auction.processor';
import { UploadsModule } from '../uploads/uploads.module';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Auction, User, IdempotencyKey, ProxyBid]),
    BullModule.registerQueue({
      name: 'auctions',
    }),
    JwtModule,
    ConfigModule,
    UploadsModule,
    OutboxModule,
  ],
  providers: [AuctionsService, AuctionsGateway, AuctionProcessor],
  controllers: [AuctionsController],
  exports: [AuctionsService, AuctionsGateway],
})
export class AuctionsModule {}
