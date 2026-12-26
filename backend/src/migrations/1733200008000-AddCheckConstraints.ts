import { MigrationInterface, QueryRunner } from 'typeorm';

interface CheckConstraintDef {
  table: string;
  name: string;
  expression: string;
}

const CHECK_CONSTRAINTS: CheckConstraintDef[] = [
  {
    table: 'auctions',
    name: 'CHK_auctions_starting_price_positive',
    expression: '"startingPrice" > 0',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_current_price_gte_start',
    expression: '"currentPrice" >= "startingPrice"',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_min_bid_increment_positive',
    expression: '"minBidIncrement" > 0',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_reserve_price_positive',
    expression: '"reservePrice" IS NULL OR "reservePrice" > 0',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_end_after_start',
    expression: '"endTime" > "startTime"',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_bids_count_non_negative',
    expression: '"bidsCount" >= 0',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_watcher_count_non_negative',
    expression: '"watcherCount" >= 0',
  },
  {
    table: 'auctions',
    name: 'CHK_auctions_view_count_non_negative',
    expression: '"viewCount" >= 0',
  },
  {
    table: 'bids',
    name: 'CHK_bids_amount_positive',
    expression: '"amount" > 0',
  },
  {
    table: 'users',
    name: 'CHK_users_total_sales_non_negative',
    expression: '"totalSales" >= 0',
  },
  {
    table: 'users',
    name: 'CHK_users_total_purchases_non_negative',
    expression: '"totalPurchases" >= 0',
  },
  {
    table: 'users',
    name: 'CHK_users_followers_count_non_negative',
    expression: '"followersCount" >= 0',
  },
  {
    table: 'users',
    name: 'CHK_users_following_count_non_negative',
    expression: '"followingCount" >= 0',
  },
  {
    table: 'users',
    name: 'CHK_users_total_ratings_count_non_negative',
    expression: '"totalRatingsCount" >= 0',
  },
];

export class AddCheckConstraints1733200008000 implements MigrationInterface {
  name = 'AddCheckConstraints1733200008000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const constraint of CHECK_CONSTRAINTS) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = '${constraint.name}'
          ) THEN
            ALTER TABLE "${constraint.table}"
              ADD CONSTRAINT "${constraint.name}"
              CHECK (${constraint.expression});
          END IF;
        END $$;
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const constraint of [...CHECK_CONSTRAINTS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE "${constraint.table}" DROP CONSTRAINT IF EXISTS "${constraint.name}"`,
      );
    }
  }
}
