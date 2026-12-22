import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { AuthService } from './auth.service';

export const REFRESH_TOKEN_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

@Processor('auth')
export class AuthProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthProcessor.name);

  constructor(
    private readonly authService: AuthService,
    @InjectQueue('auth') private readonly authQueue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.authQueue.upsertJobScheduler(
        'cleanup-expired-refresh-tokens',
        { every: REFRESH_TOKEN_CLEANUP_INTERVAL_MS },
        { name: 'cleanupExpiredRefreshTokens', data: {} },
      );
      await this.authQueue.add(
        'cleanupExpiredRefreshTokens',
        {},
        { jobId: `cleanup-tokens-startup-${Date.now()}` },
      );
    } catch (error: any) {
      this.logger.warn(`Failed to schedule refresh token cleanup: ${error.message}`);
    }
  }

  async process(job: Job<any, any, string>): Promise<void> {
    try {
      if (job.name === 'cleanupExpiredRefreshTokens') {
        const deleted = await this.authService.cleanupExpiredRefreshTokens();
        if (deleted > 0) {
          this.logger.log(`Cleaned up ${deleted} expired refresh token(s)`);
        }
      }
    } catch (error: any) {
      this.logger.error(
        `Failed processing auth job "${job.name}" (id: ${job.id}): ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
