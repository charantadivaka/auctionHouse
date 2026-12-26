import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuctionsModule } from '../auctions/auctions.module';
import { PaymentIntent } from './payment-intent.entity';
import { PaymentLedgerEntry } from './payment-ledger-entry.entity';
import { PaymentWebhookEvent } from './payment-webhook-event.entity';
import { MockPaymentProvider, PAYMENT_PROVIDER } from './payment-provider.interface';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([PaymentIntent, PaymentLedgerEntry, PaymentWebhookEvent]),
    AuctionsModule,
  ],
  providers: [
    PaymentsService,
    MockPaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      useExisting: MockPaymentProvider,
    },
  ],
  controllers: [PaymentsController],
  exports: [PaymentsService],
})
export class PaymentsModule {}
