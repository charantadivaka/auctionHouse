import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { AuthProcessor, REFRESH_TOKEN_CLEANUP_INTERVAL_MS } from './auth.processor';
import { AuthService } from './auth.service';

describe('AuthProcessor', () => {
  let processor: AuthProcessor;
  const authService = {
    cleanupExpiredRefreshTokens: jest.fn().mockResolvedValue(2),
  };
  const authQueue = {
    upsertJobScheduler: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthProcessor,
        { provide: AuthService, useValue: authService },
        { provide: getQueueToken('auth'), useValue: authQueue },
      ],
    }).compile();

    processor = module.get<AuthProcessor>(AuthProcessor);
  });

  it('registers repeatable refresh token cleanup scheduler on bootstrap', async () => {
    await processor.onApplicationBootstrap();

    expect(authQueue.upsertJobScheduler).toHaveBeenCalledWith(
      'cleanup-expired-refresh-tokens',
      { every: REFRESH_TOKEN_CLEANUP_INTERVAL_MS },
      { name: 'cleanupExpiredRefreshTokens', data: {} },
    );
    expect(authQueue.add).toHaveBeenCalledWith(
      'cleanupExpiredRefreshTokens',
      {},
      expect.objectContaining({ jobId: expect.stringContaining('cleanup-tokens-startup-') }),
    );
  });

  it('executes cleanupExpiredRefreshTokens jobs', async () => {
    await processor.process({
      id: 'job-1',
      name: 'cleanupExpiredRefreshTokens',
      data: {},
    } as any);

    expect(authService.cleanupExpiredRefreshTokens).toHaveBeenCalledTimes(1);
  });
});
