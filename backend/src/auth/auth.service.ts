import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
  BadRequestException,
  Inject,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, LessThanOrEqual, Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { Redis } from 'ioredis';
import { User } from '../users/user.entity';
import { RefreshToken } from './refresh-token.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { MailService } from '../mail/mail.service';

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_OTP_RESENDS_PER_CHALLENGE = 3;
export const ACCESS_REVOKED_BEFORE_PREFIX = 'auth:revoked_before:';

function parseExpiresInSeconds(raw?: string): number {
  const trimmed = raw?.trim() || '15m';
  const match = /^(\d+)\s*([smhd]?)$/i.exec(trimmed);
  if (!match) return 900;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    '': 1,
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
  };
  return Math.max(60, value * (multipliers[unit] ?? 60));
}

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(RefreshToken)
    private refreshTokensRepository: Repository<RefreshToken>,
    private jwtService: JwtService,
    private configService: ConfigService,
    private mailService: MailService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    private dataSource: DataSource,
  ) {}

  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  private getRefreshSecret(): string {
    const secret = this.configService.get<string>('JWT_REFRESH_SECRET');
    if (!secret) {
      throw new Error('JWT_REFRESH_SECRET environment variable is not set');
    }
    return secret;
  }

  private getChallengeSecret(): string {
    const explicit = this.configService.get<string>('JWT_OTP_SECRET');
    if (explicit) {
      return explicit;
    }
    const jwtSecret = this.configService.get<string>('JWT_SECRET');
    if (!jwtSecret) {
      throw new Error('JWT_SECRET environment variable is not set');
    }
    return crypto.createHmac('sha256', jwtSecret).update('otp_challenge_v1').digest('hex');
  }

  private verifyChallengeToken(
    email: string,
    challengeToken: string,
    missingMsg: string,
  ): { sub?: string; email?: string; type?: string; jti?: string } {
    if (!challengeToken) {
      throw new UnauthorizedException(missingMsg);
    }
    try {
      const challenge = this.jwtService.verify(challengeToken, {
        secret: this.getChallengeSecret(),
      });
      if (
        challenge?.type !== 'otp_challenge' ||
        typeof challenge?.email !== 'string' ||
        this.normalizeEmail(challenge.email) !== this.normalizeEmail(email)
      ) {
        throw new UnauthorizedException('Invalid login session');
      }
      return challenge;
    } catch {
      throw new UnauthorizedException('Login session expired. Please log in again.');
    }
  }

  private async revokeAccessTokensForUser(userId: string): Promise<void> {
    const ttlSeconds = parseExpiresInSeconds(this.configService.get<string>('JWT_EXPIRES_IN'));
    const revokedAtSec = Math.floor(Date.now() / 1000);
    await this.redis
      .set(`${ACCESS_REVOKED_BEFORE_PREFIX}${userId}`, String(revokedAtSec), 'EX', ttlSeconds)
      .catch(() => null);
  }

  private generateAccessToken(user: User): string {
    const expiresIn = this.configService.get<string>('JWT_EXPIRES_IN')?.trim() || '15m';
    return this.jwtService.sign(
      { sub: user.id, email: user.email, role: user.role, type: 'access' },
      { expiresIn } as any,
    );
  }

  private generateRefreshToken(user: User, jti: string, familyId: string): string {
    return this.jwtService.sign(
      { sub: user.id, type: 'refresh', jti, familyId },
      {
        secret: this.getRefreshSecret(),
        expiresIn: '30d',
      },
    );
  }

  private async issueSessionTokens(user: User): Promise<{ token: string; refreshToken: string }> {
    const jti = crypto.randomUUID();
    const familyId = crypto.randomUUID();
    const token = this.generateAccessToken(user);
    const refreshToken = this.generateRefreshToken(user, jti, familyId);
    const tokenHash = await bcrypt.hash(this.hashToken(refreshToken), 10);
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const session = this.refreshTokensRepository.create({
      id: jti,
      userId: user.id,
      familyId,
      tokenHash,
      expiresAt,
      revokedAt: null,
      replacedByTokenId: null,
    });
    await this.refreshTokensRepository.save(session);

    return { token, refreshToken };
  }

  private sanitizeUser(user: User) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const {
      password: _password,
      resetPasswordToken: _resetPasswordToken,
      resetPasswordExpires: _resetPasswordExpires,
      refreshToken: _refreshToken,
      emailVerificationToken: _emailVerificationToken,
      emailVerificationExpires: _emailVerificationExpires,
      ...rest
    } = user as any;
    return rest;
  }

  async register(dto: RegisterDto) {
    const email = this.normalizeEmail(dto.email);
    const existing = await this.findUserWithSelect({ email }, ['id']);
    if (existing) {
      throw new ConflictException('An account with this email already exists');
    }

    const hashed = await bcrypt.hash(dto.password, 12);

    // Generate email verification token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = await bcrypt.hash(rawToken, 10);
    const tokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    const user = this.usersRepository.create({
      name: dto.name,
      email,
      password: hashed,
      isEmailVerified: false, // must verify
      emailVerificationToken: hashedToken,
      emailVerificationExpires: tokenExpires,
    });

    const savedUser = await this.usersRepository.save(user);

    // Send verification email; clean up unverified user if delivery fails so user can retry
    const frontendUrl = this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000');
    const verifyLink = `${frontendUrl}/verify-email?token=${rawToken}&email=${encodeURIComponent(email)}`;
    try {
      await this.mailService.sendVerificationEmail(email, verifyLink);
    } catch (err) {
      await this.usersRepository.delete({ id: savedUser.id }).catch(() => null);
      throw err;
    }

    // Don't return tokens yet — user must verify first
    return {
      message: 'Registration successful. Please check your email to verify your account.',
      email: savedUser.email,
    };
  }

  private async findUserWithSelect(
    criteria: { email?: string; id?: string },
    selectFields: string[] = [],
  ): Promise<User | null> {
    const normalizedEmail = criteria.email ? this.normalizeEmail(criteria.email) : undefined;
    try {
      if (typeof this.usersRepository.createQueryBuilder === 'function') {
        const qb = this.usersRepository.createQueryBuilder('user');
        for (const field of selectFields) {
          qb.addSelect(`user.${field}`);
        }
        if (normalizedEmail) {
          qb.where('LOWER(user.email) = :email', { email: normalizedEmail });
        } else if (criteria.id) {
          qb.where('user.id = :id', { id: criteria.id });
        }
        return await qb.getOne();
      }
    } catch {
      // Fallback for mock environments
    }
    return normalizedEmail
      ? this.usersRepository.findOneBy({ email: normalizedEmail })
      : this.usersRepository.findOneBy({ id: criteria.id! });
  }

  async verifyEmail(email: string, token: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const user = await this.findUserWithSelect({ email: normalizedEmail }, [
      'emailVerificationToken',
      'emailVerificationExpires',
    ]);
    if (!user || !user.emailVerificationToken || !user.emailVerificationExpires) {
      throw new BadRequestException('Invalid or expired verification link');
    }

    if (new Date() > user.emailVerificationExpires) {
      throw new BadRequestException(
        'Verification link has expired. Please register again or request a new link.',
      );
    }

    const isMatch = await bcrypt.compare(token, user.emailVerificationToken);
    if (!isMatch) {
      throw new BadRequestException('Invalid verification token');
    }

    user.isEmailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;
    await this.usersRepository.save(user);

    return { message: 'Email verified successfully. You can now log in.' };
  }

  async resendVerificationEmail(email: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const cooldownKey = `verify_cooldown:${normalizedEmail}`;
    const onCooldown = await this.redis.get(cooldownKey);
    if (onCooldown) {
      throw new BadRequestException('Please wait before requesting another verification email.');
    }

    const user = await this.findUserWithSelect({ email: normalizedEmail });
    if (!user || user.isEmailVerified) {
      return {
        message: 'If your account exists and is unverified, a verification link has been sent.',
      };
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    user.emailVerificationToken = await bcrypt.hash(rawToken, 10);
    user.emailVerificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await this.usersRepository.save(user);
    await this.redis.set(cooldownKey, '1', 'EX', 60);

    const frontendUrl = this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000');
    const verifyLink = `${frontendUrl}/verify-email?token=${rawToken}&email=${encodeURIComponent(normalizedEmail)}`;
    try {
      await this.mailService.sendVerificationEmail(normalizedEmail, verifyLink);
    } catch (err) {
      await this.redis.del(cooldownKey).catch(() => null);
      throw err;
    }

    return {
      message: 'If your account exists and is unverified, a verification link has been sent.',
    };
  }

  private async revokeSessionTokens(userId: string, familyId?: string): Promise<void> {
    if (familyId) {
      await this.refreshTokensRepository.update(
        { userId, familyId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
    } else {
      await this.refreshTokensRepository.update(
        { userId, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      await this.usersRepository.update({ id: userId }, { refreshToken: null });
    }
    await this.revokeAccessTokensForUser(userId);
  }

  async logout(userId: string, refreshToken?: string) {
    let familyId: string | undefined;
    if (refreshToken) {
      try {
        const payload: any = this.jwtService.verify(refreshToken, {
          secret: this.getRefreshSecret(),
          ignoreExpiration: true,
        });
        if (payload?.type === 'refresh' && payload?.sub === userId && payload?.familyId) {
          familyId = payload.familyId;
        }
      } catch {
        // Invalid cookie signature; fall back to revoking all user sessions
      }
    }

    await this.revokeSessionTokens(userId, familyId);
    return { message: 'Logged out successfully' };
  }

  async logoutByRefreshToken(refreshToken: string) {
    try {
      const payload: any = this.jwtService.verify(refreshToken, {
        secret: this.getRefreshSecret(),
        ignoreExpiration: true,
      });
      if (payload?.type === 'refresh' && typeof payload?.sub === 'string') {
        await this.revokeSessionTokens(payload.sub, payload.familyId);
      }
    } catch {
      // Ignore malformed/invalid refresh cookie during idempotent logout
    }
    return { message: 'Logged out successfully' };
  }

  async login(dto: LoginDto) {
    const user = await this.findUserWithSelect({ email: dto.email }, ['password']);
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been suspended');
    }

    // Gate: existing accounts all have isEmailVerified=true so they pass through.
    // Only newly registered accounts (isEmailVerified=false) are blocked.
    if (!user.isEmailVerified) {
      throw new UnauthorizedException(
        'Please verify your email address before logging in. Check your inbox.',
      );
    }

    const valid = await bcrypt.compare(dto.password, user.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // Generate a cryptographically secure 6-digit OTP and store it in Redis for 5 minutes
    const normalizedEmail = this.normalizeEmail(user.email);
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpKey = `otp:${normalizedEmail}`;
    const attemptsKey = `otp_attempts:${normalizedEmail}`;
    const cooldownKey = `otp_cooldown:${normalizedEmail}`;

    await this.redis.set(otpKey, otp, 'EX', 300); // 5 min TTL
    await this.redis.set(attemptsKey, '0', 'EX', 300);
    await this.redis.set(cooldownKey, '1', 'EX', 60);

    try {
      await this.mailService.sendOtp(normalizedEmail, otp);
    } catch (err) {
      await this.redis.del(otpKey, attemptsKey, cooldownKey).catch(() => null);
      throw err;
    }

    const challengeToken = this.jwtService.sign(
      {
        sub: user.id,
        email: normalizedEmail,
        type: 'otp_challenge',
        jti: crypto.randomUUID(),
      },
      { secret: this.getChallengeSecret(), expiresIn: '10m' },
    );

    return {
      requiresOtp: true,
      message: 'A 6-digit verification code has been sent to your email.',
      email: normalizedEmail,
      challengeToken,
    };
  }

  async verifyOtp(email: string, otp: string, challengeToken: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const challenge = this.verifyChallengeToken(
      normalizedEmail,
      challengeToken,
      'Valid login challenge is required to verify OTP',
    );

    const otpKey = `otp:${normalizedEmail}`;
    const attemptsKey = `otp_attempts:${normalizedEmail}`;

    const storedOtp = await this.redis.get(otpKey);
    if (!storedOtp) {
      throw new BadRequestException('OTP has expired. Please log in again to get a new code.');
    }

    // Atomically increment attempt counter before comparing OTP to prevent concurrent brute-force
    const attempt = await this.redis.incr(attemptsKey);
    if (attempt > 5) {
      await this.redis.del(otpKey, attemptsKey);
      throw new BadRequestException('Too many failed attempts. Please log in again.');
    }

    if (storedOtp !== otp) {
      if (attempt === 5) {
        await this.redis.del(otpKey, attemptsKey);
      }
      throw new UnauthorizedException('Incorrect verification code. Please try again.');
    }

    // OTP is valid — clean up Redis keys
    const keysToDelete = [otpKey, attemptsKey, `otp_cooldown:${normalizedEmail}`];
    if (challenge?.jti) {
      keysToDelete.push(`otp_resends:${challenge.jti}`);
    }
    await this.redis.del(...keysToDelete);

    const user = await this.findUserWithSelect({ email: normalizedEmail });
    if (!user) throw new NotFoundException('User not found');
    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been suspended');
    }
    if (!user.isEmailVerified) {
      throw new UnauthorizedException('Please verify your email address before logging in');
    }

    const { token, refreshToken } = await this.issueSessionTokens(user);

    return {
      token,
      refreshToken,
      user: this.sanitizeUser(user),
    };
  }

  async resendOtp(email: string, challengeToken: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const challenge = this.verifyChallengeToken(
      normalizedEmail,
      challengeToken,
      'Valid login challenge is required to resend OTP',
    );

    const cooldownKey = `otp_cooldown:${normalizedEmail}`;
    const onCooldown = await this.redis.get(cooldownKey);
    if (onCooldown) {
      throw new BadRequestException('Please wait before requesting another verification code.');
    }

    const user = await this.findUserWithSelect({ email: normalizedEmail });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been suspended');
    }
    if (!user.isEmailVerified) {
      throw new UnauthorizedException('Please verify your email address before logging in');
    }

    const otpKey = `otp:${normalizedEmail}`;
    const attemptsKey = `otp_attempts:${normalizedEmail}`;
    const resendKey = challenge?.jti ? `otp_resends:${challenge.jti}` : null;
    if (resendKey) {
      const resendCount = await this.redis.incr(resendKey);
      if (resendCount === 1 && typeof (this.redis as any).expire === 'function') {
        await (this.redis as any).expire(resendKey, 600);
      }
      if (resendCount > MAX_OTP_RESENDS_PER_CHALLENGE) {
        await this.redis.del(otpKey, attemptsKey, cooldownKey).catch(() => null);
        throw new BadRequestException('Maximum OTP resend limit reached. Please log in again.');
      }
    }

    const otp = crypto.randomInt(100000, 1000000).toString();

    await this.redis.set(otpKey, otp, 'EX', 300); // 5 min TTL
    await this.redis.set(attemptsKey, '0', 'EX', 300);
    await this.redis.set(cooldownKey, '1', 'EX', 60);

    try {
      await this.mailService.sendOtp(normalizedEmail, otp);
    } catch (err) {
      await this.redis.del(otpKey, attemptsKey, cooldownKey).catch(() => null);
      throw err;
    }

    return {
      message: 'A new 6-digit verification code has been sent to your email.',
      email: normalizedEmail,
    };
  }

  private async resolveGoogleUser(req: any): Promise<User> {
    if (!req.user || !req.user.email) {
      throw new UnauthorizedException('No user from google');
    }

    const email = this.normalizeEmail(req.user.email);
    let user = await this.findUserWithSelect({ email });

    if (!user) {
      // Create a new user since they don't exist
      user = this.usersRepository.create({
        name: `${req.user.firstName} ${req.user.lastName}`.trim(),
        email,
        password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12),
        isEmailVerified: true, // Google OAuth implies verified email
        avatarUrl: req.user.picture,
      });
      await this.usersRepository.save(user);
    } else if (!user.isEmailVerified && req.user.emailVerified !== false) {
      await this.usersRepository.update(
        { id: user.id },
        {
          isEmailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpires: null,
        },
      );
      user.isEmailVerified = true;
      user.emailVerificationToken = null;
      user.emailVerificationExpires = null;
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been suspended');
    }

    return user;
  }

  async googleLogin(req: any) {
    const user = await this.resolveGoogleUser(req);
    const { token, refreshToken } = await this.issueSessionTokens(user);

    return {
      token,
      refreshToken,
      user: this.sanitizeUser(user),
    };
  }

  async createGoogleOAuthCode(req: any): Promise<string> {
    const user = await this.resolveGoogleUser(req);
    const code = crypto.randomBytes(32).toString('hex');
    await this.redis.set(`oauth_code:${code}`, user.id, 'EX', 60);
    return code;
  }

  async exchangeGoogleOAuthCode(code: string) {
    const trimmed = typeof code === 'string' ? code.trim() : '';
    if (!trimmed) {
      throw new UnauthorizedException('OAuth exchange code is required');
    }

    const key = `oauth_code:${trimmed}`;
    let userId: string | null = null;
    if (typeof (this.redis as any).getdel === 'function') {
      userId = await (this.redis as any).getdel(key);
    } else {
      userId = await this.redis.get(key);
      if (userId) {
        await this.redis.del(key);
      }
    }

    if (!userId) {
      throw new UnauthorizedException('Invalid or expired OAuth sign-in code');
    }

    const user = await this.findUserWithSelect({ id: userId });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Account is inactive or suspended');
    }

    const { token, refreshToken } = await this.issueSessionTokens(user);

    return {
      token,
      refreshToken,
      user: this.sanitizeUser(user),
    };
  }

  async refreshTokens(refreshToken: string) {
    let payload: any;
    try {
      payload = this.jwtService.verify(refreshToken, {
        secret: this.getRefreshSecret(),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload?.type !== 'refresh' || !payload?.sub || !payload?.jti) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    let reuseFamilyId: string | null = null;

    try {
      const tokenRecord = await queryRunner.manager.findOne(RefreshToken, {
        where: { id: payload.jti },
        lock: { mode: 'pessimistic_write' },
      });
      const user = await queryRunner.manager.findOne(User, {
        where: { id: payload.sub },
        select: ['id', 'email', 'role', 'isActive', 'isEmailVerified'],
      });

      if (
        !user ||
        !user.isActive ||
        !user.isEmailVerified ||
        !tokenRecord ||
        tokenRecord.userId !== user.id
      ) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }

      if (tokenRecord.revokedAt !== null || tokenRecord.replacedByTokenId !== null) {
        reuseFamilyId = tokenRecord.familyId;
        throw new UnauthorizedException('Refresh token reuse detected');
      }

      if (new Date(tokenRecord.expiresAt) <= new Date()) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }

      const isMatch = await bcrypt.compare(this.hashToken(refreshToken), tokenRecord.tokenHash);
      if (!isMatch) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      const newJti = crypto.randomUUID();
      const newAccessToken = this.generateAccessToken(user);
      const newRefreshToken = this.generateRefreshToken(user, newJti, tokenRecord.familyId);
      const hashedNewRefresh = await bcrypt.hash(this.hashToken(newRefreshToken), 10);

      await queryRunner.manager.update(
        RefreshToken,
        { id: tokenRecord.id },
        { revokedAt: new Date(), replacedByTokenId: newJti },
      );
      const nextRecord = queryRunner.manager.create(RefreshToken, {
        id: newJti,
        userId: user.id,
        familyId: tokenRecord.familyId,
        tokenHash: hashedNewRefresh,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        revokedAt: null,
        replacedByTokenId: null,
      });
      await queryRunner.manager.save(RefreshToken, nextRecord);
      await queryRunner.commitTransaction();

      return { token: newAccessToken, refreshToken: newRefreshToken };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      if (reuseFamilyId) {
        await this.refreshTokensRepository
          .update({ familyId: reuseFamilyId, revokedAt: IsNull() }, { revokedAt: new Date() })
          .catch(() => null);
      }
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired refresh token');
    } finally {
      await queryRunner.release();
    }
  }

  async getProfile(userId: string) {
    const user = await this.usersRepository.findOneBy({ id: userId });
    if (!user) throw new NotFoundException('User not found');
    return this.sanitizeUser(user);
  }

  async forgotPassword(email: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const cooldownKey = `reset_cooldown:${normalizedEmail}`;
    const onCooldown = await this.redis.get(cooldownKey);
    if (onCooldown) {
      throw new BadRequestException('Please wait before requesting another password reset email.');
    }

    const user = await this.findUserWithSelect({ email: normalizedEmail });
    // Always set cooldown and return success to prevent email enumeration
    if (!user) {
      await this.redis.set(cooldownKey, '1', 'EX', 60);
      return { message: 'If this email exists, a reset link has been sent.' };
    }

    const token = crypto.randomBytes(32).toString('hex');
    user.resetPasswordToken = await bcrypt.hash(token, 10);
    user.resetPasswordExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await this.usersRepository.save(user);
    await this.redis.set(cooldownKey, '1', 'EX', 60);

    const frontendUrl = this.configService.get<string>('FRONTEND_URL', 'http://localhost:3000');
    const resetLink = `${frontendUrl}/reset-password?token=${token}&email=${encodeURIComponent(normalizedEmail)}`;

    try {
      await this.mailService.sendPasswordReset(normalizedEmail, resetLink);
    } catch (err) {
      await this.usersRepository
        .update({ id: user.id }, { resetPasswordToken: null, resetPasswordExpires: null })
        .catch(() => null);
      await this.redis.del(cooldownKey).catch(() => null);
      throw err;
    }

    return { message: 'If this email exists, a reset link has been sent.' };
  }

  async resetPassword(email: string, token: string, newPassword: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const user = await this.findUserWithSelect({ email: normalizedEmail }, [
      'resetPasswordToken',
      'resetPasswordExpires',
    ]);
    if (!user || !user.resetPasswordToken || !user.resetPasswordExpires) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    if (new Date() > user.resetPasswordExpires) {
      throw new BadRequestException('Reset token has expired');
    }

    const isMatch = await bcrypt.compare(token, user.resetPasswordToken);
    if (!isMatch) throw new BadRequestException('Invalid reset token');

    user.password = await bcrypt.hash(newPassword, 12);
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    user.refreshToken = null; // invalidate all sessions
    await this.usersRepository.save(user);
    await this.refreshTokensRepository.update(
      { userId: user.id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    await this.revokeAccessTokensForUser(user.id);

    return { message: 'Password reset successfully. Please log in.' };
  }

  async cleanupExpiredRefreshTokens(now: Date = new Date()): Promise<number> {
    const result = await this.refreshTokensRepository.delete({
      expiresAt: LessThanOrEqual(now),
    });
    return result.affected ?? 0;
  }
}
