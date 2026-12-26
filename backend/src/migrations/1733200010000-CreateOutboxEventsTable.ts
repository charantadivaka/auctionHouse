import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateOutboxEventsTable1733200010000 implements MigrationInterface {
  name = 'CreateOutboxEventsTable1733200010000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'outbox_events_status_enum') THEN
          CREATE TYPE "outbox_events_status_enum" AS ENUM (
            'pending',
            'processing',
            'processed',
            'dead_letter'
          );
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "outbox_events" (
        "id" uuid NOT NULL,
        "aggregateType" character varying(64) NOT NULL,
        "aggregateId" uuid NOT NULL,
        "eventType" character varying(100) NOT NULL,
        "payload" jsonb NOT NULL,
        "status" "outbox_events_status_enum" NOT NULL DEFAULT 'pending',
        "attempts" integer NOT NULL DEFAULT 0,
        "maxAttempts" integer NOT NULL DEFAULT 5,
        "nextAttemptAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "lastError" text,
        "processedAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_outbox_events" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_outbox_events_attempts_non_negative" CHECK ("attempts" >= 0),
        CONSTRAINT "CHK_outbox_events_max_attempts_positive" CHECK ("maxAttempts" > 0)
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_outbox_events_aggregate" ON "outbox_events" ("aggregateType", "aggregateId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_outbox_events_pending_next_attempt" ON "outbox_events" ("nextAttemptAt", "createdAt") WHERE "status" = 'pending'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_outbox_events_pending_next_attempt"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_outbox_events_aggregate"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "outbox_events"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "outbox_events_status_enum"`);
  }
}
