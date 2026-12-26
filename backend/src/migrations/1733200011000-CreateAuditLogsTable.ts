import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuditLogsTable1733200011000 implements MigrationInterface {
  name = 'CreateAuditLogsTable1733200011000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "audit_logs" (
        "id" uuid NOT NULL,
        "actorId" uuid,
        "action" character varying(64) NOT NULL,
        "targetType" character varying(64) NOT NULL,
        "targetId" uuid NOT NULL,
        "beforeState" jsonb,
        "afterState" jsonb,
        "reason" text,
        "ipAddress" character varying(64),
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_audit_logs" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_audit_logs_created_at" ON "audit_logs" ("createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_audit_logs_actor_created_at" ON "audit_logs" ("actorId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_audit_logs_target" ON "audit_logs" ("targetType", "targetId")`,
    );

    // Enforce append-only immutability at the database level
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
      RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_logs is append-only and cannot be modified or deleted';
      END;
      $$ LANGUAGE plpgsql;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_audit_logs_immutable" ON "audit_logs"`);
    await queryRunner.query(`
      CREATE TRIGGER "trg_audit_logs_immutable"
      BEFORE UPDATE OR DELETE ON "audit_logs"
      FOR EACH ROW EXECUTE FUNCTION prevent_audit_logs_mutation();
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_audit_logs_immutable" ON "audit_logs"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS prevent_audit_logs_mutation()`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_target"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_actor_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_created_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "audit_logs"`);
  }
}
