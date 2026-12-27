import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MemoriumError,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
  utf8ByteLength,
} from '@memorium/core';
import { createClock, createTempDb, createTempDir } from './helpers.js';

function expectValidUtf8(text: string): void {
  expect(text).not.toContain('\uFFFD');
  expect(Buffer.from(text, 'utf8').toString('utf8')).toBe(text);
}

describe('Fase 2 — sesiones, handoff y finalize atómico', () => {
  it('crea sesión con lease local, guarda resumen como observación y finaliza de forma idempotente', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const started = t.service.sessionStart({
        host: 'claude-code',
        agent: 'claude',
        directory: t.dir,
        project: 'demo',
        leaseMinutes: 30,
      });
      expect(started.session.id).toMatch(/^ses_/);
      expect(started.session.status).toBe('active');
      expect(started.session.project).toBe('demo');
      expect(started.session.resumed).toBe(false);
      expect(started.session.parent_session_id).toBeNull();
      expect(started.session.runtime_lease_expires_at).toBe('2026-12-26T12:30:00.000Z');

      const summary = t.service.sessionSummary({
        sessionId: started.session.id,
        clientRequestId: 'summary-1',
        goal: 'Migrar reintentos',
        discoveries: ['El worker reintenta con jitter'],
        nextSteps: ['Verificar /health'],
        relevantFiles: ['src/retry.ts'],
      });
      expect(summary.outcome).toBe('created');
      expect(summary.observation.type).toBe('session_summary');
      expect(summary.observation.session_id).toBe(started.session.id);
      expect(summary.observation.content).toContain('## Goal');
      expect(summary.observation.content).toContain('jitter');
      expect(summary.session.summary_observation_id).toBe(summary.observation.id);

      const replay = t.service.sessionSummary({
        sessionId: started.session.id,
        clientRequestId: 'summary-1',
        summary: 'otra cosa',
      });
      expect(replay.observation.id).toBe(summary.observation.id);
      expect(replay.observation.revision_count).toBe(1);

      const unchanged = t.service.sessionSummary({
        sessionId: started.session.id,
        goal: 'Migrar reintentos',
        discoveries: ['El worker reintenta con jitter'],
        nextSteps: ['Verificar /health'],
        relevantFiles: ['src/retry.ts'],
      });
      expect(unchanged.outcome).toBe('unchanged');
      expect(unchanged.observation.revision_count).toBe(1);

      const updated = t.service.sessionSummary({
        sessionId: started.session.id,
        summary: 'Resumen actualizado con próximos pasos.',
      });
      expect(updated.outcome).toBe('updated');
      expect(updated.observation.id).toBe(summary.observation.id);
      expect(updated.observation.revision_count).toBe(2);
      expect(updated.observation.revision).toBe(summary.observation.revision + 1);
      const versions = t.service.getObservation(updated.observation.id, { history: true });
      expect(versions.history?.total).toBe(1);
      expect(versions.history?.versions[0]?.content).toContain('## Goal');

      const finalized = t.service.sessionFinalize({
        sessionId: started.session.id,
        summary: 'Handoff final: reintentos verificados y pendientes documentados.',
      });
      expect(finalized.outcome).toBe('finalized');
      expect(finalized.already_finalized).toBe(false);
      expect(finalized.session.status).toBe('ended');
      expect(finalized.session.ended_at).toBe('2026-12-26T12:00:00.000Z');
      expect(finalized.session.runtime_lease_expires_at).toBeNull();
      expect(finalized.summary_observation_id).toBe(updated.observation.id);
      expect(finalized.summary?.revision_count).toBe(3);

      clock.set('2026-12-26T12:05:00.000Z');
      const retry = t.service.sessionFinalize({
        sessionId: started.session.id,
        summary: 'No debe aplicarse',
      });
      expect(retry.already_finalized).toBe(true);
      expect(retry.outcome).toBe('already_finalized');
      expect(retry.summary_observation_id).toBe(finalized.summary_observation_id);
      expect(retry.finalized_at).toBe(finalized.finalized_at);
      expect(retry.session.status).toBe('ended');
      expect(retry.session.ended_at).toBe(finalized.session.ended_at);
      expect(retry.summary?.revision_count).toBe(3);
      expect(retry.summary?.content).not.toContain('No debe aplicarse');

      const after = t.service.getObservation(finalized.summary_observation_id);
      expect(after.observation.revision_count).toBe(3);
      const summaryDrafts = t.service.timeline({
        project: 'demo',
        allProjects: false,
        type: 'session_summary',
        limit: 50,
        offset: 0,
      });
      expect(summaryDrafts.count).toBe(1);

      const stats = t.service.stats();
      expect(stats.sessions.finalized).toBe(1);
      expect(stats.sessions.ended).toBe(1);
      expect(stats.ledger.by_type.session_finalize).toBe(1);
    } finally {
      t.close();
    }
  });

  it('no rellena una sesión cerrada sin journal y rechaza reabrirla', () => {
    const t = createTempDb();
    try {
      const started = t.service.sessionStart({ project: 'demo', host: 'codex' });
      const ended = t.service.sessionEnd({ sessionId: started.session.id });
      expect(ended.session.status).toBe('ended');
      expect(ended.session.runtime_lease_expires_at).toBeNull();

      try {
        t.service.sessionFinalize({ sessionId: started.session.id, summary: 'tarde' });
        expect.unreachable('finalize on ended-without-journal must fail');
      } catch (error) {
        expect(error).toBeInstanceOf(MemoriumError);
        expect((error as MemoriumError).code).toBe('session_already_ended');
      }
      const timeline = t.service.timeline({ project: 'demo', limit: 20, offset: 0, allProjects: false });
      expect(timeline.observations.filter((obs) => obs.type === 'session_summary')).toHaveLength(0);

      try {
        t.service.sessionSummary({ sessionId: started.session.id, summary: 'tarde' });
        expect.unreachable('summary on ended session must fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('session_already_ended');
      }
      try {
        t.service.sessionEnd({ sessionId: started.session.id });
        expect.unreachable('ending twice must fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('session_already_ended');
      }

      const idemStart = t.service.sessionEnd({
        sessionId: t.service.sessionStart({ project: 'demo', clientRequestId: 'start-a' }).session.id,
        clientRequestId: 'end-a',
      });
      expect(idemStart.session.status).toBe('ended');
      const replay = t.service.sessionEnd({
        sessionId: idemStart.session.id,
        clientRequestId: 'end-a',
      });
      expect(replay.session.id).toBe(idemStart.session.id);
    } finally {
      t.close();
    }
  });

  it('resume=true continúa con ID nuevo sin reabrir la raíz y permite handoff entre sesiones y procesos', () => {
    const { dir: workDir, cleanup } = createTempDir('memorium-handoff-');
    const dbPath = path.join(workDir, 'memorium.db');
    const openService = (): { service: MemoryService; db: SqliteDatabase } => {
      const db = new SqliteDatabase(dbPath);
      const service = new MemoryService({
        repository: new SqliteRepository(db),
        cwd: workDir,
      });
      return { service, db };
    };
    try {
      const first = openService();
      const root = first.service.sessionStart({ project: 'juniper', host: 'claude-code' });
      first.service.save({
        project: 'juniper',
        title: 'Juniper root token',
        content: 'El token raíz de Juniper vive en config/juniper.json y se rota los lunes.',
        type: 'handoff',
        topicKey: 'juniper/root-token',
      });
      const finalized = first.service.sessionFinalize({
        sessionId: root.session.id,
        summary: 'Juniper: token raíz localizado en config/juniper.json; rotación los lunes.',
      });
      expect(finalized.session.status).toBe('ended');

      const resumed = first.service.sessionStart({
        project: 'juniper',
        host: 'claude-code',
        resume: true,
      });
      expect(resumed.session.id).not.toBe(root.session.id);
      expect(resumed.resumed_from_session_id).toBe(root.session.id);
      expect(resumed.session.parent_session_id).toBe(root.session.id);
      expect(resumed.session.root_session_id).toBe(root.session.id);
      expect(resumed.session.status).toBe('active');

      const child = first.service.sessionStart({
        project: 'juniper',
        host: 'codex',
        resume: true,
        parentSessionId: resumed.session.id,
      });
      expect(child.session.id).not.toBe(resumed.session.id);
      expect(child.session.parent_session_id).toBe(resumed.session.id);
      expect(child.session.root_session_id).toBe(root.session.id);

      // La raíz sigue cerrada; resume nunca la reabre.
      const rootAfter = first.service.lookupSession({ sessionId: root.session.id });
      expect(rootAfter?.status).toBe('ended');
      expect(rootAfter?.ended_at).toBe(finalized.session.ended_at);
      first.db.close();

      const second = openService();
      try {
        const assisted = second.service.assist({
          project: 'juniper',
          kind: 'start',
          intent: 'token raíz',
        });
        expect(assisted.no_match).toBe(false);
        expect(assisted.handoffs.length).toBeGreaterThan(0);
        const handoffIds = assisted.handoffs.map((card) => card.id);
        expect(handoffIds).toContain(finalized.summary_observation_id);
        const fetched = second.service.getObservation(finalized.summary_observation_id);
        expect(fetched.observation.content).toContain('config/juniper.json');
        const searched = second.service.search({ project: 'juniper', query: 'rotación lunes' });
        expect(
          searched.results.some(
            (item) =>
              item.id === finalized.summary_observation_id ||
              item.title.includes('Juniper'),
          ),
        ).toBe(true);
        const ledger = second.service.ledger({ limit: 100 });
        expect(ledger.events.some((event) => event.event_type === 'assist')).toBe(true);
        expect(ledger.events.filter((event) => event.event_type === 'session_finalize')).toHaveLength(1);
      } finally {
        second.db.close();
      }
    } finally {
      cleanup();
    }
  });
});

describe('Fase 2 — assist, presupuestos y truncado UTF-8', () => {
  it('respeta 4 KiB por defecto, admite hasta 8 KiB configurable y trunca sin romper UTF-8', () => {
    const t = createTempDb();
    try {
      for (let index = 0; index < 40; index += 1) {
        t.service.save({
          project: 'demo',
          type: 'pattern',
          title: `Patrón ${index} 🔥 ñandú`,
          content: `Contenido multibyte ${index}: café, 🔥🚀, 漢字, emoji 👩‍💻 y texto suficiente para llenar el presupuesto.`,
          tags: ['demo'],
        });
      }
      const empty = createTempDb();
      try {
        const none = empty.service.assist({ project: 'vacio', kind: 'start' });
        expect(none.no_match).toBe(true);
        expect(none.budget_bytes).toBe(4096);
        expect(none.bytes).toBeLessThanOrEqual(4096);
        expect(none.text).toContain('Sin handoffs recientes');
      } finally {
        empty.close();
      }

      const normal = t.service.assist({ project: 'demo', kind: 'start', intent: 'patrón multibyte' });
      expect(normal.budget_bytes).toBe(4096);
      expect(normal.bytes).toBeLessThanOrEqual(4096);
      expect(normal.bytes).toBe(utf8ByteLength(normal.text));
      expect(normal.limit_bytes).toBe(4096);
      expect(normal.original_bytes).toBeGreaterThanOrEqual(normal.bytes);
      expect(normal.no_match).toBe(false);
      expect(normal.observations.length).toBeLessThanOrEqual(5);
      expectValidUtf8(normal.text);

      for (const budget of [1, 16, 40, 80, 160, 400, 1024]) {
        const tiny = t.service.assist({ project: 'demo', budgetBytes: budget });
        expect(tiny.bytes).toBeLessThanOrEqual(budget);
        expect(utf8ByteLength(tiny.text)).toBeLessThanOrEqual(budget);
        expect(tiny.limit_bytes).toBe(budget);
        expect(tiny.truncated).toBe(true);
        expect(tiny.original_bytes).toBeGreaterThan(budget);
        expectValidUtf8(tiny.text);
      }

      const compact = t.service.assist({ project: 'demo', compact: true });
      expect(compact.compact).toBe(true);
      expect(compact.text).not.toContain('Contenido multibyte');
      expectValidUtf8(compact.text);

      const max = t.service.assist({ project: 'demo', budgetBytes: 8192 });
      expect(max.budget_bytes).toBe(8192);
      expect(max.bytes).toBeLessThanOrEqual(8192);

      try {
        t.service.assist({ project: 'demo', budgetBytes: 8193 });
        expect.unreachable('assist budget above default max must fail');
      } catch (error) {
        expect(error).toBeInstanceOf(MemoriumError);
        expect((error as MemoriumError).code).toBe('budget_exceeded');
        expect((error as MemoriumError).details.max_bytes).toBe(8192);
      }

      t.service.updateSettings({ assist_max_budget_bytes: 16_384, assist_default_budget_bytes: 12_288 });
      const bigger = t.service.assist({ project: 'demo' });
      expect(bigger.budget_bytes).toBe(12_288);
      const allowed = t.service.assist({ project: 'demo', budgetBytes: 16_384 });
      expect(allowed.budget_bytes).toBe(16_384);
    } finally {
      t.close();
    }
  });

  it('expone original_bytes/limit_bytes en context y aísla por proyecto y ámbito', () => {
    const t = createTempDb();
    try {
      const demo = t.service.save({
        project: 'demo',
        title: 'Handoff demo',
        content: 'Contexto del proyecto demo con detalle único.',
        type: 'handoff',
      });
      const other = t.service.save({
        project: 'otro',
        title: 'Handoff otro',
        content: 'Contexto del proyecto otro que no debe aparecer.',
        type: 'handoff',
      });
      const priv = t.service.save({
        project: 'demo',
        scope: 'private',
        title: 'Handoff privado demo',
        content: 'Contenido privado que solo aparece si se pide scope private.',
        type: 'handoff',
      });

      const full = t.service.assist({ project: 'demo' });
      expect(full.handoffs.map((card) => card.id)).toContain(demo.observation.id);
      expect(full.handoffs.map((card) => card.id)).not.toContain(other.observation.id);
      expect(full.handoffs.map((card) => card.id)).toContain(priv.observation.id);

      const scoped = t.service.assist({ project: 'demo', scopes: ['project'] });
      expect(scoped.handoffs.map((card) => card.id)).toContain(demo.observation.id);
      expect(scoped.handoffs.map((card) => card.id)).not.toContain(priv.observation.id);

      const ctx = t.service.context({ project: 'demo', budgetBytes: 200 });
      expect(ctx.budget_bytes).toBe(200);
      expect(ctx.limit_bytes).toBe(200);
      expect(ctx.bytes).toBeLessThanOrEqual(200);
      expect(ctx.truncated).toBe(true);
      expect(ctx.original_bytes).toBeGreaterThan(200);
      expectValidUtf8(ctx.text);

      const ctxDefault = t.service.context({ project: 'demo' });
      expect(ctxDefault.budget_bytes).toBe(16_384);
      expect(ctxDefault.limit_bytes).toBe(16_384);
      expect(ctxDefault.original_bytes).toBeGreaterThanOrEqual(ctxDefault.bytes);

      try {
        t.service.context({ project: 'demo', budgetBytes: 65_537 });
        expect.unreachable('context above 64 KiB must fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('budget_exceeded');
      }
    } finally {
      t.close();
    }
  });
});

describe('Fase 2 — idempotencia, prompts opt-in, stats y ledger', () => {
  it('deduplica reintentos de save/update con clientRequestId sin duplicar ni versionar de más', () => {
    const t = createTempDb();
    try {
      const input = {
        project: 'demo',
        title: 'Reintento seguro',
        content: 'Contenido idempotente con valor durable.',
        clientRequestId: 'save-001',
      };
      const first = t.service.save(input);
      const second = t.service.save(input);
      expect(first.observation.id).toBe(second.observation.id);
      expect(first.outcome).toBe('created');
      expect(second.outcome).toBe('created');
      expect(second.observation.duplicate_count).toBe(0);
      expect(t.service.stats().counts.observations).toBe(1);
      expect(t.service.ledger({ eventType: 'save' }).count).toBe(1);

      const dup = t.service.save({
        project: 'demo',
        title: 'Reintento seguro',
        content: 'Contenido idempotente con valor durable.',
      });
      expect(dup.outcome).toBe('deduplicated');
      expect(dup.observation.duplicate_count).toBe(1);

      const updateInput = {
        content: 'Contenido idempotente actualizado.',
        reason: 'mejora',
        clientRequestId: 'update-001',
      };
      const updated1 = t.service.updateObservation(first.observation.id, updateInput);
      const updated2 = t.service.updateObservation(first.observation.id, updateInput);
      expect(updated2.observation.revision_count).toBe(updated1.observation.revision_count);
      expect(updated2.observation.revision).toBe(updated1.observation.revision);
      expect(updated1.observation.content).toBe('Contenido idempotente actualizado.');
      expect(t.service.ledger({ eventType: 'update' }).count).toBe(1);
    } finally {
      t.close();
    }
  });

  it('captura prompts solo con opt-in, deduplica por sourceInboxId y nunca redacta secretos en claro', () => {
    const t = createTempDb();
    try {
      try {
        t.service.savePrompt({ content: 'prompt sin opt-in', project: 'demo' });
        expect.unreachable('savePrompt without optIn must fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('privacy_blocked');
      }
      const secret = ['sk-', 'A'.repeat(32)].join('');
      const first = t.service.savePrompt({
        content: `Recordar token ${secret} y seguir.`,
        project: 'demo',
        sourceInboxId: 'inbox-1',
        optIn: true,
      });
      expect(first.outcome).toBe('created');
      expect(first.prompt.content).not.toContain(secret);
      expect(first.prompt.content).toContain('[REDACTED:api_key]');
      expect(first.prompt.inbox_key).toBe('inbox-1');
      const replay = t.service.savePrompt({
        content: 'otro contenido',
        project: 'demo',
        sourceInboxId: 'inbox-1',
        optIn: true,
      });
      expect(replay.outcome).toBe('deduplicated');
      expect(replay.prompt.id).toBe(first.prompt.id);
      expect(t.service.stats().counts.prompts).toBe(1);
      const exported = t.service.exportData({ project: 'demo' });
      expect(exported.prompts).toHaveLength(0);
      const ledger = t.service.ledger({ limit: 200 });
      expect(JSON.stringify(ledger)).not.toContain(secret);
      expect(JSON.stringify(ledger)).not.toContain('Recordar token');
    } finally {
      t.close();
    }
  });

  it('stats, doctorReport y ledger exponen información operativa sin contenido', () => {
    const t = createTempDb();
    try {
      const saved = t.service.save({
        project: 'demo',
        title: 'Título secreto de operación',
        content: 'Contenido que no debe aparecer en el ledger.',
      });
      t.service.search({ project: 'demo', query: 'contenido' });
      t.service.assist({ project: 'demo' });
      const stats = t.service.stats();
      expect(stats.schema_version).toBe(6);
      expect(stats.workspace_slug).toBe('personal');
      expect(stats.projects).toBe(1);
      expect(stats.counts.observations).toBe(1);
      expect(stats.counts.session_finalizations).toBe(0);
      expect(stats.ledger.by_type.save).toBe(1);
      expect(stats.ledger.by_type.assist).toBe(1);
      expect(stats.ledger.by_type.search).toBe(1);

      const report = t.service.doctorReport('agent');
      expect(report.healthy).toBe(true);
      expect(report.schema_version).toBe(6);
      expect(report.profile).toBe('agent');
      expect(report.memory_version).toBeTruthy();

      const ledger = t.service.ledger({ limit: 50 });
      expect(ledger.count).toBeGreaterThan(0);
      const serialized = JSON.stringify(ledger);
      expect(serialized).not.toContain('Título secreto de operación');
      expect(serialized).not.toContain('Contenido que no debe aparecer');
      expect(ledger.events.some((event) => event.entity_id === saved.observation.id)).toBe(true);
      expect(t.service.ledger({ eventType: 'assist' }).events.every((event) => event.event_type === 'assist')).toBe(true);
    } finally {
      t.close();
    }
  });

  it('redacta secretos en resúmenes de sesión y no filtra scope privado entre proyectos', () => {
    const t = createTempDb();
    try {
      const secret = ['ghp_', 'B'.repeat(40)].join('');
      const started = t.service.sessionStart({ project: 'alpha', host: 'claude-code' });
      const summary = t.service.sessionSummary({
        sessionId: started.session.id,
        summary: `Token detectado ${secret} y <private>bloque privado</private>.`,
      });
      expect(summary.observation.content).not.toContain(secret);
      expect(summary.observation.content).not.toContain('bloque privado');
      const assisted = t.service.assist({ project: 'alpha' });
      expect(assisted.text).not.toContain(secret);
      expect(JSON.stringify(assisted)).not.toContain(secret);

      const beta = t.service.assist({ project: 'beta' });
      expect(beta.handoffs.map((card) => card.id)).not.toContain(summary.observation.id);
      expect(beta.no_match).toBe(true);
    } finally {
      t.close();
    }
  });
});
