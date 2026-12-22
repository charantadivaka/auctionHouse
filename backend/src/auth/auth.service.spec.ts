import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { DataSource, IsNull, LessThanOrEqual } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';
import { User } from '../users/user.entity';
import { RefreshToken } from './refresh-token.entity';
import { MailService } from '../mail/mail.service';

// ─── Mock helpers ─────────────────────────────────────────────────────────────

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    password: bcrypt.hashSync('Password1!', 10),
    isEmailVerified: true,
    isActive: true,
    role: 'user' as any,
    refreshToken: null,
    resetPasswordToken: null,
    resetPasswordExpires: null,
    emailVerificationToken: null,
    emailVerificationExpires: null,
    auctions: [],
    bids: [],
    notifications: [],
    watchlistItems: [],
    followersRelations: [],
    followingRelations: [],
    sellerRating: 0,
    totalRatings: 0,
    avatarUrl: null,
    bio: null,
    location: null,
    totalBids: 0,
    wonAuctions: 0,
    listedAuctions: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as any;

const mockRepo = () => ({
  findOneBy: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn((x) => x),
  save: jest.fn((x) => Promise.resolve({ ...x, id: 'user-1' })),
  update: jest.fn().mockResolvedValue(undefined),
  delete: jest.fn().mockResolvedValue({ affected: 0 }),
});

const mockJwtService = () => ({
  sign: jest.fn(() => 'mock-token'),
  verify: jest.fn((): any => ({ sub: 'user-1', type: 'refresh' })),
});

const mockConfigService = () => ({
  get: jest.fn((key: string, fallback?: any) => {
    const config: Record<string, any> = {
      JWT_SECRET: 'test-secret',
      JWT_REFRESH_SECRET: 'test-refresh-secret',
      FRONTEND_URL: 'http://localhost:3000',
      JWT_EXPIRES_IN: '15m',
    };
    return config[key] ?? fallback;
  }),
});

const mockMailService = () => ({
  sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
  sendPasswordReset: jest.fn().mockResolvedValue(undefined),
  sendOtp: jest.fn().mockResolvedValue(undefined),
});

const mockRedisClient = () => ({
  set: jest.fn().mockResolvedValue('OK'),
  get: jest.fn().mockResolvedValue('123456'),
  del: jest.fn().mockResolvedValue(1),
  incr: jest.fn().mockResolvedValue(1),
  expire: jest.fn().mockResolvedValue(1),
});

const mockQueryRunner = () => ({
  connect: jest.fn().mockResolvedValue(undefined),
  startTransaction: jest.fn().mockResolvedValue(undefined),
  commitTransaction: jest.fn().mockResolvedValue(undefined),
  rollbackTransaction: jest.fn().mockResolvedValue(undefined),
  release: jest.fn().mockResolvedValue(undefined),
  manager: {
    findOne: jest.fn(),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    create: jest.fn((_entity, x) => x),
    save: jest.fn((_entity, x) => Promise.resolve(x)),
  },
});

const makeRefreshTokenRecord = (overrides: Partial<RefreshToken> = {}): RefreshToken =>
  ({
    id: 'jti-1',
    userId: 'user-1',
    familyId: 'family-1',
    tokenHash: 'hash',
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    replacedByTokenId: null,
    createdAt: new Date(),
    ...overrides,
  }) as any;

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AuthService', () => {
  let service: AuthService;
  let repo: ReturnType<typeof mockRepo>;
  let refreshTokensRepo: ReturnType<typeof mockRepo>;
  let mailService: ReturnType<typeof mockMailService>;
  let redisClient: ReturnType<typeof mockRedisClient>;
  let jwtService: ReturnType<typeof mockJwtService>;
  let queryRunner: ReturnType<typeof mockQueryRunner>;

  beforeEach(async () => {
    queryRunner = mockQueryRunner();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getRepositoryToken(User), useFactory: mockRepo },
        { provide: getRepositoryToken(RefreshToken), useFactory: mockRepo },
        { provide: JwtService, useFactory: mockJwtService },
        { provide: ConfigService, useFactory: mockConfigService },
        { provide: MailService, useFactory: mockMailService },
        { provide: 'REDIS_CLIENT', useFactory: mockRedisClient },
        {
          provide: DataSource,
          useValue: { createQueryRunner: jest.fn(() => queryRunner) },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    repo = module.get(getRepositoryToken(User));
    refreshTokensRepo = module.get(getRepositoryToken(RefreshToken));
    mailService = module.get(MailService);
    redisClient = module.get('REDIS_CLIENT');
    jwtService = module.get(JwtService);
  });

  // ── register() ────────────────────────────────────────────────────────────

  describe('register()', () => {
    it('should throw ConflictException if email already exists', async () => {
      repo.findOneBy.mockResolvedValue(makeUser());
      await expect(
        service.register({ name: 'A', email: 'test@example.com', password: 'P@ss1234' } as any),
      ).rejects.toThrow(ConflictException);
    });

    it('should create user and send verification email on success', async () => {
      repo.findOneBy.mockResolvedValue(null);
      const result = await service.register({
        name: 'New User',
        email: 'new@example.com',
        password: 'SecureP@ss1',
      } as any);

      expect(repo.save).toHaveBeenCalled();
      expect(mailService.sendVerificationEmail).toHaveBeenCalledWith(
        'new@example.com',
        expect.stringContaining('/verify-email'),
      );
      expect(result.message).toContain('verify');
    });

    it('should hash the password before saving', async () => {
      repo.findOneBy.mockResolvedValue(null);
      await service.register({
        name: 'Hash Test',
        email: 'hash@test.com',
        password: 'PlainPass1!',
      } as any);

      const savedUser = repo.save.mock.calls[0][0];
      expect(savedUser.password).not.toBe('PlainPass1!');
      expect(await bcrypt.compare('PlainPass1!', savedUser.password)).toBe(true);
    });

    it('should normalize mixed-case and whitespace emails on register()', async () => {
      repo.findOneBy.mockResolvedValue(null);
      const res = await service.register({
        name: 'Case User',
        email: '  Mixed.Case@Example.COM  ',
        password: 'SecureP@ss1',
      } as any);

      expect(repo.findOneBy).toHaveBeenCalledWith({ email: 'mixed.case@example.com' });
      expect(res.email).toBe('mixed.case@example.com');
      expect(mailService.sendVerificationEmail).toHaveBeenCalledWith(
        'mixed.case@example.com',
        expect.stringContaining('email=mixed.case%40example.com'),
      );
    });
  });

  // ── login() ───────────────────────────────────────────────────────────────

  describe('login()', () => {
    it('should throw UnauthorizedException for unknown email', async () => {
      repo.findOneBy.mockResolvedValue(null);
      await expect(service.login({ email: 'x@x.com', password: 'pass' })).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException for wrong password', async () => {
      repo.findOneBy.mockResolvedValue(makeUser());
      await expect(
        service.login({ email: 'test@example.com', password: 'wrongpassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for suspended account', async () => {
      repo.findOneBy.mockResolvedValue(makeUser({ isActive: false }));
      await expect(
        service.login({ email: 'test@example.com', password: 'Password1!' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException if email not verified (new accounts)', async () => {
      repo.findOneBy.mockResolvedValue(makeUser({ isEmailVerified: false }));
      await expect(
        service.login({ email: 'test@example.com', password: 'Password1!' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('should send OTP and return requiresOtp=true on successful credentials', async () => {
      const user = makeUser();
      repo.findOneBy.mockResolvedValue(user);
      repo.save.mockResolvedValue(user);

      const result = await service.login({ email: '  TEST@Example.COM ', password: 'Password1!' });
      expect(result.requiresOtp).toBe(true);
      expect(result.email).toBe('test@example.com');
      expect(result.message).toContain('verification code');
      expect(repo.findOneBy).toHaveBeenCalledWith({ email: 'test@example.com' });
    });

    it('should clean up OTP Redis keys if sendOtp fails', async () => {
      const user = makeUser();
      repo.findOneBy.mockResolvedValue(user);
      mailService.sendOtp.mockRejectedValueOnce(new Error('SMTP down'));

      await expect(
        service.login({ email: 'test@example.com', password: 'Password1!' }),
      ).rejects.toThrow('SMTP down');
      expect(redisClient.del).toHaveBeenCalledWith(
        'otp:test@example.com',
        'otp_attempts:test@example.com',
        'otp_cooldown:test@example.com',
      );
    });
  });

  // ── forgotPassword() ──────────────────────────────────────────────────────

  describe('forgotPassword()', () => {
    it('should return success message and set cooldown even for non-existent email (enumeration guard)', async () => {
      redisClient.get.mockResolvedValueOnce(null);
      repo.findOneBy.mockResolvedValue(null);
      const result = await service.forgotPassword('nobody@example.com');
      expect(result.message).toContain('reset link has been sent');
      expect(redisClient.set).toHaveBeenCalledWith(
        'reset_cooldown:nobody@example.com',
        '1',
        'EX',
        60,
      );
      expect(mailService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('should send reset email for existing user and set 60s Redis cooldown', async () => {
      redisClient.get.mockResolvedValueOnce(null);
      const user = makeUser();
      repo.findOneBy.mockResolvedValue(user);
      repo.save.mockResolvedValue(user);
      await service.forgotPassword('test@example.com');
      expect(redisClient.set).toHaveBeenCalledWith(
        'reset_cooldown:test@example.com',
        '1',
        'EX',
        60,
      );
      expect(mailService.sendPasswordReset).toHaveBeenCalledWith(
        'test@example.com',
        expect.stringContaining('/reset-password'),
      );
    });

    it('should reject forgotPassword during active per-email cooldown', async () => {
      redisClient.get.mockResolvedValueOnce('1');
      await expect(service.forgotPassword('test@example.com')).rejects.toThrow(BadRequestException);
      expect(mailService.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('should clear reset token fields and cooldown if mail delivery fails', async () => {
      redisClient.get.mockResolvedValueOnce(null);
      const user = makeUser();
      repo.findOneBy.mockResolvedValue(user);
      repo.save.mockResolvedValue(user);
      mailService.sendPasswordReset.mockRejectedValueOnce(new Error('SMTP failure'));

      await expect(service.forgotPassword('test@example.com')).rejects.toThrow('SMTP failure');
      expect(repo.update).toHaveBeenCalledWith(
        { id: 'user-1' },
        { resetPasswordToken: null, resetPasswordExpires: null },
      );
      expect(redisClient.del).toHaveBeenCalledWith('reset_cooldown:test@example.com');
    });
  });

  // ── resetPassword() ───────────────────────────────────────────────────────

  describe('resetPassword()', () => {
    it('should throw if user has no reset token', async () => {
      repo.findOneBy.mockResolvedValue(makeUser({ resetPasswordToken: null }));
      await expect(
        service.resetPassword('test@example.com', 'anytoken', 'newpass'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if reset token has expired', async () => {
      repo.findOneBy.mockResolvedValue(
        makeUser({
          resetPasswordToken: 'hashed',
          resetPasswordExpires: new Date(Date.now() - 1000),
        }),
      );
      await expect(
        service.resetPassword('test@example.com', 'anytoken', 'newpass'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should revoke refresh tokens and active access tokens on successful password reset', async () => {
      const hashedToken = bcrypt.hashSync('valid-reset-token', 10);
      repo.findOneBy.mockResolvedValue(
        makeUser({
          id: 'user-1',
          resetPasswordToken: hashedToken,
          resetPasswordExpires: new Date(Date.now() + 60_000),
        }),
      );

      await service.resetPassword('test@example.com', 'valid-reset-token', 'NewStrongPass1!');

      expect(refreshTokensRepo.update).toHaveBeenCalledWith(
        { userId: 'user-1', revokedAt: IsNull() },
        { revokedAt: expect.any(Date) },
      );
      expect(redisClient.set).toHaveBeenCalledWith(
        'auth:revoked_before:user-1',
        expect.stringMatching(/^\d+$/),
        'EX',
        900,
      );
    });
  });

  // ── verifyOtp() & refreshTokens() & resendOtp() (P0 security fixes) ───────

  describe('verifyOtp()', () => {
    const validChallenge = 'valid-challenge-token';

    beforeEach(() => {
      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        email: 'test@example.com',
        type: 'otp_challenge',
      });
    });

    it('should reject verifyOtp requests without a challengeToken', async () => {
      await expect(service.verifyOtp('test@example.com', '123456', '')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should reject suspended users even with valid OTP', async () => {
      redisClient.get.mockResolvedValue('123456');
      redisClient.incr.mockResolvedValue(1);
      repo.findOneBy.mockResolvedValue(makeUser({ isActive: false }));

      await expect(service.verifyOtp('test@example.com', '123456', validChallenge)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should lock out and delete OTP keys when atomic attempt counter exceeds 5', async () => {
      redisClient.get.mockResolvedValue('123456');
      redisClient.incr.mockResolvedValue(6);

      await expect(service.verifyOtp('test@example.com', '123456', validChallenge)).rejects.toThrow(
        BadRequestException,
      );
      expect(redisClient.del).toHaveBeenCalledWith(
        'otp:test@example.com',
        'otp_attempts:test@example.com',
      );
    });

    it('should sign access JWT with type: "access" upon valid OTP', async () => {
      const user = makeUser();
      redisClient.get.mockResolvedValue('123456');
      redisClient.incr.mockResolvedValue(1);
      repo.findOneBy.mockResolvedValue(user);

      await service.verifyOtp('test@example.com', '123456', validChallenge);

      expect(jwtService.verify).toHaveBeenCalledWith(
        validChallenge,
        expect.objectContaining({ secret: expect.any(String) }),
      );
      expect(jwtService.sign).toHaveBeenCalledWith(
        { sub: user.id, email: user.email, role: user.role, type: 'access' },
        { expiresIn: '15m' },
      );
    });

    it('should honor custom JWT_EXPIRES_IN from ConfigService when signing access token', async () => {
      const user = makeUser();
      redisClient.get.mockResolvedValue('123456');
      redisClient.incr.mockResolvedValue(1);
      repo.findOneBy.mockResolvedValue(user);
      const cfg = (service as any).configService;
      cfg.get.mockImplementation((key: string, fallback?: any) => {
        const overrides: Record<string, any> = {
          JWT_SECRET: 'test-secret',
          JWT_REFRESH_SECRET: 'test-refresh-secret',
          JWT_EXPIRES_IN: '30m',
        };
        return overrides[key] ?? fallback;
      });

      await service.verifyOtp('test@example.com', '123456', validChallenge);

      expect(jwtService.sign).toHaveBeenCalledWith(
        { sub: user.id, email: user.email, role: user.role, type: 'access' },
        { expiresIn: '30m' },
      );
    });
  });

  describe('resendOtp()', () => {
    it('should reject unauthenticated resend requests without a challengeToken', async () => {
      await expect(service.resendOtp('test@example.com', '')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should reject resend during cooldown', async () => {
      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        email: 'test@example.com',
        type: 'otp_challenge',
      });
      redisClient.get.mockResolvedValue('1');

      await expect(service.resendOtp('test@example.com', 'valid-challenge')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should enforce max 3 OTP resends per login challenge jti', async () => {
      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        email: 'test@example.com',
        type: 'otp_challenge',
        jti: 'challenge-jti-1',
      });
      redisClient.get.mockResolvedValue(null);
      repo.findOneBy.mockResolvedValue(makeUser());
      redisClient.incr.mockResolvedValueOnce(4);

      await expect(service.resendOtp('test@example.com', 'valid-challenge')).rejects.toThrow(
        'Maximum OTP resend limit reached. Please log in again.',
      );
      expect(redisClient.del).toHaveBeenCalledWith(
        'otp:test@example.com',
        'otp_attempts:test@example.com',
        'otp_cooldown:test@example.com',
      );
      expect(mailService.sendOtp).not.toHaveBeenCalled();
    });
  });

  describe('refreshTokens()', () => {
    it('should reject rotated/different refresh token even if first 72 bytes match', async () => {
      const prefix = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'a'.repeat(50);
      const tokenA = prefix + '.sigA';
      const tokenB = prefix + '.sigB';
      const shaA = crypto.createHash('sha256').update(tokenA).digest('hex');

      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-1',
        familyId: 'family-1',
      });
      queryRunner.manager.findOne
        .mockResolvedValueOnce(makeRefreshTokenRecord({ tokenHash: bcrypt.hashSync(shaA, 10) }))
        .mockResolvedValueOnce(makeUser({ isActive: true, isEmailVerified: true }));

      await expect(service.refreshTokens(tokenB)).rejects.toThrow(UnauthorizedException);
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
    });

    it('should reject suspended users on refreshTokens', async () => {
      const tokenA = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'a'.repeat(50) + '.sigA';
      const shaA = crypto.createHash('sha256').update(tokenA).digest('hex');

      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-1',
        familyId: 'family-1',
      });
      queryRunner.manager.findOne
        .mockResolvedValueOnce(makeRefreshTokenRecord({ tokenHash: bcrypt.hashSync(shaA, 10) }))
        .mockResolvedValueOnce(makeUser({ isActive: false, isEmailVerified: true }));

      await expect(service.refreshTokens(tokenA)).rejects.toThrow(UnauthorizedException);
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
    });

    it('should revoke entire token family when reuse of a rotated refresh token is detected', async () => {
      const tokenA = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'a'.repeat(50) + '.sigA';
      const shaA = crypto.createHash('sha256').update(tokenA).digest('hex');

      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-1',
        familyId: 'family-compromised',
      });
      queryRunner.manager.findOne
        .mockResolvedValueOnce(
          makeRefreshTokenRecord({
            id: 'jti-1',
            familyId: 'family-compromised',
            tokenHash: bcrypt.hashSync(shaA, 10),
            revokedAt: new Date(Date.now() - 5000),
            replacedByTokenId: 'jti-2',
          }),
        )
        .mockResolvedValueOnce(makeUser({ isActive: true, isEmailVerified: true }));

      await expect(service.refreshTokens(tokenA)).rejects.toThrow('Refresh token reuse detected');
      expect(queryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(refreshTokensRepo.update).toHaveBeenCalledWith(
        { familyId: 'family-compromised', revokedAt: IsNull() },
        { revokedAt: expect.any(Date) },
      );
      expect(queryRunner.release).toHaveBeenCalled();
    });

    it('should acquire pessimistic_write lock and rotate RefreshToken row in the same family on success', async () => {
      const tokenA = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'a'.repeat(50) + '.sigA';
      const shaA = crypto.createHash('sha256').update(tokenA).digest('hex');

      jwtService.verify.mockReturnValue({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-1',
        familyId: 'family-1',
      });
      queryRunner.manager.findOne
        .mockResolvedValueOnce(
          makeRefreshTokenRecord({
            id: 'jti-1',
            familyId: 'family-1',
            tokenHash: bcrypt.hashSync(shaA, 10),
          }),
        )
        .mockResolvedValueOnce(makeUser({ isActive: true, isEmailVerified: true }));

      const res = await service.refreshTokens(tokenA);
      expect(queryRunner.manager.findOne).toHaveBeenCalledWith(
        RefreshToken,
        expect.objectContaining({
          where: { id: 'jti-1' },
          lock: { mode: 'pessimistic_write' },
        }),
      );
      expect(queryRunner.manager.update).toHaveBeenCalledWith(
        RefreshToken,
        { id: 'jti-1' },
        expect.objectContaining({
          revokedAt: expect.any(Date),
          replacedByTokenId: expect.any(String),
        }),
      );
      expect(queryRunner.manager.save).toHaveBeenCalledWith(
        RefreshToken,
        expect.objectContaining({
          userId: 'user-1',
          familyId: 'family-1',
          tokenHash: expect.any(String),
        }),
      );
      expect(queryRunner.commitTransaction).toHaveBeenCalled();
      expect(queryRunner.release).toHaveBeenCalled();
      expect(res).toEqual({ token: 'mock-token', refreshToken: 'mock-token' });
    });
  });

  describe('logout() & resendVerificationEmail()', () => {
    it('should revoke all user RefreshTokens and access tokens on global logout()', async () => {
      const res = await service.logout('user-1');
      expect(refreshTokensRepo.update).toHaveBeenCalledWith(
        { userId: 'user-1', revokedAt: IsNull() },
        { revokedAt: expect.any(Date) },
      );
      expect(repo.update).toHaveBeenCalledWith({ id: 'user-1' }, { refreshToken: null });
      expect(redisClient.set).toHaveBeenCalledWith(
        'auth:revoked_before:user-1',
        expect.stringMatching(/^\d+$/),
        'EX',
        900,
      );
      expect(res.message).toContain('Logged out');
    });

    it('should revoke only the matching session family when refreshToken is provided to logout()', async () => {
      jwtService.verify.mockReturnValueOnce({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-tab1',
        familyId: 'family-tab1',
      });

      const res = await service.logout('user-1', 'tab1-refresh-token');
      expect(refreshTokensRepo.update).toHaveBeenCalledWith(
        { userId: 'user-1', familyId: 'family-tab1', revokedAt: IsNull() },
        { revokedAt: expect.any(Date) },
      );
      expect(repo.update).not.toHaveBeenCalled();
      expect(res.message).toContain('Logged out');
    });

    it('should revoke session family via logoutByRefreshToken() when access token is expired', async () => {
      jwtService.verify.mockReturnValueOnce({
        sub: 'user-1',
        type: 'refresh',
        jti: 'jti-exp',
        familyId: 'family-exp',
      });

      const res = await service.logoutByRefreshToken('refresh-tok');
      expect(refreshTokensRepo.update).toHaveBeenCalledWith(
        { userId: 'user-1', familyId: 'family-exp', revokedAt: IsNull() },
        { revokedAt: expect.any(Date) },
      );
      expect(res.message).toContain('Logged out');
    });

    it('should resend verification email for unverified user when not on cooldown', async () => {
      redisClient.get.mockResolvedValueOnce(null);
      repo.findOneBy.mockResolvedValueOnce(makeUser({ isEmailVerified: false }));

      const res = await service.resendVerificationEmail('test@example.com');
      expect(mailService.sendVerificationEmail).toHaveBeenCalled();
      expect(redisClient.set).toHaveBeenCalledWith(
        'verify_cooldown:test@example.com',
        '1',
        'EX',
        60,
      );
      expect(res.message).toContain('verification link');
    });
  });

  describe('Google OAuth one-time code exchange', () => {
    it('creates a short-lived single-use OAuth code in Redis and exchanges it once', async () => {
      const user = makeUser({ id: 'user-oauth-1', email: 'oauth@example.com' });
      repo.findOneBy.mockResolvedValue(user);

      const code = await service.createGoogleOAuthCode({
        user: { email: 'oauth@example.com', firstName: 'OAuth', lastName: 'User' },
      });

      expect(typeof code).toBe('string');
      expect(redisClient.set).toHaveBeenCalledWith(`oauth_code:${code}`, 'user-oauth-1', 'EX', 60);

      redisClient.get.mockResolvedValueOnce('user-oauth-1');
      const exchanged = await service.exchangeGoogleOAuthCode(code);
      expect(redisClient.del).toHaveBeenCalledWith(`oauth_code:${code}`);
      expect(exchanged).toEqual(
        expect.objectContaining({
          token: 'mock-token',
          refreshToken: 'mock-token',
          user: expect.objectContaining({ id: 'user-oauth-1' }),
        }),
      );
    });

    it('rejects expired or unknown OAuth exchange codes', async () => {
      redisClient.get.mockResolvedValueOnce(null);
      await expect(service.exchangeGoogleOAuthCode('missing-code')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('marks an existing unverified account as verified on Google OAuth login', async () => {
      const unverifiedUser = makeUser({
        id: 'user-unverified-1',
        email: 'unverified@example.com',
        isEmailVerified: false,
        emailVerificationToken: 'hashed-ver-tok',
        emailVerificationExpires: new Date(Date.now() + 60_000),
      });
      repo.findOneBy.mockResolvedValueOnce(unverifiedUser);

      const res = await service.googleLogin({
        user: {
          email: 'unverified@example.com',
          emailVerified: true,
          firstName: 'Alice',
          lastName: 'Smith',
        },
      });

      expect(repo.update).toHaveBeenCalledWith(
        { id: 'user-unverified-1' },
        {
          isEmailVerified: true,
          emailVerificationToken: null,
          emailVerificationExpires: null,
        },
      );
      expect(res.user.isEmailVerified).toBe(true);
    });
  });

  describe('cleanupExpiredRefreshTokens', () => {
    it('deletes expired refresh token rows up to the given cutoff timestamp', async () => {
      const cutoff = new Date('2026-01-01T00:00:00.000Z');
      refreshTokensRepo.delete.mockResolvedValueOnce({ affected: 4 });

      const removed = await service.cleanupExpiredRefreshTokens(cutoff);

      expect(removed).toBe(4);
      expect(refreshTokensRepo.delete).toHaveBeenCalledWith({
        expiresAt: LessThanOrEqual(cutoff),
      });
    });
  });
});
