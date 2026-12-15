import { MigrationInterface, QueryRunner } from 'typeorm';

export class SetUserEmailVerifiedDefaultFalse1733200005000 implements MigrationInterface {
  name = 'SetUserEmailVerifiedDefaultFalse1733200005000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "isEmailVerified" SET DEFAULT false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ALTER COLUMN "isEmailVerified" SET DEFAULT true`);
  }
}
