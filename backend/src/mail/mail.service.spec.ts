import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(),
}));

describe('MailService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('logs and succeeds in dev fallback mode when SMTP is unconfigured', async () => {
    const config = { get: jest.fn(() => undefined) } as unknown as ConfigService;
    const service = new MailService(config);

    await expect(service.sendOtp('user@example.com', '123456')).resolves.toBeUndefined();
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('throws ServiceUnavailableException when configured SMTP fails on critical auth emails', async () => {
    const sendMail = jest.fn().mockRejectedValue(new Error('SMTP connection refused'));
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });

    const config = {
      get: jest.fn((key: string, fallback?: any) => {
        const map: Record<string, any> = {
          SMTP_HOST: 'smtp.example.com',
          SMTP_PORT: 587,
          SMTP_USER: 'user',
          SMTP_PASS: 'pass',
          SMTP_FROM: 'noreply@example.com',
        };
        return map[key] ?? fallback;
      }),
    } as unknown as ConfigService;

    const service = new MailService(config);

    await expect(service.sendOtp('user@example.com', '123456')).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(
      service.sendPasswordReset('user@example.com', 'https://app/reset'),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(
      service.sendVerificationEmail('user@example.com', 'https://app/verify'),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
