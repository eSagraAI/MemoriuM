import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSetup, SETUP_HOSTS, type SetupHost } from '@memorium/mcp';

function seed(initial: number): () => number {
  let state = initial >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const FRAGMENTS = [
  '{',
  '}',
  '[',
  ']',
  '"',
  ':',
  ',',
  '\\',
  '\0',
  '__proto__',
  'mcpServers',
  'memorium',
  '[mcp_servers.memorium]',
  'command = 123',
  'args = [',
  'null',
  'true',
  '\n',
  '\r\n',
  'ñ',
  '😀',
];

function noisy(rand: () => number, maxParts = 24): string {
  const count = Math.floor(rand() * maxParts);
  return Array.from({ length: count }, () => FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)] ?? 'x').join('');
}

const FILES: Record<SetupHost, string[]> = {
  generic: ['.mcp.json'],
  'claude-code': ['.mcp.json', '.claude/settings.json'],
  codex: ['.codex/config.toml'],
  opencode: ['opencode.json'],
  cursor: ['.cursor/mcp.json'],
  gemini: ['.gemini/settings.json'],
  windsurf: ['.windsurf/mcp_config.json'],
};

describe('Fase 7 — fuzzing determinista de setup (JSON/TOML)', () => {
  it('runSetup nunca lanza excepciones no controladas con JSON/TOML malicioso y preserva archivos en conflicto', () => {
    const rand = seed(20261227);
    for (const host of SETUP_HOSTS) {
      const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), `memorium-setup-fuzz-${host}-`));
      try {
        const files = FILES[host];
        for (let i = 0; i < 20; i += 1) {
          for (const relative of files) {
            const absolute = path.join(targetDir, relative);
            fs.mkdirSync(path.dirname(absolute), { recursive: true });
            const content = i === 0 ? '' : i === 1 ? noisy(rand, 40) : JSON.stringify({ hostile: noisy(rand, 6), __proto__: { polluted: true } });
            fs.writeFileSync(absolute, content, 'utf8');
          }
          const before = new Map(files.map((relative) => [relative, fs.readFileSync(path.join(targetDir, relative), 'utf8')]));
          let result: ReturnType<typeof runSetup>;
          try {
            result = runSetup({
              host,
              targetDir,
              cliEntry: path.join(targetDir, 'cli.js'),
              nodePath: process.execPath,
              dataDir: path.join(targetDir, 'data'),
              printOnly: true,
            });
          } catch (error) {
            // Only deterministic, structured validation errors are acceptable.
            expect(error).toBeInstanceOf(Error);
            expect(/JSON|TOML|conflict|invalid|object/i.test(String((error as Error).message))).toBe(true);
            continue;
          }
          expect(result.host).toBe(host);
          expect(Array.isArray(result.files)).toBe(true);
          for (const file of result.files) {
            if (file.action === 'conflict') {
              expect(fs.readFileSync(path.join(targetDir, file.file), 'utf8')).toBe(before.get(file.file));
            }
          }
          expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        }
      } finally {
        fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      }
    }
  });

  it('rechaza hosts desconocidos y entradas no objeto sin escribir archivos', () => {
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-setup-bad-'));
    try {
      expect(() =>
        runSetup({
          host: 'not-a-host' as SetupHost,
          targetDir,
          cliEntry: '/tmp/cli.js',
          nodePath: '/usr/bin/node',
          dataDir: path.join(targetDir, 'data'),
        }),
      ).toThrow();
      fs.writeFileSync(path.join(targetDir, '.mcp.json'), '[]', 'utf8');
      const result = runSetup({
        host: 'generic',
        targetDir,
        cliEntry: '/tmp/cli.js',
        nodePath: '/usr/bin/node',
        dataDir: path.join(targetDir, 'data'),
      });
      expect(result.conflicts.length).toBe(1);
      expect(fs.readFileSync(path.join(targetDir, '.mcp.json'), 'utf8')).toBe('[]');
    } finally {
      fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
