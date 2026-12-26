import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { User } from '../users/user.entity';
import { Auction } from '../auctions/auction.entity';
import { AuditLog } from './audit-log.entity';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';

import { AuctionsModule } from '../auctions/auctions.module';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Auction, AuditLog]),
    // BUG-07: Import the auctions queue so AdminService can remove jobs on cancel
    BullModule.registerQueue({ name: 'auctions' }),
    AuctionsModule,
    OutboxModule,
  ],
  providers: [AdminService],
  controllers: [AdminController],
})
export class AdminModule {}
