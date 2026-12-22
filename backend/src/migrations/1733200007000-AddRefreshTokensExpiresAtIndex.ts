import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRefreshTokensExpiresAtIndex1733200007000 implements MigrationInterface {
  name = 'AddRefreshTokensExpiresAtIndex1733200007000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_refresh_tokens_expires_at" ON "refresh_tokens" ("expiresAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_refresh_tokens_expires_at"`);
  }
}
