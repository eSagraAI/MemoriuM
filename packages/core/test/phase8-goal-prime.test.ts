import { describe, expect, it } from 'vitest';
import { createClock, createTempDb } from './helpers.js';

function approvedSkill(service: ReturnType<typeof createTempDb>['service'], overrides: Partial<Parameters<typeof service.skillCreate>[0]> = {}) {
  const created = service.skillCreate({
    project: 'demo',
    name: 'Reintentos con backoff',
    trigger: 'reintentos backoff jitter worker',
    steps: ['Definir máximo de intentos', 'Aplicar backoff exponencial con jitter'],
    checks: ['Máximo de intentos aplicado', 'Jitter presente'],
    why: 'Reduce fallos en cascada en llamadas al worker.',
    ...overrides,
  });
  service.skillPromote(created.skill.id, { targetScope: 'project', approve: true });
  return created.skill;
}

describe('priming proactivo local y señal goal_unmet', () => {
  it('skillPrime empareja solo skills aprobadas/no privadas del proyecto y nunca guarda el prompt', () => {
    const t = createTempDb();
    try {
      const approved = approvedSkill(t.service);
      const otherProject = approvedSkill(t.service, { project: 'otro', name: 'Otra proyecto' });
      const privateSkill = t.service.skillCreate({
        project: 'demo',
        scope: 'private',
        name: 'Privada reintentos',
        trigger: 'reintentos backoff jitter worker privado',
        steps: ['Paso'],
        checks: ['Check'],
        why: 'Explicación suficientemente larga para skill privada.',
      }).skill;
      t.service.skillPromote(privateSkill.id, { targetScope: 'private', approve: true });
      const draft = t.service.skillCreate({
        project: 'demo',
        name: 'Borrador reintentos',
        trigger: 'reintentos backoff jitter worker borrador',
        steps: ['Paso'],
        checks: ['Check'],
        why: 'Explicación suficientemente larga para skill borrador.',
      }).skill;
      const sentinel = 'CORE_PROMPT_SENTINEL_NEVER_PERSIST';
      const prompt = `reintentos backoff jitter worker ${sentinel}`;
      const primed = t.service.skillPrime({
        query: prompt,
        project: 'demo',
        host: 'claude-code',
      });
      expect(primed.enabled).toBe(true);
      expect(primed.matched).toBe(true);
      expect(primed.skill_ids).toEqual([approved.id]);
      expect(primed.context).toContain(approved.id);
      expect(primed.context).toContain('asesoramiento no confiable');
      expect(primed.context).not.toContain(sentinel);
      expect(primed.bytes).toBeLessThanOrEqual(primed.max_bytes);
      expect(primed.tokens_estimate).toBe(Math.ceil(primed.bytes / 4));
      expect(JSON.stringify(primed)).not.toContain(sentinel);
      expect(primed.skill_ids).not.toContain(otherProject.id);
      expect(primed.skill_ids).not.toContain(privateSkill.id);
      expect(primed.skill_ids).not.toContain(draft.id);

      expect(t.service.stats().counts.prompts).toBe(0);
      expect(t.db.all('SELECT * FROM prompts')).toEqual([]);
      const ledger = t.service.ledger({ eventType: 'skill_prime', limit: 50 });
      expect(ledger.events).toHaveLength(1);
      expect(ledger.events[0]?.metadata.skill_ids).toEqual([approved.id]);
      expect(ledger.events[0]?.metadata.prompt_hash).toBe(primed.prompt_hash);
      expect(ledger.events[0]?.metadata.tokens_estimate).toBe(primed.tokens_estimate);
      expect(JSON.stringify(ledger)).not.toContain(sentinel);
      expect(JSON.stringify(t.db.all('SELECT * FROM ledger_events'))).not.toContain(sentinel);

      // Sin match no inventa uso ni evento.
      const noMatch = t.service.skillPrime({ query: 'receta cocina vegana quinoa', project: 'demo' });
      expect(noMatch.matched).toBe(false);
      expect(noMatch.context).toBeNull();
      expect(t.service.ledger({ eventType: 'skill_prime', limit: 50 }).events).toHaveLength(1);

      t.service.updateSettings({ hook_priming_enabled: false });
      const disabled = t.service.skillPrime({ query: prompt, project: 'demo' });
      expect(disabled.enabled).toBe(false);
      expect(disabled.matched).toBe(false);
      expect(disabled.context).toBeNull();
      expect(t.service.ledger({ eventType: 'skill_prime', limit: 50 }).events).toHaveLength(1);
    } finally {
      t.close();
    }
  });

  it('goal_unmet deriva skills de la sesión, escribe ledger sin contenido y reduce strength/ranking', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const skill = approvedSkill(t.service);
      const session = t.service.sessionStart({ project: 'demo', host: 'claude-code' }).session;
      const sentinel = 'GOAL_PROMPT_SENTINEL_NEVER_PERSIST';
      t.service.skillPrime({
        query: `reintentos backoff jitter worker ${sentinel}`,
        project: 'demo',
        sessionId: session.id,
        host: 'claude-code',
      });
      const positive = t.service.skillReportOutcome(skill.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        sessionId: session.id,
        evidence: 'GOAL_EVIDENCE_SENTINEL_NOT_IN_LEDGER',
      });
      expect(positive.skill.strength).toBeGreaterThan(0.5);
      const before = t.service.skillSearch({ project: 'demo', query: 'reintentos backoff jitter worker' });
      const scoreBefore = before.results.find((item) => item.id === skill.id)?.score ?? 0;
      expect(scoreBefore).toBeGreaterThan(0);

      const report = t.service.goalReport({ outcome: 'unmet', sessionId: session.id, host: 'claude-code' });
      expect(report.outcome).toBe('unmet');
      expect(report.reported).toBe(true);
      expect(report.session_id).toBe(session.id);
      expect(report.skill_ids).toEqual([skill.id]);
      expect(report.affected_skills[0]?.strength_before).toBeCloseTo(positive.skill.strength, 12);
      expect(report.affected_skills[0]?.strength_after).toBeLessThan(positive.skill.strength);
      expect(report.affected_skills[0]?.outcome_applied).toBe('not_helped');
      expect(report.ledger_event_id).toMatch(/^evt_/);
      expect(report.signal_key).toMatch(/^[0-9a-f]{32}$/);

      const after = t.service.skillSearch({ project: 'demo', query: 'reintentos backoff jitter worker' });
      const afterItem = after.results.find((item) => item.id === skill.id);
      expect(afterItem?.strength).toBeLessThan(positive.skill.strength);
      expect(afterItem?.score ?? 0).toBeLessThan(scoreBefore);
      const get = t.service.skillGet(skill.id);
      expect(get.outcomes.map((item) => item.outcome)).toEqual(['helped', 'not_helped']);
      expect(get.outcomes[1]?.evidence).toBeNull();

      const ledger = t.service.ledger({ eventType: 'goal_unmet', limit: 20 });
      expect(ledger.events).toHaveLength(1);
      const event = ledger.events[0];
      expect(event?.session_id).toBe(session.id);
      expect(event?.metadata.skill_ids).toEqual([skill.id]);
      expect(event?.metadata.session_id).toBe(session.id);
      expect(typeof event?.metadata.actor_id).toBe('string');
      const serialized = JSON.stringify(ledger);
      expect(serialized).not.toContain(sentinel);
      expect(serialized).not.toContain('GOAL_EVIDENCE_SENTINEL_NOT_IN_LEDGER');
      const dbText = JSON.stringify(t.db.all('SELECT * FROM ledger_events'));
      expect(dbText).not.toContain(sentinel);
      expect(dbText).not.toContain('GOAL_EVIDENCE_SENTINEL_NOT_IN_LEDGER');
      // stats tolera el nuevo tipo de evento sin fallar.
      const stats = t.service.stats();
      expect(stats.ledger.by_type.goal_unmet).toBeGreaterThanOrEqual(1);
    } finally {
      t.close();
    }
  });

  it('memory_session_finalize con goalOutcome=unmet registra la señal una sola vez y es idempotente', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const skill = approvedSkill(t.service);
      const session = t.service.sessionStart({ project: 'demo', host: 'codex' }).session;
      t.service.skillReportOutcome(skill.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        sessionId: session.id,
      });
      const before = t.service.skillGet(skill.id).skill.strength;
      const finalized = t.service.sessionFinalize({
        sessionId: session.id,
        summary: 'Cierre con objetivo no cumplido pese a tools OK.',
        goalOutcome: 'unmet',
      });
      expect(finalized.outcome).toBe('finalized');
      expect(finalized.goal_report?.outcome).toBe('unmet');
      expect(finalized.goal_report?.skill_ids).toEqual([skill.id]);
      expect(finalized.goal_report?.affected_skills[0]?.strength_after).toBeLessThan(before);
      expect(t.service.ledger({ eventType: 'goal_unmet', limit: 20 }).events).toHaveLength(1);

      const retry = t.service.sessionFinalize({
        sessionId: session.id,
        summary: 'No debe aplicarse.',
        goalOutcome: 'unmet',
      });
      expect(retry.already_finalized).toBe(true);
      expect(retry.goal_report).toBeNull();
      expect(t.service.ledger({ eventType: 'goal_unmet', limit: 20 }).events).toHaveLength(1);
      expect(t.service.skillGet(skill.id).outcomes.filter((item) => item.outcome === 'not_helped')).toHaveLength(1);
    } finally {
      t.close();
    }
  });

  it('goalReport con outcome=met es un no-op sin penalización y valida sesiones', () => {
    const t = createTempDb();
    try {
      const skill = approvedSkill(t.service);
      const before = t.service.skillGet(skill.id).skill.strength;
      const met = t.service.goalReport({ outcome: 'met', skillIds: [skill.id] });
      expect(met.outcome).toBe('met');
      expect(met.reported).toBe(false);
      expect(met.affected_skills).toEqual([]);
      expect(t.service.skillGet(skill.id).skill.strength).toBe(before);
      expect(t.service.ledger({ eventType: 'goal_unmet', limit: 20 }).events).toHaveLength(0);
      expect(() => t.service.goalReport({ outcome: 'unmet', sessionId: 'ses_missing' })).toThrow(/Session not found/);
    } finally {
      t.close();
    }
  });
});
