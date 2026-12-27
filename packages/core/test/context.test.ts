import { describe, expect, it } from 'vitest';
import {
  MemoriumError,
  utf8ByteLength,
  type SaveObservationInput,
} from '@memorium/core';
import { createClock, createTempDb } from './helpers.js';

function obs(overrides: Record<string, unknown>): SaveObservationInput {
  return {
    project: 'demo',
    title: 'Observación de contexto',
    content: 'Contenido de contexto.',
    type: 'learning',
    scope: 'project',
    ...overrides,
  } as unknown as SaveObservationInput;
}

describe('context budgets, compact mode and older history', () => {
  it('respects default and explicit byte budgets with valid UTF-8 truncation', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const ids: string[] = [];
      for (let i = 0; i < 120; i += 1) {
        const saved = t.service.save(
          obs({
            title: `Contexto ${i} 🔥`,
            content: `Contenido largo ${i} con acentos: ñandú, café, 🔥🚀 y más texto para llenar el presupuesto.`,
          }),
        );
        ids.push(saved.observation.id);
      }

      const defaultContext = t.service.context({ project: 'demo' });
      expect(defaultContext.budget_bytes).toBe(16_384);
      expect(defaultContext.bytes).toBeLessThanOrEqual(16_384);
      expect(defaultContext.bytes).toBe(utf8ByteLength(defaultContext.text));
      expect(defaultContext.text).toContain('# Contexto Memorium — demo');
      expect(defaultContext.text).toContain('## Observaciones recientes');
      expect(defaultContext.truncated).toBe(true);
      expect(defaultContext.observations.length).toBeLessThan(120);
      expect(defaultContext.observations.length).toBeGreaterThan(0);
      expect(defaultContext.text).not.toContain('\uFFFD');
      expect(Buffer.from(defaultContext.text, 'utf8').toString('utf8')).toBe(defaultContext.text);

      for (const budget of [1, 10, 29, 60, 120, 512]) {
        const result = t.service.context({ project: 'demo', budgetBytes: budget });
        expect(result.bytes).toBeLessThanOrEqual(budget);
        expect(utf8ByteLength(result.text)).toBeLessThanOrEqual(budget);
        expect(result.text).not.toContain('\uFFFD');
        expect(Buffer.from(result.text, 'utf8').toString('utf8')).toBe(result.text);
        expect(result.truncated).toBe(true);
      }

      const max = t.service.context({ project: 'demo', budgetBytes: 65_536 });
      expect(max.budget_bytes).toBe(65_536);
      expect(max.bytes).toBeLessThanOrEqual(65_536);
      expect(max.truncated).toBe(false);
      expect(max.observations).toHaveLength(120);

      try {
        t.service.context({ project: 'demo', budgetBytes: 65_537 });
        expect.unreachable('budget over maximum should fail');
      } catch (error) {
        expect(error).toBeInstanceOf(MemoriumError);
        expect((error as MemoriumError).code).toBe('budget_exceeded');
        expect((error as MemoriumError).details.max_bytes).toBe(65_536);
      }
      expect(() => t.service.context({ project: 'demo', budgetBytes: 0 })).toThrowError(
        MemoriumError,
      );
      expect(ids).toHaveLength(120);
    } finally {
      t.close();
    }
  });

  it('removes previews in compact mode and puts pinned observations first', () => {
    const t = createTempDb();
    try {
      const normal = t.service.save(
        obs({
          title: 'Primera observación',
          content: 'Frase única de vista previa normal.',
        }),
      );
      const pinned = t.service.save(
        obs({
          title: 'Segunda fijada',
          content: 'Frase única de la fijada.',
        }),
      );
      t.service.pinObservation(pinned.observation.id, { pinned: true });

      const full = t.service.context({ project: 'demo' });
      expect(full.text).toContain('Frase única de vista previa normal.');
      expect(full.text).toContain('Frase única de la fijada.');
      expect(full.observations[0]?.id).toBe(pinned.observation.id);
      expect(full.observations[1]?.id).toBe(normal.observation.id);

      const compact = t.service.context({ project: 'demo', compact: true });
      expect(compact.compact).toBe(true);
      expect(compact.text).toContain('Primera observación');
      expect(compact.text).toContain('Segunda fijada');
      expect(compact.text).not.toContain('Frase única de vista previa normal.');
      expect(compact.text).not.toContain('Frase única de la fijada.');
      expect(compact.bytes).toBeLessThanOrEqual(compact.budget_bytes);
    } finally {
      t.close();
    }
  });

  it('adds older history buckets within the capped share and supports scope filters', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      clock.set('2026-12-24T12:00:00.000Z');
      const recent = t.service.save(
        obs({ title: 'Semana reciente', content: 'Observación de hace dos días.' }),
      );
      clock.set('2026-10-27T12:00:00.000Z');
      const monthOld = t.service.save(
        obs({ title: 'Mes pasado', content: 'Observación de hace dos meses.' }),
      );
      clock.set('2025-11-21T12:00:00.000Z');
      const quarterOld = t.service.save(
        obs({ title: 'Trimestre antiguo', content: 'Observación de hace más de un año.' }),
      );
      const privateObs = t.service.save(
        obs({
          title: 'Privada antigua',
          content: 'Observación privada fuera del filtro.',
          scope: 'private',
        }),
      );
      clock.set('2026-12-26T12:00:00.000Z');

      const withoutHistory = t.service.context({ project: 'demo' });
      expect(withoutHistory.text).not.toContain('## Historial anterior');
      expect(withoutHistory.older_history).toEqual([]);

      const withHistory = t.service.context({
        project: 'demo',
        scopes: ['project'],
        olderHistory: true,
        budgetBytes: 4096,
      });
      expect(withHistory.older_history_cap_bytes).toBe(Math.min(2048, Math.floor(4096 * 0.25)));
      expect(withHistory.older_history_bytes).toBeLessThanOrEqual(
        withHistory.older_history_cap_bytes,
      );
      expect(withHistory.bytes).toBeLessThanOrEqual(4096);
      expect(withHistory.text).toContain('## Historial anterior');
      expect(withHistory.text).toContain(recent.observation.id);
      expect(withHistory.text).toContain(monthOld.observation.id);
      expect(withHistory.text).toContain(quarterOld.observation.id);
      expect(withHistory.text).not.toContain(privateObs.observation.id);
      const periods = withHistory.older_history.map((bucket) => bucket.period);
      expect(periods.some((period) => /W\d{2}$/.test(period))).toBe(true);
      expect(periods).toContain('2026-10');
      expect(periods).toContain('2025-Q4');

      const scoped = t.service.context({
        project: 'demo',
        scopes: ['private'],
        olderHistory: true,
      });
      expect(scoped.text).toContain(privateObs.observation.id);
      expect(scoped.text).not.toContain(recent.observation.id);
      expect(scoped.text).not.toContain(monthOld.observation.id);
      expect(scoped.bytes).toBeLessThanOrEqual(scoped.budget_bytes);
    } finally {
      t.close();
    }
  });
});
