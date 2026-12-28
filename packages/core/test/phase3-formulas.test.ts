import { describe, expect, it } from 'vitest';
import {
  aggregateSkillOutcomes,
  blockFreshness,
  computeSkillFreshness,
  DEFAULT_SETTINGS,
  freshnessFactor,
  freshnessScore,
  observationBoost,
  observationFreshnessScore,
  outcomeContribution,
  rrfScore,
  skillFinalScore,
  skillScopeFactor,
} from '@memorium/core';

const NOW = '2026-12-26T12:00:00.000Z';

function outcome(
  actor: string,
  kind: 'helped' | 'not_helped' | 'stale' | 'passed' | 'failed',
  source: 'user_confirmed' | 'agent_reported' | 'inferred' | 'ci',
  createdAt = NOW,
  sessionId?: string,
) {
  return {
    actor_id: actor,
    outcome: kind,
    source,
    created_at: createdAt,
    ...(sessionId !== undefined ? { session_id: sessionId } : {}),
  };
}

describe('Fórmulas de juicio v1', () => {
  it('mantiene los valores por defecto v1 congelados', () => {
    expect(DEFAULT_SETTINGS.skill_freshness_half_lives_days).toEqual({
      why: 365,
      trigger: 180,
      steps: 60,
      checks: 180,
      details: 30,
    });
    expect(DEFAULT_SETTINGS.skill_consensus_weight).toBe(0.5);
    expect(DEFAULT_SETTINGS.outcome_weights).toEqual({
      positive: { user_confirmed: 1.0, ci: 1.0, agent_reported: 0.7, inferred: 0.4 },
      negative: { user_confirmed: 1.0, ci: 0.8, agent_reported: 0.7, inferred: 0.4 },
      stale: 0.8,
    });
    expect(DEFAULT_SETTINGS.skill_recency_half_life_days).toBe(90);
    expect(DEFAULT_SETTINGS.skill_freshness_floor).toBe(0.3);
    expect(DEFAULT_SETTINGS.skill_freshness_weight).toBe(0.7);
    expect(DEFAULT_SETTINGS.skill_needs_refresh_threshold).toBe(0.5);
    expect(DEFAULT_SETTINGS.rrf_k).toBe(60);
    expect(DEFAULT_SETTINGS.skill_scope_factor_shared).toBe(0.85);
    expect(DEFAULT_SETTINGS.search_min_term_coverage).toBe(0.5);
    expect(DEFAULT_SETTINGS.skill_promote_min_positive_actors).toBe(3);
    expect(DEFAULT_SETTINGS.skill_promote_min_weighted_success).toBe(0.7);
  });

  it('weights por outcome/source coinciden con la tabla de arquitectura', () => {
    const s = DEFAULT_SETTINGS;
    expect(outcomeContribution('helped', 'user_confirmed', s)).toEqual({ sign: 'positive', weight: 1.0 });
    expect(outcomeContribution('passed', 'ci', s)).toEqual({ sign: 'positive', weight: 1.0 });
    expect(outcomeContribution('helped', 'agent_reported', s)).toEqual({ sign: 'positive', weight: 0.7 });
    expect(outcomeContribution('helped', 'inferred', s)).toEqual({ sign: 'positive', weight: 0.4 });
    expect(outcomeContribution('not_helped', 'user_confirmed', s)).toEqual({ sign: 'negative', weight: 1.0 });
    expect(outcomeContribution('not_helped', 'agent_reported', s)).toEqual({ sign: 'negative', weight: 0.7 });
    expect(outcomeContribution('not_helped', 'inferred', s)).toEqual({ sign: 'negative', weight: 0.4 });
    expect(outcomeContribution('stale', 'any_source' as never, s)).toEqual({ sign: 'negative', weight: 0.8 });
    expect(outcomeContribution('failed', 'ci', s)).toEqual({ sign: 'negative', weight: 0.8 });
  });

  it('cada actor cuenta como máximo una vez por skill y día (h/m) y calcula posterior, diversidad y recencia', () => {
    const s = DEFAULT_SETTINGS;
    // Un actor repite helped 3 veces el mismo día -> cuenta una vez (peso máximo 1.0).
    const sameDay = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed'),
        outcome('act_a', 'helped', 'user_confirmed'),
        outcome('act_a', 'helped', 'inferred'),
      ],
      s,
      NOW,
    );
    expect(sameDay.h).toBe(1.0);
    expect(sameDay.m).toBe(0);
    expect(sameDay.posterior).toBe((1 + 1) / (1 + 0 + 2));
    expect(sameDay.positive_actors).toBe(1);
    expect(sameDay.positive_sessions).toBe(0);
    expect(sameDay.positive_actor_days).toBe(1);
    expect(sameDay.diversity).toBeCloseTo(1 + Math.log(2), 12);
    expect(sameDay.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);
    expect(sameDay.recency).toBe(1);
    expect(sameDay.strength).toBeCloseTo(
      (2 / 3) * (1 + Math.log(2)) * (1 + 0.5 * Math.log(2)) * 1,
      12,
    );

    // Sin outcomes: posterior 0.5, diversity 1, consensus 1, recency 1, strength 0.5.
    const none = aggregateSkillOutcomes([], s, NOW);
    expect(none.posterior).toBe(0.5);
    expect(none.diversity).toBe(1);
    expect(none.consensus).toBe(1);
    expect(none.recency).toBe(1);
    expect(none.strength).toBe(0.5);

    // Día distinto del mismo actor cuenta de nuevo; actores distintos suman y aumentan diversidad.
    const nextDay = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed', '2026-12-26T08:00:00.000Z'),
        outcome('act_a', 'helped', 'agent_reported', '2026-12-27T08:00:00.000Z'),
        outcome('act_b', 'passed', 'ci', '2026-12-26T09:00:00.000Z'),
        outcome('act_c', 'helped', 'inferred', '2026-12-26T10:00:00.000Z'),
      ],
      s,
      '2026-12-27T08:00:00.000Z',
    );
    expect(nextDay.h).toBeCloseTo(1.0 + 0.7 + 1.0 + 0.4, 12);
    expect(nextDay.positive_actors).toBe(3);
    expect(nextDay.positive_actor_days).toBe(4);
    expect(nextDay.positive_sessions).toBe(0);
    expect(nextDay.diversity).toBeCloseTo(1 + Math.log(1 + 3), 12);
    expect(nextDay.consensus).toBeCloseTo(1 + 0.5 * Math.log(1 + 3), 12);
    expect(nextDay.recency).toBe(1);
    expect(nextDay.strength).toBeCloseTo(
      ((nextDay.h + 1) / (nextDay.h + 0 + 2)) *
        nextDay.diversity *
        nextDay.consensus *
        1,
      12,
    );

    // Negativos: mismo actor/día cuenta como máximo una vez por signo; h y m separados.
    const mixed = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed'),
        outcome('act_a', 'not_helped', 'user_confirmed'),
        outcome('act_a', 'stale', 'user_confirmed'),
        outcome('act_b', 'failed', 'ci'),
        outcome('act_b', 'not_helped', 'inferred'),
      ],
      s,
      NOW,
    );
    expect(mixed.h).toBe(1.0);
    expect(mixed.m).toBeCloseTo(1.0 + 0.8, 12);
    expect(mixed.posterior).toBeCloseTo((1 + 1) / (1 + 1.8 + 2), 12);
    expect(mixed.positive_actors).toBe(1);
    expect(mixed.diversity).toBeCloseTo(1 + Math.log(2), 12);
    expect(mixed.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);

    // Consenso: varios agentes/sesiones independientes pesan más que repetir el mismo actor.
    const sameActorTwoDays = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed', '2026-12-25T08:00:00.000Z'),
        outcome('act_a', 'helped', 'user_confirmed', '2026-12-26T08:00:00.000Z'),
      ],
      s,
      NOW,
    );
    const twoActorsOneDay = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed', '2026-12-26T08:00:00.000Z'),
        outcome('act_b', 'helped', 'user_confirmed', '2026-12-26T08:00:00.000Z'),
      ],
      s,
      NOW,
    );
    expect(twoActorsOneDay.positive_actors).toBe(2);
    expect(sameActorTwoDays.positive_actors).toBe(1);
    expect(sameActorTwoDays.positive_actor_days).toBe(2);
    expect(twoActorsOneDay.strength).toBeGreaterThan(sameActorTwoDays.strength);
    expect(twoActorsOneDay.consensus).toBeCloseTo(1 + 0.5 * Math.log(3), 12);
    expect(sameActorTwoDays.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);

    // Sesiones independientes del mismo actor suman 0.5 cada una extra; repetir sesión no.
    const twoSessions = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed', NOW, 'ses_1'),
        outcome('act_a', 'helped', 'user_confirmed', NOW, 'ses_2'),
      ],
      s,
      NOW,
    );
    const oneSession = aggregateSkillOutcomes(
      [
        outcome('act_a', 'helped', 'user_confirmed', NOW, 'ses_1'),
        outcome('act_a', 'helped', 'user_confirmed', NOW, 'ses_1'),
      ],
      s,
      NOW,
    );
    expect(twoSessions.positive_sessions).toBe(2);
    expect(oneSession.positive_sessions).toBe(1);
    expect(twoSessions.consensus).toBeCloseTo(1 + 0.5 * Math.log(2.5), 12);
    expect(oneSession.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);
    expect(twoSessions.strength).toBeGreaterThan(oneSession.strength);

    // Recencia a 90 días: 0.5 + 0.5 * 2^-1 = 0.75.
    const old = aggregateSkillOutcomes(
      [outcome('act_a', 'helped', 'user_confirmed', '2026-09-27T12:00:00.000Z')],
      s,
      NOW,
    );
    expect(old.recency).toBeCloseTo(0.75, 12);
  });

  it('frescura por bloque, semividas, min_fresh, needs_refresh y factor con suelo', () => {
    const s = DEFAULT_SETTINGS;
    const fresh = computeSkillFreshness(
      {
        why: NOW,
        trigger: NOW,
        steps: NOW,
        checks: NOW,
        details: NOW,
      },
      NOW,
      NOW,
      s,
    );
    expect(fresh.min_fresh).toBe(1);
    expect(fresh.needs_refresh).toBe(false);
    expect(fresh.blocks.every((block) => block.needs_refresh === false)).toBe(true);
    expect(freshFactorValue(fresh.min_fresh, s)).toBe(1);
    expect(freshFactorValue(0, s)).toBe(0.3);
    expect(freshFactorValue(0.5, s)).toBeCloseTo(0.3 + 0.7 * 0.5, 12);

    // 90 días: why=2^(-90/365), trigger/checks=2^-0.5, steps=2^(-90/60), details=2^-3.
    const now90 = '2027-03-26T12:00:00.000Z';
    const old = computeSkillFreshness({ why: NOW, trigger: NOW, steps: NOW, checks: NOW, details: NOW }, NOW, now90, s);
    const byBlock = Object.fromEntries(old.blocks.map((block) => [block.block, block.freshness]));
    expect(byBlock.why).toBeCloseTo(2 ** (-90 / 365), 12);
    expect(byBlock.trigger).toBeCloseTo(2 ** (-90 / 180), 12);
    expect(byBlock.steps).toBeCloseTo(2 ** (-90 / 60), 12);
    expect(byBlock.checks).toBeCloseTo(2 ** (-90 / 180), 12);
    expect(byBlock.details).toBeCloseTo(2 ** (-90 / 30), 12);
    expect(old.oldest_block).toBe('details');
    expect(old.min_fresh).toBeCloseTo(2 ** (-3), 12);
    expect(old.needs_refresh).toBe(true);
    expect(old.state).toBe('needs_refresh');
    const oldFlags = Object.fromEntries(old.blocks.map((block) => [block.block, block.needs_refresh]));
    expect(oldFlags).toEqual({ why: false, trigger: false, steps: true, checks: false, details: true });
    expect(old.expired_fields).toEqual(['steps', 'details']);
    const oldBlocks = Object.fromEntries(old.blocks.map((block) => [block.block, block]));
    expect(oldBlocks.why?.state).toBe('fresh');
    expect(oldBlocks.details?.state).toBe('expired');
    expect(oldBlocks.details?.reason).toContain('expired');
    expect(oldBlocks.details?.reason).toContain('threshold 0.50');

    // Justo antes de 30 días details sigue >= 0.5? 2^(-29/30)=0.5116 > 0.5; a 31 días < 0.5.
    const now29 = '2027-01-24T12:00:00.000Z';
    const at29 = computeSkillFreshness({ why: NOW, trigger: NOW, steps: NOW, checks: NOW, details: NOW }, NOW, now29, s);
    expect(at29.min_fresh).toBeGreaterThan(0.5);
    expect(at29.needs_refresh).toBe(false);
    expect(at29.blocks.every((block) => block.needs_refresh === false)).toBe(true);
    expect(at29.expired_fields).toEqual([]);
    const now31 = '2027-01-26T12:00:00.000Z';
    const at31 = computeSkillFreshness({ why: NOW, trigger: NOW, steps: NOW, checks: NOW, details: NOW }, NOW, now31, s);
    expect(at31.min_fresh).toBeLessThan(0.5);
    expect(at31.needs_refresh).toBe(true);
    expect(at31.blocks.find((block) => block.block === 'details')?.needs_refresh).toBe(true);
    expect(at31.expired_fields).toEqual(['details']);
    expect(at31.blocks.find((block) => block.block === 'why')?.needs_refresh).toBe(false);

    // Solo el bloque actualizado se refresca; stale_at abre refresco aunque los bloques estén frescos.
    const partial = computeSkillFreshness(
      { why: NOW, trigger: NOW, steps: NOW, checks: NOW, details: NOW, stale_at: NOW },
      NOW,
      NOW,
      s,
    );
    expect(partial.min_fresh).toBe(1);
    expect(partial.stale_reported).toBe(true);
    expect(partial.needs_refresh).toBe(true);
    expect(partial.expired_fields).toEqual([]);
    expect(partial.blocks.every((block) => block.state === 'fresh')).toBe(true);

    expect(blockFreshness(NOW, NOW, 90)).toBe(1);
    expect(blockFreshness(NOW, now90, 90)).toBeCloseTo(0.5, 12);
  });

  it('RRF, factor de ámbito, ranking final y frescura/boost de observaciones', () => {
    const s = DEFAULT_SETTINGS;
    expect(rrfScore([1], 60)).toBeCloseTo(1 / 61, 12);
    expect(rrfScore([1, 3], 60)).toBeCloseTo(1 / 61 + 1 / 63, 12);
    expect(rrfScore([], 60)).toBe(0);

    expect(
      skillScopeFactor({
        skillScope: 'project',
        skillProjectId: 'prj_a',
        contextProjectId: 'prj_a',
        settings: s,
      }),
    ).toBe(1);
    expect(
      skillScopeFactor({
        skillScope: 'team',
        skillProjectId: null,
        contextProjectId: 'prj_a',
        settings: s,
      }),
    ).toBe(0.85);
    expect(
      skillScopeFactor({
        skillScope: 'team',
        skillProjectId: null,
        requestedScope: 'team',
        contextProjectId: 'prj_a',
        settings: s,
      }),
    ).toBe(1);

    const final = skillFinalScore({
      rrf: 1 / 61,
      scopeFactor: 1,
      strength: 0.5,
      freshnessFactor: 1,
      boosts: 1,
    });
    expect(final).toBeCloseTo((1 / 61) * 0.5, 12);

    // Frescura de observación exacta: 0.6 + 0.4 * 2^(-días/semivida).
    expect(
      observationFreshnessScore(NOW, NOW, 180, s),
    ).toBe(1);
    const obs90 = observationFreshnessScore(NOW, '2027-03-26T12:00:00.000Z', 180, s);
    expect(obs90).toBeCloseTo(0.6 + 0.4 * 2 ** (-90 / 180), 12);
    // Compatibilidad con la función histórica de búsqueda.
    expect(freshnessScore(NOW, '2027-03-26T12:00:00.000Z', 180)).toBeCloseTo(obs90, 12);

    // Boosts: pin ×1.25, confirmaciones ×(1 + 0.1*ln(1+n)).
    expect(observationBoost(false, 0, s)).toBe(1);
    expect(observationBoost(true, 0, s)).toBeCloseTo(1.25, 12);
    expect(observationBoost(false, 9, s)).toBeCloseTo(1 + 0.1 * Math.log(10), 12);
  });
});

function freshFactorValue(minFresh: number, settings: typeof DEFAULT_SETTINGS): number {
  return freshnessFactor(minFresh, settings);
}
