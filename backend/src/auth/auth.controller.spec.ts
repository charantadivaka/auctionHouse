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
import { UnauthorizedException } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController (HttpOnly refresh cookies)', () => {
  let controller: AuthController;
  const authService = {
    verifyOtp: jest.fn(),
    refreshTokens: jest.fn(),
    logout: jest.fn(),
    googleLogin: jest.fn(),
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
});
