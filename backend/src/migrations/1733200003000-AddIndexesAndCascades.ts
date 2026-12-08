import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddIndexesAndCascades1733200003000 implements MigrationInterface {
  name = 'AddIndexesAndCascades1733200003000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Auctions composite indexes for seller dashboards, category browsing, cron activation, and filtered sorts
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_creator_status" ON "auctions" ("creatorId", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_creator_created_at" ON "auctions" ("creatorId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_category_status" ON "auctions" ("categoryId", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_status_start_time" ON "auctions" ("status", "startTime")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_status_created_at" ON "auctions" ("status", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_status_current_price" ON "auctions" ("status", "currentPrice")`,
    );

    // Bids winning-bid count index
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_bid_bidder_winning" ON "bids" ("bidderId", "isWinningBid")`,
    );

    // Notifications timeline index
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_notification_user_created_at" ON "notifications" ("userId", "createdAt")`,
    );

    // Ratings seller reviews timeline index
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_rating_seller_created_at" ON "ratings" ("sellerId", "createdAt")`,
    );

    // Watchlist user timeline & auction lookup indexes
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_watchlist_user_created_at" ON "watchlist_items" ("userId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_watchlist_auction" ON "watchlist_items" ("auctionId")`,
    );

    // Follows reverse lookup index
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_follow_following" ON "follows" ("followingId")`,
    );

    // Users listing & recent signups sort index
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_user_created_at" ON "users" ("createdAt")`,
    );

    // Align User FK cascades for auctions.creatorId and bids.bidderId with ON DELETE CASCADE
    await queryRunner.query(`
      DO $$
      DECLARE
        fk_name text;
      BEGIN
        SELECT con.conname INTO fk_name
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
        WHERE rel.relname = 'auctions'
          AND con.contype = 'f'
          AND att.attname = 'creatorId'
        LIMIT 1;
        IF fk_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE "auctions" DROP CONSTRAINT %I', fk_name);
        END IF;
        ALTER TABLE "auctions"
          ADD CONSTRAINT "FK_auctions_creator"
          FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE CASCADE;
      END $$;
    `);

    await queryRunner.query(`
      DO $$
      DECLARE
        fk_name text;
      BEGIN
        SELECT con.conname INTO fk_name
        FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
        WHERE rel.relname = 'bids'
          AND con.contype = 'f'
          AND att.attname = 'bidderId'
        LIMIT 1;
        IF fk_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE "bids" DROP CONSTRAINT %I', fk_name);
        END IF;
        ALTER TABLE "bids"
          ADD CONSTRAINT "FK_bids_bidder"
          FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "bids" DROP CONSTRAINT IF EXISTS "FK_bids_bidder"`);
    await queryRunner.query(`
      ALTER TABLE "bids"
        ADD CONSTRAINT "FK_bids_bidder"
        FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE NO ACTION
    `);

    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "FK_auctions_creator"`,
    );
    await queryRunner.query(`
      ALTER TABLE "auctions"
        ADD CONSTRAINT "FK_auctions_creator"
        FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE NO ACTION
    `);

    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_follow_following"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_watchlist_auction"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_watchlist_user_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_rating_seller_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notification_user_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_bid_bidder_winning"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_status_current_price"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_status_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_status_start_time"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_category_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_creator_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_auction_creator_status"`);
  }
}
