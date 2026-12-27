import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeOpenApiSpec } from './openapi.js';

const snapshotPath = fileURLToPath(new URL('../../../docs/protocol/openapi-v1.json', import.meta.url));
const serialized = serializeOpenApiSpec();
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
  fs.writeFileSync(snapshotPath, serialized, 'utf8');
  process.stdout.write(`Contrato OpenAPI escrito en ${snapshotPath}\n`);
} else {
  process.stdout.write(serialized);
}
