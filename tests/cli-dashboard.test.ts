import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const CLI_PATH = fileURLToPath(new URL('../packages/cli/dist/index.js', import.meta.url));
const children = new Set<ChildProcess>();
const cleanups: Array<() => Promise<void> | void> = [];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

afterEach(async () => {
  for (const child of [...children]) {
    await stopChild(child);
    children.delete(child);
  }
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
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  await Promise.race([exited, sleep(3000)]);
  if (child.exitCode === null && child.signalCode === null) {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
    await Promise.race([exited, sleep(1500)]);
  }
}

interface DashboardProcess {
  child: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  json: Record<string, unknown>;
}

async function waitForJson(child: ChildProcess, getStdout: () => string, timeoutMs = 20_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const raw = getStdout().trim();
    if (raw.endsWith('}')) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && parsed.ok === true) return parsed;
      } catch {
        // still incomplete
      }
    }
    if (child.exitCode !== null) break;
    await sleep(40);
  }
  throw new Error(`dashboard did not print JSON in time; stdout=${getStdout()}`);
}

async function startDashboard(args: string[], options: { alias?: boolean } = {}): Promise<DashboardProcess> {
  const argv = options.alias ? ['--dashboard', ...args] : ['dashboard', ...args];
  const child = spawn(process.execPath, [CLI_PATH, ...argv], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let out = '';
  let err = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString('utf8');
  });
  const json = await waitForJson(child, () => out);
  return { child, stdout: () => out, stderr: () => err, json };
}

async function waitPortClosed(url: string): Promise<void> {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    try {
      await fetch(url, { method: 'GET' });
      await sleep(60);
    } catch {
      return;
    }
  }
  throw new Error('port still accepting connections after shutdown');
}

function runCli(args: string[], timeoutMs = 25_000): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEMORIUM_LANG: 'es' },
    timeout: timeoutMs,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

function fileAsString(dir: string, file: string): string {
  return fs.readFileSync(path.join(dir, file), 'utf8');
}

describe('CLI dashboard (memorium dashboard / --dashboard)', () => {
  it('arranca en loopback con puerto efímero, emite sesión local, respeta --project y se detiene limpiamente', async () => {
    const dataDir = tempDir('memorium-cli-dash-');
    const started = await startDashboard([
      '--data-dir', dataDir, '--port', '0', '--no-open', '--json', '--project', 'demo',
    ]);
    const data = started.json.data as Record<string, unknown>;
    expect(started.json.ok).toBe(true);
    expect(data.host).toBe('127.0.0.1');
    expect(Number(data.port)).toBeGreaterThan(0);
    expect(data.url).toBe(`http://127.0.0.1:${String(data.port)}`);
    expect(data.dashboard_url).toBe(`${String(data.url)}/dashboard`);
    expect(data.api_url).toBe(`${String(data.url)}/api/v1`);
    expect(data.local_auth).toBe(true);
    expect(data.workspace).toBe('personal');
    expect(data.project).toBe('demo');
    expect(data.bootstrap_token_file).toBeNull();
    expect(data.open_browser).toBe(false);
    expect((started.json.meta as { version: string }).version).toBe('1.0.1');

    const base = String(data.url);
    const page = await fetch(`${base}/dashboard`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('/dashboard.js');
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    const setCookies = page.headers.getSetCookie();
    expect(setCookies.some((value) => value.startsWith('memorium_session=') && value.includes('HttpOnly'))).toBe(true);
    expect(setCookies.some((value) => value.startsWith('memorium_csrf='))).toBe(true);
    expect(setCookies.some((value) => value.startsWith('memorium_project=demo'))).toBe(true);
    const cookie = setCookies.map((value) => value.split(';')[0]).join('; ');
    const reloaded = await fetch(`${base}/dashboard`, { headers: { cookie } });
    expect(reloaded.status).toBe(200);
    expect(reloaded.headers.getSetCookie().some((value) => value.startsWith('memorium_project='))).toBe(false);
    expect(reloaded.headers.getSetCookie().some((value) => value.startsWith('memorium_session='))).toBe(false);

    const me = (await (await fetch(`${base}/api/v1/me`, { headers: { cookie } })).json()) as {
      ok: boolean;
      data: { role: string; auth_kind: string; workspace: { slug: string } };
    };
    expect(me.ok).toBe(true);
    expect(me.data.role).toBe('owner');
    expect(me.data.auth_kind).toBe('session');
    expect(me.data.workspace.slug).toBe('personal');

    const overview = (await (
      await fetch(`${base}/api/v1/dashboard/overview?all_projects=true&days=30`, { headers: { cookie } })
    ).json()) as { ok: boolean; data: { local_device_mode: boolean; workspace: { slug: string } } };
    expect(overview.ok).toBe(true);
    expect(overview.data.local_device_mode).toBe(true);
    expect(overview.data.workspace.slug).toBe('personal');

    const js = await (await fetch(`${base}/dashboard.js`)).text();
    expect(js.length).toBeGreaterThan(50_000);
    const css = await fetch(`${base}/dashboard.css`);
    expect(css.status).toBe(200);

    await stopChild(started.child);
    children.delete(started.child);
    await waitPortClosed(`${base}/dashboard`);
    expect(fs.existsSync(dataDir)).toBe(true);
  });

  it('emite una sesión local del workspace --workspace cuando la cookie existente es de otro workspace', async () => {
    const dataDir = tempDir('memorium-cli-dash-ws-switch-');
    const first = await startDashboard([
      '--data-dir', dataDir, '--port', '0', '--no-open', '--json', '--no-auth',
    ]);
    const firstBase = String((first.json.data as Record<string, unknown>).url);
    const bootToken = fileAsString(dataDir, 'bootstrap-token').trim();
    const boot = await fetch(`${firstBase}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: bootToken }),
    });
    expect(boot.status).toBe(200);
    const defaultCookie = boot.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    await stopChild(first.child);
    children.delete(first.child);

    const second = await startDashboard([
      '--data-dir', dataDir, '--port', '0', '--no-open', '--json', '--workspace', 'personal',
    ]);
    const secondBase = String((second.json.data as Record<string, unknown>).url);
    const page = await fetch(`${secondBase}/dashboard`, { headers: { cookie: defaultCookie } });
    expect(page.status).toBe(200);
    const freshCookies = page.headers.getSetCookie();
    expect(freshCookies.some((value) => value.startsWith('memorium_session='))).toBe(true);
    const freshCookie = freshCookies.map((value) => value.split(';')[0]).join('; ');
    const me = (await (await fetch(`${secondBase}/api/v1/me`, { headers: { cookie: freshCookie } })).json()) as {
      ok: boolean;
      data: { role: string; workspace: { slug: string } };
    };
    expect(me.ok).toBe(true);
    expect(me.data.role).toBe('owner');
    expect(me.data.workspace.slug).toBe('personal');
    await stopChild(second.child);
    children.delete(second.child);
  });

  it('acepta el alias --dashboard y la ayuda lista el comando', async () => {
    const dataDir = tempDir('memorium-cli-dash-alias-');
    const started = await startDashboard(
      ['--data-dir', dataDir, '--port', '0', '--no-open', '--json'],
      { alias: true },
    );
    const data = started.json.data as Record<string, unknown>;
    expect(started.json.ok).toBe(true);
    expect(data.local_auth).toBe(true);
    await stopChild(started.child);
    children.delete(started.child);

    const helpMain = runCli(['--help']);
    expect(helpMain.status).toBe(0);
    expect(helpMain.stdout).toContain('dashboard');
    expect(helpMain.stdout).toContain('--dashboard');
    const helpCmd = runCli(['dashboard', '--help']);
    expect(helpCmd.status).toBe(0);
    expect(helpCmd.stdout).toContain('Uso: memorium dashboard');
    expect(helpCmd.stdout).toContain('--no-auth');
    expect(helpCmd.stdout).toContain('--project');
    const helpAlias = runCli(['--dashboard', '--help']);
    expect(helpAlias.status).toBe(0);
    expect(helpAlias.stdout).toContain('Uso: memorium dashboard');
    const helpViaHelp = runCli(['help', '--dashboard']);
    expect(helpViaHelp.status).toBe(0);
    expect(helpViaHelp.stdout).toContain('Uso: memorium dashboard');
  });

  it('acepta --workspace personal en un data dir vacío y lo crea al primer /dashboard', async () => {
    const dataDir = tempDir('memorium-cli-dash-personal-');
    const started = await startDashboard([
      '--data-dir', dataDir, '--port', '0', '--no-open', '--json', '--workspace', 'personal',
    ]);
    const data = started.json.data as Record<string, unknown>;
    expect(started.json.ok).toBe(true);
    expect(data.workspace).toBe('personal');
    const base = String(data.url);
    const page = await fetch(`${base}/dashboard`);
    expect(page.status).toBe(200);
    const cookie = page.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    expect(cookie).toContain('memorium_session=');
    const me = (await (await fetch(`${base}/api/v1/me`, { headers: { cookie } })).json()) as {
      ok: boolean;
      data: { role: string; workspace: { slug: string } };
    };
    expect(me.ok).toBe(true);
    expect(me.data.role).toBe('owner');
    expect(me.data.workspace.slug).toBe('personal');
    await stopChild(started.child);
    children.delete(started.child);
  });

  it('--no-auth exige login real con bootstrap token y no emite sesión desde /dashboard', async () => {
    const dataDir = tempDir('memorium-cli-dash-noauth-');
    const started = await startDashboard([
      '--data-dir', dataDir, '--port', '0', '--no-open', '--json', '--no-auth',
    ]);
    const data = started.json.data as Record<string, unknown>;
    expect(data.local_auth).toBe(false);
    expect(data.workspace).toBeNull();
    expect(data.bootstrap_token_file).toBe('bootstrap-token');
    const base = String(data.url);
    const bootToken = fileAsString(dataDir, 'bootstrap-token').trim();
    expect(bootToken.length).toBeGreaterThan(10);

    const page = await fetch(`${base}/dashboard`);
    expect(page.status).toBe(200);
    expect(page.headers.getSetCookie()).toEqual([]);
    const unauth = await fetch(`${base}/api/v1/dashboard/overview`);
    expect(unauth.status).toBe(401);
    const unauthJson = (await unauth.json()) as { ok: boolean; error: { code: string } };
    expect(unauthJson.ok).toBe(false);
    expect(unauthJson.error.code).toBe('unauthorized');

    const boot = await fetch(`${base}/api/v1/auth/bootstrap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: bootToken }),
    });
    expect(boot.status).toBe(200);
    const cookie = boot.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    const overview = (await (
      await fetch(`${base}/api/v1/dashboard/overview?all_projects=true`, { headers: { cookie } })
    ).json()) as { ok: boolean; data: { local_device_mode: boolean; workspace: { slug: string } } };
    expect(overview.ok).toBe(true);
    expect(overview.data.local_device_mode).toBe(false);
    expect(overview.data.workspace.slug).toBe('default');
    await stopChild(started.child);
    children.delete(started.child);
  });

  it('puerto ocupado devuelve error estructurado con remediación y sin traza', async () => {
    const dataDir = tempDir('memorium-cli-dash-busy-');
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          blocker.close(() => resolve());
        }),
    );
    const address = blocker.address();
    const busyPort = typeof address === 'object' && address ? address.port : 0;
    expect(busyPort).toBeGreaterThan(0);
    const res = runCli([
      'dashboard', '--data-dir', dataDir, '--port', String(busyPort), '--no-open', '--json',
    ]);
    expect(res.status).toBe(1);
    expect(res.stdout.trim()).toBe('');
    const parsed = JSON.parse(res.stderr) as {
      ok: boolean;
      error: { code: string; message: string; remediation: string; details?: Record<string, unknown> };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe('unavailable');
    expect(parsed.error.remediation).toContain('--port');
    expect(parsed.error.message).toContain(String(busyPort));
    expect(res.stderr).not.toContain('at ');
    expect(res.stderr).not.toContain('Error:');
  });

  it('valida flags y workspace inexistente con errores estructurados', () => {
    const dataDir = tempDir('memorium-cli-dash-errors-');
    const missingWs = runCli([
      'dashboard', '--data-dir', dataDir, '--workspace', 'no-existe', '--port', '0', '--no-open', '--json',
    ]);
    expect(missingWs.status).toBe(1);
    const missingJson = JSON.parse(missingWs.stderr) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(missingJson.ok).toBe(false);
    expect(missingJson.error.code).toBe('not_found');
    expect(missingJson.error.message).toContain('no-existe');

    const badHost = runCli(['dashboard', '--data-dir', dataDir, '--host', 'bad host', '--json']);
    expect(badHost.status).toBe(1);
    expect((JSON.parse(badHost.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');

    const badPort = runCli(['dashboard', '--data-dir', dataDir, '--port', '70000', '--json']);
    expect(badPort.status).toBe(1);
    expect((JSON.parse(badPort.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');

    const conflicting = runCli(['dashboard', '--data-dir', dataDir, '--open', '--no-open', '--json']);
    expect(conflicting.status).toBe(1);
    expect((JSON.parse(conflicting.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');

    const positional = runCli(['dashboard', 'extra', '--json']);
    expect(positional.status).toBe(1);
    expect((JSON.parse(positional.stderr) as { error: { code: string } }).error.code).toBe('invalid_argument');
  });
});
