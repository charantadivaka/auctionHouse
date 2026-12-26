import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bullmq';
import { OutboxEvent } from './outbox-event.entity';
import { OutboxRelayService } from './outbox-relay.service';
import { OutboxProcessor } from './outbox.processor';

@Module({
  imports: [
    TypeOrmModule.forFeature([OutboxEvent]),
    BullModule.registerQueue({ name: 'outbox' }),
    BullModule.registerQueue({ name: 'auctions' }),
  ],
  providers: [OutboxRelayService, OutboxProcessor],
  exports: [TypeOrmModule, OutboxRelayService],
})
export class OutboxModule {}
