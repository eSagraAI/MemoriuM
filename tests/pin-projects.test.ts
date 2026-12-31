import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildMemoriumServer } from '@memorium/api';
import { GovernanceService, MemoryService, SqliteDatabase, SqliteRepository } from '@memorium/core';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best effort
    }
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return dir;
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  json: { ok?: boolean; data?: Record<string, unknown>; error?: { code: string; details?: Record<string, unknown> } } | undefined;
}

function runCli(args: string[], dataDir?: string): CliResult {
  const fullArgs = dataDir ? [...args, '--data-dir', dataDir] : args;
  const result = spawnSync(process.execPath, [CLI_PATH, ...fullArgs], {
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es' },
    timeout: 60_000,
  });
  let json: CliResult['json'];
  try {
    json = JSON.parse(result.stdout.trim()) as CliResult['json'];
  } catch {
    json = undefined;
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', json };
}

function cliError(result: CliResult): { code: string; details?: Record<string, unknown> } {
  expect(result.status, result.stdout).not.toBe(0);
  const parsed = JSON.parse(result.stderr.trim()) as { error?: { code: string; details?: Record<string, unknown> } };
  expect(parsed.error).toBeDefined();
  return parsed.error as { code: string; details?: Record<string, unknown> };
}

async function openMcp(dataDir: string, profile: string) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI_PATH, 'mcp', '--data-dir', dataDir, '--profile', profile],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'memorium-pin-projects-test', version: '1.0.0' });
  await client.connect(transport);
  cleanups.push(async () => {
    try {
      await client.close();
    } finally {
      await transport.close();
    }
  });
  return client;
}

interface McpEnvelope {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; details?: Record<string, unknown> };
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError?: boolean; envelope: McpEnvelope }> {
  const raw = (await client.callTool({ name, arguments: args })) as unknown as {
    isError?: boolean;
    structuredContent?: McpEnvelope;
    content: Array<{ type: string; text?: string }>;
  };
  const envelope =
    raw.structuredContent ??
    (JSON.parse(raw.content.find((block) => block.type === 'text')?.text ?? '{}') as McpEnvelope);
  return { isError: raw.isError, envelope };
}

describe('native pin and project lifecycle parity (API, MCP, CLI)', () => {
  it('API: pin metadata, pinned filters, project lifecycle, safeguards, roles and audit', async () => {
    const dataDir = tempDir('memorium-api-pin-projects-');
    const tokens: Record<string, string> = {};
    let ids: Record<string, string> = {};
    const db = new SqliteDatabase(path.join(dataDir, 'memorium.db'));
    const repo = new SqliteRepository(db);
    try {
      const governance = new GovernanceService({ repository: repo, localAdmin: true, dataDir });
      governance.createWorkspace({ slug: 'pin-alpha', name: 'Pin Alpha', kind: 'team', ownerKey: 'owner', bootstrap: false });
      const mk = (key: string, role: string) => {
        const created = governance.createToken({ actorKey: key, role: role as never, workspaceRef: 'pin-alpha' });
        tokens[key] = created.token;
        return created.actor.actor_id;
      };
      const ownerActorId = mk('owner', 'owner');
      mk('member', 'member');
      const ws = repo.getWorkspaceBySlug('pin-alpha')!;
      const seedActor = repo.getActorByKey(ws.id, 'owner')!;
      const local = new MemoryService({
        repository: repo,
        workspaceId: ws.id,
        actorId: seedActor.id,
        cwd: dataDir,
        sharedTransport: false,
      });
      const pinnedObs = local.save({
        project: 'demo',
        title: 'Pin objetivo',
        content: 'Contenido pin objetivo alpha.',
        type: 'decision',
        scope: 'project',
      });
      const plainObs = local.save({
        project: 'demo',
        title: 'Sin pin',
        content: 'Contenido pin objetivo beta.',
        type: 'decision',
        scope: 'project',
      });
      const alphaObs = local.save({
        project: 'alpha',
        title: 'Alpha viva',
        content: 'Contenido de alpha.',
        type: 'decision',
        scope: 'project',
      });
      local.save({
        project: 'beta',
        title: 'Beta viva',
        content: 'Contenido de beta.',
        type: 'decision',
        scope: 'project',
      });
      ids = {
        pinnedObs: pinnedObs.observation.id,
        plainObs: plainObs.observation.id,
        alphaObs: alphaObs.observation.id,
        ownerActorId,
      };
    } finally {
      db.close();
    }

    const built = buildMemoriumServer({ dataDir, autoBootstrap: false, logRequests: false, rateLimitPerMinute: 100_000 });
    cleanups.push(() => built.close());
    const { app } = built;
    await app.ready();
    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
    const inject = async (method: string, url: string, token: string, body?: Record<string, unknown>) => {
      const res = await app.inject({
        method: method as never,
        url,
        headers: { ...bearer(token), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { payload: body } : {}),
      });
      return { status: res.statusCode, json: res.json() as { ok: boolean; data?: Record<string, unknown>; error?: { code: string; details?: Record<string, unknown> } } };
    };

    // Native pin: sets pinned_at/pinned_by (shared transport actor), bumps revision once.
    const pin1 = await inject('POST', `/api/v1/observations/${ids.pinnedObs}/pin`, tokens.owner!, { pinned: true });
    expect(pin1.status).toBe(200);
    const pinnedView = pin1.json.data!.observation as Record<string, unknown>;
    expect(pinnedView.pinned).toBe(true);
    expect(pinnedView.pinned_at).toEqual(expect.any(String));
    expect(pinnedView.pinned_by).toBe(ids.ownerActorId);
    expect(pinnedView.revision).toBe(2);
    const pin2 = await inject('POST', `/api/v1/observations/${ids.pinnedObs}/pin`, tokens.owner!, { pinned: true });
    expect((pin2.json.data!.observation as Record<string, unknown>).revision).toBe(2);
    expect((pin2.json.data!.observation as Record<string, unknown>).pinned_at).toBe(pinnedView.pinned_at);

    // Filters across REST surfaces.
    const listed = await inject('GET', '/api/v1/observations?project=demo&pinned=true', tokens.member!);
    expect(listed.status).toBe(200);
    expect((listed.json.data!.observations as Array<{ id: string }>).map((o) => o.id)).toEqual([ids.pinnedObs]);
    expect(listed.json.data!.pinned).toBe(true);
    const searched = await inject('POST', '/api/v1/search', tokens.member!, {
      query: 'pin objetivo',
      project: 'demo',
      pinned: true,
    });
    expect((searched.json.data!.results as Array<{ id: string }>).map((o) => o.id)).toEqual([ids.pinnedObs]);
    const searchedPlain = await inject('POST', '/api/v1/search', tokens.member!, {
      query: 'pin objetivo',
      project: 'demo',
      pinned: false,
    });
    expect((searchedPlain.json.data!.results as Array<{ id: string }>).map((o) => o.id)).toEqual([ids.plainObs]);
    const timeline = await inject('GET', '/api/v1/timeline?project=demo&pinned=true', tokens.member!);
    expect((timeline.json.data!.observations as Array<{ id: string }>).map((o) => o.id)).toEqual([ids.pinnedObs]);

    const unpin = await inject('POST', `/api/v1/observations/${ids.pinnedObs}/pin`, tokens.owner!, { pinned: false });
    expect(unpin.status).toBe(200);
    expect((unpin.json.data!.observation as Record<string, unknown>).pinned_at).toBeNull();
    expect((unpin.json.data!.observation as Record<string, unknown>).pinned_by).toBeNull();

    // Project lifecycle: archive/unarchive + include_archived.
    const archived = await inject('POST', '/api/v1/projects/alpha/archive', tokens.member!);
    expect(archived.status).toBe(200);
    expect((archived.json.data!.project as Record<string, unknown>).archived_at).toEqual(expect.any(String));
    const listDefault = await inject('GET', '/api/v1/projects', tokens.member!);
    expect((listDefault.json.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).not.toContain('alpha');
    const listAll = await inject('GET', '/api/v1/projects?include_archived=true', tokens.member!);
    expect((listAll.json.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).toContain('alpha');
    const unarchived = await inject('POST', '/api/v1/projects/alpha/unarchive', tokens.member!);
    expect((unarchived.json.data!.project as Record<string, unknown>).archived_at).toBeNull();

    // Aliases: add, list, remove.
    const aliasAdd = await inject('POST', '/api/v1/projects/aliases', tokens.member!, { project: 'alpha', alias: 'alias-api' });
    expect(aliasAdd.status).toBe(200);
    const projectId = (aliasAdd.json.data!.project as { id: string }).id;
    const aliases = await inject('GET', `/api/v1/projects/${projectId}/aliases`, tokens.member!);
    expect((aliases.json.data!.aliases as Array<{ alias: string }>).map((a) => a.alias)).toContain('alias-api');
    const aliasRemove = await inject('DELETE', `/api/v1/projects/${projectId}/aliases`, tokens.member!, { alias: 'alias-api' });
    expect(aliasRemove.status).toBe(200);
    expect(aliasRemove.json.data!.removed).toBe(true);

    // Rename + conflict.
    const renamed = await inject('PATCH', `/api/v1/projects/${projectId}`, tokens.member!, { name: 'alpha-renamed' });
    expect(renamed.status).toBe(200);
    expect((renamed.json.data!.project as { canonical_name: string }).canonical_name).toBe('alpha-renamed');
    const conflict = await inject('PATCH', `/api/v1/projects/${projectId}`, tokens.member!, { name: 'beta' });
    expect(conflict.status).toBe(400);
    expect(conflict.json.error?.code).toBe('invalid_argument');

    // Delete safeguards: member forbidden, non-empty -> project_not_empty, wrong confirm -> invalid_argument.
    const memberDelete = await inject('DELETE', `/api/v1/projects/${projectId}?confirm=alpha-renamed`, tokens.member!);
    expect(memberDelete.status).toBe(403);
    expect(memberDelete.json.error?.code).toBe('forbidden');
    const nonEmpty = await inject('DELETE', `/api/v1/projects/${projectId}?confirm=alpha-renamed`, tokens.owner!);
    expect(nonEmpty.status).toBe(409);
    expect(nonEmpty.json.error?.code).toBe('project_not_empty');
    expect((nonEmpty.json.error!.details!.counts as Record<string, number>).observations).toBe(1);
    const wrongConfirm = await inject('DELETE', `/api/v1/projects/${projectId}?confirm=wrong&force=true`, tokens.owner!);
    expect(wrongConfirm.status).toBe(400);
    expect(wrongConfirm.json.error?.code).toBe('invalid_argument');

    // Explicit purge: removes children, records tombstones and audit.
    const purged = await inject('DELETE', `/api/v1/projects/${projectId}?confirm=alpha-renamed&force=true`, tokens.owner!);
    expect(purged.status).toBe(200);
    expect(purged.json.data!.mode).toBe('purged');
    expect((purged.json.data!.deleted_counts as Record<string, number>).observations).toBe(1);
    const goneObs = await inject('GET', `/api/v1/observations/${ids.alphaObs}`, tokens.owner!);
    expect(goneObs.status).toBe(404);
    const audit = await inject('GET', '/api/v1/audit?limit=100&verify=true', tokens.owner!);
    expect(audit.status).toBe(200);
    expect((audit.json.data!.entries as Array<{ action: string }>).map((e) => e.action)).toEqual(
      expect.arrayContaining(['project.archive', 'project.unarchive', 'project.rename', 'project.delete']),
    );

    // Empty project delete allowed with exact confirm.
    const emptyObs = await inject('POST', '/api/v1/observations', tokens.owner!, {
      title: 'Temporal vacio',
      content: 'Se borra para dejar el proyecto vacío.',
      project: 'vacio',
      scope: 'project',
    });
    expect(emptyObs.status).toBe(200);
    const emptyId = (emptyObs.json.data!.observation as { id: string }).id;
    const hardDelete = await inject('DELETE', `/api/v1/observations/${emptyId}?hard=true`, tokens.owner!);
    expect(hardDelete.status).toBe(200);
    const emptyDelete = await inject('DELETE', '/api/v1/projects/vacio?confirm=vacio', tokens.owner!);
    expect(emptyDelete.status).toBe(200);
    expect(emptyDelete.json.data!.mode).toBe('empty');

    // Dashboard bundle exposes pinned filter and project lifecycle actions + translations.
    const js = await app.inject({ method: 'GET', url: '/dashboard.js' });
    expect(js.statusCode).toBe(200);
    expect(js.body).toContain('Solo fijadas');
    expect(js.body).toContain('Purgar proyecto');
    expect(js.body).toContain('Gestionar alias');
    expect(js.body).toContain('"Solo fijadas":"Pinned only"');
  });

  it('MCP stdio: memory_pin/memory_unpin, pinned filters, project tools and admin-only destructive delete', async () => {
    const dataDir = tempDir('memorium-mcp-pin-projects-');
    const agent = await openMcp(dataDir, 'agent');
    const agentTools = (await agent.listTools()).tools.map((tool) => tool.name);
    expect(agentTools).toContain('memory_pin');
    expect(agentTools).toContain('memory_unpin');
    expect(agentTools).toContain('memory_project_archive');
    expect(agentTools).toContain('memory_project_rename');
    expect(agentTools).not.toContain('memory_project_delete');

    const saved = await callTool(agent, 'memory_save', {
      project: 'mcp-pin',
      title: 'Pin MCP',
      content: 'Contenido pin mcp.',
      type: 'decision',
      scope: 'project',
    });
    expect(saved.isError).toBe(false);
    const obsId = String((saved.envelope.data!.observation as Record<string, unknown>).id);
    const pinned = await callTool(agent, 'memory_pin', { id: obsId });
    expect(pinned.isError).toBe(false);
    const pinnedObs = pinned.envelope.data!.observation as Record<string, unknown>;
    expect(pinnedObs.pinned).toBe(true);
    expect(pinnedObs.pinned_at).toEqual(expect.any(String));
    expect(pinnedObs.pinned_by).toBeNull();
    expect(pinnedObs.revision).toBe(2);
    const pinnedAgain = await callTool(agent, 'memory_pin', { id: obsId });
    expect((pinnedAgain.envelope.data!.observation as Record<string, unknown>).revision).toBe(2);
    const found = await callTool(agent, 'memory_search', {
      query: 'pin mcp',
      project: 'mcp-pin',
      pinned: true,
    });
    expect((found.envelope.data!.results as Array<{ id: string }>).map((r) => r.id)).toEqual([obsId]);
    const timeline = await callTool(agent, 'memory_timeline', { project: 'mcp-pin', pinned: true });
    expect((timeline.envelope.data!.observations as Array<{ id: string }>).map((o) => o.id)).toEqual([obsId]);
    const unpinned = await callTool(agent, 'memory_unpin', { id: obsId });
    expect((unpinned.envelope.data!.observation as Record<string, unknown>).pinned).toBe(false);
    expect((unpinned.envelope.data!.observation as Record<string, unknown>).revision).toBe(3);
    const invalidPin = await callTool(agent, 'memory_pin', { id: 'obs_invalid' });
    expect(invalidPin.isError).toBe(true);
    expect(invalidPin.envelope.error?.code).toBe('invalid_argument');

    // Project archive/rename from agent profile; list filters archived.
    const archived = await callTool(agent, 'memory_project_archive', { project: 'mcp-pin', archived: true });
    expect(archived.isError).toBe(false);
    expect((archived.envelope.data!.project as Record<string, unknown>).archived_at).toEqual(expect.any(String));
    const listedDefault = await callTool(agent, 'memory_list_projects', {});
    expect((listedDefault.envelope.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).not.toContain('mcp-pin');
    const listedAll = await callTool(agent, 'memory_list_projects', { include_archived: true });
    expect((listedAll.envelope.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).toContain('mcp-pin');
    const renamed = await callTool(agent, 'memory_project_rename', { project: 'mcp-pin', name: 'mcp-renamed' });
    expect(renamed.isError).toBe(false);
    expect((renamed.envelope.data!.project as Record<string, unknown>).canonical_name).toBe('mcp-renamed');
    const unarchived = await callTool(agent, 'memory_project_archive', { project: 'mcp-renamed', archived: false });
    expect((unarchived.envelope.data!.project as Record<string, unknown>).archived_at).toBeNull();
    await agent.close();

    const admin = await openMcp(dataDir, 'admin');
    const adminTools = (await admin.listTools()).tools.map((tool) => tool.name);
    expect(adminTools).toContain('memory_project_delete');
    const nonEmpty = await callTool(admin, 'memory_project_delete', { project: 'mcp-renamed', confirm: 'mcp-renamed' });
    expect(nonEmpty.isError).toBe(true);
    expect(nonEmpty.envelope.error?.code).toBe('project_not_empty');
    const wrongConfirm = await callTool(admin, 'memory_project_delete', {
      project: 'mcp-renamed',
      confirm: 'nope',
      force: true,
    });
    expect(wrongConfirm.isError).toBe(true);
    expect(wrongConfirm.envelope.error?.code).toBe('invalid_argument');
    const purged = await callTool(admin, 'memory_project_delete', {
      project: 'mcp-renamed',
      confirm: 'mcp-renamed',
      force: true,
    });
    expect(purged.isError).toBe(false);
    expect(purged.envelope.data!.mode).toBe('purged');
    await admin.close();
  });

  it('CLI: pin filters, project archive/rename/alias/delete safeguards and purge', () => {
    const dataDir = tempDir('memorium-cli-pin-projects-');
    const init = runCli(['init', '--json'], dataDir);
    expect(init.status, init.stderr).toBe(0);
    const saveA = runCli(
      ['save', '--project', 'cli-proj', '--title', 'CLI pin', '--content', 'Contenido cli pin filtro.', '--type', 'decision', '--json'],
      dataDir,
    );
    expect(saveA.status, saveA.stderr).toBe(0);
    const saveB = runCli(
      ['save', '--project', 'cli-proj', '--title', 'CLI sin pin', '--content', 'Contenido cli pin filtro dos.', '--type', 'decision', '--json'],
      dataDir,
    );
    expect(saveB.status, saveB.stderr).toBe(0);
    const idA = (saveA.json!.data!.observation as { id: string }).id;
    const idB = (saveB.json!.data!.observation as { id: string }).id;

    const pin = runCli(['pin', idA, '--json'], dataDir);
    expect(pin.status, pin.stderr).toBe(0);
    const pinnedView = pin.json!.data!.observation as Record<string, unknown>;
    expect(pinnedView.pinned).toBe(true);
    expect(pinnedView.pinned_at).toEqual(expect.any(String));
    const pinAgain = runCli(['pin', idA, '--json'], dataDir);
    expect((pinAgain.json!.data!.observation as Record<string, unknown>).revision).toBe(2);
    const searchPinned = runCli(['search', 'cli pin filtro', '--project', 'cli-proj', '--pinned', '--json'], dataDir);
    expect(searchPinned.status, searchPinned.stderr).toBe(0);
    expect((searchPinned.json!.data!.results as Array<{ id: string }>).map((r) => r.id)).toEqual([idA]);
    const searchUnpinned = runCli(['search', 'cli pin filtro', '--project', 'cli-proj', '--unpinned', '--json'], dataDir);
    expect((searchUnpinned.json!.data!.results as Array<{ id: string }>).map((r) => r.id)).toEqual([idB]);
    const timelinePinned = runCli(['timeline', '--project', 'cli-proj', '--pinned', '--json'], dataDir);
    expect((timelinePinned.json!.data!.observations as Array<{ id: string }>).map((o) => o.id)).toEqual([idA]);
    const bothFlags = runCli(['search', 'cli', '--pinned', '--unpinned'], dataDir);
    expect(bothFlags.status).not.toBe(0);
    const unpin = runCli(['unpin', idA, '--json'], dataDir);
    expect((unpin.json!.data!.observation as Record<string, unknown>).pinned).toBe(false);

    const alias = runCli(['project', 'alias', 'cli-alias', '--project', 'cli-proj', '--json'], dataDir);
    expect(alias.status, alias.stderr).toBe(0);
    const aliases = runCli(['project', 'aliases', 'cli-proj', '--json'], dataDir);
    expect((aliases.json!.data!.aliases as Array<{ alias: string }>).map((a) => a.alias)).toContain('cli-alias');
    const aliasRemove = runCli(['project', 'alias-remove', 'cli-alias', '--project', 'cli-proj', '--json'], dataDir);
    expect(aliasRemove.status, aliasRemove.stderr).toBe(0);
    expect(aliasRemove.json!.data!.removed).toBe(true);

    const archived = runCli(['project', 'archive', 'cli-proj', '--json'], dataDir);
    expect(archived.status, archived.stderr).toBe(0);
    expect((archived.json!.data!.project as Record<string, unknown>).archived_at).toEqual(expect.any(String));
    const listDefault = runCli(['project', 'list', '--json'], dataDir);
    expect((listDefault.json!.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).not.toContain('cli-proj');
    const listAll = runCli(['project', 'list', '--include-archived', '--json'], dataDir);
    expect((listAll.json!.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).toContain('cli-proj');
    const unarchived = runCli(['project', 'unarchive', 'cli-proj', '--json'], dataDir);
    expect((unarchived.json!.data!.project as Record<string, unknown>).archived_at).toBeNull();

    const renamed = runCli(['project', 'rename', 'cli-proj', '--name', 'cli-renamed', '--json'], dataDir);
    expect(renamed.status, renamed.stderr).toBe(0);
    expect((renamed.json!.data!.project as Record<string, unknown>).canonical_name).toBe('cli-renamed');

    const nonEmpty = runCli(['project', 'delete', 'cli-renamed', '--confirm', 'cli-renamed', '--json'], dataDir);
    expect(cliError(nonEmpty).code).toBe('project_not_empty');
    const wrongConfirm = runCli(
      ['project', 'delete', 'cli-renamed', '--confirm', 'wrong', '--force', '--json'],
      dataDir,
    );
    expect(cliError(wrongConfirm).code).toBe('invalid_argument');
    const purged = runCli(
      ['project', 'delete', 'cli-renamed', '--confirm', 'cli-renamed', '--force', '--json'],
      dataDir,
    );
    expect(purged.status, purged.stderr).toBe(0);
    expect(purged.json!.data!.mode).toBe('purged');
    expect((purged.json!.data!.deleted_counts as Record<string, number>).observations).toBe(2);
    const listAfter = runCli(['project', 'list', '--include-archived', '--json'], dataDir);
    expect((listAfter.json!.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name)).not.toContain('cli-renamed');

    // Empty project: create then hard-delete its observation, then normal delete.
    const saveEmpty = runCli(
      ['save', '--project', 'cli-vacio', '--title', 'Temporal', '--content', 'Contenido temporal vacio.', '--json'],
      dataDir,
    );
    const emptyId = (saveEmpty.json!.data!.observation as { id: string }).id;
    const hard = runCli(['delete', emptyId, '--hard', '--json'], dataDir);
    expect(hard.status, hard.stderr).toBe(0);
    const deletedEmpty = runCli(['project', 'delete', 'cli-vacio', '--confirm', 'cli-vacio', '--json'], dataDir);
    expect(deletedEmpty.status, deletedEmpty.stderr).toBe(0);
    expect(deletedEmpty.json!.data!.mode).toBe('empty');
  });
});
