import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const PAYMENT_PROVIDER = 'PAYMENT_PROVIDER';

export interface CreateProviderIntentInput {
  auctionId: string;
  buyerId: string;
  amountCents: number;
  currency: string;
}

export interface CreateProviderIntentResult {
  providerIntentId: string;
  clientSecret: string;
}

export interface PaymentProvider {
  readonly name: string;
  createIntent(input: CreateProviderIntentInput): Promise<CreateProviderIntentResult>;
  verifyWebhookSignature(rawBody: string, signatureHeader?: string): boolean;
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';

  constructor(private readonly configService: ConfigService) {}

  private getWebhookSecret(): string {
    return (
      this.configService.get<string>('PAYMENT_WEBHOOK_SECRET') ||
      'dev_mock_webhook_secret_change_me'
    );
  }

  async createIntent(_input: CreateProviderIntentInput): Promise<CreateProviderIntentResult> {
    const providerIntentId = `mock_pi_${randomUUID().replace(/-/g, '')}`;
    return {
      providerIntentId,
      clientSecret: `${providerIntentId}_secret_${randomUUID().slice(0, 12)}`,
    };
  }

  verifyWebhookSignature(rawBody: string, signatureHeader?: string): boolean {
    if (!signatureHeader || typeof signatureHeader !== 'string') {
      return false;
    }
    const provided = signatureHeader.trim().replace(/^sha256=/i, '');
    const expected = signWebhookPayload(rawBody, this.getWebhookSecret());
    const providedBuf = Buffer.from(provided, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return timingSafeEqual(providedBuf, expectedBuf);
  }
}
