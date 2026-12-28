import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMemoriumServer } from '@memorium/api';

const root = fileURLToPath(new URL('..', import.meta.url));
const cliEntry = path.join(root, 'packages', 'cli', 'dist', 'index.js');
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

interface JsonResponse {
  status: number;
  headers: Record<string, string | string[] | number | undefined>;
  body: string;
  json: {
    ok: boolean;
    data?: Record<string, unknown>;
    error?: { code: string; message: string; remediation: string; details?: Record<string, unknown> };
  } | null;
}

function cookiePairs(headers: JsonResponse['headers'], name: string): string[] {
  const value = headers[name];
  const list = Array.isArray(value) ? value.map(String) : value === undefined ? [] : [String(value)];
  return list.map((entry) => entry.split(';')[0] ?? '').filter(Boolean);
}

async function openDashboard(prefix: string) {
  const dataDir = tempDir(prefix);
  const built = buildMemoriumServer({
    dataDir,
    env: {},
    host: '127.0.0.1',
    autoBootstrap: false,
    dashboardLocalAuth: true,
    rateLimitPerMinute: 1_000_000,
    logRequests: false,
    now: () => new Date('2026-12-27T12:00:00.000Z'),
  });
  cleanups.push(() => built.close());
  const inject = async (
    method: string,
    url: string,
    opts: { body?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ): Promise<JsonResponse> => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.body !== undefined && headers['content-type'] === undefined) {
      headers['content-type'] = 'application/json';
    }
    const res = await built.app.inject({
      method: method as never,
      url,
      headers,
      ...(opts.body !== undefined ? { payload: opts.body } : {}),
    });
    let json: JsonResponse['json'] = null;
    try {
      json = res.json() as JsonResponse['json'];
    } catch {
      json = null;
    }
    return { status: res.statusCode, headers: res.headers as JsonResponse['headers'], body: res.body, json };
  };
  const html = await inject('GET', '/dashboard');
  expect(html.status).toBe(200);
  const pairs = cookiePairs(html.headers, 'set-cookie');
  const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf='));
  const auth = {
    cookie: pairs.join('; '),
    csrf: csrfPair ? decodeURIComponent(csrfPair.slice('memorium_csrf='.length)) : '',
  };
  const authed = (method: string, url: string, body?: Record<string, unknown>): Promise<JsonResponse> =>
    inject(method, url, {
      headers: {
        cookie: auth.cookie,
        ...(method !== 'GET' && method !== 'HEAD' ? { 'x-memorium-csrf': auth.csrf } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });
  return { inject, authed };
}

describe('Skills 1.1.0: API, dashboard y CLI', () => {
  it('tree, refresh, export-md e import-md por REST con gates y conflictos explícitos', async () => {
    const { inject, authed } = await openDashboard('memorium-skills-tree-api-');
    const fakeAwsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const created = await authed('POST', '/api/v1/skills', {
      name: 'Skill API árbol',
      summary: 'Prueba de endpoints',
      trigger: 'Cuando se pruebe el árbol de skills por API',
      steps: [`Paso uno con detalle ${fakeAwsKey}`],
      checks: ['Comprobación uno'],
      why: 'La salud debe ser visible sin modificar datos.',
      scope: 'project',
      project: 'demo',
    });
    expect(created.status, JSON.stringify(created.json)).toBe(200);
    const skill = created.json!.data!.skill as { id: string; status: string; version: number };
    expect(skill.status).toBe('draft');

    const tree = await authed('GET', '/api/v1/skills/tree?all_projects=true');
    expect(tree.status, JSON.stringify(tree.json)).toBe(200);
    const treeData = tree.json!.data as {
      groups: Array<{ project: string; scopes: Array<{ scope: string; skills: Array<{ id: string; recommended_action: { action: string }; review_candidate: { eligible: boolean } }> }> }>;
      criteria: { retirement: { old_draft: { days: number } } };
      totals: { skills: number };
    };
    expect(treeData.totals.skills).toBeGreaterThanOrEqual(1);
    expect(treeData.criteria.retirement.old_draft.days).toBe(30);
    const item = treeData.groups
      .flatMap((group) => group.scopes.flatMap((scopeGroup) => scopeGroup.skills))
      .find((entry) => entry.id === skill.id);
    expect(item?.recommended_action.action).toBe('approve_draft');
    expect(item?.review_candidate.eligible).toBe(false);

    // Refresco guiado explícito de un bloque: nueva versión y solo ese bloque.
    const refreshed = await authed('POST', `/api/v1/skills/${skill.id}/refresh`, {
      blocks: ['details'],
      references: ['docs/nueva-referencia.md'],
    });
    expect(refreshed.status, JSON.stringify(refreshed.json)).toBe(200);
    const refreshData = refreshed.json!.data as {
      version_created: number;
      refreshed_blocks: string[];
      refreshed_fields: string[];
      skill: { references: string[]; freshness: { blocks: Array<{ block: string; freshness: number }> } };
    };
    expect(refreshData.version_created).toBe(2);
    expect(refreshData.refreshed_blocks).toEqual(['details']);
    expect(refreshData.refreshed_fields).toEqual(['details']);
    expect(refreshData.skill.references).toEqual(['docs/nueva-referencia.md']);
    expect(
      refreshData.skill.freshness.blocks.find((block) => block.block === 'details')?.freshness,
    ).toBe(1);

    const exported = await authed('GET', `/api/v1/skills/${skill.id}/export-md`);
    expect(exported.status, JSON.stringify(exported.json)).toBe(200);
    const exportData = exported.json!.data as { content: string; redaction: { secrets_redacted: number } };
    expect(exportData.content).toContain('name: "Skill API árbol"');
    expect(exportData.content).toContain('docs/nueva-referencia.md');
    expect(exportData.content).not.toContain(fakeAwsKey);
    expect(exportData.redaction).toBeDefined();

    const markdown = [
      '---',
      'name: "Skill importada API"',
      'description: "Importación portable"',
      'slug: "skill-importada-api"',
      'tags: ["api", "portable"]',
      'language: "es"',
      '---',
      '## When to fire',
      'Cuando se importe una skill portable por API',
      '## Steps',
      '1. Importa el archivo',
      '## Checks',
      '- Queda en borrador',
      '## Why it works',
      'Porque mantiene la compuerta humana intacta.',
      '',
    ].join('\n');
    const imported = await authed('POST', '/api/v1/skills/import-md', {
      markdown,
      project: 'demo',
    });
    expect(imported.status, JSON.stringify(imported.json)).toBe(200);
    const importedSkill = imported.json!.data!.skill as {
      id: string;
      status: string;
      slug: string;
      tags: string[];
      language: string;
    };
    expect(importedSkill.status).toBe('draft');
    expect(importedSkill.slug).toBe('skill-importada-api');
    expect(importedSkill.tags).toEqual(['api', 'portable']);
    expect(importedSkill.language).toBe('es');

    const duplicate = await authed('POST', '/api/v1/skills/import-md', {
      markdown: markdown.replace('Cuando se importe', 'Cuando se reimporte'),
      project: 'demo',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json?.error?.code).toBe('revision_conflict');

    const skipped = await authed('POST', '/api/v1/skills/import-md', {
      markdown: markdown.replace('Cuando se importe', 'Cuando se reimporte'),
      project: 'demo',
      on_conflict: 'skip',
    });
    expect(skipped.status, JSON.stringify(skipped.json)).toBe(200);
    expect((skipped.json!.data as { outcome: string }).outcome).toBe('skipped');

    const js = (await inject('GET', '/dashboard.js')).body;
    expect(js).toContain('async function viewSkillTree');
    expect(js).toContain('/api/v1/skills/tree');
    expect(js).toContain("route: 'skill-tree'");
    expect(js).toContain("msg('Árbol')");
    const css = (await inject('GET', '/dashboard.css')).body;
    expect(css).toContain('.tree-scope');
    expect(css).toContain('.tree-detail');
  });

  it('CLI real: skill import-md, tree y export-md por proceso hijo', () => {
    const dir = tempDir('memorium-skills-cli-md-');
    const dataDir = path.join(dir, 'data');
    const run = (args: string[]) =>
      spawnSync(process.execPath, [cliEntry, ...args, '--data-dir', dataDir, '--json'], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, MEMORIUM_DATA_DIR: dataDir, MEMORIUM_LANG: 'es' },
      });
    const init = run(['init']);
    expect(init.status, init.stderr).toBe(0);
    const imported = run([
      'skill',
      'import-md',
      path.join(root, 'examples', 'skills', 'SKILL.md'),
      '--project',
      'demo',
    ]);
    expect(imported.status, imported.stderr).toBe(0);
    const importedPayload = JSON.parse(imported.stdout) as {
      data: { outcome: string; skill: { id: string; status: string } };
    };
    expect(importedPayload.data.outcome).toBe('created');
    expect(importedPayload.data.skill.status).toBe('draft');

    const tree = run(['skill', 'tree', '--all-projects']);
    expect(tree.status, tree.stderr).toBe(0);
    const treePayload = JSON.parse(tree.stdout) as {
      data: { totals: { skills: number }; groups: Array<{ scopes: Array<{ skills: Array<{ recommended_action: { action: string } }> }> }> };
    };
    expect(treePayload.data.totals.skills).toBe(1);
    expect(
      treePayload.data.groups[0]?.scopes[0]?.skills[0]?.recommended_action.action,
    ).toBe('approve_draft');

    const exported = run(['skill', 'export-md', importedPayload.data.skill.id]);
    expect(exported.status, exported.stderr).toBe(0);
    const exportedPayload = JSON.parse(exported.stdout) as {
      data: { content: string; format: string };
    };
    expect(exportedPayload.data.format).toBe('skill-md-v1');
    expect(exportedPayload.data.content).toContain('name: "Reproducir un bug antes de corregirlo"');

    const refreshed = run(['skill', 'refresh', importedPayload.data.skill.id, '--blocks', 'details']);
    expect(refreshed.status, refreshed.stderr).toBe(0);
    const refreshedPayload = JSON.parse(refreshed.stdout) as {
      data: { refreshed_fields: string[]; version_created: number };
    };
    expect(refreshedPayload.data.refreshed_fields).toEqual(['details']);
    expect(refreshedPayload.data.version_created).toBe(2);
  });
});
