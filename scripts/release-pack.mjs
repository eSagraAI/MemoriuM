#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}
const outDir = path.resolve(root, argValue('--out', 'release-out'));
const noCheck = args.includes('--no-check');
const signRequested = args.includes('--sign') || process.env.MEMORIUM_SIGN === '1';
const skipBuild = args.includes('--no-build');

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: options.cwd ?? root,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32' && !options.noShell,
    env: { ...process.env, ...(options.env ?? {}) },
  });
  if (result.status !== 0) {
    const detail = options.capture ? `${result.stdout ?? ''}\n${result.stderr ?? ''}` : '';
    throw new Error(`${command} ${commandArgs.join(' ')} failed (exit ${result.status}). ${detail.slice(0, 500)}`);
  }
  return result;
}

function sha256File(file) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = manifest.version;
const staging = path.join(outDir, `.staging-${process.pid}`);
const appDir = path.join(staging, `memorium-${version}-node`);

fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

if (!noCheck) {
  run('pnpm', ['release:check']);
}
if (!skipBuild) {
  run('pnpm', ['build']);
}

// Self-contained production tree via pnpm deploy (same mechanism as the Docker image).
fs.mkdirSync(staging, { recursive: true });
run('pnpm', ['--filter', '@memorium/cli', 'deploy', '--prod', '--legacy', appDir]);
for (const doc of ['README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md']) {
  if (fs.existsSync(path.join(root, doc))) fs.copyFileSync(path.join(root, doc), path.join(appDir, doc));
}
fs.writeFileSync(
  path.join(appDir, 'INSTALL.txt'),
  [
    `Memorium ${version} (node package)`,
    '',
    'Requisitos: Node.js >= 22 LTS (node:sqlite con FTS5).',
    'Uso (desde el directorio extraído):',
    '  node dist/index.js --help',
    '  node dist/index.js setup generic --target-dir <proyecto>',
    '  node dist/index.js mcp --profile agent',
    '  node dist/index.js serve',
    '  node dist/index.js dashboard',
    '',
    'Verificado con Node 22.23.2 y 24.22.3; Windows/Linux/macOS.',
    '',
  ].join('\n'),
  'utf8',
);

const artifacts = [];
const nodeArchive = path.join(outDir, `memorium-${version}-node.tar.gz`);
run('tar', ['-czf', nodeArchive, '-C', appDir, '.']);
artifacts.push(nodeArchive);

const sourceArchive = path.join(outDir, `memorium-${version}-source.tar.gz`);
// Prefer `git archive` (tracked files from HEAD, deterministic and avoids Windows tar issues
// with untracked/foreign directory names). Fall back to tar when git is unavailable.
const gitArchive = spawnSync(
  'git',
  ['archive', '--format=tar.gz', `--prefix=memorium-${version}/`, '-o', sourceArchive, 'HEAD'],
  { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' },
);
if (gitArchive.status !== 0) {
  const excludes = ['node_modules', '.git', 'dist', 'release-out', 'coverage', 'backups', 'exports', 'tmp'];
  run('tar', [
    '-czf',
    sourceArchive,
    ...excludes.flatMap((item) => ['--exclude', item]),
    '-C',
    root,
    '.',
  ]);
}
artifacts.push(sourceArchive);

// Release notes: ship the public changelog with the local artifacts.
const notesOut = path.join(outDir, 'release-notes.md');
fs.copyFileSync(path.join(root, 'CHANGELOG.md'), notesOut);
artifacts.push(notesOut);

// Checksums.
const checksumLines = artifacts.map((file) => `${sha256File(file)}  ${path.basename(file)}`);
const checksumsPath = path.join(outDir, 'SHA256SUMS');
fs.writeFileSync(checksumsPath, `${checksumLines.join('\n')}\n`, 'utf8');

// Optional signing: GPG (key id from MEMORIUM_GPG_KEY or default keyring) or minisign.
let signature = { status: 'skipped', reason: 'No signing key configured (MEMORIUM_SIGN not requested or no key).' };
if (signRequested) {
  const gpgKey = process.env.MEMORIUM_GPG_KEY;
  const minisignKey = process.env.MEMORIUM_MINISIGN_KEY;
  const gpgCheck = spawnSync('gpg', ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  if (gpgCheck.status === 0) {
    const gpgArgs = ['--batch', '--yes', '--armor', '--detach-sign', ...(gpgKey ? ['--local-user', gpgKey] : []), checksumsPath];
    const gpgResult = spawnSync('gpg', gpgArgs, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
    if (gpgResult.status === 0 && fs.existsSync(`${checksumsPath}.asc`)) {
      signature = { status: 'signed', tool: 'gpg', artifact: 'SHA256SUMS.asc', key_source: gpgKey ? 'MEMORIUM_GPG_KEY' : 'default_keyring' };
    } else {
      signature = { status: 'skipped', reason: `GPG signing failed or no usable key: ${(gpgResult.stderr ?? '').slice(0, 200)}` };
    }
  } else if (minisignKey && fs.existsSync(minisignKey)) {
    const miniResult = spawnSync('minisign', ['-Sm', checksumsPath, '-s', minisignKey], { cwd: root, encoding: 'utf8' });
    if (miniResult.status === 0) {
      signature = { status: 'signed', tool: 'minisign', artifact: 'SHA256SUMS.minisig', key_source: 'MEMORIUM_MINISIGN_KEY' };
    } else {
      signature = { status: 'skipped', reason: 'minisign failed.' };
    }
  } else {
    signature = { status: 'skipped', reason: 'No gpg keyring or MEMORIUM_MINISIGN_KEY file available.' };
  }
}

const gitHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
const packManifest = {
  tool: 'memorium-release-pack',
  version,
  created_at: new Date().toISOString(),
  node: process.version,
  git_head: gitHead.status === 0 ? (gitHead.stdout ?? '').trim() : null,
  artifacts: artifacts.map((file) => ({
    file: path.basename(file),
    bytes: fs.statSync(file).size,
    sha256: sha256File(file),
  })),
  checksums_file: 'SHA256SUMS',
  signature,
  published: false,
  note: 'Local artifacts only: no tag, push, registry publication or GitHub release was created.',
};
fs.writeFileSync(path.join(outDir, 'release-manifest.json'), `${JSON.stringify(packManifest, null, 2)}\n`, 'utf8');

fs.rmSync(staging, { recursive: true, force: true });
console.log(`[release:pack] artefactos en ${outDir}`);
for (const item of packManifest.artifacts) console.log(`  ${item.sha256}  ${item.file}`);
console.log(`[release:pack] firma: ${signature.status}${signature.reason ? ` (${signature.reason})` : ''}`);
console.log(`[release:pack] SHA256SUMS generado; nada publicado ni etiquetado.`);
