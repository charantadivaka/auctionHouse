import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  Res,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { GoogleOAuthConfiguredGuard, isGoogleOAuthConfigured } from './strategies/google.strategy';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../common/guards/optional-jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResendOtpDto } from './dto/resend-otp.dto';
import { GoogleExchangeDto } from './dto/google-exchange.dto';
import { getCookieFromRequest } from '../common/utils/cookie.util';
import { parseAllowedOrigins } from '../common/utils/cors.util';

const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  private getRefreshCookieOptions() {
    const isProd = process.env.NODE_ENV === 'production';
    const configuredSameSite = process.env.COOKIE_SAME_SITE?.toLowerCase();
    let sameSite: 'lax' | 'strict' | 'none' = 'lax';
    if (
      configuredSameSite === 'lax' ||
      configuredSameSite === 'strict' ||
      configuredSameSite === 'none'
    ) {
      sameSite = configuredSameSite;
    } else if (isProd) {
      const frontendUrl = process.env.FRONTEND_URL || '';
      const backendUrl = process.env.BACKEND_URL || '';
      try {
        if (frontendUrl && backendUrl) {
          const fe = new URL(frontendUrl);
          const be = new URL(backendUrl);
          if (fe.protocol === 'https:' && be.protocol === 'https:') {
            const feBase = fe.hostname.split('.').slice(-2).join('.');
            const beBase = be.hostname.split('.').slice(-2).join('.');
            if (feBase !== beBase) {
              sameSite = 'none';
            }
          }
        }
      } catch {
        // Keep 'lax' fallback if URLs cannot be parsed
      }
    }

    const domain = process.env.COOKIE_DOMAIN?.trim() || undefined;
    return {
      httpOnly: true,
      secure: isProd || sameSite === 'none',
      sameSite,
      path: '/auth',
      ...(domain ? { domain } : {}),
    };
  }

  private setRefreshCookie(res: Response, refreshToken: string) {
    res.cookie('refreshToken', refreshToken, {
      ...this.getRefreshCookieOptions(),
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie('refreshToken', this.getRefreshCookieOptions());
  }

  private assertAllowedCookieOrigin(req: Request) {
    const originHeader = req.headers?.origin;
    const refererHeader = req.headers?.referer;
    const candidateRaw =
      typeof originHeader === 'string' && originHeader.trim().length > 0
        ? originHeader.trim()
        : typeof refererHeader === 'string' && refererHeader.trim().length > 0
          ? refererHeader.trim()
          : null;

    if (!candidateRaw) {
      return;
    }

    const frontendUrl =
      this.configService?.get<string>('FRONTEND_URL') ||
      process.env.FRONTEND_URL ||
      'http://localhost:3000';
    const extraOrigins =
      this.configService?.get<string>('CORS_ORIGINS') || process.env.CORS_ORIGINS || '';
    const backendUrl =
      this.configService?.get<string>('BACKEND_URL') || process.env.BACKEND_URL || '';

    const allowedOrigins = new Set(
      parseAllowedOrigins(frontendUrl, [extraOrigins, backendUrl].filter(Boolean).join(',')),
    );

    let candidateOrigin: string;
    if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
      candidateOrigin = originHeader.trim().replace(/\/+$/, '');
    } else {
      try {
        candidateOrigin = new URL(candidateRaw).origin.replace(/\/+$/, '');
      } catch {
        throw new ForbiddenException('Invalid request origin');
      }
    }

    if (!allowedOrigins.has(candidateOrigin)) {
      throw new ForbiddenException('Invalid request origin');
    }
  }

  /** POST /auth/register */
  @ApiOperation({ summary: 'Register a new user account' })
  @ApiResponse({ status: 201, description: 'User registered. A verification email is sent.' })
  @ApiResponse({ status: 409, description: 'Email already in use.' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  /** POST /auth/login — step 1: validate credentials, send OTP email */
  @ApiOperation({
    summary: 'Login (step 1 of 2)',
    description:
      'Validates credentials and sends a one-time OTP to the email. Use /auth/verify-otp to complete login.',
  })
  @ApiResponse({ status: 200, description: 'OTP sent to email.' })
  @ApiResponse({ status: 401, description: 'Invalid credentials.' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  /** POST /auth/verify-otp — step 2: check OTP, receive JWT tokens */
  @ApiOperation({
    summary: 'Verify OTP (step 2 of 2)',
    description:
      'Submit the OTP from your email. Sets an HttpOnly refresh cookie and returns access JWT.',
  })
  @ApiResponse({ status: 200, description: 'Returns { token, user } and sets HttpOnly cookie.' })
  @ApiResponse({ status: 401, description: 'Invalid or expired OTP.' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('verify-otp')
  async verifyOtp(@Body() dto: VerifyOtpDto, @Res({ passthrough: true }) res: Response) {
    const { token, refreshToken, user } = await this.authService.verifyOtp(
      dto.email,
      dto.otp,
      dto.challengeToken,
    );
    this.setRefreshCookie(res, refreshToken);
    return { token, user };
  }

  /** POST /auth/resend-otp — request a new OTP */
  @ApiOperation({
    summary: 'Resend OTP email',
    description: 'Regenerates and resends the login OTP.',
  })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('resend-otp')
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authService.resendOtp(dto.email, dto.challengeToken);
  }

  /** POST /auth/refresh */
  @ApiOperation({
    summary: 'Refresh access token',
    description: 'Exchange a valid HttpOnly refresh cookie (or body token) for a new access token.',
  })
  @ApiResponse({ status: 200, description: 'Returns new { token } and rotates HttpOnly cookie.' })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Body() dto: RefreshTokenDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookieRefreshToken = getCookieFromRequest(req, 'refreshToken');
    if (cookieRefreshToken) {
      this.assertAllowedCookieOrigin(req);
    }
    const refreshToken = cookieRefreshToken || dto?.refreshToken;
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is missing');
    }
    const { token, refreshToken: newRefreshToken } =
      await this.authService.refreshTokens(refreshToken);
    this.setRefreshCookie(res, newRefreshToken);
    return { token };
  }

  /** POST /auth/logout — revoke refresh token */
  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Logout and revoke refresh token' })
  @UseGuards(OptionalJwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(
    @CurrentUser() user: User | null,
    @Res({ passthrough: true }) res: Response,
    @Req() req?: Request,
  ) {
    const refreshToken = req ? getCookieFromRequest(req, 'refreshToken') : undefined;
    this.clearRefreshCookie(res);
    if (user?.id) {
      return refreshToken
        ? this.authService.logout(user.id, refreshToken)
        : this.authService.logout(user.id);
    }
    if (refreshToken) {
      return this.authService.logoutByRefreshToken(refreshToken);
    }
    return { message: 'Logged out successfully' };
  }

  /** GET /auth/me — returns current authenticated user */
  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Get current user profile',
    description: 'Returns the full profile of the authenticated user.',
  })
  @ApiResponse({ status: 200, description: 'User profile.' })
  @ApiResponse({ status: 401, description: 'Not authenticated.' })
  @UseGuards(JwtAuthGuard)
  @Get('me')
  getProfile(@CurrentUser() user: User) {
    return this.authService.getProfile(user.id);
  }

  /** POST /auth/forgot-password */
  @ApiOperation({ summary: 'Request a password reset email' })
  @ApiResponse({ status: 200, description: 'Reset email sent if account exists.' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  /** POST /auth/reset-password */
  @ApiOperation({ summary: 'Reset password using token from email' })
  @ApiResponse({ status: 200, description: 'Password updated successfully.' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.email, dto.token, dto.newPassword);
  }

  /** POST /auth/verify-email */
  @ApiOperation({ summary: 'Verify email address using token from email' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.email, dto.token);
  }

  /** POST /auth/resend-verification */
  @ApiOperation({ summary: 'Resend email verification link' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('resend-verification')
  resendVerification(@Body() dto: ForgotPasswordDto) {
    return this.authService.resendVerificationEmail(dto.email);
  }

  @ApiOperation({
    summary: 'List enabled authentication providers',
    description:
      'Reports whether optional third-party OAuth providers (e.g. Google) are configured.',
  })
  @Get('providers')
  getProviders() {
    return {
      google: isGoogleOAuthConfigured(this.configService),
    };
  }

  @ApiOperation({
    summary: 'Initiate Google OAuth login',
    description: 'Redirects to Google OAuth consent screen.',
  })
  @Get('google')
  @UseGuards(GoogleOAuthConfiguredGuard, AuthGuard('google'))
  async googleAuth(@Req() _req) {}

  @ApiOperation({
    summary: 'Google OAuth callback',
    description: 'Handled by Google. Issues a one-time exchange code and redirects to frontend.',
  })
  @Get('google/callback')
  @UseGuards(GoogleOAuthConfiguredGuard, AuthGuard('google'))
  async googleAuthRedirect(@Req() req: Request, @Res() res: Response) {
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
    try {
      const code = await this.authService.createGoogleOAuthCode(req);
      res.redirect(`${frontendUrl}/auth/callback?code=${encodeURIComponent(code)}`);
    } catch {
      res.redirect(`${frontendUrl}/login?error=OAuthFailed`);
    }
  }

  /** POST /auth/google/exchange — exchange one-time OAuth code for JWT + HttpOnly refresh cookie */
  @ApiOperation({
    summary: 'Exchange Google OAuth one-time code',
    description:
      'Exchanges the short-lived code from /auth/google/callback for an access JWT and HttpOnly refresh cookie.',
  })
  @ApiResponse({ status: 200, description: 'Returns { token, user } and sets HttpOnly cookie.' })
  @ApiResponse({ status: 401, description: 'Invalid or expired OAuth code.' })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @Post('google/exchange')
  async exchangeGoogleCode(
    @Body() dto: GoogleExchangeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, refreshToken, user } = await this.authService.exchangeGoogleOAuthCode(dto.code);
    this.setRefreshCookie(res, refreshToken);
    return { token, user };
  }
}
