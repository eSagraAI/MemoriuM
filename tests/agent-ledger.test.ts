import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryService, SqliteDatabase, SqliteRepository, newId, type LedgerEventRow } from '@memorium/core';

const NOW = () => new Date('2026-12-27T12:00:00.000Z');
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      cleanup();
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

function makeLedgerRow(overrides: Partial<LedgerEventRow> & Pick<LedgerEventRow, 'workspace_id' | 'event_type'>): LedgerEventRow {
  return {
    id: newId('ledger'),
    ts: NOW().toISOString(),
    project_id: null,
    session_id: null,
    actor_id: null,
    host: null,
    entity_type: null,
    entity_id: null,
    query_hash: null,
    trigger: null,
    latency_ms: null,
    tokens_estimate: null,
    metadata_json: '{}',
    ...overrides,
  };
}

describe('Ledger legible desde el perfil agent', () => {
  it('solo muestra el rastro propio, excluye admin/seguridad/private y redacta metadatos', () => {
    const dir = tempDir('memorium-agent-ledger-');
    fs.mkdirSync(dir, { recursive: true });
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    cleanups.push(() => db.close());
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: dir, env: {}, now: NOW, ledgerSelfOnly: true });
    const workspaceId = service.workspaceId;
    const selfActorId = service.actorId;

    const publicObs = service.save({
      title: 'Public runbook',
      content: 'Procedimiento público de despliegue.',
      type: 'discovery',
      scope: 'project',
      project: 'demo',
    });
    service.search({ query: 'Procedimiento público', project: 'demo' });
    service.search({ query: 'zzzz-no-match', project: 'demo', forceNoMatch: true });
    const skill = service.skillCreate({
      name: 'Ledger visible skill',
      summary: 'Skill para el rastro',
      trigger: 'Cuando se revisa el ledger propio',
      steps: ['Paso visible'],
      checks: ['Check visible'],
      why: 'Explicar el rastro',
      scope: 'project',
      project: 'demo',
    });
    service.skillPromote(skill.skill.id, { approve: true });
    service.skillSearch({ query: 'ledger visible', project: 'demo' });
    service.skillReportOutcome(skill.skill.id, {
      outcome: 'helped',
      source: 'user_confirmed',
      evidence: 'verified in test',
    });
    const privateObs = service.save({
      title: 'Private note',
      content: 'texto-privado-no-debe-salir',
      type: 'discovery',
      scope: 'private',
      project: 'demo',
    });
    const privateSkill = service.skillCreate({
      name: 'Private skill',
      summary: 'Private skill',
      trigger: 'Cuando algo privado',
      steps: ['Paso privado'],
      checks: ['Check privado'],
      why: 'Privado',
      scope: 'private',
      project: 'demo',
    });
    expect(privateObs.observation.id).toBeTruthy();
    expect(privateSkill.skill.id).toBeTruthy();

    // Eventos administrativos/seguridad del mismo actor y eventos de otro actor.
    repo.insertLedgerEvent(
      makeLedgerRow({
        workspace_id: workspaceId,
        actor_id: selfActorId,
        event_type: 'approval',
        entity_type: 'skill',
        entity_id: skill.skill.id,
        metadata_json: JSON.stringify({ action: 'promote' }),
      }),
    );
    repo.insertLedgerEvent(
      makeLedgerRow({
        workspace_id: workspaceId,
        actor_id: selfActorId,
        event_type: 'privacy_review',
        entity_type: 'observation',
        entity_id: publicObs.observation.id,
        metadata_json: JSON.stringify({ decision: 'redact' }),
      }),
    );
    repo.insertLedgerEvent(
      makeLedgerRow({
        workspace_id: workspaceId,
        actor_id: selfActorId,
        session_id: 'ses_self_test',
        event_type: 'search',
        project_id: null,
        metadata_json: JSON.stringify({
          result_count: 0,
          content: 'texto-privado-no-debe-salir',
          suggested_queries: ['<private>secreto</private>', 'consulta normal'],
        }),
      }),
    );

    const otherService = new MemoryService({
      repository: repo,
      cwd: dir,
      env: {},
      now: NOW,
      actorKey: 'other-agent',
      actorName: 'Other Agent',
    });
    const otherActorId = otherService.actorId;
    expect(otherActorId).not.toBe(selfActorId);
    otherService.save({
      title: 'Other actor public note',
      content: 'Contenido de otro actor.',
      type: 'discovery',
      scope: 'project',
      project: 'demo',
    });
    repo.insertLedgerEvent(
      makeLedgerRow({
        workspace_id: workspaceId,
        actor_id: otherActorId,
        session_id: 'ses_other_test',
        event_type: 'skill_load',
        entity_type: 'skill',
        entity_id: skill.skill.id,
        metadata_json: JSON.stringify({ reason: 'otro actor' }),
      }),
    );

    // Positivo: el rastro propio contiene su actividad no administrativa.
    const own = service.ledger({ limit: 200 });
    expect(own.count).toBeGreaterThan(0);
    expect(own.events.every((event) => event.actor_id === selfActorId)).toBe(true);
    expect(own.events.some((event) => event.event_type === 'save' && event.entity_id === publicObs.observation.id)).toBe(true);
    expect(own.events.some((event) => event.event_type === 'search')).toBe(true);
    expect(own.events.some((event) => event.event_type === 'no_match')).toBe(true);
    expect(own.events.some((event) => event.event_type === 'skill_load' && event.entity_id === skill.skill.id)).toBe(true);
    expect(own.events.some((event) => event.event_type === 'skill_outcome' && event.entity_id === skill.skill.id)).toBe(true);
    // Negativo: admin/seguridad, private, otro actor y metadatos sensibles.
    expect(own.events.some((event) => event.event_type === 'approval')).toBe(false);
    expect(own.events.some((event) => event.event_type === 'privacy_review')).toBe(false);
    expect(own.events.some((event) => event.entity_id === privateObs.observation.id)).toBe(false);
    expect(own.events.some((event) => event.entity_id === privateSkill.skill.id)).toBe(false);
    expect(own.events.some((event) => event.actor_id === otherActorId)).toBe(false);
    const ownSessionRow = own.events.find((event) => event.session_id === 'ses_self_test');
    expect(ownSessionRow).toBeDefined();
    expect(ownSessionRow!.metadata.content).toBeUndefined();
    expect(JSON.stringify(ownSessionRow!.metadata)).not.toContain('texto-privado-no-debe-salir');
    expect(JSON.stringify(ownSessionRow!.metadata.suggested_queries)).toContain('[REDACTED:private]');
    expect(JSON.stringify(own)).not.toContain('secreto');
    expect(JSON.stringify(own)).not.toContain('texto-privado-no-debe-salir');
    expect(JSON.stringify(own)).not.toContain(otherActorId);

    // Filtros propios permitidos y negativos explícitos.
    const ownSkillLoads = service.ledger({ eventType: 'skill_load', limit: 200 });
    expect(ownSkillLoads.events.length).toBeGreaterThan(0);
    expect(ownSkillLoads.events.every((event) => event.event_type === 'skill_load')).toBe(true);
    const ownSession = service.ledger({ sessionId: 'ses_self_test', limit: 200 });
    expect(ownSession.events).toHaveLength(1);
    expect(ownSession.events[0]?.session_id).toBe('ses_self_test');
    const otherSession = service.ledger({ sessionId: 'ses_other_test', limit: 200 });
    expect(otherSession.events).toHaveLength(0);
    const ownActorFilter = service.ledger({ actorId: selfActorId, limit: 200 });
    expect(ownActorFilter.events.every((event) => event.actor_id === selfActorId)).toBe(true);
    expect(() => service.ledger({ actorId: otherActorId })).toThrow(/current actor|forbidden/i);
    expect(() => service.ledger({ eventType: 'approval' })).toThrow(/administrative|forbidden/i);
    expect(() => service.ledger({ eventType: 'privacy_review' })).toThrow(/administrative|forbidden/i);
    expect(() => service.ledger({ eventType: 'audit' })).toThrow(/administrative|forbidden/i);

    // Admin (sin restricción de perfil) sigue viendo todo el workspace.
    const admin = new MemoryService({
      repository: repo,
      workspaceId,
      actorId: selfActorId,
      cwd: dir,
      env: {},
      now: NOW,
    });
    const adminLeases = admin.ledger({ limit: 200 });
    expect(adminLeases.events.some((event) => event.actor_id === otherActorId)).toBe(true);
    expect(adminLeases.events.some((event) => event.event_type === 'approval')).toBe(true);
    const adminApprovals = admin.ledger({ eventType: 'approval', limit: 200 });
    expect(adminApprovals.events.length).toBeGreaterThan(0);
    expect(adminApprovals.events.every((event) => event.event_type === 'approval')).toBe(true);
    const adminOtherSession = admin.ledger({ sessionId: 'ses_other_test', limit: 200 });
    expect(adminOtherSession.events).toHaveLength(1);
    expect(adminOtherSession.events[0]?.actor_id).toBe(otherActorId);
  });
});
