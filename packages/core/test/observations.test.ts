import { describe, expect, it } from 'vitest';
import {
  MemoriumError,
  OBSERVATION_TYPES,
  type ObservationType,
  type SaveObservationInput,
} from '@memorium/core';
import { createClock, createTempDb } from './helpers.js';

function baseSave(overrides: Record<string, unknown> = {}): SaveObservationInput {
  return {
    project: 'demo',
    title: 'Observación base',
    content: 'Contenido de la observación base.',
    type: 'discovery',
    scope: 'project',
    ...overrides,
  } as unknown as SaveObservationInput;
}

describe('observations: save, topic_key, dedupe, history', () => {
  it('saves scoped observations with review_after derived from type', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const saved = t.service.save(
        baseSave({
          title: 'Política de revisión',
          content: 'Contenido de prueba.',
          type: 'decision',
          tags: ['Equipo', '#Seguridad'],
        }),
      );
      expect(saved.outcome).toBe('created');
      expect(saved.observation.id).toMatch(/^obs_/);
      expect(saved.observation.status).toBe('approved');
      expect(saved.observation.tags).toEqual(['equipo', 'seguridad']);
      expect(saved.observation.review_after).toBe('2027-06-24T12:00:00.000Z');
      expect(saved.observation.last_confirmed_at).toBe('2026-12-26T12:00:00.000Z');
      expect(saved.observation.revision_count).toBe(1);
      expect(saved.previous_revision).toBeNull();
    } finally {
      t.close();
    }
  });

  it('validates inputs and rejects secret-looking tags', () => {
    const t = createTempDb();
    try {
      expect(() => t.service.save(baseSave({ title: '   ' }))).toThrowError(MemoriumError);
      expect(() => t.service.save(baseSave({ content: '' }))).toThrowError(MemoriumError);
      expect(() => t.service.save(baseSave({ type: 'not-a-type' }))).toThrowError(MemoriumError);
      expect(() => t.service.save(baseSave({ scope: 'public' }))).toThrowError(MemoriumError);
      expect(() =>
        t.service.save(baseSave({ topicKey: 'Bad Topic/Key/Three' })),
      ).toThrowError(MemoriumError);
      expect(() =>
        t.service.save(baseSave({ tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`) })),
      ).toThrowError(/Too many tags/);
      const secretTag = `${'gh'}${'p_'}${'A1b2C3d4E5f6'.repeat(3)}`;
      try {
        t.service.save(baseSave({ tags: [secretTag] }));
        expect.unreachable('secret-looking tag should be rejected');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('secret_detected');
      }
    } finally {
      t.close();
    }
  });

  it('upserts by topic_key with a previous-version snapshot and revision_count', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const first = t.service.save(
        baseSave({
          title: 'Política de reintentos',
          content: 'Backoff exponencial con jitter.',
          topicKey: 'Auth/Retry-Policy',
          type: 'decision',
        }),
      );
      expect(first.outcome).toBe('created');
      expect(first.observation.topic_key).toBe('auth/retry-policy');

      clock.advanceDays(1);
      const updated = t.service.save(
        baseSave({
          title: 'Política de reintentos v2',
          content: 'Backoff exponencial con jitter y límite de 5 intentos.',
          topicKey: 'auth/retry-policy',
          type: 'decision',
        }),
      );
      expect(updated.outcome).toBe('updated');
      expect(updated.observation.id).toBe(first.observation.id);
      expect(updated.observation.revision_count).toBe(2);
      expect(updated.observation.created_at).toBe(first.observation.created_at);
      expect(updated.observation.updated_at).not.toBe(first.observation.updated_at);
      expect(updated.previous_revision).toBe(1);

      const history = t.service.getObservation(first.observation.id, { history: true });
      expect(history.history?.total).toBe(1);
      expect(history.history?.versions[0]?.revision).toBe(1);
      expect(history.history?.versions[0]?.title).toBe('Política de reintentos');
      expect(history.history?.versions[0]?.content).toBe('Backoff exponencial con jitter.');
      expect(history.history?.versions[0]?.change_reason).toBe('topic_key_upsert');

      clock.advanceDays(1);
      const repeat = t.service.save(
        baseSave({
          title: 'Política de reintentos v2',
          content: 'Backoff exponencial con jitter y límite de 5 intentos.',
          topicKey: 'auth/retry-policy',
          type: 'decision',
        }),
      );
      expect(repeat.outcome).toBe('deduplicated');
      expect(repeat.observation.id).toBe(first.observation.id);
      expect(repeat.observation.duplicate_count).toBe(1);
      expect(repeat.observation.revision_count).toBe(2);
      expect(t.repo.countObservationVersions(first.observation.id)).toBe(1);

      const otherProject = t.service.save(
        baseSave({
          project: 'other',
          title: 'Política de reintentos',
          content: 'Backoff exponencial con jitter.',
          topicKey: 'auth/retry-policy',
          type: 'decision',
        }),
      );
      expect(otherProject.outcome).toBe('created');
      expect(otherProject.observation.id).not.toBe(first.observation.id);

      const otherScope = t.service.save(
        baseSave({
          title: 'Política de reintentos',
          content: 'Backoff exponencial con jitter.',
          topicKey: 'auth/retry-policy',
          type: 'decision',
          scope: 'private',
        }),
      );
      expect(otherScope.outcome).toBe('created');
      expect(otherScope.observation.id).not.toBe(first.observation.id);
    } finally {
      t.close();
    }
  });

  it('dedupes exact normalized content within window, project, scope, type and title', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const first = t.service.save(
        baseSave({ title: 'Dedupe exacto', content: 'Mismo contenido normalizado.' }),
      );
      clock.advanceDays(0.25);
      const second = t.service.save(
        baseSave({ title: 'Dedupe exacto', content: '  MISMO   contenido normalizado. ' }),
      );
      expect(second.outcome).toBe('deduplicated');
      expect(second.duplicate_of).toBe(first.observation.id);
      expect(second.observation.duplicate_count).toBe(1);
      expect(second.observation.revision_count).toBe(1);
      expect(t.repo.countObservations({ workspaceId: t.service.workspaceId })).toBe(1);

      clock.advanceDays(27);
      const afterWindow = t.service.save(
        baseSave({ title: 'Dedupe exacto', content: 'Mismo contenido normalizado.' }),
      );
      expect(afterWindow.outcome).toBe('created');
      expect(afterWindow.observation.id).not.toBe(first.observation.id);

      const byScope = t.service.save(
        baseSave({
          title: 'Dedupe exacto',
          content: 'Mismo contenido normalizado.',
          scope: 'private',
        }),
      );
      expect(byScope.outcome).toBe('created');
    } finally {
      t.close();
    }
  });

  it('paginates observation history with an opaque cursor', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const created = t.service.save(baseSave({ title: 'Historial', content: 'v1' }));
      for (let i = 2; i <= 6; i += 1) {
        clock.advanceDays(1);
        t.service.updateObservation(created.observation.id, {
          content: `v${i}`,
          reason: `cambio ${i}`,
        });
      }
      const page1 = t.service.getObservation(created.observation.id, {
        history: true,
        historyLimit: 2,
      });
      expect(page1.history?.versions.map((v) => v.revision)).toEqual([5, 4]);
      expect(page1.history?.total).toBe(5);
      expect(page1.history?.has_more).toBe(true);
      expect(page1.history?.next_cursor).toBe('4');

      const page2 = t.service.getObservation(created.observation.id, {
        history: true,
        historyLimit: 2,
        historyCursor: page1.history?.next_cursor ?? '',
      });
      expect(page2.history?.versions.map((v) => v.revision)).toEqual([3, 2]);
      expect(page2.history?.next_cursor).toBe('2');

      const page3 = t.service.getObservation(created.observation.id, {
        history: true,
        historyLimit: 2,
        historyCursor: '2',
      });
      expect(page3.history?.versions.map((v) => v.revision)).toEqual([1]);
      expect(page3.history?.has_more).toBe(false);
      expect(page3.history?.next_cursor).toBeNull();
      expect(() =>
        t.service.getObservation(created.observation.id, {
          history: true,
          historyCursor: 'abc',
        }),
      ).toThrowError(/Invalid history cursor/);
    } finally {
      t.close();
    }
  });
});

describe('observations: update, pin, delete and review gates', () => {
  it('updates content with snapshots, optimistic locking and tag replacement', () => {
    const t = createTempDb();
    try {
      const created = t.service.save(
        baseSave({ title: 'Actualizable', content: 'Contenido A.', tags: ['inicial'] }),
      );
      const updated = t.service.updateObservation(created.observation.id, {
        title: 'Actualizable v2',
        content: 'Contenido B.',
        tags: ['nueva', 'otra'],
        reason: 'refinar',
        expectedRevision: 1,
      });
      expect(updated.previous_revision).toBe(1);
      expect(updated.observation.revision_count).toBe(2);
      expect(updated.observation.revision).toBe(2);
      expect(updated.observation.content).toBe('Contenido B.');
      expect(updated.observation.tags).toEqual(['nueva', 'otra']);

      expect(() =>
        t.service.updateObservation(created.observation.id, {
          content: 'Contenido C.',
          expectedRevision: 1,
        }),
      ).toThrowError(/revision conflict/i);

      const history = t.service.getObservation(created.observation.id, { history: true });
      expect(history.history?.versions[0]?.content).toBe('Contenido A.');
      expect(history.history?.versions[0]?.title).toBe('Actualizable');
      expect(history.history?.versions[0]?.change_reason).toBe('refinar');

      const tagOnly = t.service.updateObservation(created.observation.id, {
        tags: ['solo-tag'],
      });
      expect(tagOnly.observation.revision_count).toBe(2);
      expect(tagOnly.previous_revision).toBeNull();
      expect(tagOnly.observation.tags).toEqual(['solo-tag']);

      expect(() => t.service.updateObservation(created.observation.id, {})).toThrowError(
        /No changes/,
      );
      expect(() =>
        t.service.updateObservation(created.observation.id, {
          topicKey: 'bad key/three/levels',
        }),
      ).toThrowError(MemoriumError);
      expect(() => t.service.updateObservation('obs_01J00000000000000000000000', { title: 'X' })).toThrowError(
        /not found/i,
      );
    } finally {
      t.close();
    }
  });

  it('rejects topic_key collisions when changing scope and enforces review gates', () => {
    const t = createTempDb();
    try {
      const shared = t.service.save(
        baseSave({
          title: 'Conocimiento compartido',
          content: 'Contenido para el equipo.',
          scope: 'team',
          topicKey: 'equipo/convencion',
          type: 'pattern',
        }),
      );
      expect(shared.observation.status).toBe('draft');
      expect(t.service.search({ project: 'demo', query: 'compartido' }).count).toBe(0);
      expect(
        t.service.search({ project: 'demo', query: 'compartido', statuses: ['draft'] }).count,
      ).toBe(1);

      const listing = t.service.review({ project: 'demo' });
      expect(listing.action).toBe('list');
      if (listing.action === 'list') {
        expect(listing.drafts.some((item) => item.id === shared.observation.id)).toBe(true);
      }

      const approved = t.service.review({ approve: shared.observation.id });
      expect(approved.action).toBe('approve');
      if (approved.action === 'approve') {
        expect(approved.observation.status).toBe('approved');
      }
      expect(t.service.search({ project: 'demo', query: 'compartido' }).count).toBe(1);
      expect(() => t.service.review({ approve: shared.observation.id })).toThrowError(
        /Only draft observations/,
      );

      t.service.updateObservation(shared.observation.id, { content: 'Contenido editado.' });
      const afterEdit = t.service.getObservation(shared.observation.id);
      expect(afterEdit.observation.status).toBe('draft');

      const other = t.service.save(
        baseSave({
          title: 'Otro tema del equipo',
          content: 'Otro contenido.',
          scope: 'team',
          topicKey: 'equipo/otro',
        }),
      );
      expect(other.observation.status).toBe('draft');
      t.service.review({ approve: other.observation.id });

      expect(() =>
        t.service.updateObservation(other.observation.id, {
          topicKey: 'equipo/convencion',
        }),
      ).toThrowError(/topic_key is already used/);

      const archived = t.service.review({ archive: shared.observation.id });
      expect(archived.action).toBe('archive');
      if (archived.action === 'archive') {
        expect(archived.observation.status).toBe('archived');
      }
      expect(t.service.search({ project: 'demo', query: 'compartido' }).count).toBe(0);
      expect(
        t.service.search({ project: 'demo', query: 'compartido', statuses: ['archived'] }).count,
      ).toBe(1);
      expect(t.service.review({ confirm: shared.observation.id }).action).toBe('confirm');
      expect(() =>
        t.service.review({ confirm: shared.observation.id, approve: other.observation.id }),
      ).toThrowError(/at most one/);
    } finally {
      t.close();
    }
  });

  it('respects auto_approve_local=false for project observations while keeping private local', () => {
    const t = createTempDb({ settings: { auto_approve_local: false } });
    try {
      const projectObs = t.service.save(baseSave({ title: 'Proyecto sin auto', content: 'A.' }));
      expect(projectObs.observation.status).toBe('draft');
      const privateObs = t.service.save(
        baseSave({ title: 'Privado local', content: 'B.', scope: 'private' }),
      );
      expect(privateObs.observation.status).toBe('approved');
    } finally {
      t.close();
    }
  });

  it('soft deletes by default, frees topic_key, keeps data inspectable and hard delete is permanent', () => {
    const t = createTempDb();
    try {
      const created = t.service.save(
        baseSave({
          title: 'Borrado suave',
          content: 'Contenido borrable.',
          topicKey: 'tema/borrado',
          tags: ['borrado'],
        }),
      );
      const updated = t.service.updateObservation(created.observation.id, {
        content: 'Contenido v2 borrable.',
      });
      expect(updated.previous_revision).toBe(1);

      const deleted = t.service.deleteObservation(created.observation.id);
      expect(deleted.hard).toBe(false);
      expect(deleted.deleted_at).toBeTruthy();

      expect(() => t.service.getObservation(created.observation.id)).toThrowError(/Observation not found/);
      const withDeleted = t.service.getObservation(created.observation.id, {
        includeDeleted: true,
        history: true,
      });
      expect(withDeleted.observation.deleted).toBe(true);
      expect(withDeleted.observation.deleted_at).toBe(deleted.deleted_at);
      expect(withDeleted.history?.total).toBe(1);
      expect(t.service.search({ project: 'demo', query: 'borrable' }).count).toBe(0);
      expect(t.service.timeline({ project: 'demo' }).observations).toHaveLength(0);
      expect(t.service.context({ project: 'demo' }).observations).toHaveLength(0);
      expect(() => t.service.deleteObservation(created.observation.id)).toThrowError(
        /Observation not found/,
      );

      const recreated = t.service.save(
        baseSave({
          title: 'Borrado suave recreado',
          content: 'Nuevo contenido con el mismo topic_key.',
          topicKey: 'tema/borrado',
        }),
      );
      expect(recreated.outcome).toBe('created');
      expect(recreated.observation.id).not.toBe(created.observation.id);

      const hard = t.service.deleteObservation(created.observation.id, { hard: true });
      expect(hard.hard).toBe(true);
      expect(t.repo.getObservation(t.service.workspaceId, created.observation.id)).toBeNull();
      expect(t.repo.countObservationVersions(created.observation.id)).toBe(0);
      expect(t.repo.getDiagnostics().fts_ok).toBe(true);
      expect(t.repo.getDiagnostics().integrity).toEqual(['ok']);
      expect(t.service.search({ project: 'demo', query: 'v2' }).count).toBe(0);
      expect(t.service.search({ project: 'demo', query: 'Nuevo' }).count).toBe(1);
    } finally {
      t.close();
    }
  });

  it('pins and unpins observations natively with idempotent no-ops', () => {
    const t = createTempDb();
    try {
      const created = t.service.save(baseSave({ title: 'Fijable', content: 'Contenido fijable.' }));
      expect(created.observation.pinned_at).toBeNull();
      expect(created.observation.pinned_by).toBeNull();
      const pinned = t.service.pinObservation(created.observation.id, { pinned: true });
      expect(pinned.observation.pinned).toBe(true);
      expect(pinned.observation.pinned_at).not.toBeNull();
      expect(pinned.observation.pinned_by).toBeNull();
      expect(pinned.observation.revision).toBe(2);
      expect(t.service.ledger({ eventType: 'pin', entityId: created.observation.id }).events).toHaveLength(1);
      const pinnedAgain = t.service.pinObservation(created.observation.id, { pinned: true });
      expect(pinnedAgain.observation.revision).toBe(2);
      expect(pinnedAgain.observation.pinned_at).toBe(pinned.observation.pinned_at);
      expect(t.service.ledger({ eventType: 'pin', entityId: created.observation.id }).events).toHaveLength(1);
      const unpinned = t.service.pinObservation(created.observation.id, { pinned: false });
      expect(unpinned.observation.pinned).toBe(false);
      expect(unpinned.observation.pinned_at).toBeNull();
      expect(unpinned.observation.pinned_by).toBeNull();
      expect(unpinned.observation.revision).toBe(3);
      expect(t.service.ledger({ eventType: 'pin', entityId: created.observation.id }).events).toHaveLength(2);
      const unpinnedAgain = t.service.pinObservation(created.observation.id, { pinned: false });
      expect(unpinnedAgain.observation.revision).toBe(3);
      expect(t.service.ledger({ eventType: 'pin', entityId: created.observation.id }).events).toHaveLength(2);
      t.service.deleteObservation(created.observation.id);
      expect(() => t.service.pinObservation(created.observation.id, { pinned: true })).toThrowError(
        /Observation not found/,
      );
    } finally {
      t.close();
    }
  });
});

describe('review_after windows and configurable freshness', () => {
  it('computes review_after per type and lists overdue observations without deleting them', () => {
    const clock = createClock('2026-01-01T00:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const expectedDays: Record<ObservationType, number | null> = {
        config: 90,
        preference: 90,
        discovery: 180,
        pattern: 180,
        decision: 180,
        architecture: 360,
        bugfix: 360,
        policy: 360,
        learning: null,
        session_summary: null,
        handoff: null,
      };
      const saved: Record<string, string> = {};
      for (const type of OBSERVATION_TYPES) {
        const result = t.service.save(
          baseSave({
            title: `Ventana ${type}`,
            content: `Contenido para ${type}.`,
            type,
          }),
        );
        saved[type] = result.observation.id;
        const days = expectedDays[type];
        if (days === null) {
          expect(result.observation.review_after).toBeNull();
        } else {
          expect(result.observation.review_after).toBe(
            new Date(Date.parse('2026-01-01T00:00:00.000Z') + days * 86_400_000).toISOString(),
          );
        }
      }

      clock.advanceDays(91);
      const due = t.service.review({ project: 'demo' });
      expect(due.action).toBe('list');
      if (due.action === 'list') {
        const dueIds = new Set(due.due.map((item) => item.id));
        expect(dueIds.has(saved.config ?? '')).toBe(true);
        expect(dueIds.has(saved.preference ?? '')).toBe(true);
        expect(dueIds.has(saved.decision ?? '')).toBe(false);
      }
      const configView = t.service.getObservation(saved.config ?? '');
      expect(configView.observation.freshness_state).toBe('needs_review');
      expect(
        t.service.search({ project: 'demo', query: 'Ventana config', mode: 'all' }).count,
      ).toBe(1);

      const confirmed = t.service.review({ confirm: saved.config ?? '' });
      expect(confirmed.action).toBe('confirm');
      if (confirmed.action === 'confirm') {
        expect(confirmed.observation.freshness_state).toBe('fresh');
        expect(confirmed.observation.last_confirmed_at).toBe(clock.iso());
        expect(confirmed.observation.review_after).toBe(
          new Date(Date.parse(clock.iso()) + 90 * 86_400_000).toISOString(),
        );
      }
      const dueAfter = t.service.review({ project: 'demo' });
      if (dueAfter.action === 'list') {
        expect(dueAfter.due.some((item) => item.id === saved.config)).toBe(false);
        expect(dueAfter.due.some((item) => item.id === saved.preference)).toBe(true);
      }
    } finally {
      t.close();
    }
  });

  it('allows custom review windows and applies them to new observations and confirmations', () => {
    const clock = createClock('2026-01-01T00:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      t.service.updateSettings({
        review_windows_days: { config: 5, learning: 10 },
      });
      const config = t.service.save(
        baseSave({
          title: 'Config personalizada',
          content: 'Ventana corta configurable.',
          type: 'config',
        }),
      );
      expect(config.observation.review_after).toBe('2026-01-06T00:00:00.000Z');

      const learning = t.service.save(
        baseSave({
          title: 'Aprendizaje configurable',
          content: 'Ahora learning tiene ventana.',
          type: 'learning',
        }),
      );
      expect(learning.observation.review_after).toBe('2026-01-11T00:00:00.000Z');

      clock.advanceDays(6);
      const due = t.service.review({ project: 'demo' });
      if (due.action === 'list') {
        expect(due.due.some((item) => item.id === config.observation.id)).toBe(true);
        expect(due.due.some((item) => item.id === learning.observation.id)).toBe(false);
      }
      const confirmed = t.service.review({ confirm: config.observation.id });
      if (confirmed.action === 'confirm') {
        expect(confirmed.observation.review_after).toBe(
          new Date(Date.parse(clock.iso()) + 5 * 86_400_000).toISOString(),
        );
      }

      t.service.updateSettings({
        review_windows_days: { policy: 15, learning: null },
      });
      const policy = t.service.save(
        baseSave({ title: 'Política ajustada', content: 'Ventana de política.', type: 'policy' }),
      );
      expect(policy.observation.review_after).toBe(
        new Date(Date.parse(clock.iso()) + 15 * 86_400_000).toISOString(),
      );
      const learning2 = t.service.save(
        baseSave({
          title: 'Aprendizaje sin ventana',
          content: 'Ventana eliminada.',
          type: 'learning',
        }),
      );
      expect(learning2.observation.review_after).toBeNull();
    } finally {
      t.close();
    }
  });
});
