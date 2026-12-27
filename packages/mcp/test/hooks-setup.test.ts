import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoriumError,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';
import { runHook, runSetup } from '@memorium/mcp';

function tempDir(prefix: string): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}

function withService<T>(
  dataDir: string,
  cwd: string,
  fn: (service: MemoryService, db: SqliteDatabase) => T,
): T {
  const dbPath = path.join(dataDir, 'memorium.db');
  const db = new SqliteDatabase(dbPath);
  try {
    const service = new MemoryService({ repository: new SqliteRepository(db), cwd });
    return fn(service, db);
  } finally {
    db.close();
  }
}

describe('runner nativo de hooks (fail-open)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });
  function workspace(): { dir: string; dataDir: string } {
    const root = tempDir('memorium-hooks-');
    cleanups.push(root.cleanup);
    const dir = path.join(root.dir, 'proy-demo');
    const dataDir = path.join(root.dir, 'data');
    fs.mkdirSync(dir, { recursive: true });
    return { dir, dataDir };
  }

  it('session-start registra sesión, inyecta protocolo y contexto, y fail-open ante entradas inválidas', async () => {
    const { dir, dataDir } = workspace();
    const output = await runHook({
      host: 'claude-code',
      event: 'session-start',
      dataDir,
      input: { cwd: dir },
    });
    expect(output.ok).toBe(true);
    expect(output.continue).toBe(true);
    expect(output.session_id).toMatch(/^ses_/);
    expect(output.data?.session_started).toBe(true);
    expect(output.data?.project).toBe('proy-demo');
    expect(output.context).toContain('Protocolo Memorium');
    expect(output.context).toContain('Memorium assist');
    expect(output.hookSpecificOutput?.hookEventName).toBe('SessionStart');
    expect(output.hookSpecificOutput?.additionalContext).toBe(output.context);

    const generic = await runHook({
      host: 'codex',
      event: 'session-start',
      dataDir,
      input: { cwd: dir },
    });
    expect(generic.hookSpecificOutput).toBeUndefined();
    expect(generic.context).toContain('Protocolo Memorium');
    expect(generic.session_id).not.toBe(output.session_id);
    expect(generic.data?.resumed).toBe(true);

    const badJson = await runHook({ host: 'claude-code', event: 'session-start', dataDir, input: '{' });
    expect(badJson.ok).toBe(false);
    expect(badJson.continue).toBe(true);
    expect(badJson.error?.code).toBe('invalid_argument');
    expect(badJson.error?.message).not.toMatch(/stack/i);

    const badEvent = await runHook({ host: 'claude-code', event: 'nope', dataDir, input: {} });
    expect(badEvent.ok).toBe(false);
    expect(badEvent.continue).toBe(true);
    expect(badEvent.error?.code).toBe('invalid_argument');

    const badHost = await runHook({ host: 'bad host!', event: 'session-start', dataDir, input: {} });
    expect(badHost.ok).toBe(false);
    expect(badHost.continue).toBe(true);

    const unavailable = await runHook({
      host: 'claude-code',
      event: 'session-start',
      dataDir: path.join(dir, '..', 'data'),
      input: { cwd: dir },
    });
    expect(unavailable.continue).toBe(true);
  });

  it('fail-open cuando el directorio de datos es un fichero (sin rutas absolutas en el error)', async () => {
    const root = tempDir('memorium-hook-fail-');
    cleanups.push(root.cleanup);
    const badDataDir = path.join(root.dir, 'not-a-dir');
    fs.writeFileSync(badDataDir, 'x');
    const output = await runHook({
      host: 'claude-code',
      event: 'session-start',
      dataDir: badDataDir,
      input: { cwd: root.dir },
    });
    expect(output.ok).toBe(false);
    expect(output.continue).toBe(true);
    expect(JSON.stringify(output)).not.toContain(badDataDir.replace(/\\/g, '\\\\'));
    expect(JSON.stringify(output)).not.toContain(root.dir);
  });

  it('session-end finaliza atómicamente y reintentar devuelve already_finalized sin duplicar', async () => {
    const { dir, dataDir } = workspace();
    const started = await runHook({
      host: 'claude-code',
      event: 'session-start',
      dataDir,
      input: { cwd: dir },
    });
    const sessionId = started.session_id;
    expect(sessionId).toBeTruthy();

    const ended = await runHook({
      host: 'claude-code',
      event: 'session-end',
      dataDir,
      input: {
        cwd: dir,
        memorium_session_id: sessionId,
        summary: 'Handoff de cierre: pendiente verificar /health y rotar token el lunes.',
      },
    });
    expect(ended.ok).toBe(true);
    expect(ended.data?.finalized).toBe(true);
    expect(ended.data?.already_finalized).toBe(false);
    const summaryId = ended.data?.summary_observation_id;
    expect(summaryId).toMatch(/^obs_/);

    const retry = await runHook({
      host: 'claude-code',
      event: 'session-end',
      dataDir,
      input: {
        cwd: dir,
        memorium_session_id: sessionId,
        summary: 'Texto distinto que no debe aplicarse.',
      },
    });
    expect(retry.ok).toBe(true);
    expect(retry.data?.finalized).toBe(true);
    expect(retry.data?.already_finalized).toBe(true);
    expect(retry.data?.summary_observation_id).toBe(summaryId);

    withService(dataDir, dir, (service) => {
      const observation = service.getObservation(String(summaryId));
      expect(observation.observation.content).toContain('pendiente verificar /health');
      expect(observation.observation.content).not.toContain('Texto distinto');
      expect(observation.observation.revision_count).toBe(1);
      const stats = service.stats();
      expect(stats.sessions.finalized).toBe(1);
      expect(stats.sessions.ended).toBe(1);
      const ledger = service.ledger({ limit: 100 });
      expect(ledger.events.filter((event) => event.event_type === 'session_finalize')).toHaveLength(1);
      expect(JSON.stringify(ledger)).not.toContain('pendiente verificar');
    });
  });

  it('pre-compact persiste resumen si viene en el payload e inyecta recordatorio + contexto', async () => {
    const { dir, dataDir } = workspace();
    const started = await runHook({
      host: 'claude-code',
      event: 'session-start',
      dataDir,
      input: { cwd: dir },
    });
    const compact = await runHook({
      host: 'claude-code',
      event: 'pre-compact',
      dataDir,
      input: {
        cwd: dir,
        memorium_session_id: started.session_id,
        summary: 'Resumen pre-compactado: el retry usa backoff exponencial.',
      },
    });
    expect(compact.ok).toBe(true);
    expect(compact.data?.summary_persisted).toBe(true);
    expect(compact.context).toContain('Pre-compactación Memorium');
    expect(compact.context).toContain('Reintentar finalize no duplica');
    expect(compact.context).toContain('Session summary');
    expect(compact.hookSpecificOutput?.hookEventName).toBe('PreCompact');

    // Segunda compactación con el mismo resumen: sin duplicar la observación.
    const again = await runHook({
      host: 'claude-code',
      event: 'pre-compact',
      dataDir,
      input: {
        cwd: dir,
        memorium_session_id: started.session_id,
        summary: 'Resumen pre-compactado: el retry usa backoff exponencial.',
      },
    });
    expect(again.data?.summary_persisted).toBe(true);
    withService(dataDir, dir, (service) => {
      const sessions = service.lookupSession({ sessionId: String(started.session_id) });
      expect(sessions?.summary_observation_id).toMatch(/^obs_/);
      const observation = service.getObservation(String(sessions?.summary_observation_id));
      expect(observation.observation.revision_count).toBe(1);
      expect(observation.observation.type).toBe('session_summary');
      const timeline = service.timeline({ project: 'proy-demo', type: 'session_summary', limit: 20, offset: 0, allProjects: false });
      expect(timeline.count).toBe(1);
    });
  });

  it('user-prompt está off por defecto, captura opt-in redactada y deduplica por inbox', async () => {
    const root = tempDir('memorium-hooks-prompt-');
    cleanups.push(root.cleanup);
    const dir = path.join(root.dir, 'proy-prompt');
    fs.mkdirSync(dir, { recursive: true });
    const dataDir = path.join(root.dir, 'data');

    const disabled = await runHook({
      host: 'claude-code',
      event: 'user-prompt',
      dataDir,
      input: { cwd: dir, prompt: 'Esto no debe guardarse' },
    });
    expect(disabled.ok).toBe(true);
    expect(disabled.data?.captured).toBe(false);
    expect(disabled.data?.reason).toBe('opt_in_required');
    expect(fs.existsSync(path.join(dataDir, 'memorium.db'))).toBe(false);

    const secret = ['sk-', 'Z'.repeat(32)].join('');
    const prompt = `Prompt con token ${secret} y preferencia de estilo.`;
    const env = { MEMORIUM_HOOK_CAPTURE_PROMPTS: '1' };
    const first = await runHook({
      host: 'claude-code',
      event: 'user-prompt',
      dataDir,
      env,
      input: { cwd: dir, prompt },
    });
    expect(first.ok).toBe(true);
    expect(first.data?.captured).toBe(true);
    expect(first.data?.outcome).toBe('created');
    expect(JSON.stringify(first)).not.toContain(secret);
    expect(JSON.stringify(first)).not.toContain('Prompt con token');

    const second = await runHook({
      host: 'claude-code',
      event: 'user-prompt',
      dataDir,
      env,
      input: { cwd: dir, prompt },
    });
    expect(second.data?.captured).toBe(false);
    expect(second.data?.outcome).toBe('deduplicated');
    expect(second.data?.prompt_id).toBe(first.data?.prompt_id);

    const explicit = await runHook({
      host: 'claude-code',
      event: 'user-prompt',
      dataDir,
      env,
      input: { cwd: dir, prompt: 'otro prompt', inbox_key: 'host-inbox-1' },
    });
    expect(explicit.data?.source_inbox_id).toBe('host-inbox-1');
    const explicitReplay = await runHook({
      host: 'claude-code',
      event: 'user-prompt',
      dataDir,
      env,
      input: { cwd: dir, prompt: 'diferente', inbox_key: 'host-inbox-1' },
    });
    expect(explicitReplay.data?.outcome).toBe('deduplicated');

    withService(dataDir, dir, (service) => {
      const stats = service.stats();
      expect(stats.counts.prompts).toBe(2);
      const prompts = service.exportData({ includePrompts: true }).prompts;
      expect(prompts).toHaveLength(2);
      expect(prompts[0]?.content).not.toContain(secret);
      expect(prompts[0]?.content).toContain('[REDACTED:api_key]');
      const ledger = service.ledger({ limit: 100 });
      expect(JSON.stringify(ledger)).not.toContain(secret);
      expect(JSON.stringify(ledger)).not.toContain('preferencia de estilo');
    });
  });
});

describe('memorium setup idempotente', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });
  function dir(): string {
    const temp = tempDir('memorium-setup-');
    cleanups.push(temp.cleanup);
    return temp.dir;
  }

  it('imprime configuración MCP genérica, Cursor/Gemini/Windsurf, OpenCode y Codex sin escribir', () => {
    const target = dir();
    const generic = runSetup({ host: 'generic', targetDir: target, cliEntry: 'C:/memorium/cli.js', printOnly: true });
    expect(generic.mode).toBe('print');
    expect(generic.profile).toBe('agent');
    const parsed = JSON.parse(generic.snippet ?? '{}');
    expect(parsed.mcpServers.memorium.command).toBe(process.execPath);
    expect(parsed.mcpServers.memorium.args).toEqual(['C:/memorium/cli.js', 'mcp', '--profile', 'agent']);
    expect(fs.readdirSync(target)).toHaveLength(0);

    for (const host of ['cursor', 'gemini', 'windsurf']) {
      const result = runSetup({ host, targetDir: target, cliEntry: 'cli.js', profile: 'core', printOnly: true });
      expect(result.mode).toBe('print');
      expect(JSON.parse(result.snippet ?? '{}').mcpServers.memorium.args).toContain('core');
    }
    const opencode = runSetup({ host: 'opencode', targetDir: target, cliEntry: 'cli.js', printOnly: true });
    const openParsed = JSON.parse(opencode.snippet ?? '{}');
    expect(openParsed.mcp.memorium.type).toBe('local');
    expect(openParsed.mcp.memorium.command[0]).toBe(process.execPath);
    expect(openParsed.mcp.memorium.command).toContain('--profile');

    const codex = runSetup({ host: 'codex', targetDir: target, cliEntry: 'cli.js', profile: 'admin', printOnly: true });
    expect(codex.format).toBe('toml');
    expect(codex.snippet).toContain('[mcp_servers.memorium]');
    expect(codex.snippet).toContain('admin');
    expect(fs.readdirSync(target)).toHaveLength(0);

    expect(() => runSetup({ host: 'unknown', targetDir: target, cliEntry: 'x' })).toThrowError(MemoriumError);
    expect(() => runSetup({ host: 'generic', targetDir: target, cliEntry: 'x', profile: 'nope' })).toThrowError(MemoriumError);
  });

  it('claude-code crea .mcp.json y hooks, es idempotente y preserva configuración existente', () => {
    const target = dir();
    const first = runSetup({
      host: 'claude-code',
      targetDir: target,
      cliEntry: 'C:/repo/packages/cli/dist/index.js',
    });
    expect(first.conflicts).toEqual([]);
    expect(first.files.map((file) => file.action)).toEqual(['create', 'create']);
    expect(first.files.every((file) => file.applied)).toBe(true);
    expect(fs.existsSync(path.join(target, '.mcp.json'))).toBe(true);
    const settingsPath = path.join(target, '.claude', 'settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as {
      hooks: Record<string, Array<{ hooks: Array<{ type: string; command: string }> }>>;
    };
    for (const event of ['SessionStart', 'PreCompact', 'SessionEnd', 'UserPromptSubmit']) {
      expect(settings.hooks[event]).toHaveLength(1);
      const command = settings.hooks[event]?.[0]?.hooks[0]?.command ?? '';
      expect(command).toContain('hook claude-code');
      expect(command).toContain(event.toLowerCase().replace('sessionstart', 'session-start').replace('precompact', 'pre-compact').replace('sessionend', 'session-end').replace('userpromptsubmit', 'user-prompt'));
    }
    const mcpFile = JSON.parse(fs.readFileSync(path.join(target, '.mcp.json'), 'utf8')) as {
      mcpServers: { memorium: { command: string; args: string[] } };
    };
    expect(mcpFile.mcpServers.memorium.args).toEqual([
      'C:/repo/packages/cli/dist/index.js',
      'mcp',
      '--profile',
      'agent',
    ]);

    const second = runSetup({
      host: 'claude-code',
      targetDir: target,
      cliEntry: 'C:/repo/packages/cli/dist/index.js',
    });
    expect(second.conflicts).toEqual([]);
    expect(second.files.map((file) => file.action)).toEqual(['unchanged', 'unchanged']);
    expect(second.files.every((file) => !file.applied)).toBe(true);
    expect(second.changes.join(' ')).toContain('No changes needed');

    // Preserva entradas ajenas al añadir/mezclar.
    const other = dir();
    fs.mkdirSync(path.join(other, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(other, '.claude', 'settings.json'),
      JSON.stringify({
        permissions: { allow: ['Bash(git status)'] },
        hooks: {
          SessionEnd: [{ matcher: '', hooks: [{ type: 'command', command: 'echo bye' }] }],
        },
      }),
    );
    fs.writeFileSync(
      path.join(other, '.mcp.json'),
      JSON.stringify({ mcpServers: { another: { command: 'x', args: [] } } }),
    );
    const merged = runSetup({ host: 'claude-code', targetDir: other, cliEntry: '/repo/cli.js' });
    expect(merged.conflicts).toEqual([]);
    expect(merged.files.map((file) => file.action)).toEqual(['update', 'update']);
    const mergedSettings = JSON.parse(fs.readFileSync(path.join(other, '.claude', 'settings.json'), 'utf8')) as {
      permissions: unknown;
      hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    };
    expect(mergedSettings.permissions).toEqual({ allow: ['Bash(git status)'] });
    expect(mergedSettings.hooks.SessionEnd).toHaveLength(2);
    expect(mergedSettings.hooks.SessionEnd?.[0]?.hooks[0]?.command).toBe('echo bye');
    const mergedMcp = JSON.parse(fs.readFileSync(path.join(other, '.mcp.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(Object.keys(mergedMcp.mcpServers)).toEqual(['another', 'memorium']);
  });

  it('no pisa configuración conflictiva ni archivos inválidos y --print no escribe', () => {
    const target = dir();
    const originalMcp = JSON.stringify({ mcpServers: { memorium: { command: 'other', args: [] } } });
    fs.writeFileSync(path.join(target, '.mcp.json'), originalMcp);
    const conflict = runSetup({
      host: 'claude-code',
      targetDir: target,
      cliEntry: 'C:/repo/cli.js',
    });
    expect(conflict.conflicts).toHaveLength(1);
    expect(conflict.conflicts[0]?.file).toBe('.mcp.json');
    expect(conflict.files.find((file) => file.file === '.mcp.json')?.action).toBe('conflict');
    expect(conflict.files.find((file) => file.file === '.mcp.json')?.applied).toBe(false);
    expect(fs.readFileSync(path.join(target, '.mcp.json'), 'utf8')).toBe(originalMcp);
    expect(fs.existsSync(path.join(target, '.claude', 'settings.json'))).toBe(false);
    expect(conflict.changes).toEqual([]);

    const invalidTarget = dir();
    fs.writeFileSync(path.join(invalidTarget, '.mcp.json'), '{not json');
    const invalid = runSetup({ host: 'claude-code', targetDir: invalidTarget, cliEntry: 'C:/repo/cli.js' });
    expect(invalid.conflicts).toHaveLength(1);
    expect(fs.readFileSync(path.join(invalidTarget, '.mcp.json'), 'utf8')).toBe('{not json');
    expect(fs.existsSync(path.join(invalidTarget, '.claude'))).toBe(false);

    const printTarget = dir();
    const printed = runSetup({
      host: 'claude-code',
      targetDir: printTarget,
      cliEntry: 'C:/repo/cli.js',
      printOnly: true,
    });
    expect(printed.mode).toBe('print');
    expect(printed.files.map((file) => file.action)).toEqual(['create', 'create']);
    expect(printed.files.every((file) => !file.applied)).toBe(true);
    expect(fs.readdirSync(printTarget)).toHaveLength(0);
  });
});
