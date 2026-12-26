import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAuctionBuyNowPrice1733200015000 implements MigrationInterface {
  name = 'AddAuctionBuyNowPrice1733200015000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auctions"
        ADD COLUMN IF NOT EXISTS "buyNowPrice" numeric(10,2)
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'CHK_auctions_buy_now_price_valid'
        ) THEN
          ALTER TABLE "auctions"
            ADD CONSTRAINT "CHK_auctions_buy_now_price_valid"
            CHECK ("buyNowPrice" IS NULL OR "buyNowPrice" >= "startingPrice");
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "CHK_auctions_buy_now_price_valid"`,
    );
    await queryRunner.query(`
      ALTER TABLE "auctions"
        DROP COLUMN IF EXISTS "buyNowPrice"
    `);
  }
}
