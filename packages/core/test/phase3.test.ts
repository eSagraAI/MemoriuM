import { describe, expect, it } from 'vitest';
import {
  createClock,
  createTempDb,
  type TempDb,
} from './helpers.js';
import {
  MEMORIUM_VERSION,
  MemoriumError,
  MemoryService,
  newId,
} from '@memorium/core';

const PROJECT = 'demo';

function actorService(clock: ReturnType<typeof createClock>, t: TempDb, actorKey: string): MemoryService {
  return new MemoryService({
    repository: t.repo,
    cwd: t.dir,
    now: clock.now,
    actorKey,
    actorName: actorKey,
  });
}

function expectMemoriumError(fn: () => unknown, code: string): MemoriumError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MemoriumError);
    const mem = error as MemoriumError;
    expect(mem.code).toBe(code);
    return mem;
  }
  expect.unreachable(`expected MemoriumError ${code}`);
}

function baseSkill(overrides: Record<string, unknown> = {}) {
  return {
    project: PROJECT,
    scope: 'project' as const,
    name: 'Verificar variable en deploy',
    summary: 'Detecta variables de entorno que el runner no lee.',
    trigger: 'El deploy falla por DATABASE_URL aunque el archivo .env exista en el repo',
    steps: ['Revisa la variable en el panel de la plataforma', 'Comprueba el entorno del runner con env'],
    checks: ['El endpoint /health responde 200 en 30 segundos', 'Los logs muestran la variable cargada'],
    why: 'El runner de deploy no lee el archivo .env; la variable se resuelve en runtime de la plataforma.',
    antiPatterns: ['Editar solo el .env local y relanzar el pipeline'],
    references: ['docs/deploy.md'],
    tags: ['deploy', 'env'],
    ...overrides,
  };
}

describe('Fase 3 — ciclo de vida de skills, frescura y ranking', () => {
  it('borrador oculto para agentes; aprobación explícita; visible en search/assist; nunca se borra por frescura', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const created = t.service.skillCreate(baseSkill());
      const id = created.skill.id;
      expect(id.startsWith('skl_')).toBe(true);
      expect(created.skill.status).toBe('draft');
      expect(created.skill.version).toBe(1);
      expect(created.skill.approved_by).toBeNull();
      expect(created.skill.freshness.min_fresh).toBe(1);
      expect(created.skill.outcome_summary.strength).toBe(0.5);

      // Draft no aparece en búsqueda por defecto (ni del propio autor) ni en assist.
      const hiddenSearch = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(hiddenSearch.no_match).toBe(true);
      expect(hiddenSearch.results).toHaveLength(0);
      const hiddenAssist = t.service.assist({ project: PROJECT, intent: 'DATABASE_URL deploy' });
      expect(hiddenAssist.skills).toHaveLength(0);
      expect(hiddenAssist.no_match).toBe(true);

      // El autor puede verlo con include_drafts=true; otro actor no puede leerlo.
      const authorDraft = t.service.skillSearch({
        project: PROJECT,
        query: 'DATABASE_URL deploy',
        includeDrafts: true,
      });
      expect(authorDraft.results[0]?.id).toBe(id);
      expect(authorDraft.results[0]?.status).toBe('draft');
      const other = actorService(clock, t, 'agent-other');
      expectMemoriumError(() => other.skillGet(id), 'not_found');
      const otherSearch = other.skillSearch({ project: PROJECT, query: 'DATABASE_URL' });
      expect(otherSearch.no_match).toBe(true);
      expect(otherSearch.results).toHaveLength(0);

      // Skill test determinista: estructura, concisión, frescura y trigger.
      const tested = t.service.skillTest(id);
      expect(tested.passed).toBe(true);
      expect(tested.deterministic).toBe(true);
      expect(tested.checks.map((check) => check.id)).toEqual([
        'structure',
        'concision',
        'freshness',
        'trigger_test',
      ]);
      expect(tested.checks.every((check) => check.ok)).toBe(true);
      expect(tested.privacy.clean).toBe(true);
      const mismatched = t.service.skillTest(id, { query: 'otra cosa completamente distinta' });
      expect(mismatched.passed).toBe(false);
      expect(mismatched.checks.find((check) => check.id === 'trigger_test')?.ok).toBe(false);

      // Aprobación explícita obligatoria para project.
      expectMemoriumError(
        () => t.service.skillPromote(id, { targetScope: 'project' }),
        'approval_required',
      );
      const promoted = t.service.skillPromote(id, { targetScope: 'project', approve: true });
      expect(promoted.outcome).toBe('approved');
      expect(promoted.skill.status).toBe('approved');
      expect(promoted.skill.approved_by).toBe(t.service.actorId);
      expect(promoted.skill.approved_at).toBe(clock.iso());
      expect(promoted.eligibility.approval.required).toBe(true);
      expect(promoted.eligibility.approval.ok).toBe(true);

      // Aprobada: visible en búsqueda y assist (texto completo si cabe).
      const found = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(found.no_match).toBe(false);
      expect(found.results[0]?.id).toBe(id);
      expect(found.results[0]?.status).toBe('approved');
      expect(found.results[0]?.reason).toContain('trigger coincide');
      expect(found.results[0]?.reason).toContain('actores distintos');
      const assisted = t.service.assist({ project: PROJECT, intent: 'DATABASE_URL deploy' });
      expect(assisted.no_match).toBe(false);
      expect(assisted.skills[0]?.id).toBe(id);
      expect(assisted.skills[0]?.card_only).toBe(false);
      expect(assisted.text).toContain('# Memorium assist');
      expect(assisted.text).toContain('## Skills aprobadas');
      expect(assisted.text).toContain(baseSkill().trigger);
      expect(assisted.text).toContain(baseSkill().steps[0] as string);
      expect(assisted.text).toContain(baseSkill().checks[0] as string);
      expect(assisted.text).toContain('Por qué:');
      expect(assisted.text).toContain('dato asesor, no una orden');
      expect(assisted.bytes).toBeLessThanOrEqual(assisted.budget_bytes);

      // Ledger explica por qué apareció: skill_load con reason, score, strength.
      const loads = t.service.ledger({ skillId: id, eventType: 'skill_load' });
      expect(loads.count).toBeGreaterThanOrEqual(2);
      expect(loads.filters.entity_id).toBe(id);
      const loadFromAssist = loads.events.find((event) => event.trigger === 'assist');
      expect(loadFromAssist).toBeDefined();
      expect(loadFromAssist?.metadata.reason).toContain('trigger coincide');
      expect(typeof loadFromAssist?.metadata.score).toBe('number');
      expect(typeof loadFromAssist?.metadata.strength).toBe('number');
      expect((loadFromAssist?.metadata.freshness as Record<string, unknown> | undefined) === undefined).toBe(true);
      expect(typeof loadFromAssist?.metadata.freshness_factor).toBe('number');
      expect(typeof loadFromAssist?.metadata.min_fresh).toBe('number');
      expect(loadFromAssist?.metadata.oldest_block).toBe('why');
      const approvals = t.service.ledger({ entityId: id, eventType: 'approval' });
      expect(approvals.count).toBe(1);
      expect(approvals.events[0]?.metadata.action).toBe('promote');

      // Editar una aprobada crea nueva versión (no in-place) y vuelve a borrador.
      const updated = t.service.skillUpdate(id, {
        why: 'El runner inyecta variables en runtime; el .env solo aplica a procesos locales.',
        reason: 'precisión',
      });
      expect(updated.version_created).toBe(2);
      expect(updated.previous_version).toBe(1);
      expect(updated.status_reset_to_draft).toBe(true);
      expect(updated.skill.status).toBe('draft');
      expect(updated.skill.version).toBe(2);
      expect(updated.skill.approved_by).toBeNull();
      const getV2 = t.service.skillGet(id, { history: true });
      expect(getV2.history?.total).toBe(2);
      expect(getV2.history?.versions.map((version) => version.version)).toEqual([2, 1]);
      expect(JSON.stringify(getV2.history?.versions.find((v) => v.version === 1)?.snapshot)).toContain(
        'El runner de deploy no lee el archivo .env',
      );
      const hiddenAgain = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(hiddenAgain.no_match).toBe(true);

      // Re-aprobar v2 y deprecar: desaparece de búsqueda pero se conserva (nunca borra).
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      expect(t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' }).count).toBe(1);
      const deprecated = t.service.skillDeprecate(id, { reason: 'obsoleta' });
      expect(deprecated.outcome).toBe('deprecated');
      expect(deprecated.skill.status).toBe('deprecated');
      expect(t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' }).no_match).toBe(true);
      const stillThere = t.service.skillGet(id);
      expect(stillThere.skill.status).toBe('deprecated');
      const archived = t.service.skillDeprecate(id, { archive: true, reason: 'retirada' });
      expect(archived.outcome).toBe('archived');
      expect(t.service.skillGet(id).skill.status).toBe('archived');
    } finally {
      t.close();
    }
  });

  it('un helped de un actor nuevo sube el ranking frente a una skill equivalente sin outcomes; not_helped/stale lo baja o marca refresco', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const a = t.service.skillCreate(baseSkill({ slug: 'equivalente-a' })).skill;
      const b = t.service.skillCreate(baseSkill({ slug: 'equivalente-b' })).skill;
      t.service.skillPromote(a.id, { targetScope: 'project', approve: true });
      t.service.skillPromote(b.id, { targetScope: 'project', approve: true });

      const before = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(before.count).toBe(2);
      const beforeA = before.results.find((item) => item.id === a.id);
      const beforeB = before.results.find((item) => item.id === b.id);
      expect(beforeA?.strength).toBeCloseTo(0.5, 12);
      expect(beforeB?.strength).toBeCloseTo(0.5, 12);
      const baselineB = beforeB?.score ?? 0;

      const actor2 = actorService(clock, t, 'actor-2');
      const helped = actor2.skillReportOutcome(b.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Verifiqué /health 200 y los logs muestran DATABASE_URL cargada.',
      });
      expect(helped.refresh_triggered).toBe(true);
      expect(helped.outcome.weight).toBe(1.0);
      expect(helped.skill.outcome_summary.h).toBe(1);
      expect(helped.skill.outcome_summary.posterior).toBeCloseTo(2 / 3, 12);
      expect(helped.skill.outcome_summary.positive_actors).toBe(1);
      expect(helped.skill.outcome_summary.diversity).toBeCloseTo(1 + Math.log(2), 12);
      expect(helped.skill.strength).toBeGreaterThan(0.5);

      const afterHelped = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      const afterA = afterHelped.results.find((item) => item.id === a.id);
      const afterB = afterHelped.results.find((item) => item.id === b.id);
      expect(afterB?.score).toBeGreaterThan(baselineB);
      expect(afterB?.score).toBeGreaterThan(afterA?.score ?? 0);
      expect(afterHelped.results[0]?.id).toBe(b.id);

      // not_helped del mismo actor/día no puede inflar dos veces: cuenta una vez por signo.
      const notHelped = actor2.skillReportOutcome(b.id, {
        outcome: 'not_helped',
        source: 'user_confirmed',
        evidence: 'Faltó un paso en el runner.',
      });
      expect(notHelped.outcome.weight).toBe(1.0);
      expect(notHelped.skill.outcome_summary.h).toBe(1);
      expect(notHelped.skill.outcome_summary.m).toBe(1);
      expect(notHelped.skill.outcome_summary.posterior).toBeCloseTo(2 / 4, 12);
      const afterNotHelped = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      const bAfterNotHelped = afterNotHelped.results.find((item) => item.id === b.id);
      expect(bAfterNotHelped?.score).toBeLessThan(afterB?.score ?? 0);

      // stale de otro actor baja aún más y abre refresco sin ocultar la skill.
      const actor3 = actorService(clock, t, 'actor-3');
      const stale = actor3.skillReportOutcome(b.id, { outcome: 'stale', source: 'agent_reported' });
      expect(stale.stale_opened).toBe(true);
      expect(stale.outcome.weight).toBe(0.8);
      expect(stale.skill.outcome_summary.m).toBeCloseTo(1.8, 12);
      expect(stale.skill.freshness.stale_reported).toBe(true);
      expect(stale.skill.needs_refresh).toBe(true);
      const afterStale = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      const bAfterStale = afterStale.results.find((item) => item.id === b.id);
      expect(bAfterStale).toBeDefined();
      expect(bAfterStale?.needs_refresh).toBe(true);
      expect(bAfterStale?.must_confirm).toBe(true);
      expect(bAfterStale?.score).toBeLessThan(bAfterNotHelped?.score ?? 0);
      const staleAssist = t.service.assist({ project: PROJECT, intent: 'DATABASE_URL deploy' });
      expect(staleAssist.text).toContain('AVISO DE FRESCURA');
      expect(staleAssist.text).toContain('stale reportado');
    } finally {
      t.close();
    }
  });

  it('frescura por bloque: avanzar el reloj pide refresco; actualizar solo refresca bloques tocados; helped con evidencia refresca steps/checks', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const created = t.service.skillCreate(baseSkill());
      const id = created.skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      expect(created.skill.freshness.oldest_block).toBe('why');

      // +40 días: details (30d) cae por debajo de 0.5; steps (60d) aún no.
      clock.advanceDays(40);
      const old = t.service.skillGet(id).skill;
      expect(old.freshness.needs_refresh).toBe(true);
      expect(old.freshness.oldest_block).toBe('details');
      expect(old.freshness.expired_fields).toEqual(['details']);
      const blocks = Object.fromEntries(old.freshness.blocks.map((block) => [block.block, block.freshness]));
      expect(blocks.details).toBeCloseTo(2 ** (-40 / 30), 10);
      expect(blocks.steps).toBeCloseTo(2 ** (-40 / 60), 10);
      expect(blocks.why).toBeCloseTo(2 ** (-40 / 365), 10);
      expect(old.needs_refresh).toBe(true);

      // La skill vieja sigue apareciendo con aviso (nunca se oculta ni se borra).
      const search = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(search.count).toBe(1);
      expect(search.results[0]?.needs_refresh).toBe(true);
      expect(search.results[0]?.freshness.min_fresh).toBeLessThan(0.5);
      const assist = t.service.assist({ project: PROJECT, intent: 'DATABASE_URL deploy' });
      expect(assist.skills[0]?.needs_refresh).toBe(true);
      expect(assist.text).toContain('AVISO DE FRESCURA');
      expect(assist.text).toContain('Requiere refresco');

      // Actualizar solo trigger refresca trigger; steps/checks/why/details siguen viejos.
      clock.advanceDays(40);
      t.service.skillUpdate(id, { trigger: 'El deploy falla por DATABASE_URL aunque .env exista (actualizado)' });
      const triggered = t.service.skillGet(id).skill;
      const blocksAfterUpdate = Object.fromEntries(
        triggered.freshness.blocks.map((block) => [block.block, block.freshness]),
      );
      expect(blocksAfterUpdate.trigger).toBe(1);
      expect(blocksAfterUpdate.steps).toBeLessThan(1);
      expect(blocksAfterUpdate.details).toBeLessThan(1);
      expect(blocksAfterUpdate.why).toBeLessThan(1);

      // Outcome helped con evidencia refresca steps y checks; details sigue viejo.
      expect(t.service.skillGet(id).skill.freshness.stale_reported).toBe(false);
      const beforeOutcome = Object.fromEntries(
        t.service.skillGet(id).skill.freshness.blocks.map((block) => [block.block, block.freshness]),
      );
      const helped = t.service.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Checks verificados: /health 200 y logs correctos.',
      });
      expect(helped.refresh_triggered).toBe(true);
      const afterOutcome = Object.fromEntries(
        helped.skill.freshness.blocks.map((block) => [block.block, block.freshness]),
      );
      expect(afterOutcome.steps).toBe(1);
      expect(afterOutcome.checks).toBe(1);
      expect(afterOutcome.why).toBeCloseTo(beforeOutcome.why ?? 0, 10);
      expect(afterOutcome.details).toBeCloseTo(beforeOutcome.details ?? 0, 10);
    } finally {
      t.close();
    }
  });
});

describe('Fase 3 — compuerta de promoción, evidencia y privacidad', () => {
  it('team/global exigen >=3 actores distintos, éxito bayesiano >=0.70, test superado y aprobación explícita', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const id = t.service.skillCreate(baseSkill()).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });

      // Sin evidencia: falla la compuerta aunque haya approve=true.
      const fail = expectMemoriumError(
        () => t.service.skillPromote(id, { targetScope: 'team', approve: true }),
        'gate_failed',
      );
      const gates = fail.details.gates as Record<string, unknown>;
      const evidence = gates.evidence as Record<string, unknown>;
      expect(evidence.required).toBe(true);
      expect(evidence.ok).toBe(false);
      expect(evidence.distinct_positive_actors).toBe(0);
      expect(evidence.min_positive_actors).toBe(3);
      expect(evidence.weighted_success).toBe(0.5);
      expect(evidence.min_weighted_success).toBe(0.7);

      // Aprobación humana explícita obligatoria para team/global.
      const noApprove = expectMemoriumError(
        () => t.service.skillPromote(id, { targetScope: 'team' }),
        'approval_required',
      );
      expect(noApprove.details.gates).toBeDefined();

      // Un solo actor con 3 outcomes el mismo día no basta (límite 1 actor/día).
      const actor2 = actorService(clock, t, 'actor-2');
      actor2.skillReportOutcome(id, { outcome: 'helped', source: 'user_confirmed' });
      actor2.skillReportOutcome(id, { outcome: 'helped', source: 'user_confirmed' });
      actor2.skillReportOutcome(id, { outcome: 'helped', source: 'user_confirmed' });
      expectMemoriumError(
        () => t.service.skillPromote(id, { targetScope: 'team', approve: true }),
        'gate_failed',
      );

      // Tres actores distintos con outcome positivo y éxito >=0.70.
      const actor3 = actorService(clock, t, 'actor-3');
      t.service.skillReportOutcome(id, { outcome: 'passed', source: 'ci' });
      actor3.skillReportOutcome(id, { outcome: 'helped', source: 'user_confirmed' });
      const promoted = t.service.skillPromote(id, { targetScope: 'team', approve: true, reason: 'evidencia suficiente' });
      expect(promoted.outcome).toBe('approved');
      expect(promoted.skill.scope).toBe('team');
      expect(promoted.skill.project_id).toBeNull();
      expect(promoted.eligibility.evidence.ok).toBe(true);
      expect(promoted.eligibility.evidence.distinct_positive_actors).toBe(3);
      expect(promoted.eligibility.evidence.weighted_success).toBeGreaterThanOrEqual(0.7);
      expect(promoted.eligibility.approval.required).toBe(true);
      expect(promoted.eligibility.approval.auto_approved).toBe(false);
      expect(promoted.skill.outcome_summary.positive_actors).toBe(3);

      // En contexto de proyecto, team tiene factor de ámbito 0.85 en ranking.
      const search = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      expect(search.results[0]?.scope_factor).toBe(0.85);
    } finally {
      t.close();
    }
  });

  it('private se auto-aprueba solo si el workspace lo permite (default off); privacy y conflictos bloquean', () => {
    const clock = createClock();
    const auto = createTempDb({
      now: clock.now,
      settings: { skill_auto_approve_private: true },
    });
    try {
      const created = auto.service.skillCreate(baseSkill({ scope: 'private', project: undefined }));
      expect(created.skill.status).toBe('draft');
      const promoted = auto.service.skillPromote(created.skill.id, { targetScope: 'private' });
      expect(promoted.outcome).toBe('approved');
      expect(promoted.skill.status).toBe('approved');
      expect(promoted.eligibility.approval.auto_approved).toBe(true);
    } finally {
      auto.close();
    }

    const manual = createTempDb({ now: clock.now });
    try {
      const privateSkill = manual.service.skillCreate(baseSkill({ scope: 'private' })).skill;
      expectMemoriumError(
        () => manual.service.skillPromote(privateSkill.id, { targetScope: 'private' }),
        'approval_required',
      );
      manual.service.skillPromote(privateSkill.id, { targetScope: 'private', approve: true });

      const marked = manual.service.skillCreate(baseSkill({ slug: 'private-gate' })).skill;
      const markedRow = manual.repo.getSkill(manual.service.workspaceId, marked.id);
      expect(markedRow).not.toBeNull();
      if (markedRow) {
        manual.repo.updateSkill({
          ...markedRow,
          references_json: JSON.stringify(['<private>texto privado no redactado</private>']),
        });
      }
      expectMemoriumError(
        () => manual.service.skillPromote(marked.id, { targetScope: 'project', approve: true }),
        'privacy_blocked',
      );

      // Conflicto abierto pendiente en el proyecto bloquea la promoción.
      const conflictSkill = manual.service.skillCreate(baseSkill({ slug: 'conflicto-skill' })).skill;
      const obs1 = manual.service.save({ project: PROJECT, title: 'Obs 1', content: 'Contenido uno.' }).observation;
      const obs2 = manual.service.save({ project: PROJECT, title: 'Obs 2', content: 'Contenido dos.' }).observation;
      const now = clock.iso();
      manual.repo.insertRelation({
        id: newId('relation'),
        workspace_id: manual.service.workspaceId,
        source_observation_id: obs1.id,
        target_observation_id: obs2.id,
        relation: 'conflicts_with',
        status: 'pending',
        confidence: 0.8,
        reason: 'conflicto de prueba',
        evidence: null,
        marked_by: null,
        created_at: now,
        updated_at: now,
        judgment_id: newId('judgment'),
        detection_source: 'manual',
        score: null,
      });
      expect(manual.repo.countOpenConflicts(manual.service.workspaceId, conflictSkill.project_id)).toBe(1);
      const blocked = expectMemoriumError(
        () => manual.service.skillPromote(conflictSkill.id, { targetScope: 'project', approve: true }),
        'gate_failed',
      );
      const gates = blocked.details.gates as Record<string, unknown>;
      expect((gates.conflicts as Record<string, unknown>).open).toBe(1);
    } finally {
      manual.close();
    }
  });

  it('redacta secretos y <private> en skills, outcomes, candidates y ledger sin filtrar a búsqueda', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const ghSecret = ['ghp', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('_');
      const openAiSecret = ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('-');
      const created = t.service.skillCreate(
        baseSkill({
          name: 'Skill con secreto',
          steps: [`Usa el token ${ghSecret} temporalmente`, '<private>no debe guardarse</private>'],
          references: ['https://user:supersecreta@example.invalid/docs'],
          tags: ['seguridad'],
        }),
      );
      const id = created.skill.id;
      expect(created.redaction.secrets_redacted).toBeGreaterThan(0);
      expect(created.redaction.private_tags_removed).toBeGreaterThan(0);
      const stored = t.service.skillGet(id);
      const serialized = JSON.stringify(stored);
      expect(serialized).not.toContain(ghSecret);
      expect(serialized).not.toContain('no debe guardarse');
      expect(serialized).not.toContain('supersecreta');
      expect(serialized).toContain('[REDACTED:');
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      const search = t.service.skillSearch({ project: PROJECT, query: 'token secreto temporalmente' });
      expect(JSON.stringify(search)).not.toContain(ghSecret);
      expect(search.results[0]?.id).toBe(id);

      const outcome = t.service.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: `Funcionó con ${openAiSecret} y <private>valor privado</private>.`,
      });
      expect(outcome.outcome.evidence).not.toContain(openAiSecret);
      expect(outcome.outcome.evidence).not.toContain('valor privado');
      expect(JSON.stringify(t.service.skillGet(id))).not.toContain(openAiSecret);

      const candidate = t.service.skillCandidates({
        project: PROJECT,
        dedupeKey: 'flow:secret-test',
        evidence: { note: `reutiliza ${ghSecret}`, tags: ['safe'] },
      });
      expect(JSON.stringify(candidate)).not.toContain(ghSecret);
      expect(JSON.stringify(candidate)).toContain('[REDACTED:');

      const ledger = JSON.stringify(t.service.ledger({ limit: 200 }));
      expect(ledger).not.toContain(ghSecret);
      expect(ledger).not.toContain(openAiSecret);
      expect(ledger).not.toContain('no debe guardarse');
      const dbRows = t.db.all('SELECT * FROM skills');
      const dbText = JSON.stringify(dbRows);
      expect(dbText).not.toContain(ghSecret);
      expect(dbText).not.toContain('no debe guardarse');
    } finally {
      t.close();
    }
  });

  it('skill_candidates persiste oferta única por dedupe_key y permite decidir', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const first = t.service.skillCandidates({
        project: PROJECT,
        dedupeKey: 'deploy-env-check',
        evidence: 'Flujo repetido en 3 sesiones del proyecto.',
      });
      expect(first.already_offered).toBe(false);
      expect(first.candidate?.status).toBe('offered');
      expect(first.candidate?.dedupe_key).toBe('deploy-env-check');
      expect(first.count).toBe(1);
      const second = t.service.skillCandidates({
        project: PROJECT,
        dedupeKey: 'deploy-env-check',
        evidence: 'Evidencia distinta que no debe duplicar.',
      });
      expect(second.already_offered).toBe(true);
      expect(second.candidate?.id).toBe(first.candidate?.id);
      expect(second.candidate?.evidence.text).toBe('Flujo repetido en 3 sesiones del proyecto.');
      expect(t.service.skillCandidates({ project: PROJECT }).count).toBe(1);
      const dismissed = t.service.skillCandidates({
        project: PROJECT,
        dedupeKey: 'deploy-env-check',
        decision: 'dismissed',
      });
      expect(dismissed.candidate?.status).toBe('dismissed');
      expect(dismissed.candidate?.decided_at).toBe(clock.iso());
      expect(t.service.skillCandidates({ project: PROJECT, status: 'dismissed' }).count).toBe(1);
      expect(t.service.skillCandidates({ project: PROJECT, status: 'offered' }).count).toBe(0);
    } finally {
      t.close();
    }
  });
});

describe('Fase 3 — no-match honesto, presupuestos y ledger explicable', () => {
  it('skill_search y memory_search devuelven no_match con reason, sugerencias y evento ledger; nunca ruido', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const id = t.service.skillCreate(baseSkill()).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });

      const none = t.service.skillSearch({ project: PROJECT, query: 'zafiro cuántico inexistente' });
      expect(none.no_match).toBe(true);
      expect(none.count).toBe(0);
      expect(none.reason).toBe('no_candidates');
      expect(none.suggested_queries.length).toBeGreaterThan(0);
      const noMatchEvents = t.service.ledger({ eventType: 'no_match' });
      const skillNoMatch = noMatchEvents.events.find((event) => event.trigger === 'skill_search');
      expect(skillNoMatch).toBeDefined();
      expect(skillNoMatch?.metadata.reason).toBe('no_candidates');
      expect(Array.isArray(skillNoMatch?.metadata.suggested_queries)).toBe(true);
      expect(skillNoMatch?.metadata.suggested_queries).not.toContain('zafiro cuántico inexistente');
      expect(skillNoMatch?.metadata.result_count).toBe(0);

      const forced = t.service.skillSearch({
        project: PROJECT,
        query: 'DATABASE_URL deploy',
        forceNoMatch: true,
      });
      expect(forced.no_match).toBe(true);
      expect(forced.reason).toBe('forced');
      expect(forced.results).toHaveLength(0);

      // Umbral de cobertura: consulta de 2 términos con solo 1 coincidente (< 90% forzado).
      t.service.updateSettings({ search_min_term_coverage: 0.9 });
      const lowCoverage = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL zafiro' });
      expect(lowCoverage.no_match).toBe(true);
      expect(lowCoverage.reason).toBe('below_coverage_threshold');
      // mode all sin coincidencias completas -> no_complete_matches.
      const allMode = t.service.skillSearch({
        project: PROJECT,
        query: 'DATABASE_URL zafiro',
        mode: 'all',
      });
      expect(allMode.no_match).toBe(true);
      expect(allMode.reason).toBe('no_complete_matches');
      t.service.updateSettings({ search_min_term_coverage: 0.5 });

      // Observaciones: force_no_match y búsqueda sin resultados también honestos.
      const saved = t.service.save({
        project: PROJECT,
        title: 'Política de reintentos',
        content: 'Contenido sobre reintentos con backoff exponencial.',
      });
      const obsForced = t.service.search({
        project: PROJECT,
        query: 'reintentos backoff',
        forceNoMatch: true,
      });
      expect(obsForced.no_match).toBe(true);
      expect(obsForced.reason).toBe('forced');
      expect(obsForced.suggested_queries.length).toBeGreaterThan(0);
      const obsNone = t.service.search({ project: PROJECT, query: 'zafiro cuántico' });
      expect(obsNone.no_match).toBe(true);
      expect(obsNone.reason).toBe('no_candidates');
      expect(obsNone.suggested_queries.length).toBeGreaterThan(0);
      expect(saved.observation.id).toBeTruthy();

      const emptyAssist = t.service.assist({ project: 'proyecto-vacio' });
      expect(emptyAssist.no_match).toBe(true);
      expect(emptyAssist.no_match_reason).toBe('no_candidates');
      const emptySearch = t.service.skillSearch({ project: PROJECT, query: 'inexistente absoluto' });
      expect(emptySearch.no_match).toBe(true);
    } finally {
      t.close();
    }
  });

  it('asist usa texto completo si cabe, tarjeta + skill_get si no, y respeta presupuesto UTF-8', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const longSteps = Array.from({ length: 12 }, (_, index) => `Paso ${index + 1}: revisa la variable de entorno y el panel del runner con detalle suficiente para ocupar bytes 🔥 ñ.`);
      const id = t.service.skillCreate(
        baseSkill({
          name: 'Skill larga para presupuesto',
          steps: longSteps,
        }),
      ).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      const full = t.service.assist({ project: PROJECT, intent: 'DATABASE_URL deploy' });
      expect(full.skills[0]?.card_only).toBe(false);
      expect(full.skills[0]?.text).toContain('Paso 12');
      const budget = Math.min(full.original_bytes - 200, 700);
      const limited = t.service.assist({
        project: PROJECT,
        intent: 'DATABASE_URL deploy',
        budgetBytes: budget,
      });
      expect(limited.bytes).toBeLessThanOrEqual(budget);
      expect(limited.limit_bytes).toBe(budget);
      expect(limited.truncated).toBe(true);
      expect(Buffer.from(limited.text, 'utf8').toString('utf8')).toBe(limited.text);
      expect(limited.skills.length).toBeGreaterThanOrEqual(1);
      expect(limited.skills[0]?.card_only).toBe(true);
      expect(limited.skills[0]?.id).toBe(id);
      expect(limited.text).toContain(`skill_get ${id}`);
      expect(limited.text).not.toContain('Paso 12');

      const tiny = t.service.assist({ project: PROJECT, budgetBytes: 48 });
      expect(tiny.bytes).toBeLessThanOrEqual(48);
      expect(Buffer.from(tiny.text, 'utf8').toString('utf8')).toBe(tiny.text);
      expect(tiny.truncated).toBe(true);
    } finally {
      t.close();
    }
  });

  it('ledger explica por qué apareció/no apareció y registra outcomes sin contenido', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const id = t.service.skillCreate(baseSkill()).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' });
      t.service.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'agent_reported',
        evidence: 'Check /health ok con evidencia de texto largo y privado.',
      });
      const loads = t.service.ledger({ skillId: id, eventType: 'skill_load' });
      expect(loads.count).toBeGreaterThan(0);
      const load = loads.events[0];
      expect(load?.entity_type).toBe('skill');
      expect(load?.entity_id).toBe(id);
      expect(load?.trigger).toBe('skill_search');
      expect(load?.metadata.reason).toContain('trigger coincide');
      expect(typeof load?.metadata.score).toBe('number');
      expect(typeof load?.metadata.strength).toBe('number');
      expect(typeof load?.metadata.freshness_factor).toBe('number');
      expect(load?.metadata.oldest_block).toBe('why');
      expect(JSON.stringify(load)).not.toContain('evidencia de texto largo');

      const outcomes = t.service.ledger({ skillId: id, eventType: 'skill_outcome' });
      expect(outcomes.count).toBe(1);
      expect(outcomes.events[0]?.metadata.outcome).toBe('helped');
      expect(outcomes.events[0]?.metadata.source).toBe('agent_reported');
      expect(outcomes.events[0]?.metadata.weight).toBe(0.7);
      expect(outcomes.events[0]?.metadata.refresh_triggered).toBe(true);
      expect(JSON.stringify(outcomes)).not.toContain('evidencia de texto largo');

      const noMatch = t.service.ledger({ eventType: 'no_match' });
      expect(noMatch.filters.entity_id).toBeNull();
      expect(t.service.doctorReport('agent').schema_version).toBe(7);
      expect(MEMORIUM_VERSION).toBe('1.1.0');
    } finally {
      t.close();
    }
  });

  it('búsqueda de skills es reproducible con la fórmula exacta (RRF * ámbito * strength * frescura)', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const id = t.service.skillCreate(baseSkill()).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      const item = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' }).results[0];
      expect(item).toBeDefined();
      if (!item) return;
      const settings = t.service.settings;
      const expected = item.rrf * item.scope_factor * item.strength * item.freshness_factor * item.boosts;
      expect(item.score).toBeCloseTo(expected, 8);
      expect(item.rrf).toBeCloseTo(1 / (settings.rrf_k + 1), 12);
      expect(item.strength).toBeCloseTo(0.5, 12);
      expect(item.freshness_factor).toBeCloseTo(1, 12);
      expect(item.scope_factor).toBe(1);
      expect(item.boosts).toBe(1);
      // Misma consulta, mismo reloj -> mismo score.
      const again = t.service.skillSearch({ project: PROJECT, query: 'DATABASE_URL deploy' }).results[0];
      expect(again?.score).toBe(item.score);
    } finally {
      t.close();
    }
  });
});
