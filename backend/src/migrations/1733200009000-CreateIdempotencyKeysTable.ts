import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateIdempotencyKeysTable1733200009000 implements MigrationInterface {
  name = 'CreateIdempotencyKeysTable1733200009000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "idempotency_keys" (
        "id" uuid NOT NULL,
        "userId" uuid NOT NULL,
        "scope" character varying(64) NOT NULL,
        "key" character varying(128) NOT NULL,
        "auctionId" uuid NOT NULL,
        "requestHash" character varying(64) NOT NULL,
        "responsePayload" jsonb NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_idempotency_keys" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_idempotency_keys_user_scope_key" UNIQUE ("userId", "scope", "key"),
        CONSTRAINT "FK_idempotency_keys_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_idempotency_keys_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_idempotency_keys_expires_at" ON "idempotency_keys" ("expiresAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_idempotency_keys_expires_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "idempotency_keys"`);
  }
}
