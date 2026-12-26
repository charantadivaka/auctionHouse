import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePaymentsAndLedgerTables1733200014000 implements MigrationInterface {
  name = 'CreatePaymentsAndLedgerTables1733200014000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_intents_status_enum') THEN
          CREATE TYPE "payment_intents_status_enum" AS ENUM (
            'pending',
            'authorized',
            'captured',
            'refunded',
            'failed'
          );
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'payment_ledger_direction_enum') THEN
          CREATE TYPE "payment_ledger_direction_enum" AS ENUM ('debit', 'credit');
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_intents" (
        "id" uuid NOT NULL,
        "auctionId" uuid NOT NULL,
        "buyerId" uuid NOT NULL,
        "sellerId" uuid NOT NULL,
        "provider" character varying(32) NOT NULL,
        "providerIntentId" character varying(128) NOT NULL,
        "amountCents" bigint NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'USD',
        "status" "payment_intents_status_enum" NOT NULL DEFAULT 'pending',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_intents" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_payment_intents_provider_intent_id" UNIQUE ("providerIntentId"),
        CONSTRAINT "CHK_payment_intents_amount_positive" CHECK ("amountCents" > 0),
        CONSTRAINT "FK_payment_intents_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payment_intents_buyer" FOREIGN KEY ("buyerId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payment_intents_seller" FOREIGN KEY ("sellerId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_payment_intents_auction_id" ON "payment_intents" ("auctionId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_payment_intents_buyer_id" ON "payment_intents" ("buyerId")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_ledger_entries" (
        "id" uuid NOT NULL,
        "paymentIntentId" uuid NOT NULL,
        "transactionGroupId" uuid NOT NULL,
        "account" character varying(64) NOT NULL,
        "direction" "payment_ledger_direction_enum" NOT NULL,
        "amountCents" bigint NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'USD',
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_ledger_entries" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_payment_ledger_amount_positive" CHECK ("amountCents" > 0),
        CONSTRAINT "FK_payment_ledger_intent" FOREIGN KEY ("paymentIntentId") REFERENCES "payment_intents"("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_payment_ledger_intent_id" ON "payment_ledger_entries" ("paymentIntentId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_payment_ledger_group_id" ON "payment_ledger_entries" ("transactionGroupId")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
        "id" uuid NOT NULL,
        "provider" character varying(32) NOT NULL,
        "eventId" character varying(128) NOT NULL,
        "eventType" character varying(100) NOT NULL,
        "payload" jsonb NOT NULL,
        "processedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_webhook_events" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_payment_webhook_provider_event" UNIQUE ("provider", "eventId")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_webhook_events"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_ledger_group_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_ledger_intent_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_ledger_entries"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_intents_buyer_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payment_intents_auction_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_intents"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "payment_ledger_direction_enum"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "payment_intents_status_enum"`);
  }
}
