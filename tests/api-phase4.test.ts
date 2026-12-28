import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  GovernanceService,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';
import { buildMemoriumServer, type MemoriumHttpServer } from '@memorium/api';

interface HttpFixture {
  dir: string;
  server: MemoriumHttpServer;
  close: () => Promise<void>;
}

async function buildFixture(options: {
  autoBootstrap?: boolean;
  corsOrigins?: string[];
  bodyLimitBytes?: number;
  rateLimitPerMinute?: number;
  setup?: (repo: SqliteRepository, dir: string) => void;
} = {}): Promise<HttpFixture> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-api-'));
  if (options.setup) {
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    const repo = new SqliteRepository(db);
    try {
      options.setup(repo, dir);
    } finally {
      db.close();
    }
  }
  const server = buildMemoriumServer({
    dataDir: dir,
    autoBootstrap: options.autoBootstrap ?? false,
    logRequests: false,
    ...(options.corsOrigins ? { corsOrigins: options.corsOrigins } : {}),
    ...(options.bodyLimitBytes ? { bodyLimitBytes: options.bodyLimitBytes } : {}),
    ...(options.rateLimitPerMinute ? { rateLimitPerMinute: options.rateLimitPerMinute } : {}),
  });
  await server.app.ready();
  return {
    dir,
    server,
    close: async () => {
      await server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function cookiesFrom(headers: Record<string, unknown>): {
  header: string;
  csrf: string;
  setCookies: string[];
} {
  const raw = headers['set-cookie'];
  const setCookies = Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : [];
  const pairs = setCookies.map((value) => value.split(';')[0] ?? '').filter(Boolean);
  const csrfCookie = pairs.find((pair) => pair.startsWith('memorium_csrf='));
  return {
    header: pairs.join('; '),
    csrf: csrfCookie ? decodeURIComponent(csrfCookie.slice('memorium_csrf='.length)) : '',
    setCookies,
  };
}

describe('Fase 4 — servidor Fastify, auth/RBAC, privacidad, sync policy y MCP HTTP', () => {
  const fixtures: HttpFixture[] = [];
  afterEach(async () => {
    for (const fixture of fixtures.splice(0).reverse()) {
      await fixture.close();
    }
  });

  it('primer arranque con bootstrap de un solo uso, UI mínima, cookies HttpOnly/Secure, CSRF, headers y logout', async () => {
    const fixture = await buildFixture({
      autoBootstrap: true,
      corsOrigins: ['https://allowed.example'],
    });
    fixtures.push(fixture);
    const { app, bootstrapTokenFile } = fixture.server;
    expect(bootstrapTokenFile).toBeTruthy();
    const token = fs.readFileSync(bootstrapTokenFile as string, 'utf8').trim();
    expect(token).toMatch(/^mboot_[a-z0-9]{8}_[A-Za-z0-9_-]{16,}$/);

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    const healthBody = health.json();
    expect(healthBody.data.healthy).toBe(true);
    expect(healthBody.data.status).toBe('degraded');
    expect(healthBody.data.version).toBe('1.0.1');
    expect(healthBody.data.checks.some((check: { id: string; ok: boolean }) => check.id === 'ledger' && check.ok)).toBe(true);
    expect(healthBody.data.checks.some((check: { id: string; ok: boolean }) => check.id === 'backup')).toBe(true);

    const ui = await app.inject({ method: 'GET', url: '/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');
    expect(ui.body).toContain('Memorium');
    expect(ui.body).not.toContain('<script>');
    expect(ui.headers['x-content-type-options']).toBe('nosniff');
    expect(ui.headers['x-frame-options']).toBe('DENY');
    expect(String(ui.headers['content-security-policy'])).toContain("default-src 'self'");
    const uiJs = await app.inject({ method: 'GET', url: '/ui.js' });
    expect(uiJs.statusCode).toBe(200);
    expect(uiJs.body).toContain('/api/v1/auth/bootstrap');
    expect(uiJs.body).toContain('x-memorium-csrf');

    // CORS allowlist: permitido recibe cabecera; no permitido no.
    const preflightOk = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/me',
      headers: { origin: 'https://allowed.example' },
    });
    expect(preflightOk.statusCode).toBe(204);
    expect(preflightOk.headers['access-control-allow-origin']).toBe('https://allowed.example');
    const preflightNo = await app.inject({
      method: 'OPTIONS',
      url: '/api/v1/me',
      headers: { origin: 'https://evil.example' },
    });
    expect(preflightNo.statusCode).toBe(403);

    // Bootstrap y cookie flags.
    const boot = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/bootstrap',
      payload: { token },
    });
    expect(boot.statusCode).toBe(200);
    expect(boot.json().ok).toBe(true);
    const cookies = cookiesFrom(boot.headers as Record<string, unknown>);
    expect(cookies.setCookies.length).toBe(2);
    expect(cookies.setCookies.some((c) => c.startsWith('memorium_session=') && c.includes('HttpOnly') && c.includes('SameSite=Lax'))).toBe(true);
    expect(cookies.setCookies.some((c) => c.startsWith('memorium_csrf=') && c.includes('SameSite=Lax') && !c.includes('HttpOnly'))).toBe(true);
    expect(cookies.setCookies.some((c) => c.includes('Secure'))).toBe(false);

    const reuse = await app.inject({ method: 'POST', url: '/api/v1/auth/bootstrap', payload: { token } });
    expect([401, 403]).toContain(reuse.statusCode);
    expect(reuse.json().error.code).toBe('token_revoked');

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: cookies.header },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.workspace.slug).toBe('default');
    expect(me.json().data.role).toBe('owner');
    expect(me.json().data.auth_kind).toBe('session');

    // CSRF obligatorio para mutaciones con cookie.
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: cookies.header },
      payload: { title: 'Sin CSRF', content: 'x', project: 'demo', scope: 'team' },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.message).toMatch(/CSRF/i);
    const badCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: cookies.header, 'x-memorium-csrf': 'wrong' },
      payload: { title: 'CSRF malo', content: 'x', project: 'demo', scope: 'team' },
    });
    expect(badCsrf.statusCode).toBe(403);
    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: { cookie: cookies.header, 'x-memorium-csrf': cookies.csrf },
      payload: {
        title: 'Propuesta de equipo',
        content: 'Contenido para aprobación humana.',
        project: 'demo',
        scope: 'team',
        workspace_id: 'ws_ignored_payload',
      },
    });
    expect(saved.statusCode).toBe(200);
    const obs = saved.json().data.observation;
    expect(obs.status).toBe('draft');
    expect(obs.scope).toBe('team');
    expect(obs.workspace_id).toBeUndefined();

    // UI login endpoint canjea token API por sesión.
    const tokenCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: { cookie: cookies.header, 'x-memorium-csrf': cookies.csrf },
      payload: { actor_key: 'ui-user', actor_name: 'UI User', role: 'member' },
    });
    expect(tokenCreate.statusCode).toBe(200);
    const apiToken = tokenCreate.json().data.token as string;
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { token: apiToken } });
    expect(login.statusCode).toBe(200);
    const loginCookies = cookiesFrom(login.headers as Record<string, unknown>);
    const me2 = await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: loginCookies.header } });
    expect(me2.json().data.actor.actor_key).toBe('ui-user');
    expect(me2.json().data.role).toBe('member');

    // Logout exige CSRF y revoca la sesión.
    const logoutNoCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: cookies.header },
    });
    expect(logoutNoCsrf.statusCode).toBe(403);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: cookies.header, 'x-memorium-csrf': cookies.csrf },
    });
    expect(logout.statusCode).toBe(200);
    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: cookies.header },
    });
    expect(afterLogout.statusCode).toBe(401);
    expect(afterLogout.json().error.code).toBe('token_revoked');
  });

  it('límites de body, rate limit y headers de seguridad en respuestas de error', async () => {
    const fixture = await buildFixture({
      autoBootstrap: false,
      bodyLimitBytes: 256,
      rateLimitPerMinute: 4,
    });
    fixtures.push(fixture);
    const { app } = fixture.server;

    const tooBig = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/bootstrap',
      payload: { token: 'x'.repeat(600) },
    });
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json().error.code).toBe('budget_exceeded');
    expect(tooBig.headers['x-content-type-options']).toBe('nosniff');

    const missing = await app.inject({ method: 'GET', url: '/api/v1/not-a-route' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().ok).toBe(false);

    // Rate limit por IP: 2 peticiones permitidas; la tercera 429 (health exento).
    const first = await app.inject({ method: 'GET', url: '/api/v1/me' });
    const second = await app.inject({ method: 'GET', url: '/api/v1/me' });
    const third = await app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(first.statusCode).toBe(401);
    expect(second.statusCode).toBe(401);
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe('rate_limited');
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).not.toBe(429);
  });

  it('aislamiento HTTP entre workspaces, RBAC, tokens revocados/fuera de scope, export/sync sin private ni prompts y métricas', async () => {
    let tokens: Record<string, { token: string; id: string }> = {};
    const fixture = await buildFixture({
      setup: (repo, dir) => {
        const local = new GovernanceService({ repository: repo, localAdmin: true, dataDir: dir });
        for (const slug of ['alpha', 'beta']) {
          local.createWorkspace({ slug, name: slug, kind: 'team', ownerKey: 'owner', bootstrap: false });
        }
        const mk = (key: string, role: string, ref: string, scopes?: Record<string, unknown>) => {
          const created = local.createToken({
            actorKey: key,
            role: role as never,
            workspaceRef: ref,
            ...(scopes ? { scopes } : {}),
          });
          return { token: created.token, id: created.token_meta.id };
        };
        tokens = {
          alphaOwner: mk('owner', 'owner', 'alpha'),
          alphaMember: mk('member', 'member', 'alpha'),
          alphaSecond: mk('second', 'member', 'alpha'),
          alphaReader: mk('reader', 'reader', 'alpha'),
          alphaMetrics: mk('metrics', 'metrics', 'alpha'),
          alphaProjectScope: mk('projscope', 'member', 'alpha', { scopes: ['project'] }),
          alphaProjectOnly: mk('projonly', 'member', 'alpha', { projects: ['allowed-project'] }),
          betaOwner: mk('owner', 'owner', 'beta'),
          betaMember: mk('member', 'member', 'beta'),
        };
        // Datos locales que jamás deben salir por export/sync: private y prompt.
        const alphaWs = repo.getWorkspaceBySlug('alpha')!;
        const ownerActor = repo.getActorByKey(alphaWs.id, 'owner')!;
        const localService = new MemoryService({
          repository: repo,
          workspaceId: alphaWs.id,
          actorId: ownerActor.id,
          cwd: dir,
          dataDir: dir,
          sharedTransport: false,
        });
        localService.save({
          title: 'Privado alpha',
          content: 'palabra-privada-interna-alpha no debe exportarse',
          project: 'iso-demo',
          scope: 'private',
        });
        localService.savePrompt({
          content: 'prompt-local-alpha no debe salir del servidor',
          optIn: true,
          project: 'iso-demo',
        });
      },
    });
    fixtures.push(fixture);
    const { app } = fixture.server;

    const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

    // Sin auth -> 401.
    const unauth = await app.inject({ method: 'POST', url: '/api/v1/search', payload: { query: 'x' } });
    expect(unauth.statusCode).toBe(401);

    // Member alpha guarda team (draft) y owner aprueba por REST.
    const saveAlpha = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.alphaMember!.token),
      payload: {
        title: 'Conocimiento alpha',
        content: 'Contenido único de alpha con palabra zafiro-alpha.',
        project: 'iso-demo',
        scope: 'team',
        workspace_id: 'ws_de_otro',
      },
    });
    expect(saveAlpha.statusCode).toBe(200);
    const alphaObsId = saveAlpha.json().data.observation.id as string;
    expect(saveAlpha.json().data.observation.status).toBe('draft');

    const approvals = await app.inject({
      method: 'GET',
      url: '/api/v1/approvals?status=pending',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(approvals.statusCode).toBe(200);
    expect(approvals.json().data.approvals.some((a: { entity_id: string }) => a.entity_id === alphaObsId)).toBe(true);
    const approvalId = approvals.json().data.approvals.find((a: { entity_id: string }) => a.entity_id === alphaObsId).id as string;
    const decided = await app.inject({
      method: 'POST',
      url: `/api/v1/approvals/${approvalId}/decide`,
      headers: bearer(tokens.alphaOwner!.token),
      payload: { decision: 'approve', reason: 'ok' },
    });
    expect(decided.statusCode).toBe(200);
    // Rechazo sin razón falla.
    const saveDraft2 = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.alphaMember!.token),
      payload: { title: 'Rechazo', content: 'para rechazar', project: 'iso-demo', scope: 'team' },
    });
    const approval2 = await app.inject({
      method: 'GET',
      url: `/api/v1/approvals?entity_id=${saveDraft2.json().data.observation.id as string}`,
      headers: bearer(tokens.alphaOwner!.token),
    });
    const rejectNoReason = await app.inject({
      method: 'POST',
      url: `/api/v1/approvals/${approval2.json().data.approvals[0].id as string}/decide`,
      headers: bearer(tokens.alphaOwner!.token),
      payload: { decision: 'reject' },
    });
    expect(rejectNoReason.statusCode).toBe(400);

    // Beta guarda su propia observación.
    const saveBeta = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.betaMember!.token),
      payload: { title: 'Conocimiento beta', content: 'Contenido beta con palabra zafiro-beta.', project: 'iso-demo', scope: 'team' },
    });
    const betaObsId = saveBeta.json().data.observation.id as string;
    const betaApproval = await app.inject({
      method: 'GET',
      url: '/api/v1/approvals?status=pending',
      headers: bearer(tokens.betaOwner!.token),
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/approvals/${betaApproval.json().data.approvals.find((a: { entity_id: string }) => a.entity_id === betaObsId).id as string}/decide`,
      headers: bearer(tokens.betaOwner!.token),
      payload: { decision: 'approve', reason: 'ok beta' },
    });

    // Búsqueda/assist aislados (aunque el payload pida otro workspace).
    const alphaSearch = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaMember!.token),
      payload: { query: 'zafiro', project: 'iso-demo', workspace_id: 'beta' },
    });
    expect(alphaSearch.statusCode).toBe(200);
    expect(alphaSearch.json().data.results.map((r: { id: string }) => r.id)).toEqual([alphaObsId]);
    expect(JSON.stringify(alphaSearch.json())).not.toContain('Conocimiento beta');
    const betaSearch = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.betaMember!.token),
      payload: { query: 'zafiro', project: 'iso-demo' },
    });
    expect(betaSearch.json().data.results.map((r: { id: string }) => r.id)).toEqual([betaObsId]);
    const betaAssist = await app.inject({
      method: 'POST',
      url: '/api/v1/assist',
      headers: bearer(tokens.betaMember!.token),
      payload: { project: 'iso-demo' },
    });
    expect(JSON.stringify(betaAssist.json())).not.toContain('Conocimiento alpha');
    const betaLedger = await app.inject({
      method: 'GET',
      url: '/api/v1/ledger?limit=200',
      headers: bearer(tokens.betaOwner!.token),
    });
    expect(betaLedger.statusCode).toBe(200);
    expect(JSON.stringify(betaLedger.json())).not.toContain(alphaObsId);
    expect(JSON.stringify(betaLedger.json())).not.toContain('Conocimiento alpha');

    // Export/sync nunca incluyen private ni prompts ni datos de otro workspace.
    const exportAlpha = await app.inject({
      method: 'GET',
      url: '/api/v1/export',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(exportAlpha.statusCode).toBe(200);
    const exportJson = JSON.stringify(exportAlpha.json());
    expect(exportJson).not.toContain('palabra-privada-interna-alpha');
    expect(exportJson).not.toContain('prompt-local-alpha');
    expect(exportJson).not.toContain('Contenido beta');
    expect(exportJson).toContain(alphaObsId);
    const exportWithPrompts = await app.inject({
      method: 'GET',
      url: '/api/v1/export?include_prompts=true',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(exportWithPrompts.statusCode).toBe(422);
    expect(exportWithPrompts.json().error.code).toBe('privacy_blocked');

    const pullAlpha = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/pull?workspace_id=beta',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(pullAlpha.statusCode).toBe(200);
    expect(pullAlpha.json().data.workspace_id).toBeDefined();
    expect(pullAlpha.json().data.workspace_id).not.toBe(
      (await app.inject({ method: 'GET', url: '/api/v1/me', headers: bearer(tokens.betaOwner!.token) })).json().data.workspace.id,
    );
    const pullJson = JSON.stringify(pullAlpha.json());
    expect(pullJson).not.toContain('palabra-privada-interna-alpha');
    expect(pullJson).not.toContain('prompt-local-alpha');
    expect(pullJson).not.toContain('Contenido beta');
    expect(pullJson).not.toContain('Rechazo');
    expect(pullAlpha.json().data.policy.private_excluded).toBe(true);
    expect(pullAlpha.json().data.policy.prompts_excluded).toBe(true);
    const pullBeta = await app.inject({
      method: 'GET',
      url: '/api/v1/sync/pull',
      headers: bearer(tokens.betaOwner!.token),
    });
    expect(JSON.stringify(pullBeta.json())).not.toContain(alphaObsId);
    expect(pullBeta.json().data.items.some((item: { entity_id: string }) => item.entity_id === betaObsId)).toBe(true);

    const pushPrompt = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: bearer(tokens.alphaMember!.token),
      payload: { mutations: [{ entity: 'prompt', content: 'no' }] },
    });
    expect(pushPrompt.statusCode).toBe(422);
    expect(pushPrompt.json().error.code).toBe('privacy_blocked');
    const pushPrivate = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: bearer(tokens.alphaMember!.token),
      payload: { mutations: [{ entity: 'observation', title: 'P', content: 'x', scope: 'private', project: 'iso-demo' }] },
    });
    expect(pushPrivate.statusCode).toBe(403);
    expect(pushPrivate.json().error.code).toBe('scope_forbidden');
    const pushOk = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: bearer(tokens.alphaMember!.token),
      payload: {
        mutations: [
          {
            entity: 'observation',
            client_request_id: 'sync-1',
            title: 'Sync push',
            content: 'Contenido recibido por push',
            project: 'iso-demo',
            scope: 'project',
            workspace_id: 'beta',
          },
        ],
      },
    });
    expect(pushOk.statusCode).toBe(200);
    expect(pushOk.json().data.workspace_id).toBe(pullAlpha.json().data.workspace_id);
    const pushReplay = await app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: bearer(tokens.alphaMember!.token),
      payload: {
        mutations: [
          {
            entity: 'observation',
            client_request_id: 'sync-1',
            title: 'Sync push',
            content: 'Contenido recibido por push',
            project: 'iso-demo',
            scope: 'project',
          },
        ],
      },
    });
    expect(pushReplay.statusCode).toBe(200);
    expect(pushReplay.json().data.accepted[0].entity_id).toBe(pushOk.json().data.accepted[0].entity_id);

    // Private rechazado en transporte compartido.
    const privateAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.alphaMember!.token),
      payload: { title: 'Privado', content: 'no', project: 'iso-demo', scope: 'private' },
    });
    expect(privateAttempt.statusCode).toBe(403);
    expect(privateAttempt.json().error.code).toBe('scope_forbidden');

    // Scopes de token fuera de scope -> 403.
    const scopeDenied = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.alphaProjectScope!.token),
      payload: { title: 'Team no permitido', content: 'x', project: 'iso-demo', scope: 'team' },
    });
    expect(scopeDenied.statusCode).toBe(403);
    expect(scopeDenied.json().error.code).toBe('scope_forbidden');
    const projectDenied = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaProjectOnly!.token),
      payload: { query: 'x', project: 'iso-demo' },
    });
    expect(projectDenied.statusCode).toBe(403);
    expect(projectDenied.json().error.code).toBe('forbidden');
    const projectAllowed = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaProjectOnly!.token),
      payload: { query: 'x', project: 'allowed-project' },
    });
    expect(projectAllowed.statusCode).toBe(200);

    // RBAC: reader no escribe; member no administra; metrics solo métricas; owner crea tokens.
    const readerWrite = await app.inject({
      method: 'POST',
      url: '/api/v1/observations',
      headers: bearer(tokens.alphaReader!.token),
      payload: { title: 'No', content: 'x', project: 'iso-demo', scope: 'project' },
    });
    expect(readerWrite.statusCode).toBe(403);
    const memberTokens = await app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: bearer(tokens.alphaMember!.token),
      payload: { actor_key: 'nope', role: 'member' },
    });
    expect(memberTokens.statusCode).toBe(403);
    const tokenCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: bearer(tokens.alphaOwner!.token),
      payload: { actor_key: 'viewer', role: 'reader', label: 'solo lectura' },
    });
    expect(tokenCreate.statusCode).toBe(200);
    const createdSecret = tokenCreate.json().data.token as string;
    expect(createdSecret).toMatch(/^mrm_/);
    const createdSecretPart = createdSecret.split('_').slice(2).join('_');
    expect(createdSecretPart.length).toBeGreaterThanOrEqual(16);
    expect(JSON.stringify(tokenCreate.json().data.token_meta)).not.toContain(createdSecretPart);
    const tokenList = await app.inject({
      method: 'GET',
      url: '/api/v1/tokens',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(JSON.stringify(tokenList.json())).not.toContain(createdSecretPart);
    expect(JSON.stringify(tokenList.json())).not.toContain('secret_hash');

    // Revocar token -> 401 token_revoked.
    const revoke = await app.inject({
      method: 'POST',
      url: `/api/v1/tokens/${tokens.alphaReader!.id}/revoke`,
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json().data.revoked).toBe(true);
    const revokedUse = await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaReader!.token),
      payload: { query: 'zafiro', project: 'iso-demo' },
    });
    expect([401, 403]).toContain(revokedUse.statusCode);
    expect(revokedUse.json().error.code).toBe('token_revoked');

    // Métricas: 3 actores activos (member, owner y second) en el día; sin contenido.
    await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaOwner!.token),
      payload: { query: 'zafiro', project: 'iso-demo' },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/search',
      headers: bearer(tokens.alphaSecond!.token),
      payload: { query: 'zafiro', project: 'iso-demo' },
    });
    const memberMetrics = await app.inject({
      method: 'GET',
      url: '/api/v1/metrics/team?days=1',
      headers: bearer(tokens.alphaMember!.token),
    });
    expect(memberMetrics.statusCode).toBe(403);
    const metrics = await app.inject({
      method: 'GET',
      url: '/api/v1/metrics/team?days=1',
      headers: bearer(tokens.alphaMetrics!.token),
    });
    expect(metrics.statusCode).toBe(200);
    expect(metrics.json().data.never_content).toBe(true);
    expect(JSON.stringify(metrics.json())).not.toContain('zafiro');
    expect(JSON.stringify(metrics.json())).not.toContain('Conocimiento alpha');
    expect(metrics.json().data.days).toHaveLength(1);
    expect(metrics.json().data.days[0].suppressed).toBe(false);
    expect(metrics.json().data.totals_suppressed).toBe(false);

    // Audit verificado por REST.
    const audit = await app.inject({
      method: 'GET',
      url: '/api/v1/audit?verify=true&limit=200',
      headers: bearer(tokens.alphaOwner!.token),
    });
    expect(audit.statusCode).toBe(200);
    expect(audit.json().data.verification.ok).toBe(true);
    expect(JSON.stringify(audit.json())).not.toContain('zafiro');
  });

  it('MCP Streamable HTTP autenticado: perfiles por rol, tools admin, sesión ligada a identidad y 401', async () => {
    let tokens: Record<string, { token: string; id: string }> = {};
    const fixture = await buildFixture({
      setup: (repo, dir) => {
        const local = new GovernanceService({ repository: repo, localAdmin: true, dataDir: dir });
        local.createWorkspace({ slug: 'mcp-alpha', name: 'MCP Alpha', kind: 'team', ownerKey: 'owner', bootstrap: false });
        local.createWorkspace({ slug: 'mcp-beta', name: 'MCP Beta', kind: 'team', ownerKey: 'owner', bootstrap: false });
        const mk = (key: string, role: string, ref: string) => {
          const created = local.createToken({ actorKey: key, role: role as never, workspaceRef: ref });
          return { token: created.token, id: created.token_meta.id };
        };
        tokens = {
          owner: mk('owner', 'owner', 'mcp-alpha'),
          member: mk('member', 'member', 'mcp-alpha'),
          reader: mk('reader', 'reader', 'mcp-alpha'),
          metrics: mk('metrics', 'metrics', 'mcp-alpha'),
          beta: mk('owner', 'owner', 'mcp-beta'),
        };
      },
    });
    fixtures.push(fixture);
    const { app } = fixture.server;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const mcpUrl = new URL(`http://127.0.0.1:${port}/mcp`);

    const open = async (token: string): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> => {
      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      });
      const client = new Client({ name: 'memorium-api-test', version: '0.0.1' });
      await client.connect(transport);
      return { client, transport };
    };

    const owner = await open(tokens.owner!.token);
    try {
      const tools = (await owner.client.listTools()).tools.map((tool) => tool.name);
      expect(tools).toHaveLength(69);
      expect(tools).toContain('approval_list');
      expect(tools).toContain('team_metrics');
      const health = await owner.client.callTool({ name: 'memory_health', arguments: {} });
      expect((health.structuredContent as { ok: boolean }).ok).toBe(true);
      const saved = await owner.client.callTool({
        name: 'memory_save',
        arguments: { title: 'MCP team note', content: 'Contenido por MCP HTTP.', project: 'mcp-demo', scope: 'team' },
      });
      const savedData = (saved.structuredContent as { data: { observation: { status: string; id: string } } }).data;
      expect(savedData.observation.status).toBe('draft');
      const approvals = await owner.client.callTool({ name: 'approval_list', arguments: { status: 'pending' } });
      const approvalsData = approvals.structuredContent as { ok: boolean; data: { count: number; approvals: Array<{ id: string; entity_id: string }> } };
      expect(approvalsData.ok).toBe(true);
      const request = approvalsData.data.approvals.find((a) => a.entity_id === savedData.observation.id);
      expect(request).toBeDefined();
      const decide = await owner.client.callTool({
        name: 'approval_decide',
        arguments: { id: request!.id, decision: 'approve', reason: 'ok MCP' },
      });
      expect((decide.structuredContent as { ok: boolean }).ok).toBe(true);

      const sessionId = owner.transport.sessionId;
      expect(sessionId).toBeTruthy();
      const crossSession = await app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          authorization: `Bearer ${tokens.beta!.token}`,
          'mcp-session-id': sessionId as string,
          'content-type': 'application/json',
        },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      });
      expect(crossSession.statusCode).toBe(403);
      expect(crossSession.json().error.code).toBe('forbidden');
    } finally {
      await owner.client.close();
    }

    const member = await open(tokens.member!.token);
    try {
      const tools = (await member.client.listTools()).tools.map((tool) => tool.name);
      expect(tools).toHaveLength(44);
      expect(tools).not.toContain('approval_decide');
      expect(tools).toContain('memory_ledger');
      expect(tools).toContain('memory_decision_for');
      const save = await member.client.callTool({
        name: 'memory_save',
        arguments: { title: 'MCP member', content: 'contenido member', project: 'mcp-demo', scope: 'project' },
      });
      expect((save.structuredContent as { ok: boolean }).ok).toBe(true);
      const deny = await member.client.callTool({ name: 'memory_health', arguments: {} });
      // agent profile no incluye memory_health (admin-only): forbidden por perfil.
      expect(deny.isError).toBe(true);
      expect((deny.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    } finally {
      await member.client.close();
    }

    const metrics = await open(tokens.metrics!.token);
    try {
      const tools = (await metrics.client.listTools()).tools.map((tool) => tool.name);
      expect(tools).toContain('team_metrics');
      const allowed = await metrics.client.callTool({ name: 'team_metrics', arguments: { days: 1 } });
      expect((allowed.structuredContent as { ok: boolean }).ok).toBe(true);
      const denied = await metrics.client.callTool({ name: 'memory_search', arguments: { query: 'x', project: 'mcp-demo' } });
      expect(denied.isError).toBe(true);
      expect((denied.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    } finally {
      await metrics.client.close();
    }

    const reader = await open(tokens.reader!.token);
    try {
      const denied = await reader.client.callTool({
        name: 'memory_save',
        arguments: { title: 'No', content: 'x', project: 'mcp-demo', scope: 'project' },
      });
      expect(denied.isError).toBe(true);
      expect((denied.structuredContent as { error: { code: string } }).error.code).toBe('forbidden');
    } finally {
      await reader.client.close();
    }

    // Sin token y con token revocado -> 401.
    const noAuth = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(noAuth.statusCode).toBe(401);

    const revoke = await app.inject({
      method: 'POST',
      url: `/api/v1/tokens/${tokens.metrics!.id}/revoke`,
      headers: { authorization: `Bearer ${tokens.owner!.token}` },
    });
    expect(revoke.statusCode).toBe(200);
    const revoked = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        authorization: `Bearer ${tokens.metrics!.token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(revoked.statusCode).toBe(401);
    expect(revoked.json().error.code).toBe('token_revoked');
  });
});
