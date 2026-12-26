import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuctionFullTextSearch1733200016000 implements MigrationInterface {
  name = 'AddAuctionFullTextSearch1733200016000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);

    await queryRunner.query(`
      ALTER TABLE "auctions"
        ADD COLUMN IF NOT EXISTS "searchVector" tsvector
        GENERATED ALWAYS AS (
          setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
          setweight(to_tsvector('english', coalesce("description", '')), 'B')
        ) STORED
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auctions_search_vector" ON "auctions" USING GIN ("searchVector")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auctions_title_trgm" ON "auctions" USING GIN ("title" gin_trgm_ops)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auctions_title_trgm"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auctions_search_vector"`);
    await queryRunner.query(`
      ALTER TABLE "auctions"
        DROP COLUMN IF EXISTS "searchVector"
    `);
  }
}
