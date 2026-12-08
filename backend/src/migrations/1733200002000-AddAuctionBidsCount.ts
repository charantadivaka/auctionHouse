import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuctionBidsCount1733200002000 implements MigrationInterface {
  name = 'AddAuctionBidsCount1733200002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auctions" ADD COLUMN IF NOT EXISTS "bidsCount" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `UPDATE "auctions" a SET "bidsCount" = COALESCE((SELECT COUNT(*)::int FROM "bids" b WHERE b."auctionId" = a."id"), 0)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_auctions_bidsCount" ON "auctions" ("bidsCount" DESC)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_auctions_bidsCount"`);
    await queryRunner.query(`ALTER TABLE "auctions" DROP COLUMN IF EXISTS "bidsCount"`);
  }
}
