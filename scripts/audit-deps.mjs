#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifests = [
  'package.json',
  'packages/core/package.json',
  'packages/mcp/package.json',
  'packages/api/package.json',
  'packages/cli/package.json',
];

function manifestInventory() {
  const lifecycleScripts = [];
  const dependencies = [];
  for (const relative of manifests) {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
    for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) {
      if (parsed.scripts && parsed.scripts[hook]) lifecycleScripts.push({ file: relative, hook, command: parsed.scripts[hook] });
    }
    for (const [name, range] of Object.entries(parsed.dependencies ?? {})) dependencies.push({ file: relative, name, range, kind: 'prod' });
    for (const [name, range] of Object.entries(parsed.devDependencies ?? {})) dependencies.push({ file: relative, name, range, kind: 'dev' });
  }
  return {
    dependencies,
    lifecycleScripts,
    lockfile: fs.existsSync(path.join(root, 'pnpm-lock.yaml')),
    npmrc: fs.existsSync(path.join(root, '.npmrc')),
    workspaces: fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8').trim(),
  };
}

function runAudit() {
  const result = spawnSync('pnpm', ['audit', '--json'], {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 60_000,
  });
  if (result.error) return { available: false, error: String(result.error.message) };
  const stdout = (result.stdout ?? '').trim();
  try {
    const parsed = JSON.parse(stdout);
    const metadata = parsed.metadata?.vulnerabilities ?? {};
    const advisories = parsed.advisories ?? {};
    return {
      available: true,
      exit_code: result.status,
      vulnerabilities: {
        info: metadata.info ?? 0,
        low: metadata.low ?? 0,
        moderate: metadata.moderate ?? 0,
        high: metadata.high ?? 0,
        critical: metadata.critical ?? 0,
      },
      total_dependencies: parsed.metadata?.totalDependencies ?? parsed.metadata?.dependencies ?? null,
      advisories: Object.values(advisories).map((item) => ({
        id: item.id ?? null,
        module: item.module_name ?? null,
        severity: item.severity ?? null,
        title: item.title ?? null,
        vulnerable_versions: item.vulnerable_versions ?? null,
        patched_versions: item.patched_versions ?? null,
      })),
    };
  } catch {
    return {
      available: false,
      exit_code: result.status,
      error: 'pnpm audit did not return JSON (offline or registry unreachable).',
      stderr_excerpt: (result.stderr ?? '').slice(0, 300),
    };
  }
}

const inventory = manifestInventory();
const audit = runAudit();
const report = {
  tool: 'memorium-dependency-audit',
  generated_at: new Date().toISOString(),
  node: process.version,
  inventory,
  audit,
  supply_chain_controls: {
    lockfile_versioned: inventory.lockfile,
    no_lifecycle_scripts_in_workspace_manifests: inventory.lifecycleScripts.length === 0,
  },
};
const severe = (audit.vulnerabilities?.high ?? 0) + (audit.vulnerabilities?.critical ?? 0);
console.log(JSON.stringify(report, null, 2));
if (inventory.lifecycleScripts.length > 0) {
  console.error('Workspace manifests must not define install lifecycle scripts.');
  process.exitCode = 1;
}
if (audit.available && severe > 0) {
  console.error(`High/critical advisories found: ${severe}`);
  process.exitCode = 1;
}
if (!audit.available && process.argv.includes('--strict')) {
  console.error('Dependency audit unavailable and --strict was requested.');
  process.exitCode = 1;
}
