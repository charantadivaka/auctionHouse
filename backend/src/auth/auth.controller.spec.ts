jest.mock('@nestjs/swagger', () => {
  const noop = () => () => {};
  return {
    ApiTags: noop,
    ApiOperation: noop,
    ApiResponse: noop,
    ApiBearerAuth: noop,
    ApiProperty: noop,
    ApiPropertyOptional: noop,
  };
});

import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController (HttpOnly refresh cookies)', () => {
  let controller: AuthController;
  const authService = {
    verifyOtp: jest.fn(),
    refreshTokens: jest.fn(),
    logout: jest.fn(),
    logoutByRefreshToken: jest.fn(),
    googleLogin: jest.fn(),
    createGoogleOAuthCode: jest.fn(),
    exchangeGoogleOAuthCode: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('verifyOtp() sets HttpOnly refreshToken cookie and omits refreshToken from body', async () => {
    authService.verifyOtp.mockResolvedValue({
      token: 'access-1',
      refreshToken: 'refresh-1',
      user: { id: 'u-1', email: 'a@b.com' },
    });
    const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };

    const result = await controller.verifyOtp(
      { email: 'a@b.com', otp: '123456', challengeToken: 'chal' },
      res,
    );

    expect(res.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'refresh-1',
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/auth' }),
    );
    expect(result).toEqual({ token: 'access-1', user: { id: 'u-1', email: 'a@b.com' } });
    expect((result as any).refreshToken).toBeUndefined();
  });

  it('refresh() reads refreshToken from Cookie header, rotates HttpOnly cookie, and returns token', async () => {
    authService.refreshTokens.mockResolvedValue({
      token: 'access-2',
      refreshToken: 'refresh-2',
    });
    const req: any = { headers: { cookie: 'other=1; refreshToken=refresh-1' } };
    const res: any = { cookie: jest.fn(), clearCookie: jest.fn() };

    const result = await controller.refresh(req, {}, res);

    expect(authService.refreshTokens).toHaveBeenCalledWith('refresh-1');
    expect(res.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'refresh-2',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(result).toEqual({ token: 'access-2' });
  });

  it('refresh() throws UnauthorizedException when neither cookie nor body has refreshToken', async () => {
    const req: any = { headers: {} };
    const res: any = { cookie: jest.fn() };

    await expect(controller.refresh(req, {}, res)).rejects.toThrow(UnauthorizedException);
    expect(authService.refreshTokens).not.toHaveBeenCalled();
  });

  it('refresh() rejects cookie-based requests from disallowed Origin or Referer headers', async () => {
    const prevFrontend = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.example.com';
    try {
      const badOriginReq: any = {
        headers: { cookie: 'refreshToken=refresh-1', origin: 'https://evil.example.com' },
      };
      const res: any = { cookie: jest.fn() };
      await expect(controller.refresh(badOriginReq, {}, res)).rejects.toThrow(ForbiddenException);

      const badRefererReq: any = {
        headers: {
          cookie: 'refreshToken=refresh-1',
          referer: 'https://evil.example.com/attack.html',
        },
      };
      await expect(controller.refresh(badRefererReq, {}, res)).rejects.toThrow(ForbiddenException);

      authService.refreshTokens.mockResolvedValueOnce({
        token: 'access-ok',
        refreshToken: 'refresh-ok',
      });
      const goodOriginReq: any = {
        headers: { cookie: 'refreshToken=refresh-1', origin: 'https://app.example.com' },
      };
      await expect(controller.refresh(goodOriginReq, {}, res)).resolves.toEqual({
        token: 'access-ok',
      });
    } finally {
      if (prevFrontend === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = prevFrontend;
    }
  });

  it('logout() clears HttpOnly refreshToken cookie and revokes DB session', async () => {
    authService.logout.mockResolvedValue({ message: 'Logged out successfully' });
    const res: any = { clearCookie: jest.fn() };

    await controller.logout({ id: 'u-1' } as any, res);

    expect(res.clearCookie).toHaveBeenCalledWith(
      'refreshToken',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(authService.logout).toHaveBeenCalledWith('u-1');
  });

  it('logout() passes cookie refreshToken when request carries session cookie', async () => {
    authService.logout.mockResolvedValue({ message: 'Logged out successfully' });
    const res: any = { clearCookie: jest.fn() };
    const req: any = { headers: { cookie: 'refreshToken=tok-session-1' } };

    await controller.logout({ id: 'u-1' } as any, res, req);

    expect(authService.logout).toHaveBeenCalledWith('u-1', 'tok-session-1');
  });

  it('logout() revokes session by refresh cookie when access token is absent or expired', async () => {
    authService.logoutByRefreshToken.mockResolvedValue({ message: 'Logged out successfully' });
    const res: any = { clearCookie: jest.fn() };
    const req: any = { headers: { cookie: 'refreshToken=tok-expired-access' } };

    const result = await controller.logout(null, res, req);

    expect(res.clearCookie).toHaveBeenCalledWith(
      'refreshToken',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(authService.logoutByRefreshToken).toHaveBeenCalledWith('tok-expired-access');
    expect(result).toEqual({ message: 'Logged out successfully' });
  });

  it('getProviders() reflects Google OAuth configuration status', () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    try {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      expect(controller.getProviders()).toEqual({ google: false });

      process.env.GOOGLE_CLIENT_ID = 'real-client-id';
      process.env.GOOGLE_CLIENT_SECRET = 'real-client-secret';
      expect(controller.getProviders()).toEqual({ google: true });
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    }
  });

  it('googleAuthRedirect() redirects with one-time code without setting non-HttpOnly token cookie', async () => {
    authService.createGoogleOAuthCode.mockResolvedValue('oauth-code-123');
    const req: any = { user: { email: 'a@b.com' } };
    const res: any = { cookie: jest.fn(), redirect: jest.fn() };

    await controller.googleAuthRedirect(req, res);

    expect(res.cookie).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith(
      expect.stringContaining('/auth/callback?code=oauth-code-123'),
    );
  });

  it('exchangeGoogleCode() sets HttpOnly refreshToken cookie and returns { token, user }', async () => {
    authService.exchangeGoogleOAuthCode.mockResolvedValue({
      token: 'access-oauth',
      refreshToken: 'refresh-oauth',
      user: { id: 'u-1', email: 'a@b.com' },
    });
    const res: any = { cookie: jest.fn() };

    const result = await controller.exchangeGoogleCode({ code: 'oauth-code-123' }, res);

    expect(authService.exchangeGoogleOAuthCode).toHaveBeenCalledWith('oauth-code-123');
    expect(res.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'refresh-oauth',
      expect.objectContaining({ httpOnly: true, path: '/auth' }),
    );
    expect(result).toEqual({ token: 'access-oauth', user: { id: 'u-1', email: 'a@b.com' } });
  });
});
