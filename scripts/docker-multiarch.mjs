#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const outDir = path.join(root, 'release-out');
fs.mkdirSync(outDir, { recursive: true });

const builder = 'memorium-builder';
const platforms = args.includes('--single') ? 'linux/amd64' : 'linux/amd64,linux/arm64';
const ociOut = path.join(outDir, args.includes('--single') ? 'memorium-linux-amd64-oci.tar' : 'memorium-linux-amd64-arm64-oci.tar');
const metadataFile = path.join(outDir, 'docker-build-metadata.json');

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32' && !options.noShell,
  });
  if (result.status !== 0) {
    const detail = options.capture ? `${result.stdout ?? ''}\n${result.stderr ?? ''}` : '';
    throw new Error(`${command} ${commandArgs.join(' ')} failed (exit ${result.status}). ${detail.slice(0, 800)}`);
  }
  return result;
}

const inspect = spawnSync('docker', ['buildx', 'inspect', builder], { encoding: 'utf8', shell: process.platform === 'win32' });
if (inspect.status !== 0) {
  run('docker', ['buildx', 'create', '--name', builder, '--driver', 'docker-container', '--use']);
} else {
  run('docker', ['buildx', 'use', builder]);
}

run(
  'docker',
  [
    'buildx',
    'build',
    '--platform',
    platforms,
    '-f',
    'deploy/Dockerfile',
    '-t',
    `memorium:${platforms.includes('arm64') ? 'local-multi' : 'local-amd64'}`,
    '--metadata-file',
    metadataFile,
    '--output',
    `type=oci,dest=${ociOut}`,
    '.',
  ],
  { noShell: true },
);
console.log(`[docker:multiarch] OCI multi-arquitectura (${platforms}) -> ${ociOut}`);
console.log(`[docker:multiarch] metadatos -> ${metadataFile}`);
console.log('[docker:multiarch] No se ha hecho push a ningún registro.');
