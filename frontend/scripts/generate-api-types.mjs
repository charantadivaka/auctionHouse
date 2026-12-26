import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve } from 'path';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const schemaPath = resolve(process.cwd(), '..', 'openapi.json');
const outPath = resolve(process.cwd(), 'lib', 'api-types.ts');

function schemaToTs(schema, schemas) {
  if (!schema || typeof schema !== 'object') return 'unknown';
  if (schema.$ref) {
    const refName = schema.$ref.split('/').pop();
    return refName && schemas[refName] ? `components['schemas']['${refName}']` : 'unknown';
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return schema.oneOf.map((s) => schemaToTs(s, schemas)).join(' | ');
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return schema.anyOf.map((s) => schemaToTs(s, schemas)).join(' | ');
  }
  if (schema.type === 'array') {
    return `Array<${schemaToTs(schema.items, schemas)}>`;
  }
  if (schema.type === 'string') return 'string';
  if (schema.type === 'number' || schema.type === 'integer') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'object' || schema.properties) {
    const props = schema.properties || {};
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const keys = Object.keys(props).sort();
    if (keys.length === 0) return 'Record<string, unknown>';
    const lines = keys.map((key) => {
      const opt = required.has(key) ? '' : '?';
      const nullable = props[key]?.nullable ? ' | null' : '';
      const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
      return `      ${safeKey}${opt}: ${schemaToTs(props[key], schemas)}${nullable};`;
    });
    return `{\n${lines.join('\n')}\n    }`;
  }
  return 'unknown';
}

function generate(doc) {
  const schemas = (doc.components && doc.components.schemas) || {};
  const schemaNames = Object.keys(schemas).sort();
  const pathNames = Object.keys(doc.paths || {}).sort();

  const schemaLines = schemaNames.map((name) => {
    const safeName = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
    const ts = schemaToTs(schemas[name], schemas);
    return `    ${safeName}: ${ts};`;
  });

  const pathLines = pathNames.map((pathKey) => {
    const methods = Object.keys(doc.paths[pathKey] || {})
      .filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
      .sort()
      .map((m) => JSON.stringify(m.toUpperCase()));
    return `  ${JSON.stringify(pathKey)}: ${methods.length ? methods.join(' | ') : 'never'};`;
  });

  return [
    '/*',
    ' * Auto-generated from ../openapi.json by scripts/generate-api-types.mjs',
    ' * Do not edit manually. Run `npm run types:generate` after backend DTO/route changes.',
    ' */',
    '',
    'export interface components {',
    '  schemas: {',
    ...(schemaLines.length ? schemaLines : ['    // No component schemas found']),
    '  };',
    '}',
    '',
    'export interface ApiPaths {',
    ...(pathLines.length ? pathLines : ['  // No paths found']),
    '}',
    '',
    'export type ApiSchemaName = keyof components[\'schemas\'];',
    'export type ApiPath = keyof ApiPaths;',
    '',
  ].join('\n');
}

if (!existsSync(schemaPath)) {
  console.error(`OpenAPI schema not found at ${schemaPath}. Run backend openapi:export first.`);
  process.exit(1);
}

const doc = JSON.parse(readFileSync(schemaPath, 'utf8'));
const generated = generate(doc);

if (checkOnly) {
  if (!existsSync(outPath)) {
    console.error(`Generated types file missing at ${outPath}. Run npm run types:generate.`);
    process.exit(1);
  }
  const existing = readFileSync(outPath, 'utf8');
  if (existing !== generated) {
    console.error('frontend/lib/api-types.ts is out of sync with openapi.json. Run npm run types:generate.');
    process.exit(1);
  }
  console.log('frontend/lib/api-types.ts is up to date with openapi.json.');
} else {
  writeFileSync(outPath, generated, 'utf8');
  console.log(`Generated ${outPath}`);
}
