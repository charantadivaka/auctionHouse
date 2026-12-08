import { MigrationInterface, QueryRunner } from 'typeorm';

export class ConvertWinnerAndRelatedAuctionFks1733200004000 implements MigrationInterface {
  name = 'ConvertWinnerAndRelatedAuctionFks1733200004000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Sanitize malformed or orphaned winnerId references before casting to uuid + adding FK
    await queryRunner.query(`
      UPDATE "auctions"
      SET "winnerId" = NULL
      WHERE "winnerId" IS NOT NULL
        AND (
          "winnerId"::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR NOT EXISTS (
            SELECT 1 FROM "users" u WHERE u."id"::text = "auctions"."winnerId"::text
          )
        )
    `);

    await queryRunner.query(`
      ALTER TABLE "auctions"
        ALTER COLUMN "winnerId" TYPE uuid USING "winnerId"::uuid
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'FK_auctions_winner'
        ) THEN
          ALTER TABLE "auctions"
            ADD CONSTRAINT "FK_auctions_winner"
            FOREIGN KEY ("winnerId") REFERENCES "users"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_winner_id" ON "auctions" ("winnerId")`,
    );

    // Sanitize malformed or orphaned relatedAuctionId references before casting to uuid + adding FK
    await queryRunner.query(`
      UPDATE "notifications"
      SET "relatedAuctionId" = NULL
      WHERE "relatedAuctionId" IS NOT NULL
        AND (
          "relatedAuctionId"::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR NOT EXISTS (
            SELECT 1 FROM "auctions" a WHERE a."id"::text = "notifications"."relatedAuctionId"::text
          )
        )
    `);

    await queryRunner.query(`
      ALTER TABLE "notifications"
        ALTER COLUMN "relatedAuctionId" TYPE uuid USING "relatedAuctionId"::uuid
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'FK_notifications_related_auction'
        ) THEN
          ALTER TABLE "notifications"
            ADD CONSTRAINT "FK_notifications_related_auction"
            FOREIGN KEY ("relatedAuctionId") REFERENCES "auctions"("id") ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_notification_related_auction_id" ON "notifications" ("relatedAuctionId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notification_related_auction_id"`);
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "FK_notifications_related_auction"`,
    );
    await queryRunner.query(`
      ALTER TABLE "notifications"
        ALTER COLUMN "relatedAuctionId" TYPE character varying USING "relatedAuctionId"::text
    `);

    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_winner_id"`);
    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "FK_auctions_winner"`,
    );
    await queryRunner.query(`
      ALTER TABLE "auctions"
        ALTER COLUMN "winnerId" TYPE character varying USING "winnerId"::text
    `);
  }
}
