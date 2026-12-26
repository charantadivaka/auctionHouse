import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuctionsGateway } from '../auctions/auctions.gateway';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { sanitizeAuction } from '../common/utils/auction-sanitizer.util';
import { User } from '../users/user.entity';
import { PaymentWebhookPayload, PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly auctionsGateway: AuctionsGateway,
  ) {}

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Create or retrieve a payment intent for a won auction' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Post('auctions/:auctionId/intent')
  async createIntent(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    return this.paymentsService.createIntentForAuction(auctionId, user.id);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Get the double-entry payment ledger for an auction' })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Get('auctions/:auctionId/ledger')
  async getLedger(@Param('auctionId', ParseUUIDPipe) auctionId: string, @CurrentUser() user: User) {
    return this.paymentsService.getAuctionLedger(auctionId, user.id, user.role);
  }

  @ApiOperation({ summary: 'Process a signed, idempotent payment provider webhook' })
  @ApiParam({ name: 'provider', example: 'mock' })
  @ApiHeader({
    name: 'x-payment-signature',
    required: true,
    description: 'HMAC-SHA256 hex digest of the webhook payload',
  })
  @HttpCode(HttpStatus.OK)
  @Post('webhooks/:provider')
  async handleWebhook(
    @Param('provider') provider: string,
    @Headers('x-payment-signature') signature: string | undefined,
    @Body() payload: PaymentWebhookPayload,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(payload ?? {});
    const result = await this.paymentsService.processWebhook(provider, rawBody, signature, payload);
    if (result.auction && this.auctionsGateway?.server) {
      this.auctionsGateway.server
        .to(`auction-${result.auction.id}`)
        .emit('paymentUpdated', sanitizeAuction(result.auction));
    }
    return {
      received: true,
      processed: result.processed,
      ...(result.duplicate ? { duplicate: true } : {}),
      ...(result.ignored ? { ignored: true } : {}),
    };
  }
}
