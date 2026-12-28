import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { backupDirectory } from '@memorium/core';
import { buildMemoriumServer } from '@memorium/api';

const cleanups: Array<() => Promise<void> | void> = [];
const NOW = () => new Date('2026-12-27T12:00:00.000Z');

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

function headerValues(headers: JsonResponse['headers'], name: string): string[] {
  const value = headers[name];
  if (Array.isArray(value)) return value.map(String);
  if (value === undefined) return [];
  return [String(value)];
}

function cookiePairs(res: JsonResponse): string[] {
  return headerValues(res.headers, 'set-cookie')
    .map((value) => value.split(';')[0] ?? '')
    .filter(Boolean);
}

function authFromCookies(res: JsonResponse): { cookie: string; csrf: string } {
  const pairs = cookiePairs(res);
  const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf='));
  return {
    cookie: pairs.join('; '),
    csrf: csrfPair ? decodeURIComponent(csrfPair.slice('memorium_csrf='.length)) : '',
  };
}

function openServer(prefix: string, options: Record<string, unknown> = {}) {
  const dataDir = tempDir(prefix);
  const built = buildMemoriumServer({
    dataDir,
    env: {},
    host: '127.0.0.1',
    autoBootstrap: false,
    dashboardLocalAuth: true,
    rateLimitPerMinute: 1_000_000,
    logRequests: false,
    now: NOW,
    ...options,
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
  return { built, dataDir, inject };
}

async function openLocalDashboard(prefix: string) {
  const opened = openServer(prefix);
  const html = await opened.inject('GET', '/dashboard');
  expect(html.status).toBe(200);
  const auth = authFromCookies(html);
  expect(auth.csrf.length).toBeGreaterThan(10);
  const authed = (
    method: string,
    url: string,
    body?: Record<string, unknown>,
  ): Promise<JsonResponse> =>
    opened.inject(method, url, {
      headers: {
        cookie: auth.cookie,
        ...(method !== 'GET' && method !== 'HEAD' ? { 'x-memorium-csrf': auth.csrf } : {}),
      },
      ...(body !== undefined ? { body } : {}),
    });
  const bearer = (token: string) => ({
    'authorization': `Bearer ${token}`,
  });
  return { ...opened, html, auth, authed, bearer };
}

describe('Dashboard integrado (API, assets y seguridad)', () => {
  it('traduce al inglés todos los textos de la interfaz conservando sus variables', async () => {
    const { inject } = await openLocalDashboard('memorium-dash-i18n-');
    const js = (await inject('GET', '/dashboard.js')).body;
    const dictionary = /^const EN = (\{.*\});$/m.exec(js)?.[1];
    expect(dictionary).toBeDefined();
    const english = JSON.parse(dictionary!) as Record<string, string>;
    const source = js.replace(dictionary!, '');
    const texts = new Set(
      [...source.matchAll(/\b(?:t|msg)\('((?:[^'\\]|\\.)*)'/g)].map((match) => match[1]!.replace(/\\(.)/g, '$1')),
    );
    expect(texts.size).toBeGreaterThan(500);
    const variables = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();
    expect([...texts].filter((text) => !english[text])).toEqual([]);
    expect([...texts].filter((text) => variables(text).join() !== variables(english[text]!).join())).toEqual([]);
  });

  it('regresión dashboard: frescura por partes de un borrador, command palette con skills y assets corregidos', async () => {
    const { inject, authed, auth } = await openLocalDashboard('memorium-dash-regress-');
    const created = await authed('POST', '/api/v1/skills', {
      name: 'Fresh draft regression skill',
      summary: 'Borrador recién creado',
      trigger: 'Cuando se pruebe la frescura del dashboard',
      steps: ['Paso uno'],
      checks: ['Comprobación uno'],
      why: 'Es un borrador de regresión',
      scope: 'project',
      project: 'demo',
    });
    expect(created.status, JSON.stringify(created.json)).toBe(200);
    const skill = created.json!.data!.skill as { id: string; status: string };
    expect(skill.status).toBe('draft');
    const detail = await inject('GET', `/api/v1/skills/${skill.id}`, { headers: { cookie: auth.cookie } });
    expect(detail.status).toBe(200);
    const blocks = (detail.json!.data!.skill as { freshness: { blocks: Array<{ block: string; days: number; freshness: number; needs_refresh: boolean }> } }).freshness.blocks;
    expect(blocks.map((block) => block.block)).toEqual(['why', 'trigger', 'steps', 'checks', 'details']);
    expect(blocks.every((block) => block.needs_refresh === false)).toBe(true);
    expect(blocks.every((block) => block.freshness > 0.99)).toBe(true);
    expect(blocks.every((block) => Number.isFinite(block.days))).toBe(true);
    const listed = await inject('GET', '/api/v1/skills?all_projects=true&include_drafts=true&limit=50', { headers: { cookie: auth.cookie } });
    expect(listed.status).toBe(200);
    const results = listed.json!.data!.results as Array<{ id: string; name: string }>;
    expect(results.some((item) => item.id === skill.id)).toBe(true);

    const saved = await authed('POST', '/api/v1/observations', {
      title: 'Revision regression observation',
      content: 'Contenido inicial.',
      type: 'decision',
      scope: 'project',
      project: 'demo',
      tags: ['review'],
    });
    expect(saved.status).toBe(200);
    const observation = saved.json!.data!.observation as { id: string; revision: number };
    const updated = await authed('PATCH', `/api/v1/observations/${observation.id}`, {
      content: 'Contenido actualizado.',
      expected_revision: observation.revision,
      reason: 'regression revision',
    });
    expect(updated.status).toBe(200);
    expect((updated.json!.data!.observation as { revision: number }).revision).toBe(2);

    const js = (await inject('GET', '/dashboard.js')).body;
    expect(js).toContain('state.paletteSkills');
    expect(js).toContain("hrefTo('skills', skill.id)");
    expect(js).toContain('fmtDays(part.days)');
    expect(js).toContain('part.needs_refresh');
    expect(js).toContain("t('Enter para buscar')");
    expect(js).toContain("'Revision' : 'Revisión'");
    const dictionary = /^const EN = (\{.*\});$/m.exec(js)?.[1];
    const english = JSON.parse(dictionary!) as Record<string, string>;
    expect(english['Historial ({n} versión)']).toBe('History ({n} version)');
    expect(english['Historial ({n} versiones)']).toBe('History ({n} versions)');
    expect(english['Sin verificar']).toBe('Not yet verified');
    expect(english['Edad']).toBe('Age');
    const css = (await inject('GET', '/dashboard.css')).body;
    expect(css).toMatch(/select \{[^}]*appearance: none/);
    expect(css).toContain('-webkit-appearance: none');
    expect(css).toContain('-moz-appearance: none');
    expect(css).toContain('.search-hint');
    expect(css).toContain('white-space: nowrap');
  });

  it('sirve /dashboard con assets propios, CSP estricta, sin tokens en HTML y sin recursos externos', async () => {
    const { built, inject, dataDir } = await openLocalDashboard('memorium-dash-assets-');
    const html = await inject('GET', '/dashboard');
    expect(html.status).toBe(200);
    expect(String(html.headers['content-type'])).toContain('text/html');
    expect(html.headers['cache-control']).toBe('no-store');
    const csp = String(html.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(html.headers['x-content-type-options']).toBe('nosniff');
    expect(html.headers['x-frame-options']).toBe('DENY');
    expect(html.headers['referrer-policy']).toBe('no-referrer');
    expect(html.headers['permissions-policy']).toContain('camera=()');
    // Cookies: sesión HttpOnly + CSRF legible; los secretos nunca se incrustan en HTML.
    const pairs = cookiePairs(html);
    const sessionPair = pairs.find((pair) => pair.startsWith('memorium_session='));
    const csrfPair = pairs.find((pair) => pair.startsWith('memorium_csrf='));
    expect(sessionPair).toBeDefined();
    expect(csrfPair).toBeDefined();
    const setCookieRaw = headerValues(html.headers, 'set-cookie');
    const sessionRaw = setCookieRaw.find((value) => value.startsWith('memorium_session=')) ?? '';
    expect(sessionRaw).toContain('HttpOnly');
    expect(sessionRaw).toContain('SameSite=Lax');
    const csrfRaw = setCookieRaw.find((value) => value.startsWith('memorium_csrf=')) ?? '';
    expect(csrfRaw).not.toContain('HttpOnly');
    expect(html.body).not.toContain(sessionPair!.slice('memorium_session='.length));
    expect(html.body).not.toContain(csrfPair!.slice('memorium_csrf='.length));
    // HTML autocontenido: sin URLs externas, sin scripts inline, sin handlers inline.
    expect(html.body).not.toMatch(/https?:\/\//);
    expect(html.body).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html.body).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html.body).not.toMatch(/\sstyle\s*=/i);
    expect(html.body).toContain('href="/dashboard.css"');
    expect(html.body).toContain('src="/dashboard.js"');
    expect(html.body).toContain('<main id="view"');
    expect(html.body).toContain('class="skip-link"');
    expect(html.body).toContain('lang="es"');
    expect(html.body).toContain('aria-label');

    const css = await inject('GET', '/dashboard.css');
    expect(css.status).toBe(200);
    expect(String(css.headers['content-type'])).toContain('text/css');
    expect(css.body).not.toMatch(/https?:\/\//);
    expect(css.body).not.toContain('@import');
    expect(css.body).not.toContain('expression(');
    expect(css.body).toContain('prefers-reduced-motion');
    expect(css.body).toContain(':focus-visible');

    const js = await inject('GET', '/dashboard.js');
    expect(js.status).toBe(200);
    expect(String(js.headers['content-type'])).toContain('application/javascript');
    expect(js.body.length).toBeGreaterThan(50_000);
    for (const forbidden of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'http://', 'https://', '<script']) {
      expect(js.body, `forbidden pattern in dashboard.js: ${forbidden}`).not.toContain(forbidden);
    }
    expect(js.body).toContain('/api/v1/dashboard/overview');
    expect(js.body).toContain('/api/v1/auth/login');
    expect(js.body).toContain('x-memorium-csrf');
    expect(js.body).toContain('localStorage');
    expect(js.body).not.toContain("localStorage.setItem('token'");

    const icon = await inject('GET', '/favicon.ico');
    expect(icon.status).toBe(200);
    expect(String(icon.headers['content-type'])).toContain('image/svg+xml');
    expect(icon.body).toMatch(/^<svg /);
    expect(icon.body).not.toContain('<script');

    const alias = await inject('GET', '/dashboard/');
    expect(alias.status).toBe(200);
    expect(alias.body).toContain('dashboard.js');

    // Reutiliza la sesión existente: no vuelve a emitir cookies.
    const again = await inject('GET', '/dashboard', {
      headers: { cookie: cookiePairs(html).join('; ') },
    });
    expect(again.status).toBe(200);
    expect(headerValues(again.headers, 'set-cookie')).toEqual([]);

    // Anti DNS-rebinding: Host no-loopback y prefijos 127.* rechazados en dashboard local.
    for (const host of ['evil.example:8788', '127.evil.example:8788', '127.0.0.1.evil.example:8788']) {
      const evilHost = await inject('GET', '/dashboard', { headers: { host } });
      expect(evilHost.status, host).toBe(403);
      expect(evilHost.json?.error?.code).toBe('forbidden');
      expect(cookiePairs(evilHost)).toEqual([]);
    }
    const evilHostApi = await inject('GET', '/api/v1/dashboard/overview', { headers: { host: 'evil.example:8788' } });
    expect(evilHostApi.status).toBe(403);
    const crossSite = await inject('GET', '/dashboard', { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(crossSite.status).toBe(200);
    expect(cookiePairs(crossSite)).toEqual([]);
    // Host localhost/IP loopback sí se acepta.
    const localHost = await inject('GET', '/api/v1/me', {
      headers: { host: 'localhost:8788', cookie: cookiePairs(html).join('; ') },
    });
    expect(localHost.status).toBe(200);
    expect(localHost.json?.ok).toBe(true);

    // backupDirectory sólo se importa para validar que el data dir del test es el usado.
    expect(built.config.dataDir).toBe(path.resolve(dataDir));

    // --project añade una única cookie no secreta sin duplicar las cookies de sesión/CSRF.
    const withProject = openServer('memorium-dash-project-', { dashboardProject: 'demo' });
    const projectPage = await withProject.inject('GET', '/dashboard');
    const projectCookies = headerValues(projectPage.headers, 'set-cookie');
    expect(projectCookies).toHaveLength(3);
    expect(projectCookies.filter((value) => value.startsWith('memorium_session='))).toHaveLength(1);
    expect(projectCookies.filter((value) => value.startsWith('memorium_csrf='))).toHaveLength(1);
    expect(projectCookies.some((value) => value.startsWith('memorium_project=demo'))).toBe(true);
  });

  it('con trustProxy, una petición reenviada desde IP remota no recibe sesión local', async () => {
    const { inject } = openServer('memorium-dash-proxy-', { trustProxy: true });
    const proxied = await inject('GET', '/dashboard', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    expect(proxied.status).toBe(200);
    expect(cookiePairs(proxied)).toEqual([]);
    const spoofedLoopback = await inject('GET', '/dashboard', { headers: { 'x-forwarded-for': '127.0.0.1' } });
    expect(spoofedLoopback.status).toBe(200);
    expect(cookiePairs(spoofedLoopback)).toEqual([]);
    const forwardedHost = await inject('GET', '/dashboard', { headers: { 'x-forwarded-host': '127.0.0.1:8788' } });
    expect(forwardedHost.status).toBe(200);
    expect(cookiePairs(forwardedHost)).toEqual([]);
    const me = await inject('GET', '/api/v1/me', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    expect(me.status).toBe(401);
    const direct = await inject('GET', '/dashboard');
    expect(cookiePairs(direct).some((pair) => pair.startsWith('memorium_session='))).toBe(true);
  });

  it('loopback: overview/browse reales, frescura, proyecto, tokens RBAC y scope de proyecto', async () => {
    const { built, inject, auth, authed, bearer } = await openLocalDashboard('memorium-dash-local-');
    const me = await inject('GET', '/api/v1/me', { headers: { cookie: auth.cookie } });
    expect(me.status).toBe(200);
    expect(me.json?.data?.role).toBe('owner');
    expect((me.json?.data?.workspace as { slug: string }).slug).toBe('personal');
    expect(me.json?.data?.auth_kind).toBe('session');
    const workspaceId = (me.json?.data?.workspace as { id: string }).id;

    const initialOverview = await inject('GET', '/api/v1/dashboard/overview?days=30&all_projects=true', {
      headers: { cookie: auth.cookie },
    });
    expect(initialOverview.status).toBe(200);
    expect(String(initialOverview.headers['cache-control'])).toContain('no-store');
    const ov0 = initialOverview.json!.data as Record<string, unknown>;
    expect(ov0.local_device_mode).toBe(true);
    expect((ov0.workspace as { slug: string }).slug).toBe('personal');
    expect((ov0.queues as { prompts_policy: { allowed: boolean } }).prompts_policy.allowed).toBe(true);

    // CSRF obligatorio en mutaciones con cookie.
    const noCsrf = await inject('POST', '/api/v1/observations', {
      headers: { cookie: auth.cookie },
      body: { title: 'Sin CSRF', content: 'no debe guardarse', project: 'alpha' },
    });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.json?.error?.code).toBe('forbidden');

    const saveA = await authed('POST', '/api/v1/observations', {
      title: 'Alpha architecture decision',
      content: 'Usamos SQLite como fuente de verdad local.',
      type: 'decision',
      scope: 'project',
      project: 'alpha',
      tags: ['arch', 'sqlite'],
    });
    expect(saveA.status).toBe(200);
    const obsA = saveA.json!.data!.observation as Record<string, unknown>;
    expect(obsA.status).toBe('approved');
    expect(obsA.revision).toBe(1);

    const savePrivate = await authed('POST', '/api/v1/observations', {
      title: 'Nota privada de alpha',
      content: 'Detalle privado que en modo local sí es visible.',
      type: 'preference',
      scope: 'private',
      project: 'alpha',
      tags: ['priv'],
    });
    expect(savePrivate.status).toBe(200);
    const saveBeta = await authed('POST', '/api/v1/observations', {
      title: 'Beta discovery',
      content: 'Descubrimiento en otro proyecto.',
      type: 'discovery',
      scope: 'project',
      project: 'beta',
      tags: ['arch'],
    });
    expect(saveBeta.status).toBe(200);

    // Pin + update con lock optimista + historial.
    const pinned = await authed('POST', `/api/v1/observations/${String(obsA.id)}/pin`, { pinned: true });
    expect(pinned.status).toBe(200);
    const pinnedRev = (pinned.json!.data!.observation as { revision: number }).revision;
    expect(pinnedRev).toBe(2);
    const updated = await authed('PATCH', `/api/v1/observations/${String(obsA.id)}`, {
      content: 'Usamos SQLite como fuente de verdad local. Actualizado desde el dashboard.',
      expected_revision: pinnedRev,
      reason: 'ampliar detalle',
    });
    expect(updated.status).toBe(200);
    expect((updated.json!.data!.observation as { revision: number }).revision).toBe(3);
    const conflict = await authed('PATCH', `/api/v1/observations/${String(obsA.id)}`, {
      content: 'versión obsoleta',
      expected_revision: pinnedRev,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.json?.error?.code).toBe('revision_conflict');
    const detail = await inject('GET', `/api/v1/observations/${String(obsA.id)}?history=true`, {
      headers: { cookie: auth.cookie },
    });
    expect(detail.status).toBe(200);
    const history = detail.json!.data!.history as { versions: unknown[]; total: number };
    expect(history.versions.length).toBeGreaterThanOrEqual(1);
    expect((detail.json!.data!.relations as unknown[]).length).toBe(0);

    // Overview: métricas reales, filtros y proyecto inexistente.
    const overview = await inject('GET', '/api/v1/dashboard/overview?days=30&all_projects=true', {
      headers: { cookie: auth.cookie },
    });
    expect(overview.status).toBe(200);
    const ov = overview.json!.data as {
      totals: { observations: number; approved: number; pinned: number; projects: number };
      observations: { by_type: Array<{ type: string; count: number }>; by_scope: Array<{ scope: string; count: number }> };
      top_tags: Array<{ tag: string; count: number }>;
      projects: Array<{ project: string; total: number }>;
      activity: { series: Array<{ total: number }>; windows: { last_24h: { total: number } } };
      recent_events: Array<{ event_type: string }>;
      queues: { approvals_pending: number | null };
      backup: { exists: boolean };
    };
    expect(ov.totals.observations).toBe(3);
    expect(ov.totals.approved).toBe(3);
    expect(ov.totals.pinned).toBe(1);
    expect(ov.totals.projects).toBe(2);
    expect(ov.observations.by_scope.find((row) => row.scope === 'private')?.count).toBe(1);
    expect(ov.observations.by_type.find((row) => row.type === 'decision')?.count).toBe(1);
    expect(ov.top_tags.find((row) => row.tag === 'arch')?.count).toBe(2);
    expect(ov.projects.find((row) => row.project === 'alpha')?.total).toBe(2);
    expect(ov.queues.approvals_pending).toBe(0);
    expect(ov.backup.exists).toBe(false);
    expect(ov.recent_events.some((event) => event.event_type === 'save')).toBe(true);
    expect(ov.activity.windows.last_24h.total).toBeGreaterThan(0);
    expect(ov.activity.series.reduce((sum, point) => sum + point.total, 0)).toBeGreaterThan(0);

    const alphaOverview = await inject('GET', '/api/v1/dashboard/overview?project=alpha&days=30', {
      headers: { cookie: auth.cookie },
    });
    expect(alphaOverview.status).toBe(200);
    expect((alphaOverview.json!.data!.totals as { observations: number }).observations).toBe(2);
    expect((alphaOverview.json!.data!.project as { filter: string }).filter).toBe('alpha');
    const missingOverview = await inject('GET', '/api/v1/dashboard/overview?project=does-not-exist&days=30', {
      headers: { cookie: auth.cookie },
    });
    expect(missingOverview.status).toBe(200);
    const missingData = missingOverview.json!.data as {
      project: { filter: string | null; label: string; missing: boolean; all_projects: boolean };
      totals: { observations: number; sessions: number; finalized_sessions: number; skills: number };
      projects: unknown[];
      activity: { series: Array<{ total: number }> };
    };
    expect(missingData.project).toEqual({
      filter: 'does-not-exist',
      label: 'does-not-exist',
      missing: true,
      all_projects: false,
    });
    expect(missingData.totals.observations).toBe(0);
    expect(missingData.totals.sessions).toBe(0);
    expect(missingData.totals.finalized_sessions).toBe(0);
    expect(missingData.totals.skills).toBe(0);
    expect(missingData.projects).toEqual([]);
    expect(missingData.activity.series.every((point) => point.total === 0)).toBe(true);

    // Browse con filtros, orden, paginación y ámbito.
    const browseAlpha = await inject('GET', '/api/v1/dashboard/observations?project=alpha&tag=arch&sort=title_asc', {
      headers: { cookie: auth.cookie },
    });
    expect(browseAlpha.status).toBe(200);
    expect(browseAlpha.json!.data!.total).toBe(1);
    expect((browseAlpha.json!.data!.observations as Array<{ title: string }>)[0]?.title).toBe('Alpha architecture decision');
    const browsePrivate = await inject('GET', '/api/v1/dashboard/observations?all_projects=true&scopes=private', {
      headers: { cookie: auth.cookie },
    });
    expect(browsePrivate.status).toBe(200);
    expect(browsePrivate.json!.data!.total).toBe(1);
    expect((browsePrivate.json!.data!.observations as Array<{ scope: string }>)[0]?.scope).toBe('private');
    const browsePaged = await inject('GET', '/api/v1/dashboard/observations?all_projects=true&sort=created_desc&limit=1&offset=1', {
      headers: { cookie: auth.cookie },
    });
    expect(browsePaged.status).toBe(200);
    expect(browsePaged.json!.data!.count).toBe(1);
    expect(browsePaged.json!.data!.total).toBe(3);
    const browseDraft = await inject('GET', '/api/v1/dashboard/observations?all_projects=true&statuses=draft', {
      headers: { cookie: auth.cookie },
    });
    expect(browseDraft.json!.data!.total).toBe(0);
    const browseFresh = await inject('GET', '/api/v1/dashboard/observations?all_projects=true&freshness=fresh', {
      headers: { cookie: auth.cookie },
    });
    expect(browseFresh.json!.data!.total).toBe(3);
    const browseInvalid = await inject('GET', '/api/v1/dashboard/observations?limit=9999', {
      headers: { cookie: auth.cookie },
    });
    expect(browseInvalid.status).toBe(400);
    expect(browseInvalid.json?.error?.code).toBe('invalid_argument');
    const browseMissing = await inject('GET', '/api/v1/dashboard/observations?project=does-not-exist', {
      headers: { cookie: auth.cookie },
    });
    expect(browseMissing.status).toBe(200);
    expect(browseMissing.json!.data!.total).toBe(0);

    // Prompts en modo local: permitidos, listado y borrado auditado (solo owner).
    built.repo.insertPrompt({
      id: 'prm_01MAVTC23J79X78V33QDFHYJ19',
      workspace_id: workspaceId,
      project_id: null,
      session_id: null,
      content: 'prompt local de prueba',
      content_hash: 'hash-de-prueba',
      inbox_key: null,
      created_at: '2026-12-27T11:00:00.000Z',
      deleted_at: null,
    });
    const prompts = await inject('GET', '/api/v1/dashboard/prompts?all_projects=true', {
      headers: { cookie: auth.cookie },
    });
    expect(prompts.status).toBe(200);
    expect(prompts.json!.data!.allowed).toBe(true);
    expect(prompts.json!.data!.count).toBe(1);
    expect((prompts.json!.data!.prompts as Array<{ content: string }>)[0]?.content).toBe('prompt local de prueba');
    const delNoCsrf = await inject('DELETE', '/api/v1/dashboard/prompts/prm_01MAVTC23J79X78V33QDFHYJ19', {
      headers: { cookie: auth.cookie },
    });
    expect(delNoCsrf.status).toBe(403);
    const delPrompt = await authed('DELETE', '/api/v1/dashboard/prompts/prm_01MAVTC23J79X78V33QDFHYJ19');
    expect(delPrompt.status).toBe(200);
    expect(delPrompt.json!.data!.deleted).toBe(true);
    const promptsAfter = await inject('GET', '/api/v1/dashboard/prompts?all_projects=true', {
      headers: { cookie: auth.cookie },
    });
    expect(promptsAfter.json!.data!.count).toBe(0);
    const auditPrompt = await inject('GET', '/api/v1/audit?limit=50&verify=true', {
      headers: { cookie: auth.cookie },
    });
    expect(auditPrompt.status).toBe(200);
    expect((auditPrompt.json!.data!.entries as Array<{ action: string }>).some((entry) => entry.action === 'prompt.delete')).toBe(true);

    // Tokens con RBAC real.
    const createToken = async (body: Record<string, unknown>) => {
      const res = await authed('POST', '/api/v1/tokens', body);
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      return String(res.json!.data!.token);
    };
    const readerToken = await createToken({ actor_key: 'reader-1', role: 'reader', label: 'reader' });
    const memberToken = await createToken({ actor_key: 'member-1', role: 'member', label: 'member' });
    const metricsToken = await createToken({ actor_key: 'metrics-1', role: 'metrics', label: 'metrics' });
    const approverToken = await createToken({ actor_key: 'approver-1', role: 'approver', label: 'approver' });
    const scopedToken = await createToken({
      actor_key: 'scoped-1',
      role: 'member',
      label: 'scoped',
      scopes: { projects: ['alpha'] },
    });

    const readerOverview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true', { headers: bearer(readerToken) });
    expect(readerOverview.status).toBe(200);
    expect(readerOverview.json!.data!.role).toBe('reader');
    expect(readerOverview.json!.data!.queues && (readerOverview.json!.data!.queues as { approvals_pending: number | null }).approvals_pending).toBeNull();
    const readerBrowse = await inject('GET', '/api/v1/dashboard/observations?all_projects=true', { headers: bearer(readerToken) });
    expect(readerBrowse.status).toBe(200);
    const readerWrite = await inject('POST', '/api/v1/observations', {
      headers: bearer(readerToken),
      body: { title: 'No autorizado', content: 'x', project: 'alpha' },
    });
    expect(readerWrite.status).toBe(403);
    const readerDelete = await inject('DELETE', `/api/v1/observations/${String(obsA.id)}`, { headers: bearer(readerToken) });
    expect(readerDelete.status).toBe(403);
    for (const [method, url] of [
      ['GET', '/api/v1/dashboard/prompts?all_projects=true'],
      ['POST', '/api/v1/dashboard/backup'],
      ['GET', '/api/v1/ledger'],
      ['GET', '/api/v1/audit'],
      ['GET', '/api/v1/approvals'],
      ['GET', '/api/v1/privacy/reviews'],
    ] as const) {
      const res = await inject(method, url, {
        headers: bearer(readerToken),
        ...(method === 'POST' ? { body: { passphrase: 'long-enough-passphrase' } } : {}),
      });
      expect(res.status, `${method} ${url} reader`).toBe(403);
    }

    const memberOverview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true', { headers: bearer(memberToken) });
    expect(memberOverview.status).toBe(200);
    expect((memberOverview.json!.data!.queues as { approvals_pending: number | null }).approvals_pending).toBeNull();
    const memberWrite = await inject('POST', '/api/v1/observations', {
      headers: bearer(memberToken),
      body: { title: 'Member save', content: 'Contenido de member.', project: 'alpha' },
    });
    expect(memberWrite.status).toBe(200);
    const memberDelete = await inject('DELETE', `/api/v1/observations/${String(obsA.id)}`, { headers: bearer(memberToken) });
    expect(memberDelete.status).toBe(403);
    const memberPrompts = await inject('GET', '/api/v1/dashboard/prompts?all_projects=true', { headers: bearer(memberToken) });
    expect(memberPrompts.status).toBe(403);
    const memberBackup = await inject('POST', '/api/v1/dashboard/backup', {
      headers: bearer(memberToken),
      body: { passphrase: 'long-enough-passphrase' },
    });
    expect(memberBackup.status).toBe(403);

    const metricsOverview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true', { headers: bearer(metricsToken) });
    expect(metricsOverview.status).toBe(200);
    const metricsWrite = await inject('POST', '/api/v1/observations', {
      headers: bearer(metricsToken),
      body: { title: 'Métricas no escribe', content: 'x', project: 'alpha' },
    });
    expect(metricsWrite.status).toBe(403);
    const metricsPrompts = await inject('GET', '/api/v1/dashboard/prompts?all_projects=true', { headers: bearer(metricsToken) });
    expect(metricsPrompts.status).toBe(403);

    const approverOverview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true', { headers: bearer(approverToken) });
    expect(approverOverview.status).toBe(200);
    expect(typeof (approverOverview.json!.data!.queues as { approvals_pending: number | null }).approvals_pending).toBe('number');
    const approverPrompts = await inject('GET', '/api/v1/dashboard/prompts?all_projects=true', { headers: bearer(approverToken) });
    expect(approverPrompts.status).toBe(200);
    const approverBackup = await inject('POST', '/api/v1/dashboard/backup', {
      headers: bearer(approverToken),
      body: { passphrase: 'long-enough-passphrase' },
    });
    expect(approverBackup.status).toBe(403);

    // Token con allowlist de proyectos: agregados limitados a alpha; beta prohibido.
    const scopedOverview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true', { headers: bearer(scopedToken) });
    expect(scopedOverview.status).toBe(200);
    expect((scopedOverview.json!.data!.totals as { observations: number }).observations).toBe(3);
    expect((scopedOverview.json!.data!.projects as Array<{ project: string }>).map((p) => p.project)).toEqual(['alpha']);
    const scopedProjects = await inject('GET', '/api/v1/projects', { headers: bearer(scopedToken) });
    expect(scopedProjects.status).toBe(200);
    const scopedProjectRows = scopedProjects.json!.data!.projects as Array<{ canonical_name: string }>;
    expect(scopedProjectRows.map((project) => project.canonical_name)).toEqual(['alpha']);
    const scopedBrowse = await inject('GET', '/api/v1/dashboard/observations?all_projects=true', { headers: bearer(scopedToken) });
    expect(scopedBrowse.status).toBe(200);
    expect(scopedBrowse.json!.data!.total).toBe(3);
    expect((scopedBrowse.json!.data!.observations as Array<{ project: string }>).every((row) => row.project === 'alpha')).toBe(true);
    const scopedBeta = await inject('GET', '/api/v1/dashboard/overview?project=beta', { headers: bearer(scopedToken) });
    expect(scopedBeta.status).toBe(403);
    const scopedBetaBrowse = await inject('GET', '/api/v1/dashboard/observations?project=beta', {
      headers: bearer(scopedToken),
    });
    expect(scopedBetaBrowse.status).toBe(403);

    const badBearer = await inject('GET', '/api/v1/dashboard/overview', {
      headers: { authorization: 'Bearer mrm_invalid_secret' },
    });
    expect(badBearer.status).toBe(401);

    // PATCH clear_topic_key (usado por el modal de edición al vaciar el topic key).
    const withTopic = await authed('POST', '/api/v1/observations', {
      title: 'Observación con topic',
      content: 'Contenido para limpiar topic.',
      type: 'pattern',
      scope: 'project',
      project: 'gamma',
      topic_key: 'edicion/topic',
    });
    expect(withTopic.status).toBe(200);
    const topicObs = withTopic.json!.data!.observation as { id: string; topic_key: string | null; revision: number };
    expect(topicObs.topic_key).toBe('edicion/topic');
    const conflictTopic = await authed('PATCH', `/api/v1/observations/${topicObs.id}`, {
      clear_topic_key: true,
      topic_key: 'otro/topic',
      expected_revision: topicObs.revision,
    });
    expect(conflictTopic.status).toBe(400);
    expect(conflictTopic.json?.error?.code).toBe('invalid_argument');
    const clearedTopic = await authed('PATCH', `/api/v1/observations/${topicObs.id}`, {
      clear_topic_key: true,
      expected_revision: topicObs.revision,
    });
    expect(clearedTopic.status).toBe(200);
    expect((clearedTopic.json!.data!.observation as { topic_key: string | null }).topic_key).toBeNull();
    // Duplicate query keys must not become a 500 in the new dashboard routes.
    const duplicateQuery = await inject('GET', '/api/v1/dashboard/observations?all_projects=true&scopes=project&scopes=team&statuses=draft&statuses=approved', {
      headers: { cookie: auth.cookie },
    });
    expect(duplicateQuery.status).toBe(200);
    expect(duplicateQuery.json?.ok).toBe(true);
  });

  it('sesiones: listado, detalle con resumen/eventos, overview y XSS contenido', async () => {
    const { inject, auth, authed } = await openLocalDashboard('memorium-dash-sessions-');
    const save = await authed('POST', '/api/v1/observations', {
      title: 'Proyecto sesión',
      content: 'Base para probar timeline.',
      type: 'decision',
      scope: 'project',
      project: 'gamma',
    });
    expect(save.status).toBe(200);
    const start = await authed('POST', '/api/v1/sessions/start', {
      project: 'gamma',
      host: 'test-host',
      agent: 'agent-test',
    });
    expect(start.status).toBe(200);
    const sessionId = String((start.json!.data!.session as { id: string }).id);
    const summary = await authed('POST', '/api/v1/sessions/summary', {
      session_id: sessionId,
      title: 'Resumen de sesión gamma',
      summary: 'Se probó el timeline del dashboard.',
      goal: 'Validar sesiones',
      discoveries: ['El resumen enlaza observación'],
      accomplished: ['Sesión finalizada'],
    });
    expect(summary.status).toBe(200);
    const summaryObsId = String((summary.json!.data!.observation as { id: string }).id);
    const finalized = await authed('POST', '/api/v1/sessions/finalize', {
      session_id: sessionId,
      title: 'Sesión gamma finalizada',
      summary: 'Cierre atómico.',
      accomplished: ['Timeline validado'],
      next_steps: ['Seguir'],
    });
    expect(finalized.status, JSON.stringify(finalized.json)).toBe(200);
    expect(finalized.json!.data!.outcome).toBe('finalized');
    // Cerrar una sesión ya finalizada sin body de razón funciona y no cambia el journal.
    const endAgain = await authed('POST', '/api/v1/sessions/end', { session_id: sessionId });
    expect([200, 409]).toContain(endAgain.status);

    const list = await inject('GET', '/api/v1/dashboard/sessions?project=gamma&limit=50', {
      headers: { cookie: auth.cookie },
    });
    expect(list.status).toBe(200);
    const sessions = list.json!.data!.sessions as Array<{ id: string; status: string; finalized: boolean; summary_title: string | null }>;
    expect(sessions.length).toBe(1);
    expect(sessions[0]!.id).toBe(sessionId);
    expect(sessions[0]!.status).toBe('ended');
    expect(sessions[0]!.finalized).toBe(true);
    expect(sessions[0]!.summary_title).toBe('Sesión gamma finalizada');
    expect(list.json!.data!.active).toBe(0);
    expect(list.json!.data!.ended).toBe(1);
    expect(list.json!.data!.finalized).toBe(1);

    const detail = await inject('GET', `/api/v1/dashboard/sessions/${sessionId}?limit=100`, {
      headers: { cookie: auth.cookie },
    });
    expect(detail.status).toBe(200);
    const sd = detail.json!.data as {
      session: { id: string; status: string };
      finalized: boolean;
      finalization: { summary_observation_id: string; summary_hash: string } | null;
      summary: { id: string; title: string; content: string } | null;
      observations: unknown[];
      events: Array<{ event_type: string }>;
    };
    expect(sd.session.id).toBe(sessionId);
    expect(sd.finalized).toBe(true);
    expect(sd.finalization?.summary_observation_id).toBe(summaryObsId);
    expect(sd.finalization?.summary_hash.length).toBeGreaterThan(0);
    expect(sd.summary?.content).toContain('Cierre atómico');
    expect(sd.events.some((event) => event.event_type === 'session_finalize')).toBe(true);

    const invalidSession = await inject('GET', '/api/v1/dashboard/sessions/ses_invalid', {
      headers: { cookie: auth.cookie },
    });
    expect(invalidSession.status).toBe(400);
    expect(invalidSession.json?.error?.code).toBe('invalid_argument');
    const missingSession = await inject('GET', '/api/v1/dashboard/sessions/ses_01MAVTC23J79X78V33QDFHYJ19', {
      headers: { cookie: auth.cookie },
    });
    expect(missingSession.status).toBe(404);
    expect(missingSession.json?.error?.code).toBe('not_found');

    const overview = await inject('GET', '/api/v1/dashboard/overview?project=gamma&days=30', {
      headers: { cookie: auth.cookie },
    });
    expect(overview.status).toBe(200);
    const ov = overview.json!.data as {
      totals: { sessions: number; finalized_sessions: number };
      activity: { series: Array<{ sessions: number }> };
    };
    expect(ov.totals.sessions).toBe(1);
    expect(ov.totals.finalized_sessions).toBe(1);
    expect(ov.activity.series.some((point) => point.sessions > 0)).toBe(true);

    // XSS almacenado: el dashboard sirve HTML/JS estáticos sin reflejar contenido y el JS usa textContent.
    const xssTitle = '<img src=x onerror=alert(1)>';
    const xssContent = '<script>alert(1)</script> contenido';
    const xss = await authed('POST', '/api/v1/observations', {
      title: xssTitle,
      content: xssContent,
      type: 'discovery',
      scope: 'project',
      project: 'gamma',
    });
    expect(xss.status).toBe(200);
    const xssId = String((xss.json!.data!.observation as { id: string }).id);
    const xssDetail = await inject('GET', `/api/v1/observations/${xssId}`, { headers: { cookie: auth.cookie } });
    expect(xssDetail.status).toBe(200);
    expect(String(xssDetail.headers['content-type'])).toContain('application/json');
    expect((xssDetail.json!.data!.observation as { title: string }).title).toBe(xssTitle);
    const page = await inject('GET', '/dashboard', { headers: { cookie: auth.cookie } });
    expect(page.body).not.toContain(xssTitle);
    expect(page.body).not.toContain('<script>alert(1)</script>');
    const js = await inject('GET', '/dashboard.js');
    expect(js.body).toContain('textContent');
    expect(js.body).not.toContain(xssTitle);
  });

  it('scopes y allowlist de proyectos se aplican en overview, sesiones, projects y operaciones por ID', async () => {
    const { built, inject, auth, authed } = await openLocalDashboard('memorium-dash-scoped-');
    const me = await inject('GET', '/api/v1/me', { headers: { cookie: auth.cookie } });
    const workspaceId = String((me.json!.data!.workspace as { id: string }).id);
    const save = async (project: string, title: string, scope: 'project' | 'team') => {
      const res = await authed('POST', '/api/v1/observations', {
        title,
        content: `Contenido de ${title}`,
        type: 'pattern',
        scope,
        project,
      });
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      return String((res.json!.data!.observation as { id: string }).id);
    };
    const alphaVisibleId = await save('alpha', 'Alpha visible', 'project');
    const alphaTeamId = await save('alpha', 'Alpha team', 'team');
    await save('beta', 'Beta visible', 'project');
    const startAndFinalize = async (project: string, title: string) => {
      const start = await authed('POST', '/api/v1/sessions/start', { project, host: 'scope-test', agent: 'scope-agent' });
      expect(start.status, JSON.stringify(start.json)).toBe(200);
      const sessionId = String((start.json!.data!.session as { id: string }).id);
      const summary = await authed('POST', '/api/v1/sessions/summary', {
        session_id: sessionId,
        title: `Resumen ${title}`,
        summary: `Resumen de ${title}`,
        goal: 'Probar scopes',
      });
      expect(summary.status, JSON.stringify(summary.json)).toBe(200);
      const finalized = await authed('POST', '/api/v1/sessions/finalize', {
        session_id: sessionId,
        title: `Cierre ${title}`,
        summary: `Cierre de ${title}`,
        accomplished: ['Probado'],
      });
      expect(finalized.status, JSON.stringify(finalized.json)).toBe(200);
      return sessionId;
    };
    const alphaSessionId = await startAndFinalize('alpha', 'alpha');
    await startAndFinalize('beta', 'beta');
    const projects = built.repo.listProjects(workspaceId);
    const alphaProjectId = projects.find((project) => project.canonical_name === 'alpha')!.id;
    const betaProjectId = projects.find((project) => project.canonical_name === 'beta')!.id;
    built.repo.insertPrompt({
      id: 'prm_01MAVTC23J79X78V33QDFHYJ20',
      workspace_id: workspaceId,
      project_id: alphaProjectId,
      session_id: null,
      content: 'alpha redacted prompt',
      content_hash: 'hash-alpha',
      inbox_key: null,
      created_at: '2026-12-27T11:00:00.000Z',
      deleted_at: null,
    });
    built.repo.insertPrompt({
      id: 'prm_01MAVTC23J79X78V33QDFHYJ21',
      workspace_id: workspaceId,
      project_id: betaProjectId,
      session_id: null,
      content: 'beta redacted prompt',
      content_hash: 'hash-beta',
      inbox_key: null,
      created_at: '2026-12-27T11:01:00.000Z',
      deleted_at: null,
    });
    const tokenRes = await authed('POST', '/api/v1/tokens', {
      actor_key: 'scoped-owner',
      role: 'owner',
      label: 'scoped owner',
      scopes: { projects: ['alpha'], scopes: ['project'] },
    });
    expect(tokenRes.status, JSON.stringify(tokenRes.json)).toBe(200);
    const token = String(tokenRes.json!.data!.token);
    const headers = { authorization: `Bearer ${token}` };
    const overview = await inject('GET', '/api/v1/dashboard/overview?all_projects=true&days=30', { headers });
    expect(overview.status).toBe(200);
    const ov = overview.json!.data as {
      totals: { observations: number; sessions: number; finalized_sessions: number };
      projects: Array<{ project: string }>;
      queues: { prompts: number | null };
      activity: { windows: { last_24h: { total: number } } };
      project: { all_projects: boolean };
    };
    // Alpha visible (project) + the finalized session summary (also project scope).
    expect(ov.totals.observations).toBe(2);
    expect(ov.projects.map((project) => project.project)).toEqual(['alpha']);
    expect(ov.totals.sessions).toBe(1);
    expect(ov.totals.finalized_sessions).toBe(1);
    expect(ov.queues.prompts).toBe(1);
    expect(ov.project.all_projects).toBe(true);
    const scopedProjects = await inject('GET', '/api/v1/projects', { headers });
    expect(scopedProjects.status).toBe(200);
    expect(
      (scopedProjects.json!.data!.projects as Array<{ canonical_name: string }>).map((p) => p.canonical_name),
    ).toEqual(['alpha']);
    const missing = await inject('GET', '/api/v1/dashboard/overview?project=does-not-exist', {
      headers: { cookie: auth.cookie },
    });
    expect(missing.status).toBe(200);
    const md = missing.json!.data as {
      project: { filter: string | null; all_projects: boolean };
      totals: { sessions: number; finalized_sessions: number; skills: number; observations: number };
      projects: unknown[];
    };
    expect(md.project.filter).toBe('does-not-exist');
    expect(md.project.all_projects).toBe(false);
    expect(md.totals.observations).toBe(0);
    expect(md.totals.sessions).toBe(0);
    expect(md.totals.finalized_sessions).toBe(0);
    expect(md.projects).toEqual([]);

    // Scope del token: operaciones por ID sobre una observación team quedan prohibidas.
    for (const [method, url, body] of [
      ['GET', `/api/v1/observations/${alphaTeamId}`],
      ['PATCH', `/api/v1/observations/${alphaTeamId}`, { title: 'No permitido' }],
      ['POST', `/api/v1/observations/${alphaTeamId}/pin`, { pinned: true }],
      ['DELETE', `/api/v1/observations/${alphaTeamId}`],
    ] as const) {
      const res = await inject(method, url, { headers, ...(body ? { body } : {}) });
      expect(res.status, `${method} ${url}`).toBe(403);
      expect(res.json?.error?.code, `${method} ${url}`).toBe('scope_forbidden');
    }
    const allowedPin = await inject('POST', `/api/v1/observations/${alphaVisibleId}/pin`, {
      headers,
      body: { pinned: true },
    });
    expect(allowedPin.status).toBe(200);

    // Sesiones: summary_title y finalization.summary no deben filtrar scopes no visibles.
    const readerTokenRes = await authed('POST', '/api/v1/tokens', {
      actor_key: 'team-scope-reader',
      role: 'reader',
      label: 'team scope reader',
      scopes: { projects: ['alpha'], scopes: ['team'] },
    });
    expect(readerTokenRes.status, JSON.stringify(readerTokenRes.json)).toBe(200);
    const teamReaderHeaders = { authorization: `Bearer ${String(readerTokenRes.json!.data!.token)}` };
    const sessions = await inject('GET', '/api/v1/dashboard/sessions?project=alpha', {
      headers: teamReaderHeaders,
    });
    expect(sessions.status, JSON.stringify(sessions.json)).toBe(200);
    const sessionRows = sessions.json!.data!.sessions as Array<{ id: string; summary_title: string | null }>;
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0]!.id).toBe(alphaSessionId);
    expect(sessionRows[0]!.summary_title).toBeNull();
    const detail = await inject('GET', `/api/v1/dashboard/sessions/${alphaSessionId}`, {
      headers: teamReaderHeaders,
    });
    expect(detail.status, JSON.stringify(detail.json)).toBe(200);
    const detailData = detail.json!.data as {
      summary: unknown | null;
      finalization: { summary: Record<string, unknown> } | null;
    };
    expect(detailData.summary).toBeNull();
    expect(detailData.finalization?.summary).toEqual({});
  });

  it('no-auth/servidor: sin bypass local, bootstrap real, privacidad estricta, prompts bloqueados y backup owner', async () => {
    const { built, dataDir, inject } = openServer('memorium-dash-server-', {
      dashboardLocalAuth: false,
      autoBootstrap: true,
    });
    expect(built.bootstrapTokenFile).toBeTruthy();
    expect(fs.existsSync(built.bootstrapTokenFile!)).toBe(true);
    const bootToken = fs.readFileSync(built.bootstrapTokenFile!, 'utf8').trim();

    const page = await inject('GET', '/dashboard');
    expect(page.status).toBe(200);
    expect(cookiePairs(page)).toEqual([]);
    const unauth = await inject('GET', '/api/v1/dashboard/overview');
    expect(unauth.status).toBe(401);
    expect(unauth.json?.error?.code).toBe('unauthorized');

    const boot = await inject('POST', '/api/v1/auth/bootstrap', { body: { token: bootToken } });
    expect(boot.status).toBe(200);
    const auth = authFromCookies(boot);
    const authed = (method: string, url: string, body?: Record<string, unknown>) =>
      inject(method, url, {
        headers: {
          cookie: auth.cookie,
          ...(method !== 'GET' && method !== 'HEAD' ? { 'x-memorium-csrf': auth.csrf } : {}),
        },
        ...(body !== undefined ? { body } : {}),
      });
    const me = await authed('GET', '/api/v1/me');
    expect(me.status).toBe(200);
    expect(me.json?.data?.role).toBe('owner');
    expect((me.json?.data?.workspace as { slug: string }).slug).toBe('default');

    const overview = await authed('GET', '/api/v1/dashboard/overview?all_projects=true');
    expect(overview.status).toBe(200);
    const ov = overview.json!.data as {
      local_device_mode: boolean;
      queues: { prompts_policy: { allowed: boolean }; approvals_pending: number | null; prompts: number | null };
    };
    expect(ov.local_device_mode).toBe(false);
    expect(ov.queues.prompts_policy.allowed).toBe(false);
    expect(ov.queues.prompts).toBeNull();
    expect(ov.queues.approvals_pending).toBe(0);

    const prompts = await authed('GET', '/api/v1/dashboard/prompts?all_projects=true');
    expect(prompts.status).toBe(200);
    expect(prompts.json!.data!.allowed).toBe(false);
    expect(prompts.json!.data!.policy).toBe('disabled');
    expect(prompts.json!.data!.count).toBe(0);

    // Privacidad estricta: private rechazado en transporte compartido.
    const privateSave = await authed('POST', '/api/v1/observations', {
      title: 'Privada en servidor',
      content: 'No debe aceptarse.',
      scope: 'private',
      project: 'server-project',
    });
    expect([403, 422]).toContain(privateSave.status);
    const privateCode = privateSave.json?.error?.code;
    expect(['scope_forbidden', 'privacy_blocked']).toContain(privateCode);

    const save = await authed('POST', '/api/v1/observations', {
      title: 'Observación de servidor',
      content: 'Contenido visible por el owner.',
      type: 'decision',
      scope: 'project',
      project: 'server-project',
      tags: ['server'],
    });
    expect(save.status).toBe(200);
    const observationId = String((save.json!.data!.observation as { id: string }).id);
    const browse = await authed('GET', '/api/v1/dashboard/observations?all_projects=true');
    expect(browse.status).toBe(200);
    expect(browse.json!.data!.total).toBeGreaterThanOrEqual(1);
    expect(
      (browse.json!.data!.observations as Array<{ scope: string }>).every((row) => row.scope !== 'private'),
    ).toBe(true);

    // Backup: validación de passphrase, sin eco en respuesta, archivo cifrado y auditoría.
    const backupsDir = backupDirectory(dataDir);
    const shortPass = await authed('POST', '/api/v1/dashboard/backup', { passphrase: 'short' });
    expect(shortPass.status).toBe(400);
    expect(shortPass.json?.error?.code).toBe('invalid_argument');
    expect(shortPass.body).not.toContain('short');
    expect(fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir).filter((f) => f.endsWith('.mrmbk')) : []).toEqual([]);
    const missingPass = await authed('POST', '/api/v1/dashboard/backup', {});
    expect(missingPass.status).toBe(400);
    const passphrase = 'correct-horse-battery-staple';
    const backup = await authed('POST', '/api/v1/dashboard/backup', { passphrase });
    expect(backup.status).toBe(200);
    const backupData = backup.json!.data as {
      file: string;
      manifest_file: string;
      database_sha256: string;
      encrypted_sha256: string;
      bytes: number;
    };
    expect(backupData.file.endsWith('.mrmbk')).toBe(true);
    expect(backupData.database_sha256).toHaveLength(64);
    expect(backupData.encrypted_sha256).toHaveLength(64);
    expect(backupData.bytes).toBeGreaterThan(0);
    expect(backup.body).not.toContain(passphrase);
    expect(fs.existsSync(path.join(backupsDir, backupData.file))).toBe(true);
    expect(fs.existsSync(path.join(backupsDir, backupData.manifest_file))).toBe(true);
    const audit = await authed('GET', '/api/v1/audit?limit=50&verify=true');
    expect(audit.status).toBe(200);
    const auditEntries = audit.json!.data!.entries as Array<{ action: string; entity_id: string | null }>;
    expect(auditEntries.some((entry) => entry.action === 'backup.create' && entry.entity_id === backupData.file)).toBe(true);
    expect(JSON.stringify(auditEntries)).not.toContain(passphrase);
    const overviewAfter = await authed('GET', '/api/v1/dashboard/overview?all_projects=true');
    expect((overviewAfter.json!.data!.backup as { exists: boolean; ok: boolean }).exists).toBe(true);
    expect((overviewAfter.json!.data!.backup as { ok: boolean }).ok).toBe(true);
    const finalizeObservation = await authed('DELETE', `/api/v1/observations/${observationId}`);
    expect(finalizeObservation.status).toBe(200);
  });

  it('usa MEMORIUM_ACTOR_NAME al crear el actor de la sesión local', async () => {
    const { inject } = openServer('memorium-dash-actor-', {
      env: { MEMORIUM_ACTOR_KEY: 'alice', MEMORIUM_ACTOR_NAME: 'Alice Local' },
    });
    const page = await inject('GET', '/dashboard');
    const cookie = cookiePairs(page).join('; ');
    const me = await inject('GET', '/api/v1/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    expect((me.json!.data!.actor as { actor_key: string; display_name: string }).display_name).toBe('Alice Local');
  });

  it('un host no-loopback desactiva la autenticación local aunque se solicite', async () => {
    const { built, inject } = openServer('memorium-dash-nonloopback-', {
      host: '0.0.0.0',
      dashboardLocalAuth: true,
      autoBootstrap: false,
    });
    expect(built.config.dashboardLocalAuth).toBe(false);
    const page = await inject('GET', '/dashboard');
    expect(page.status).toBe(200);
    expect(cookiePairs(page)).toEqual([]);
    const unauth = await inject('GET', '/api/v1/dashboard/overview');
    expect(unauth.status).toBe(401);
  });

  it('rechaza workspace inexistente en modo local con error estructurado', () => {
    const dataDir = tempDir('memorium-dash-ws-');
    expect(() =>
      buildMemoriumServer({
        dataDir,
        env: {},
        host: '127.0.0.1',
        autoBootstrap: false,
        dashboardLocalAuth: true,
        dashboardWorkspace: 'no-existe',
        rateLimitPerMinute: 1_000_000,
        now: NOW,
      }),
    ).toThrowError(/Workspace "no-existe" was not found/);
  });

  it('sin dashboardLocalAuth en loopback: /dashboard no emite sesión y exige login', async () => {
    const { built, inject } = openServer('memorium-dash-noauth-', { dashboardLocalAuth: false });
    expect(built.config.dashboardLocalAuth).toBe(false);
    const page = await inject('GET', '/dashboard');
    expect(page.status).toBe(200);
    expect(cookiePairs(page)).toEqual([]);
    const me = await inject('GET', '/api/v1/me');
    expect(me.status).toBe(401);
    const core = built.config as unknown as Record<string, unknown>;
    expect(core['dashboardProject']).toBeUndefined();
  });
});
