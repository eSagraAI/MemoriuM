import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildMemoriumServer } from '@memorium/api';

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
    error?: { code: string; message: string };
  } | null;
}

async function openServer(prefix: string) {
  const dataDir = tempDir(prefix);
  let ms = Date.parse('2026-12-27T12:00:00.000Z');
  const env: Record<string, string | undefined> = {};
  const built = buildMemoriumServer({ dataDir, now: () => new Date(ms), env, logRequests: false });
  cleanups.push(() => built.close());
  const token = fs.readFileSync(built.bootstrapTokenFile!, 'utf8').trim();
  const inject = async (
    method: string,
    url: string,
    options: { body?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ): Promise<JsonResponse> => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const res = await built.app.inject({
      method: method as never,
      url,
      headers,
      ...(options.body !== undefined ? { payload: options.body } : {}),
    });
    let json: JsonResponse['json'] = null;
    try {
      json = res.json() as JsonResponse['json'];
    } catch {
      json = null;
    }
    return { status: res.statusCode, headers: res.headers, body: res.body, json };
  };
  const boot = await inject('POST', '/api/v1/auth/bootstrap', { body: { token } });
  expect(boot.status).toBe(200);
  const setCookies = Array.isArray(boot.headers['set-cookie'])
    ? boot.headers['set-cookie']
    : [boot.headers['set-cookie']].filter(Boolean);
  const pairs = setCookies
    .filter((value): value is string => Boolean(value))
    .map((value) => value.split(';')[0] ?? '');
  const cookie = pairs.join('; ');
  const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf='));
  const csrf = csrfPair ? decodeURIComponent(csrfPair.slice('memorium_csrf='.length)) : '';
  const authHeaders = { cookie, 'x-memorium-csrf': csrf };
  const authed = (method: string, url: string, body?: Record<string, unknown>) =>
    inject(method, url, { headers: authHeaders, ...(body !== undefined ? { body } : {}) });
  const me = await authed('GET', '/api/v1/me');
  const workspaceId = (me.json?.data?.workspace as { id: string }).id;
  return {
    built,
    dataDir,
    env,
    inject,
    authed,
    workspaceId,
    advanceDays: (days: number) => {
      ms += days * 86_400_000;
    },
  };
}

describe('API Fase 5 — REST de curación, Obsidian e RBAC', () => {
  it('cubre contextos, reglas, conflictos/consolidación, Obsidian, híbrido y roles', async () => {
    const s = await openServer('memorium-api-p5-');
    const settings = await s.authed('PATCH', '/api/v1/workspaces/settings', {
      overrides: { shared_observation_auto_approve: true },
    });
    expect(settings.status).toBe(200);

    const PROJECT = 'api-p5';
    const obsA = await s.authed('POST', '/api/v1/observations', {
      project: PROJECT,
      title: 'Ventana de mantenimiento sábado',
      content: 'mantenimiento programado el sábado de 02:00 a 04:00 UTC',
      type: 'policy',
      scope: 'project',
    });
    expect(obsA.status).toBe(200);
    const obsB = await s.authed('POST', '/api/v1/observations', {
      project: PROJECT,
      title: 'Ventana de mantenimiento domingo',
      content: 'mantenimiento programado el domingo de 02:00 a 05:00 UTC',
      type: 'policy',
      scope: 'project',
    });
    expect(obsB.status).toBe(200);
    const idA = (obsA.json?.data?.observation as { id: string }).id;
    const idB = (obsB.json?.data?.observation as { id: string }).id;
    expect(Array.isArray(obsB.json?.data?.candidates)).toBe(true);
    expect((obsB.json?.data?.candidates as unknown[]).length).toBeGreaterThan(0);

    const judged = await s.authed('POST', '/api/v1/relations/judge', {
      source_id: idA,
      target_id: idB,
      relation: 'conflicts_with',
      confidence: 0.94,
      reason: 'se solapan',
    });
    expect(judged.status).toBe(200);
    const search = await s.authed('POST', '/api/v1/search', {
      project: PROJECT,
      query: 'mantenimiento programado ventana',
    });
    const hit = (search.json?.data?.results as Array<Record<string, unknown>>).find((item) => item.id === idA);
    expect((hit?.annotations as { conflicts?: string[] })?.conflicts).toContain(idB);
    const conflicts = await s.authed('GET', `/api/v1/conflicts?project=${PROJECT}`);
    expect((conflicts.json?.data as { judged_conflicts: number }).judged_conflicts).toBeGreaterThanOrEqual(1);

    const preview = await s.authed('POST', '/api/v1/consolidate', {
      source_id: idA,
      target_id: idB,
      reason: 'unificar ventana',
    });
    expect(preview.status).toBe(200);
    expect((preview.json?.data as { wrote: boolean }).wrote).toBe(false);
    const fingerprint = (preview.json?.data as { fingerprint: string }).fingerprint;
    const confirmed = await s.authed('POST', '/api/v1/consolidate', {
      source_id: idA,
      target_id: idB,
      reason: 'unificar ventana',
      confirm: true,
      fingerprint,
    });
    expect(confirmed.status).toBe(200);
    expect((confirmed.json?.data as { wrote: boolean }).wrote).toBe(true);
    expect((confirmed.json?.data as { source: { status: string } }).source.status).toBe('archived');

    // Contexto compartido: draft -> aprobación -> lectura.
    const ctx = await s.authed('POST', '/api/v1/contexts', {
      project: PROJECT,
      name: 'Contexto API',
      goals: ['objetivo api'],
      conventions: ['convención api'],
    });
    expect(ctx.status).toBe(200);
    expect((ctx.json?.data as { approval_required: boolean }).approval_required).toBe(true);
    const ctxList = await s.authed('GET', `/api/v1/contexts?project=${PROJECT}`);
    expect((ctxList.json?.data as { count: number }).count).toBeGreaterThanOrEqual(1);
    const approvalId = (ctx.json?.data as { approval_id: string }).approval_id;
    const approvedCtx = await s.authed('POST', `/api/v1/approvals/${approvalId}/decide`, {
      decision: 'approve',
      reason: 'ok',
    });
    expect(approvedCtx.status).toBe(200);
    const currentCtx = await s.authed('GET', `/api/v1/contexts/current?project=${PROJECT}&history=true`);
    expect((currentCtx.json?.data as { context: { status: string } }).context.status).toBe('approved');

    // Regla compartida: draft -> aprobación -> evaluate.
    const rule = await s.authed('POST', '/api/v1/decision-rules', {
      project: PROJECT,
      if_text: 'deploy falla en producción',
      then_text: 'Preguntar antes de continuar',
      action: 'ask',
      priority: 4,
    });
    expect(rule.status).toBe(200);
    expect((rule.json?.data as { approval_required: boolean }).approval_required).toBe(true);
    const ruleApproval = (rule.json?.data as { approval_id: string }).approval_id;
    const ruleDecided = await s.authed('POST', `/api/v1/approvals/${ruleApproval}/decide`, {
      decision: 'approve',
      reason: 'regla válida',
    });
    expect(ruleDecided.status).toBe(200);
    const evalRes = await s.authed('POST', '/api/v1/decisions/evaluate', {
      project: PROJECT,
      situation: 'hay deploy falla en producción',
    });
    expect(evalRes.status).toBe(200);
    expect((evalRes.json?.data as { action: string }).action).toBe('ask');
    const journal = await s.authed('GET', '/api/v1/decisions/journal');
    expect((journal.json?.data as { count: number }).count).toBeGreaterThanOrEqual(1);
    const rules = await s.authed('GET', `/api/v1/decision-rules?project=${PROJECT}`);
    expect((rules.json?.data as { count: number }).count).toBeGreaterThanOrEqual(1);

    // Obsidian export/index/search/status vía REST y status embeddings.
    const vault = tempDir('memorium-api-vault-');
    fs.mkdirSync(path.join(vault, 'notas'), { recursive: true });
    const outside = path.join(vault, 'fuera.md');
    fs.writeFileSync(outside, 'fuera intacto\n', 'utf8');
    const alpha = path.join(vault, 'notas', 'alpha.md');
    fs.writeFileSync(alpha, '# Sección\ntexto sobre despliegue\n', 'utf8');
    // Phase 7 hardening: server vault paths require an explicit allowlist.
    const deniedExp = await s.authed('POST', '/api/v1/obsidian/export', {
      vault_path: vault,
      project: PROJECT,
      graph_config: 'preserve',
    });
    expect(deniedExp.status).toBe(403);
    s.env.MEMORIUM_VAULT_ROOTS = vault;
    const exp = await s.authed('POST', '/api/v1/obsidian/export', {
      vault_path: vault,
      project: PROJECT,
      graph_config: 'preserve',
    });
    expect(exp.status).toBe(200);
    expect((exp.json?.data as { files_written: number }).files_written).toBeGreaterThan(0);
    expect(fs.readFileSync(outside, 'utf8')).toBe('fuera intacto\n');
    const idx = await s.authed('POST', '/api/v1/obsidian/index', {
      vault_path: vault,
      include_globs: ['notas/**/*.md'],
      exclude_globs: ['memorium/**'],
    });
    expect(idx.status).toBe(200);
    expect((idx.json?.data as { entries: number }).entries).toBe(1);
    const vaultSearch = await s.authed('POST', '/api/v1/obsidian/search', { query: 'despliegue' });
    expect(vaultSearch.status).toBe(200);
    expect((vaultSearch.json?.data as { results: Array<{ citation: string }> }).results[0]?.citation).toMatch(/^vault:\/\/notas\/alpha\.md#/);
    const obsStatus = await s.authed('GET', `/api/v1/obsidian/status?vault_path=${encodeURIComponent(vault)}`);
    expect(obsStatus.status).toBe(200);
    expect((obsStatus.json?.data as { index: { entry_count: number } }).index.entry_count).toBe(1);
    const embStatus = await s.authed('GET', '/api/v1/embeddings/status');
    expect(embStatus.status).toBe(200);
    expect((embStatus.json?.data as { enabled: boolean }).enabled).toBe(false);
    const embReindex = await s.authed('POST', '/api/v1/embeddings/reindex', { force: false });
    expect(embReindex.status).toBe(200);
    expect((embReindex.json?.data as { failed: boolean }).failed).toBe(false);

    // Review confirm vía REST.
    const row = s.built.repo.getObservation(s.workspaceId, idB)!;
    s.built.repo.updateObservation({ ...row, review_after: '2020-01-01T00:00:00.000Z', last_confirmed_at: '2020-01-01T00:00:00.000Z' });
    const reviews = await s.authed('GET', '/api/v1/reviews');
    expect(reviews.status).toBe(200);
    const confirm = await s.authed('POST', '/api/v1/reviews', { action: 'confirm', id: idB });
    expect(confirm.status).toBe(200);
    expect((confirm.json?.data as { action: string }).action).toBe('confirm');

    // RBAC: reader no muta nuevas rutas, pero puede leer contextos.
    const tokenRes = await s.authed('POST', '/api/v1/tokens', {
      actor_key: 'reader-p5',
      role: 'reader',
      label: 'reader',
    });
    expect(tokenRes.status).toBe(200);
    const readerToken = (tokenRes.json?.data as { token: string }).token;
    const readerHeaders = { authorization: `Bearer ${readerToken}` };
    const readerPostCtx = await s.inject('POST', '/api/v1/contexts', {
      headers: readerHeaders,
      body: { project: PROJECT, goals: ['no permitido'] },
    });
    expect(readerPostCtx.status).toBe(403);
    const readerGetCtx = await s.inject('GET', `/api/v1/contexts?project=${PROJECT}`, {
      headers: readerHeaders,
    });
    expect(readerGetCtx.status).toBe(200);
    const readerConsolidate = await s.inject('POST', '/api/v1/consolidate', {
      headers: readerHeaders,
      body: { source_id: idA, target_id: idB },
    });
    expect(readerConsolidate.status).toBe(403);
    const readerObsidian = await s.inject('POST', '/api/v1/obsidian/export', {
      headers: readerHeaders,
      body: { vault_path: vault },
    });
    expect(readerObsidian.status).toBe(403);
  });
});

describe('API Fase 5 — UI de curación completa', () => {
  it('sirve HTML estático accesible sin recursos externos, CSP estricta y completa redactar/aprobar/refrescar', async () => {
    const s = await openServer('memorium-api-ui-p5-');
    const page = await s.inject('GET', '/');
    const css = await s.inject('GET', '/ui.css');
    const js = await s.inject('GET', '/ui.js');
    expect(page.status).toBe(200);
    expect(css.status).toBe(200);
    expect(js.status).toBe(200);
    const bundle = `${page.body}\n${css.body}\n${js.body}`;
    expect(page.body).toContain('<html lang="es">');
    expect(page.body).toMatch(/<label\s+for=/);
    expect(page.body).toContain('aria-live');
    expect(page.body).toContain('aria-label');
    expect(bundle).not.toMatch(/https?:\/\//);
    expect(page.body).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(page.body).not.toMatch(/\sonclick=/);
    const csp = String(page.headers['content-security-policy'] ?? '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    for (const view of [
      'view-search',
      'view-skills',
      'view-reviews',
      'view-approvals',
      'view-privacy',
      'view-conflicts',
      'view-contexts',
      'view-rules',
      'view-ledger',
      'view-stats',
      'view-settings',
      'view-health',
      'view-obsidian',
    ]) {
      expect(page.body).toContain(`id="${view}"`);
    }
    expect(page.body).toContain('Conflictos, juicio y consolidación');
    expect(page.body).toContain('Reglas de decisión IF/THEN');
    expect(page.body).toContain('Obsidian e índice híbrido');

    // Redactar PII -> aprobar -> refrescar.
    const save = await s.authed('POST', '/api/v1/observations', {
      project: 'ui-p5',
      title: 'Cliente UI',
      content: 'email cliente@example.com',
      type: 'discovery',
      scope: 'project',
    });
    expect(save.status).toBe(200);
    const obsId = (save.json?.data?.observation as { id: string }).id;
    const reviews = await s.authed('GET', `/api/v1/privacy/reviews?entity_type=observation&entity_id=${obsId}`);
    const review = (reviews.json?.data?.reviews as Array<Record<string, unknown>>)[0];
    expect(review).toBeTruthy();
    if (!review) throw new Error('privacy review missing');
    expect(String(review.redacted_preview)).toContain('[REDACTED:pii_email]');
    expect(String(review.redacted_preview)).not.toContain('cliente@example.com');
    const redact = await s.authed('POST', `/api/v1/privacy/reviews/${String(review.id)}/decide`, {
      decision: 'redact',
      reason: 'redactar',
    });
    expect(redact.status).toBe(200);
    const afterRedact = await s.authed('GET', `/api/v1/observations/${obsId}`);
    const obs = afterRedact.json?.data?.observation as { content: string; status: string };
    expect(obs.content).not.toContain('cliente@example.com');
    expect(obs.content).toContain('[REDACTED:pii_email]');

    const approvals = await s.authed('GET', `/api/v1/approvals?status=pending&entity_id=${obsId}`);
    const approval = (approvals.json?.data?.approvals as Array<Record<string, unknown>>)[0];
    if (approval) {
      const approved = await s.authed('POST', `/api/v1/approvals/${String(approval.id)}/decide`, {
        decision: 'approve',
        reason: 'ok',
      });
      expect(approved.status).toBe(200);
    }
    const row = s.built.repo.getObservation(s.workspaceId, obsId)!;
    s.built.repo.updateObservation({ ...row, review_after: '2020-01-01T00:00:00.000Z', last_confirmed_at: '2020-01-01T00:00:00.000Z' });
    const confirmed = await s.authed('POST', '/api/v1/reviews', { action: 'confirm', id: obsId });
    expect(confirmed.status).toBe(200);
    const refreshed = await s.authed('GET', `/api/v1/observations/${obsId}`);
    expect((refreshed.json?.data?.observation as { freshness_state: string }).freshness_state).toBe('fresh');

    // Ledger explicable y stats con frescura/temas débiles/retención.
    const failSearch = await s.authed('POST', '/api/v1/search', { project: 'ui-p5', query: 'zzzznoexiste frase larga' });
    expect((failSearch.json?.data as { no_match: boolean }).no_match).toBe(true);
    const ledger = await s.authed('GET', '/api/v1/ledger?limit=100');
    const events = ledger.json?.data?.events as Array<Record<string, unknown>>;
    expect(events.some((event) => event.event_type === 'no_match')).toBe(true);
    expect(events.some((event) => event.event_type === 'search' || event.event_type === 'review')).toBe(true);
    const stats = await s.authed('GET', '/api/v1/stats');
    const statsData = stats.json?.data as Record<string, unknown>;
    expect(statsData.freshness).toBeTruthy();
    expect(statsData.retention).toBeTruthy();
    expect(Array.isArray(statsData.weak_topics)).toBe(true);
  });
});
