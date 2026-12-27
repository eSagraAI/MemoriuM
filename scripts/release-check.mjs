#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = path.join(root, 'release-out');

const steps = [
  { name: 'lint', command: ['pnpm', 'lint'] },
  { name: 'typecheck', command: ['pnpm', 'typecheck'] },
  { name: 'test', command: ['pnpm', 'test'] },
  { name: 'check:links', command: ['pnpm', 'check:links'] },
  { name: 'audit:deps', command: ['pnpm', 'audit:deps'] },
];

const started = Date.now();
const results = [];
for (const step of steps) {
  const stepStarted = Date.now();
  process.stdout.write(`\n[release:check] -> ${step.name}: ${step.command.join(' ')}\n`);
  const result = spawnSync(step.command[0], step.command.slice(1), {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, MEMORIUM_RELEASE_CHECK: '1' },
  });
  const ok = result.status === 0;
  results.push({ name: step.name, ok, exit_code: result.status, duration_ms: Date.now() - stepStarted });
  if (!ok) {
    process.stderr.write(`[release:check] FAIL ${step.name}\n`);
    break;
  }
}
const ok = results.length === steps.length && results.every((item) => item.ok);
const summary = {
  tool: 'memorium-release-check',
  ok,
  started_at: new Date(started).toISOString(),
  duration_ms: Date.now() - started,
  node: process.version,
  steps: results,
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'release-check.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
process.stdout.write(`\n[release:check] ${ok ? 'PASS' : 'FAIL'} (${results.length}/${steps.length} pasos) — ${summary.duration_ms} ms\n`);
if (!ok) process.exitCode = 1;
