import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  Res,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthGuard } from '@nestjs/passport';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResendOtpDto } from './dto/resend-otp.dto';
import { getCookieFromRequest } from '../common/utils/cookie.util';

const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) { }

  private setRefreshCookie(res: Response, refreshToken: string) {
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/auth',
      maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/auth',
    });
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
    const refreshToken = getCookieFromRequest(req, 'refreshToken') || dto?.refreshToken;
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
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(@CurrentUser() user: User, @Res({ passthrough: true }) res: Response) {
    this.clearRefreshCookie(res);
    return this.authService.logout(user.id);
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
    summary: 'Initiate Google OAuth login',
    description: 'Redirects to Google OAuth consent screen.',
  })
  @Get('google')
  @UseGuards(AuthGuard('google'))
  async googleAuth(@Req() _req) { }

  @ApiOperation({
    summary: 'Google OAuth callback',
    description: 'Handled by Google. Sets cookies and redirects to frontend.',
  })
  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  async googleAuthRedirect(@Req() req: Request, @Res() res: Response) {
    const { token, refreshToken } = await this.authService.googleLogin(req);

    // ⚠️  KNOWN RISK — non-HttpOnly access token cookie
    //
    // Why httpOnly: false here?
    //   After Google redirects back to this callback, the browser lands on the
    //   backend URL (/auth/google/callback). We need to hand the access token to
    //   the Next.js frontend so AuthContext can hydrate the session. The only
    //   practical cross-origin mechanism available at redirect time is a readable
    //   cookie that the frontend's /auth/callback page can read with js-cookie
    //   and then immediately move into an in-memory / Authorization-header flow.
    //
    // What is the risk?
    //   Any JavaScript running on the frontend origin can read this cookie via
    //   document.cookie for up to 15 minutes. If an XSS vulnerability existed,
    //   an attacker could steal the token during that window.
    //
    // Mitigations already in place:
    //   1. The cookie is short-lived (15 minutes, matching the JWT expiry).
    //   2. A Content-Security-Policy is enforced on the frontend
    //      (next.config.js headers) to block unauthorised script execution,
    //      which is the prerequisite for any XSS-based token theft.
    //   3. The refresh token is always HttpOnly and is never readable by JS.
    //
    // Future improvement:
    //   Replace this cookie with a one-time code exchanged server-side, or
    //   use a nonce-based CSP so 'unsafe-inline' scripts are disallowed,
    //   further reducing the XSS attack surface.
    res.cookie('token', token, {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000,
    });
    this.setRefreshCookie(res, refreshToken);

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    res.redirect(`${frontendUrl}/auth/callback`);
  }
}
