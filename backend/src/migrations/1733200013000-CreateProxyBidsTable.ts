import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateProxyBidsTable1733200013000 implements MigrationInterface {
  name = 'CreateProxyBidsTable1733200013000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "proxy_bids" (
        "id" uuid NOT NULL,
        "auctionId" uuid NOT NULL,
        "bidderId" uuid NOT NULL,
        "maxAmount" numeric(10,2) NOT NULL,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_proxy_bids" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_proxy_bids_auction_bidder" UNIQUE ("auctionId", "bidderId"),
        CONSTRAINT "CHK_proxy_bids_max_amount_positive" CHECK ("maxAmount" > 0),
        CONSTRAINT "FK_proxy_bids_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_proxy_bids_bidder" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_proxy_bids_auction_active_max" ON "proxy_bids" ("auctionId", "maxAmount", "updatedAt") WHERE "isActive" = true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_proxy_bids_auction_active_max"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "proxy_bids"`);
  }
}
