import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';
import { User } from '../../users/user.entity';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;

  const usersRepository = {
    findOneBy: jest.fn(),
  };

  const configService = {
    get: jest.fn((key: string) => (key === 'JWT_SECRET' ? 'test-jwt-secret' : undefined)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: ConfigService, useValue: configService },
        { provide: getRepositoryToken(User), useValue: usersRepository },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
  });

  it('should reject otp_challenge tokens without querying the database', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        role: 'user',
        type: 'otp_challenge',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(usersRepository.findOneBy).not.toHaveBeenCalled();
  });

  it('should reject refresh tokens or tokens missing type claim', async () => {
    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        role: 'user',
        type: 'refresh',
      }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      strategy.validate({
        sub: 'user-1',
        email: 'user@example.com',
        role: 'user',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(usersRepository.findOneBy).not.toHaveBeenCalled();
  });

  it('should reject inactive or unverified users', async () => {
    usersRepository.findOneBy.mockResolvedValueOnce({
      id: 'user-1',
      isActive: false,
      isEmailVerified: true,
    });

    await expect(
      strategy.validate({ sub: 'user-1', email: 'u@e.com', role: 'user', type: 'access' }),
    ).rejects.toThrow(UnauthorizedException);

    usersRepository.findOneBy.mockResolvedValueOnce({
      id: 'user-1',
      isActive: true,
      isEmailVerified: false,
    });

    await expect(
      strategy.validate({ sub: 'user-1', email: 'u@e.com', role: 'user', type: 'access' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('should return user for valid active verified access token', async () => {
    const activeUser = { id: 'user-1', isActive: true, isEmailVerified: true } as User;
    usersRepository.findOneBy.mockResolvedValueOnce(activeUser);

    const result = await strategy.validate({
      sub: 'user-1',
      email: 'u@e.com',
      role: 'user',
      type: 'access',
    });

    expect(result).toBe(activeUser);
    expect(usersRepository.findOneBy).toHaveBeenCalledWith({ id: 'user-1' });
  });
});
