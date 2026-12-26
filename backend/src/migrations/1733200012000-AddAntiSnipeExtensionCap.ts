import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAntiSnipeExtensionCap1733200012000 implements MigrationInterface {
  name = 'AddAntiSnipeExtensionCap1733200012000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "auctions"
        ADD COLUMN IF NOT EXISTS "antiSnipeExtensionCount" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "maxAntiSnipeExtensions" integer NOT NULL DEFAULT 10
    `);

    const constraints = [
      {
        name: 'CHK_auctions_anti_snipe_count_non_negative',
        expr: '"antiSnipeExtensionCount" >= 0',
      },
      {
        name: 'CHK_auctions_max_anti_snipe_non_negative',
        expr: '"maxAntiSnipeExtensions" >= 0',
      },
      {
        name: 'CHK_auctions_anti_snipe_within_max',
        expr: '"antiSnipeExtensionCount" <= "maxAntiSnipeExtensions"',
      },
    ];

    for (const c of constraints) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${c.name}') THEN
            ALTER TABLE "auctions" ADD CONSTRAINT "${c.name}" CHECK (${c.expr});
          END IF;
        END $$;
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "CHK_auctions_anti_snipe_within_max"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "CHK_auctions_max_anti_snipe_non_negative"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auctions" DROP CONSTRAINT IF EXISTS "CHK_auctions_anti_snipe_count_non_negative"`,
    );
    await queryRunner.query(`
      ALTER TABLE "auctions"
        DROP COLUMN IF EXISTS "maxAntiSnipeExtensions",
        DROP COLUMN IF EXISTS "antiSnipeExtensionCount"
    `);
  }
}
