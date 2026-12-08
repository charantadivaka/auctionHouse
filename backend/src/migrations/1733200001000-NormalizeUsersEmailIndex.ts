import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeUsersEmailIndex1733200001000 implements MigrationInterface {
  name = 'NormalizeUsersEmailIndex1733200001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_email_lower" ON "users" (LOWER("email"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_users_email_lower"`);
  }
}
