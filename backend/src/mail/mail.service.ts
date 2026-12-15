import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: nodemailer.Transporter | null = null;
  private readonly isProduction: boolean;

  constructor(private configService: ConfigService) {
    this.isProduction = this.configService.get<string>('NODE_ENV') === 'production';
    const host = this.configService.get<string>('SMTP_HOST')?.trim();
    const port = Number(this.configService.get('SMTP_PORT', 587)) || 587;
    const user = this.configService.get<string>('SMTP_USER')?.trim();
    const pass = this.configService.get<string>('SMTP_PASS')?.trim();

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
      this.logger.log('SMTP transporter configured successfully');
    } else if (this.isProduction) {
      this.logger.error(
        'SMTP credentials are not configured in production (SMTP_HOST, SMTP_USER, SMTP_PASS). ' +
          'Email delivery is disabled and auth emails will fail.',
      );
    } else {
      this.logger.warn(
        'SMTP credentials not set — emails will be logged to the console. ' +
          'Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS in .env to enable real sending.',
      );
    }
  }

  private async send(
    options: nodemailer.SendMailOptions,
    throwOnError: boolean = false,
  ): Promise<void> {
    const from =
      this.configService.get<string>('SMTP_FROM') || 'AuctionHouse <noreply@auctionhouse.dev>';

    if (!this.transporter) {
      if (this.isProduction) {
        this.logger.error(
          `Blocked email send to ${options.to} (${options.subject}): SMTP is not configured in production.`,
        );
        throw new ServiceUnavailableException(
          'Email delivery is not configured. Please try again later.',
        );
      }

      // Dev fallback — pretty-print to console instead of sending
      this.logger.log(
        `\n📧  [EMAIL FALLBACK]\n` +
          `  To      : ${options.to}\n` +
          `  Subject : ${options.subject}\n` +
          `  Body    :\n${options.text ?? options.html}\n`,
      );
      return;
    }

    try {
      await this.transporter.sendMail({ from, ...options });
    } catch (err: any) {
      this.logger.error(`Failed to send email to ${options.to}: ${err.message}`);
      if (throwOnError) {
        throw new ServiceUnavailableException(
          'Email delivery is temporarily unavailable. Please try again shortly.',
        );
      }
    }
  }

  // ─── Public methods ───────────────────────────────────────────────────────

  async sendPasswordReset(email: string, resetLink: string): Promise<void> {
    await this.send(
      {
        to: email,
        subject: 'AuctionHouse — Reset your password',
        text:
          `You requested a password reset.\n\n` +
          `Click the link below to reset your password (expires in 1 hour):\n\n` +
          `${resetLink}\n\n` +
          `If you did not request this, you can safely ignore this email.`,
        html: `
        <div style="font-family:sans-serif;max-width:480px;margin:auto;">
          <h2 style="color:#4f46e5;">Reset your password</h2>
          <p>You requested a password reset for your AuctionHouse account.</p>
          <p>Click the button below (link expires in <strong>1 hour</strong>):</p>
          <a href="${resetLink}"
             style="display:inline-block;background:#4f46e5;color:#fff;padding:12px 24px;
                    border-radius:8px;text-decoration:none;font-weight:600;margin:16px 0;">
            Reset Password
          </a>
          <p style="color:#6b7280;font-size:13px;">
            Or copy this link:<br/>
            <a href="${resetLink}" style="color:#4f46e5;">${resetLink}</a>
          </p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;"/>
          <p style="color:#9ca3af;font-size:12px;">
            If you did not request this reset, ignore this email.
          </p>
        </div>
      `,
      },
      true,
    );
  }

  async sendOtp(email: string, otp: string): Promise<void> {
    await this.send(
      {
        to: email,
        subject: 'AuctionHouse — Your Login Code',
        text:
          `Your one-time login code is: ${otp}\n\n` +
          `This code expires in 5 minutes. Do not share it with anyone.`,
        html: `
        <div style="font-family:sans-serif;max-width:480px;margin:auto;">
          <h2 style="color:#4f46e5;">Your Login Code 🔐</h2>
          <p>Use the code below to complete your sign-in to AuctionHouse.</p>
          <div style="font-size:40px;font-weight:700;letter-spacing:14px;
                      background:#f3f4f6;padding:24px;border-radius:12px;
                      text-align:center;margin:24px 0;color:#1f2937;">
            ${otp}
          </div>
          <p style="color:#6b7280;font-size:13px;">
            This code expires in <strong>5 minutes</strong>.<br/>
            If you didn't try to log in, you can safely ignore this email.
          </p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;"/>
          <p style="color:#9ca3af;font-size:12px;">AuctionHouse Security Team</p>
        </div>
      `,
      },
      true,
    );
  }

  async sendVerificationEmail(email: string, verifyLink: string): Promise<void> {
    await this.send(
      {
        to: email,
        subject: 'AuctionHouse — Verify your email address',
        text:
          `Welcome to AuctionHouse!\n\n` +
          `Please verify your email address by visiting:\n\n` +
          `${verifyLink}\n\n` +
          `This link expires in 24 hours.`,
        html: `
        <div style="font-family:sans-serif;max-width:480px;margin:auto;">
          <h2 style="color:#4f46e5;">Welcome to AuctionHouse 🏛️</h2>
          <p>Thanks for signing up! Please verify your email address to activate your account.</p>
          <a href="${verifyLink}"
             style="display:inline-block;background:#4f46e5;color:#fff;padding:12px 24px;
                    border-radius:8px;text-decoration:none;font-weight:600;margin:16px 0;">
            Verify Email
          </a>
          <p style="color:#6b7280;font-size:13px;">
            Or copy this link:<br/>
            <a href="${verifyLink}" style="color:#4f46e5;">${verifyLink}</a>
          </p>
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;"/>
          <p style="color:#9ca3af;font-size:12px;">
            This link expires in 24 hours. If you did not create an account, ignore this email.
          </p>
        </div>
      `,
      },
      true,
    );
  }
}
