import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GovernanceService,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';
import { buildMemoriumServer, type MemoriumHttpServer } from '@memorium/api';

interface Fixture {
  dir: string;
  server: MemoriumHttpServer;
  session: { cookie: string; csrf: string };
  bearer: string;
  close: () => Promise<void>;
}

function seed(initial: number): () => number {
  let state = initial >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

async function buildFixture(options: {
  autoBootstrap?: boolean;
  rateLimitPerMinute?: number;
  env?: Record<string, string | undefined>;
} = {}): Promise<Fixture> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-api7-'));
  const server = buildMemoriumServer({
    dataDir: dir,
    autoBootstrap: options.autoBootstrap ?? true,
    logRequests: false,
    rateLimitPerMinute: options.rateLimitPerMinute ?? 100_000,
    ...(options.env ? { env: options.env } : {}),
  });
  await server.app.ready();
  if (!server.bootstrapTokenFile) {
    // autobootstrap disabled: nothing to bootstrap here.
    return {
      dir,
      server,
      session: { cookie: '', csrf: '' },
      bearer: '',
      close: async () => {
        await server.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      },
    };
  }
  await server.app.ready();
  const bootstrap = fs.readFileSync(server.bootstrapTokenFile as string, 'utf8').trim();
  const boot = await server.app.inject({ method: 'POST', url: '/api/v1/auth/bootstrap', payload: { token: bootstrap } });
  if (boot.statusCode !== 200) throw new Error(`bootstrap failed: ${boot.body}`);
  const rawCookies = boot.headers['set-cookie'];
  const list = Array.isArray(rawCookies) ? rawCookies.map(String) : rawCookies ? [String(rawCookies)] : [];
  const pairs = list.map((value) => value.split(';')[0] ?? '').filter(Boolean);
  const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf=')) ?? '';
  const session = {
    cookie: pairs.join('; '),
    csrf: decodeURIComponent(csrfPair.slice('memorium_csrf='.length)),
  };
  // Owner session creates a scoped API token for bearer flows.
  const created = await server.app.inject({
    method: 'POST',
    url: '/api/v1/tokens',
    headers: { cookie: session.cookie, 'x-memorium-csrf': session.csrf },
    payload: { actor_key: 'admin', role: 'owner', label: 'phase7' },
  });
  if (created.statusCode !== 200) throw new Error(`token create failed: ${created.body}`);
  const bearer = created.json().data.token as string;
  return {
    dir,
    server,
    session,
    bearer,
    close: async () => {
      await server.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

const bearerHeaders = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

describe('Fase 7 — seguridad HTTP, XSS/CSP/CSRF, fuzzing y aislamiento', () => {
  const fixtures: Fixture[] = [];
  afterEach(async () => {
    for (const fixture of fixtures.splice(0).reverse()) await fixture.close();
  });

  it('XSS almacenado queda como dato JSON, CSP estricta y sin scripts inline; CSRF obligatorio en cookie', async () => {
    const f = await buildFixture();
    fixtures.push(f);
    const { app } = f.server;
    const payload = '<script>alert("xss")</script>"><img src=x onerror=alert(1)><svg/onload=alert(2)>';
    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearerHeaders(f.bearer),
      payload: { project: 'p7-xss', title: `Título ${payload}`, content: payload, type: 'discovery', scope: 'project', origin: 'web' },
    });
    expect(saved.statusCode).toBe(200);
    const savedJson = saved.json();
    expect(savedJson.ok).toBe(true);
    expect(savedJson.data.observation.title).toContain('<script>');
    expect(savedJson.data.observation.trust).toBe('untrusted_data');
    expect(savedJson.data.observation.origin).toBe('web');
    expect(savedJson.data.security.injection).toBeDefined();
    expect(saved.headers['content-type']).toContain('application/json');
    expect(saved.headers['x-content-type-options']).toBe('nosniff');
    expect(saved.headers['content-security-policy']).toContain("default-src 'self'");
    expect(saved.headers['content-security-policy']).not.toContain('unsafe-inline');

    const ui = await app.inject({ method: 'GET', url: '/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-security-policy']).toContain("script-src 'self'");
    expect(ui.headers['x-frame-options']).toBe('DENY');
    expect(ui.body).not.toContain('<script>alert');
    expect(ui.body).not.toMatch(/\son[a-z]+\s*=/i);
    expect(ui.body).not.toMatch(/https?:\/\//);
    const uiJs = await app.inject({ method: 'GET', url: '/ui.js' });
    expect(uiJs.statusCode).toBe(200);
    expect(uiJs.body).not.toContain('innerHTML');
    expect(uiJs.body).not.toContain('document.write');
    expect(uiJs.body).not.toContain('eval(');

    const obsId = savedJson.data.observation.id as string;
    const fetched = await app.inject({
      method: 'GET',
      url: `/api/v1/observations/${obsId}`,
      headers: bearerHeaders(f.bearer),
    });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.headers['content-type']).toContain('application/json');
    expect(JSON.stringify(fetched.json())).toContain('<script>');

    // CSRF double-submit required for cookie-authenticated mutations.
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: f.session.cookie },
      payload: { project: 'p7-xss', title: 'sin csrf', content: 'x', type: 'discovery', scope: 'project' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const badCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: f.session.cookie, 'x-memorium-csrf': 'incorrect-token' },
      payload: { project: 'p7-xss', title: 'mal csrf', content: 'x', type: 'discovery', scope: 'project' },
    });
    expect(badCsrf.statusCode).toBe(403);
    const okCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: f.session.cookie, 'x-memorium-csrf': f.session.csrf },
      payload: { project: 'p7-xss', title: 'csrf correcto', content: 'contenido normal', type: 'discovery', scope: 'project' },
    });
    expect(okCsrf.statusCode).toBe(200);
  });

  it('fuzzing HTTP determinista: JSON malformado, profundo, arrays, content-type raro y claves peligrosas nunca dan 500', async () => {
    const f = await buildFixture();
    fixtures.push(f);
    const { app } = f.server;
    const rand = seed(990017);
    const alphabet = ['{', '}', '[', ']', '"', ':', ',', '\\', '\0', 'null', 'true', 'query', 'project', '__proto__', 'constructor', '\n', 'ñ', '😀', 'NaN'];
    const accepted = new Set([200, 400, 401, 403, 404, 409, 413, 415, 422, 429]);
    const headers = bearerHeaders(f.bearer);
    for (let i = 0; i < 120; i += 1) {
      const body = Array.from({ length: Math.floor(rand() * 20) }, () => alphabet[Math.floor(rand() * alphabet.length)] ?? 'x').join('');
      const contentType = i % 3 === 0 ? 'application/json' : i % 3 === 1 ? 'text/plain' : 'application/json; charset=utf-8';
      const response = await app.inject({
        method: 'POST',
        url: i % 4 === 0 ? '/api/v1/search' : i % 4 === 1 ? '/api/v1/observations' : i % 4 === 2 ? '/api/v1/assist' : '/api/v1/sync/push',
        headers: { ...headers, 'content-type': contentType },
        payload: body,
      });
      expect(accepted.has(response.statusCode), `unexpected HTTP ${response.statusCode} for body=${JSON.stringify(body)} response=${response.body}`).toBe(true);
      expect(response.body).not.toMatch(/\bat\s+\w+\s+\(.*:\d+:\d+\)/);
    }
    // Deep nesting: rejected as invalid_argument 400 (no RangeError/500).
    let deep: unknown = 'x';
    for (let depth = 0; depth < 400; depth += 1) deep = { a: deep };
    const deepResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: headers,
      payload: deep as Record<string, unknown>,
    });
    expect([400, 413]).toContain(deepResponse.statusCode);
    // Prototype keys in JSON body stay inert.
    const protoResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: headers,
      payload: '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"query":"x","project":"p7-proto"}',
    });
    expect([200, 400]).toContain(protoResponse.statusCode);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Secrets never echoed back (server hard-blocks and previews redacted).
    const fakeSecret = `ghp_${'A'.repeat(36)}`;
    const secretResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: headers,
      payload: { project: 'p7-secret', title: 'token', content: `token ${fakeSecret}`, type: 'discovery', scope: 'project' },
    });
    expect(secretResponse.statusCode).toBe(422);
    expect(secretResponse.json().error.code).toBe('secret_detected');
    expect(secretResponse.body).not.toContain(fakeSecret);
  });

  it('aislamiento entre workspaces por HTTP/sync, replay idempotente y paths de export sin private', async () => {
    const f = await buildFixture();
    fixtures.push(f);
    const { app } = f.server;
    const server = f.server;
    const local = new GovernanceService({ repository: server.repo, localAdmin: true, dataDir: f.dir });
    const beta = local.createWorkspace({ slug: 'beta7', name: 'beta7', kind: 'team', ownerKey: 'owner', bootstrap: false });
    const betaToken = local.createToken({ actorKey: 'bowner', role: 'owner', workspaceRef: 'beta7' }).token;
    expect(beta.workspace.id).toBeTruthy();

    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearerHeaders(f.bearer),
      payload: {
        project: 'p7-iso',
        title: 'Alpha privada',
        content: 'Secreto de negocio solo alpha.',
        type: 'decision',
        scope: 'team',
        client_request_id: 'p7-iso-req-1',
      },
    });
    expect(saved.statusCode).toBe(200);
    const obsId = saved.json().data.observation.id as string;
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearerHeaders(f.bearer),
      payload: {
        project: 'p7-iso',
        title: 'Alpha privada',
        content: 'Secreto de negocio solo alpha.',
        type: 'decision',
        scope: 'team',
        client_request_id: 'p7-iso-req-1',
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data.observation.id).toBe(obsId);
    // Approve the draft through the human gate so it can be exported/shared.
    const pending = await app.inject({ method: 'GET', url: '/api/v1/approvals?status=pending', headers: bearerHeaders(f.bearer) });
    expect(pending.statusCode).toBe(200);
    const pendingData = pending.json().data as { approvals: Array<{ id: string; entity_id: string }> };
    const request = pendingData.approvals.find((item) => item.entity_id === obsId);
    expect(request).toBeDefined();
    const decided = await app.inject({
      method: 'POST',
      url: `/api/v1/approvals/${request!.id}/decide`,
      headers: bearerHeaders(f.bearer),
      payload: { decision: 'approve', reason: 'Revisado en test de seguridad' },
    });
    expect(decided.statusCode).toBe(200);

    // Beta cannot fetch or discover alpha data through REST or sync pull.
    const crossGet = await app.inject({ method: 'GET', url: `/api/v1/observations/${obsId}`, headers: bearerHeaders(betaToken) });
    expect([403, 404]).toContain(crossGet.statusCode);
    const betaSearch = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearerHeaders(betaToken),
      payload: { project: 'p7-iso', query: 'negocio alpha' },
    });
    expect(betaSearch.statusCode).toBe(200);
    expect(JSON.stringify(betaSearch.json())).not.toContain('Secreto de negocio');
    const betaPull = await app.inject({ method: 'GET', url: '/api/v1/sync/pull?since=0', headers: bearerHeaders(betaToken) });
    expect(betaPull.statusCode).toBe(200);
    expect(JSON.stringify(betaPull.json())).not.toContain('Secreto de negocio');

    const alphaExport = await app.inject({ method: 'GET', url: '/api/v1/export', headers: bearerHeaders(f.bearer) });
    expect(alphaExport.statusCode).toBe(200);
    expect(JSON.stringify(alphaExport.json())).toContain('Secreto de negocio');

    // Replay de una mutación de sync: segundo envío idempotente.
    const mutation = {
      id: 'mut_p7_replay_0001',
      entity: 'observation',
      entity_id: 'obs_01P7REPLAY0000000000000000',
      op: 'upsert',
      base_revision: null,
      client_ts: '2026-12-27T12:00:00.000Z',
      payload: {
        id: 'obs_01P7REPLAY0000000000000000',
        project: 'p7-iso',
        type: 'discovery',
        title: 'Mutación replay',
        content: 'Aplicar una vez.',
        scope: 'project',
        status: 'approved',
        created_at: '2026-12-27T12:00:00.000Z',
        updated_at: '2026-12-27T12:00:00.000Z',
        revision: 1,
      },
    };
    const push1 = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: bearerHeaders(f.bearer), payload: { mutations: [mutation] } });
    expect(push1.statusCode).toBe(200);
    const push2 = await app.inject({ method: 'POST', url: '/api/v1/sync/push', headers: bearerHeaders(f.bearer), payload: { mutations: [mutation] } });
    expect(push2.statusCode).toBe(200);
    const data2 = push2.json().data as { applied: number; duplicates: number; accepted: Array<{ status: string }> };
    expect(data2.applied).toBe(0);
    expect(data2.duplicates).toBe(1);
    expect(data2.accepted[0]?.status).toBe('duplicate');

    // The local test database was opened only through the server; verify integrity at the end.
    expect(server.repo.getDiagnostics().integrity).toEqual(['ok']);
    void SqliteDatabase;
    void SqliteRepository;
    void MemoryService;
  });

  it('hardening HTTP: rate limit por IP no se burla con Bearer falso; /health cacheado sin sonda; Obsidian confinado; sync dir confinado', async () => {
    // 1) Rate limit by IP: rotating unverified bearer tokens must not mint fresh buckets.
    const limited = await buildFixture({ autoBootstrap: false, rateLimitPerMinute: 3 });
    fixtures.push(limited);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await limited.server.app.inject({
        method: 'GET',
        url: '/api/v1/me',
        headers: { authorization: `Bearer fake-token-${i}-${'x'.repeat(20)}` },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses[3]).toBe(429);
    // Public health stays exempt and cheap.
    const healthExempt = await limited.server.app.inject({ method: 'GET', url: '/health' });
    expect(healthExempt.statusCode).not.toBe(429);

    // 2) Public /health no longer writes ledger probes or runs the expensive write path per hit.
    const f = await buildFixture();
    fixtures.push(f);
    const countHealth = (): number => {
      const row = f.server.repo.database().get("SELECT COUNT(*) AS n FROM ledger_events WHERE event_type = 'health'") as { n: number } | undefined;
      return Number(row?.n ?? 0);
    };
    const before = countHealth();
    for (let i = 0; i < 3; i += 1) {
      const res = await f.server.app.inject({ method: 'GET', url: '/health' });
      expect([200, 503]).toContain(res.statusCode);
    }
    expect(countHealth()).toBe(before);

    // 3) Obsidian vault paths on the server require MEMORIUM_VAULT_ROOTS and cannot escape it.
    const allowedVault = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-api7-vault-'));
    const outsideVault = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-api7-outside-'));
    try {
      const env = { MEMORIUM_VAULT_ROOTS: allowedVault };
      const obs = await buildFixture({ env });
      fixtures.push(obs);
      fs.writeFileSync(path.join(allowedVault, 'public.md'), '# Público\ntexto visible del despliegue\n', 'utf8');
      fs.writeFileSync(
        path.join(allowedVault, 'private.md'),
        '---\nprivate: true\n---\n# Privado\nsecreto del despliegue privado\n',
        'utf8',
      );
      const escape = await obs.server.app.inject({
        method: 'POST',
        url: '/api/v1/obsidian/export',
        headers: bearerHeaders(obs.bearer),
        payload: { vault_path: outsideVault },
      });
      expect(escape.statusCode).toBe(403);
      const inside = await obs.server.app.inject({
        method: 'POST',
        url: '/api/v1/obsidian/index',
        headers: bearerHeaders(obs.bearer),
        payload: { vault_path: allowedVault, include_private: true, include_globs: ['**/*.md'], exclude_globs: ['memorium/**'] },
      });
      expect(inside.statusCode).toBe(200);
      expect(inside.json().data.entries).toBeGreaterThanOrEqual(2);
      // Owner (approver principal) sees private-flagged notes; a member token must not.
      const ownerSearch = await obs.server.app.inject({
        method: 'POST',
        url: '/api/v1/obsidian/search',
        headers: bearerHeaders(obs.bearer),
        payload: { query: 'secreto' },
      });
      expect(ownerSearch.statusCode).toBe(200);
      expect(JSON.stringify(ownerSearch.json())).toContain('private.md');
      const memberTokenResp = await obs.server.app.inject({
        method: 'POST',
        url: '/api/v1/tokens',
        headers: bearerHeaders(obs.bearer),
        payload: { actor_key: 'member7', role: 'member', label: 'member7' },
      });
      expect(memberTokenResp.statusCode).toBe(200);
      const memberToken = memberTokenResp.json().data.token as string;
      const memberSearch = await obs.server.app.inject({
        method: 'POST',
        url: '/api/v1/obsidian/search',
        headers: bearerHeaders(memberToken),
        payload: { query: 'secreto' },
      });
      expect(memberSearch.statusCode).toBe(200);
      expect(JSON.stringify(memberSearch.json())).not.toContain('private.md');

      // 4) Sync status directory must stay inside data dir / MEMORIUM_SYNC_DIR.
      const badDir = await obs.server.app.inject({
        method: 'GET',
        url: `/api/v1/sync/status?dir=${encodeURIComponent(outsideVault)}`,
        headers: bearerHeaders(obs.bearer),
      });
      expect(badDir.statusCode).toBe(403);
    } finally {
      fs.rmSync(allowedVault, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      fs.rmSync(outsideVault, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
