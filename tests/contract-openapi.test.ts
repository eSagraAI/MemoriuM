import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMemoriumServer,
  OPENAPI_OPERATIONS,
  OPENAPI_PATH,
  OPENAPI_SPEC_VERSION,
  serializeOpenApiSpec,
  type MemoriumHttpServer,
} from '@memorium/api';

const root = fileURLToPath(new URL('..', import.meta.url));

interface OpenApiLike {
  contract: string;
  contract_version: string;
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, { operationId: string; security?: unknown[]; responses?: Record<string, unknown> }>>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, unknown>;
  };
}

function tempServer(): { dir: string; server: MemoriumHttpServer } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-openapi-'));
  const server = buildMemoriumServer({ dataDir: dir, autoBootstrap: false, rateLimitPerMinute: 100_000 });
  return { dir, server };
}

describe('Contrato OpenAPI v1 congelado (Fase 7)', () => {
  const cleanup: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const fn of cleanup.splice(0).reverse()) await fn();
  });

  it('el snapshot openapi-v1.json coincide exactamente con la especificación generada', () => {
    const onDisk = fs.readFileSync(path.join(root, OPENAPI_PATH), 'utf8');
    expect(onDisk).toBe(serializeOpenApiSpec());
    const spec = JSON.parse(onDisk) as OpenApiLike;
    expect(spec.contract).toBe('memorium.openapi');
    expect(spec.contract_version).toBe('openapi-v1');
    expect(spec.openapi).toBe(OPENAPI_SPEC_VERSION);
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('Memorium REST API');
    expect(spec.info.version).toBe('1.1.0');
    expect(spec.components.securitySchemes.bearerAuth).toBeDefined();
    expect(spec.components.securitySchemes.cookieAuth).toBeDefined();
    expect(spec.components.securitySchemes.csrfHeader).toBeDefined();
    expect(spec.components.schemas.SuccessEnvelope).toBeDefined();
    expect(spec.components.schemas.ErrorEnvelope).toBeDefined();
    const me = spec.paths['/api/v1/me']?.get;
    expect(me?.security).toBeDefined();
    const search = spec.paths['/api/v1/search']?.post;
    expect(search?.responses?.['401']).toBeDefined();
    expect(search?.responses?.['403']).toBeDefined();
    expect(OPENAPI_OPERATIONS.length).toBeGreaterThanOrEqual(80);
  });

  it('cada operación del snapshot existe en Fastify y cada ruta REST registrada está documentada', async () => {
    const { dir, server } = tempServer();
    cleanup.push(async () => {
      await server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    await server.app.ready();
    const spec = JSON.parse(fs.readFileSync(path.join(root, OPENAPI_PATH), 'utf8')) as OpenApiLike;

    const specOps = new Set<string>();
    for (const [routePath, item] of Object.entries(spec.paths)) {
      const fastifyPath = routePath.replace(/\{([A-Za-z0-9_]+)\}/g, ':$1');
      for (const method of Object.keys(item)) {
        specOps.add(`${method.toUpperCase()} ${fastifyPath}`);
      }
    }
    const serverOps = new Set<string>();
    for (const route of server.routes) {
      if (route.method === 'HEAD' || route.method === 'OPTIONS') continue;
      if (
        route.url === '/' ||
        route.url === '/ui.css' ||
        route.url === '/ui.js' ||
        route.url === '/dashboard' ||
        route.url === '/dashboard/' ||
        route.url === '/dashboard.css' ||
        route.url === '/dashboard.js' ||
        route.url === '/favicon.ico'
      ) {
        continue;
      }
      if (route.url === '/mcp' || route.url.startsWith('/mcp')) continue;
      serverOps.add(`${route.method} ${route.url}`);
    }
    for (const op of specOps) {
      expect(serverOps.has(op), `spec operation not registered in Fastify: ${op}`).toBe(true);
    }
    for (const op of serverOps) {
      expect(specOps.has(op), `Fastify route missing from openapi-v1.json: ${op}`).toBe(true);
    }
    expect(serverOps.size).toBeGreaterThanOrEqual(80);
  });
});
