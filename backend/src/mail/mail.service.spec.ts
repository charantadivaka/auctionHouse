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

  it('throws ServiceUnavailableException and does not log OTP/tokens in production when SMTP is unconfigured', async () => {
    const config = {
      get: jest.fn((key: string, fallback?: any) => (key === 'NODE_ENV' ? 'production' : fallback)),
    } as unknown as ConfigService;
    const service = new MailService(config);
    const logSpy = jest.spyOn((service as any).logger, 'log');
    const errorSpy = jest.spyOn((service as any).logger, 'error');

    await expect(service.sendOtp('user@example.com', '987654')).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(
      service.sendPasswordReset('user@example.com', 'https://app/reset?token=secret-tok'),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(
      service.sendVerificationEmail('user@example.com', 'https://app/verify?token=secret-ver'),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(logSpy).not.toHaveBeenCalled();
    for (const call of errorSpy.mock.calls) {
      const msg = String(call[0]);
      expect(msg).not.toContain('987654');
      expect(msg).not.toContain('secret-tok');
      expect(msg).not.toContain('secret-ver');
    }
  });

  it('coerces string SMTP_PORT=465 to numeric 465 with secure=true', () => {
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail: jest.fn() });
    const config = {
      get: jest.fn((key: string, fallback?: any) => {
        const map: Record<string, any> = {
          SMTP_HOST: 'smtp.example.com',
          SMTP_PORT: '465',
          SMTP_USER: 'user',
          SMTP_PASS: 'pass',
        };
        return map[key] ?? fallback;
      }),
    } as unknown as ConfigService;

    new MailService(config);
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true }),
    );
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
