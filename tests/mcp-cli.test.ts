import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));

interface CliRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

function runCli(
  args: string[],
  options: { input?: string; env?: Record<string, string>; cwd?: string } = {},
): CliRun {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es', ...(options.env ?? {}) },
    cwd: options.cwd ?? process.cwd(),
    timeout: 20_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('CLI Fase 2 — memorium hook por stdio', () => {
  it('session-start, user-prompt opt-in y fail-open por CLI con JSON por stdin/stdout', () => {
    const root = tempDir('memorium-cli-hook-');
    const projectDir = path.join(root, 'hook-proj');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(projectDir, { recursive: true });

    const start = runCli(
      ['hook', 'claude-code', 'session-start', '--data-dir', dataDir],
      { input: JSON.stringify({ cwd: projectDir }) },
    );
    expect(start.status).toBe(0);
    expect(start.stderr).toBe('');
    const started = JSON.parse(start.stdout) as {
      ok: boolean;
      continue: boolean;
      session_id: string;
      context: string;
      data: { project: string };
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(started.ok).toBe(true);
    expect(started.continue).toBe(true);
    expect(started.session_id).toMatch(/^ses_/);
    expect(started.data.project).toBe('hook-proj');
    expect(started.context).toContain('Protocolo Memorium');
    expect(started.hookSpecificOutput.hookEventName).toBe('SessionStart');
    expect(started.hookSpecificOutput.additionalContext).toBe(started.context);

    const disabled = runCli(
      ['hook', 'claude-code', 'user-prompt', '--data-dir', dataDir],
      { input: JSON.stringify({ cwd: projectDir, prompt: 'no guardar' }) },
    );
    expect(disabled.status).toBe(0);
    const disabledOut = JSON.parse(disabled.stdout) as { ok: boolean; data: { captured: boolean } };
    expect(disabledOut.ok).toBe(true);
    expect(disabledOut.data.captured).toBe(false);

    const env = { MEMORIUM_HOOK_CAPTURE_PROMPTS: '1' };
    const first = runCli(
      ['hook', 'claude-code', 'user-prompt', '--data-dir', dataDir],
      { input: JSON.stringify({ cwd: projectDir, prompt: 'prompt opt-in CLI' }), env },
    );
    expect(first.status).toBe(0);
    const firstOut = JSON.parse(first.stdout) as { data: { captured: boolean; outcome: string } };
    expect(firstOut.data.captured).toBe(true);
    expect(firstOut.data.outcome).toBe('created');
    expect(first.stdout).not.toContain('prompt opt-in CLI');
    const second = runCli(
      ['hook', 'claude-code', 'user-prompt', '--data-dir', dataDir],
      { input: JSON.stringify({ cwd: projectDir, prompt: 'prompt opt-in CLI' }), env },
    );
    expect(JSON.parse(second.stdout).data.outcome).toBe('deduplicated');

    const ended = runCli(
      ['hook', 'claude-code', 'session-end', '--data-dir', dataDir],
      { input: JSON.stringify({ cwd: projectDir }) },
    );
    expect(ended.status).toBe(0);
    const endedOut = JSON.parse(ended.stdout) as {
      ok: boolean;
      data: { finalized: boolean; summary_observation_id: string };
    };
    expect(endedOut.ok).toBe(true);
    expect(endedOut.data.finalized).toBe(true);
    expect(endedOut.data.summary_observation_id).toMatch(/^obs_/);

    const badJson = runCli(
      ['hook', 'claude-code', 'session-start', '--data-dir', dataDir],
      { input: '{broken' },
    );
    expect(badJson.status).toBe(0);
    const badOut = JSON.parse(badJson.stdout) as { ok: boolean; continue: boolean; error: { code: string } };
    expect(badOut.ok).toBe(false);
    expect(badOut.continue).toBe(true);
    expect(badOut.error.code).toBe('invalid_argument');

    const unknownEvent = runCli(
      ['hook', 'claude-code', 'nope', '--data-dir', dataDir],
      { input: '{}' },
    );
    expect(unknownEvent.status).toBe(0);
    expect((JSON.parse(unknownEvent.stdout) as { ok: boolean; continue: boolean }).continue).toBe(true);

    expect(runCli(['hook', '--help']).status).toBe(0);
  });
});

describe('CLI Fase 2 — memorium setup idempotente y configuración MCP', () => {
  it('imprime configuración para hosts MCP genéricos y valida hosts/perfiles', () => {
    const root = tempDir('memorium-cli-setup-print-');
    const generic = runCli(['setup', 'generic', '--profile', 'core', '--print', '--json']);
    expect(generic.status).toBe(0);
    const envelope = JSON.parse(generic.stdout) as {
      ok: boolean;
      data: {
        host: string;
        profile: string;
        mode: string;
        format: string;
        snippet: string;
      };
    };
    expect(envelope.ok).toBe(true);
    expect(envelope.data.host).toBe('generic');
    expect(envelope.data.profile).toBe('core');
    expect(envelope.data.mode).toBe('print');
    const snippet = JSON.parse(envelope.data.snippet) as {
      mcpServers: { memorium: { command: string; args: string[] } };
    };
    expect(snippet.mcpServers.memorium.command).toBe(process.execPath);
    expect(snippet.mcpServers.memorium.args).toContain(CLI_PATH);
    expect(snippet.mcpServers.memorium.args).toEqual(
      expect.arrayContaining(['mcp', '--profile', 'core']),
    );

    const dataDir = path.join(root, 'data');
    const withData = runCli(['setup', 'cursor', '--data-dir', dataDir, '--print', '--json']);
    const withDataEnvelope = JSON.parse(withData.stdout) as { data: { snippet: string } };
    expect(withDataEnvelope.data.snippet).toContain('--data-dir');

    const codex = runCli(['setup', 'codex', '--print']);
    expect(codex.status).toBe(0);
    expect(codex.stdout).toContain('[mcp_servers.memorium]');
    const opencode = runCli(['setup', 'opencode', '--print']);
    expect(opencode.status).toBe(0);
    expect((JSON.parse(opencode.stdout) as { mcp: { memorium: { type: string } } }).mcp.memorium.type).toBe('local');

    const badHost = runCli(['setup', 'nope', '--json']);
    expect(badHost.status).toBe(1);
    const badHostErr = JSON.parse(badHost.stderr) as { error: { code: string } };
    expect(badHostErr.error.code).toBe('invalid_argument');
    const badProfile = runCli(['setup', 'generic', '--profile', 'root']);
    expect(badProfile.status).toBe(1);

    const noHost = runCli(['setup', '--print', '--json']);
    expect(noHost.status).toBe(0);
    expect((JSON.parse(noHost.stdout) as { data: { host: string } }).data.host).toBe('generic');
    expect(fs.existsSync(path.join(root, '.mcp.json'))).toBe(false);
  });

  it('claude-code instala MCP + hooks, es idempotente, ejecuta el hook generado y no pisa conflictos', () => {
    const root = tempDir('memorium-cli-setup-apply-');
    const target = path.join(root, 'proyecto');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(target, { recursive: true });

    const first = runCli([
      'setup',
      'claude-code',
      '--target-dir',
      target,
      '--data-dir',
      dataDir,
      '--json',
    ]);
    expect(first.status).toBe(0);
    const firstOut = JSON.parse(first.stdout) as {
      ok: boolean;
      data: {
        files: Array<{ file: string; action: string; applied: boolean }>;
        conflicts: unknown[];
        changes: string[];
      };
    };
    expect(firstOut.ok).toBe(true);
    expect(firstOut.data.conflicts).toEqual([]);
    expect(firstOut.data.files.map((file) => file.action)).toEqual(['create', 'create']);
    expect(firstOut.data.files.every((file) => file.applied)).toBe(true);
    expect(firstOut.data.changes.length).toBeGreaterThan(0);

    const second = runCli([
      'setup',
      'claude-code',
      '--target-dir',
      target,
      '--data-dir',
      dataDir,
      '--json',
    ]);
    expect(second.status).toBe(0);
    const secondOut = JSON.parse(second.stdout) as {
      data: { files: Array<{ action: string; applied: boolean }>; changes: string[] };
    };
    expect(secondOut.data.files.map((file) => file.action)).toEqual(['unchanged', 'unchanged']);
    expect(secondOut.data.files.every((file) => !file.applied)).toBe(true);

    // El comando de hook generado por setup se ejecuta de verdad (sin shell propio ni jq/curl).
    const settings = JSON.parse(
      fs.readFileSync(path.join(target, '.claude', 'settings.json'), 'utf8'),
    ) as {
      hooks: Record<string, Array<{ hooks: Array<{ type: string; command: string }> }>>;
    };
    const sessionStartCommand = settings.hooks.SessionStart?.[0]?.hooks[0]?.command ?? '';
    expect(sessionStartCommand).toContain('hook claude-code session-start');
    expect(sessionStartCommand).toContain(dataDir);
    const hookRun = spawnSync(sessionStartCommand, {
      shell: true,
      cwd: target,
      input: JSON.stringify({ cwd: target }),
      encoding: 'utf8',
      timeout: 20_000,
    });
    expect(hookRun.status).toBe(0);
    const hookJson = JSON.parse(hookRun.stdout) as {
      ok: boolean;
      continue: boolean;
      session_id: string;
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(hookJson.ok).toBe(true);
    expect(hookJson.session_id).toMatch(/^ses_/);
    expect(hookJson.hookSpecificOutput.hookEventName).toBe('SessionStart');
    expect(hookJson.hookSpecificOutput.additionalContext).toContain('Protocolo Memorium');

    // --print no escribe.
    const printTarget = path.join(root, 'print-only');
    fs.mkdirSync(printTarget, { recursive: true });
    const printed = runCli([
      'setup',
      'claude-code',
      '--target-dir',
      printTarget,
      '--data-dir',
      dataDir,
      '--print',
      '--json',
    ]);
    expect(printed.status).toBe(0);
    expect(fs.readdirSync(printTarget)).toHaveLength(0);

    // Conflicto: no pisa y sale con error estructurado; el archivo queda intacto.
    const conflictTarget = path.join(root, 'conflict');
    fs.mkdirSync(conflictTarget, { recursive: true });
    const original = JSON.stringify({
      mcpServers: { memorium: { command: 'someone-else', args: ['--x'] } },
    });
    fs.writeFileSync(path.join(conflictTarget, '.mcp.json'), original);
    const conflict = runCli([
      'setup',
      'claude-code',
      '--target-dir',
      conflictTarget,
      '--json',
    ]);
    expect(conflict.status).toBe(1);
    const conflictErr = JSON.parse(conflict.stderr) as {
      ok: boolean;
      error: { code: string; details: { conflicts: Array<{ file: string }> } };
    };
    expect(conflictErr.ok).toBe(false);
    expect(conflictErr.error.code).toBe('invalid_argument');
    expect(conflictErr.error.details.conflicts[0]?.file).toBe('.mcp.json');
    expect(fs.readFileSync(path.join(conflictTarget, '.mcp.json'), 'utf8')).toBe(original);
    expect(fs.existsSync(path.join(conflictTarget, '.claude'))).toBe(false);

    const conflictHuman = runCli([
      'setup',
      'claude-code',
      '--target-dir',
      conflictTarget,
    ]);
    expect(conflictHuman.status).toBe(1);
    expect(conflictHuman.stdout).toContain('conflicto');
    expect(conflictHuman.stdout).toContain('no se modificó ningún archivo');
    expect(fs.readFileSync(path.join(conflictTarget, '.mcp.json'), 'utf8')).toBe(original);
  });

  it('valida perfil en memorium mcp antes de abrir el transporte', () => {
    const bad = runCli(['mcp', '--profile', 'root', '--json']);
    expect(bad.status).toBe(1);
    const err = JSON.parse(bad.stderr) as { ok: boolean; error: { code: string } };
    expect(err.ok).toBe(false);
    expect(err.error.code).toBe('invalid_argument');
    const help = runCli(['help', 'mcp']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('--profile core|agent|admin');
    const helpSetup = runCli(['setup', '--help']);
    expect(helpSetup.status).toBe(0);
    expect(helpSetup.stdout).toContain('claude-code');
  });
});
