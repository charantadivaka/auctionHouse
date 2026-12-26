import { writeFileSync } from 'fs';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { buildSwaggerDocument } from '../openapi-builder';

async function exportOpenApi() {
  // Ensure env validation succeeds when exporting schema offline without a .env file
  process.env.NODE_ENV = process.env.NODE_ENV || 'test';
  process.env.JWT_SECRET =
    process.env.JWT_SECRET || 'openapi_export_jwt_secret_minimum_32_characters_long';
  process.env.JWT_REFRESH_SECRET =
    process.env.JWT_REFRESH_SECRET || 'openapi_export_refresh_secret_min_32_characters_long';
  process.env.DB_MIGRATIONS_RUN = 'false';

  const app = await NestFactory.create(AppModule, {
    preview: true,
    logger: false,
  });

  try {
    const document = buildSwaggerDocument(app);
    const outPath = join(process.cwd(), '..', 'openapi.json');
    writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
    console.log(`Exported OpenAPI schema to ${outPath}`);
  } finally {
    await app.close().catch(() => null);
  }
}

exportOpenApi().catch((err) => {
  console.error('Failed to export OpenAPI schema:', err);
  process.exit(1);
});
