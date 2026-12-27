import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serializeContractSnapshot, serializeContractSnapshotV1 } from './contract.js';

const v1 = process.argv.includes('--v1');
const snapshotPath = fileURLToPath(
  new URL(v1 ? '../../../docs/protocol/mcp-v1.json' : '../../../docs/protocol/mcp-v0.json', import.meta.url),
);
const serialized = v1 ? serializeContractSnapshotV1() : serializeContractSnapshot();
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
  fs.writeFileSync(snapshotPath, serialized, 'utf8');
  process.stdout.write(`Contrato MCP escrito en ${snapshotPath}\n`);
} else {
  process.stdout.write(serialized);
}
