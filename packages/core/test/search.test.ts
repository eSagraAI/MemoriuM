import { describe, expect, it } from 'vitest';
import {
  MemoriumError,
  type SaveObservationInput,
} from '@memorium/core';
import { createTempDb } from './helpers.js';

function obs(overrides: Record<string, unknown>): SaveObservationInput {
  return {
    project: 'demo',
    title: 'Observación',
    content: 'Contenido de prueba.',
    type: 'discovery',
    scope: 'project',
    ...overrides,
  } as unknown as SaveObservationInput;
}

describe('search: FTS5, accents, short terms and sanitization', () => {
  it('matches with and without diacritics (unicode61 remove_diacritics 2)', () => {
    const t = createTempDb();
    try {
      const saved = t.service.save(
        obs({
          title: 'Decisión de arquitectura',
          content: 'Política de reintentos con diseño robusto y café.',
          type: 'architecture',
        }),
      );
      expect(t.service.search({ project: 'demo', query: 'decision' }).results[0]?.id).toBe(
        saved.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'DECISIÓN' }).results[0]?.id).toBe(
        saved.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'diseno' }).results[0]?.id).toBe(
        saved.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'cafe' }).results[0]?.id).toBe(
        saved.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'arquitectura' }).count).toBe(1);
    } finally {
      t.close();
    }
  });

  it('uses the LIKE fallback for short terms, including diacritic-insensitive matches', () => {
    const t = createTempDb();
    try {
      const db = t.service.save(
        obs({
          title: 'DB migration',
          content: 'La base DB usa WAL y modo seguro.',
        }),
      );
      const si = t.service.save(
        obs({
          title: 'Confirmación',
          content: 'Sí rotundo en la decisión.',
        }),
      );
      const dbResult = t.service.search({ project: 'demo', query: 'db' });
      expect(dbResult.results.map((item) => item.id)).toContain(db.observation.id);
      expect(dbResult.results[0]?.match).toBe('complete');

      const siResult = t.service.search({ project: 'demo', query: 'si' });
      expect(siResult.results.map((item) => item.id)).toContain(si.observation.id);

      const mixed = t.service.search({ project: 'demo', query: 'db wal' });
      expect(mixed.results[0]?.id).toBe(db.observation.id);
      expect(mixed.results[0]?.match).toBe('complete');
    } finally {
      t.close();
    }
  });

  it('sanitizes queries with FTS/SQL special syntax instead of throwing', () => {
    const t = createTempDb();
    try {
      const quoted = t.service.save(
        obs({
          title: 'Comillas y paréntesis',
          content: 'Usa "comillas" y paréntesis (test) con OR y foo:bar.',
        }),
      );
      const specials = [
        '"',
        "'",
        'foo"bar',
        'OR',
        'AND',
        'NOT',
        '*',
        'foo*',
        'foo:bar',
        '-foo',
        '(foo',
        'foo)',
        'C++',
        'a_b',
        '...',
        '100%',
        'under_score',
        'NEAR(foo bar)',
        '^foo',
        'col:value',
      ];
      for (const query of specials) {
        expect(() => t.service.search({ project: 'demo', query })).not.toThrow();
      }
      expect(t.service.search({ project: 'demo', query: '(test)' }).results[0]?.id).toBe(
        quoted.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: '"comillas"' }).results[0]?.id).toBe(
        quoted.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'comillas' }).results[0]?.id).toBe(
        quoted.observation.id,
      );
      expect(t.service.search({ project: 'demo', query: 'foo:bar' }).results[0]?.id).toBe(
        quoted.observation.id,
      );

      const punctuationOnly = t.service.search({ project: 'demo', query: '...' });
      expect(punctuationOnly.no_match).toBe(true);
      expect(punctuationOnly.warnings.some((w) => w.code === 'no_searchable_terms')).toBe(true);
      expect(() => t.service.search({ project: 'demo', query: '   ' })).toThrowError(MemoriumError);
    } finally {
      t.close();
    }
  });
});

describe('search: match modes and ranking', () => {
  it('returns complete matches first by default and supports all/any modes', () => {
    const t = createTempDb();
    try {
      const complete = t.service.save(
        obs({
          title: 'Alpha beta gamma',
          content: 'Documento con todos los términos alpha y beta.',
          type: 'decision',
        }),
      );
      const onlyAlpha = t.service.save(
        obs({
          title: 'Solo alpha',
          content: 'Solo contiene alpha.',
        }),
      );
      const onlyBeta = t.service.save(
        obs({
          title: 'Solo beta',
          content: 'Solo contiene beta.',
        }),
      );

      const defaultMode = t.service.search({ project: 'demo', query: 'alpha beta' });
      expect(defaultMode.results[0]?.id).toBe(complete.observation.id);
      expect(defaultMode.results[0]?.match).toBe('complete');
      expect(defaultMode.results.slice(1).every((item) => item.match === 'partial')).toBe(true);
      expect(defaultMode.results.map((item) => item.id)).toEqual(
        expect.arrayContaining([
          complete.observation.id,
          onlyAlpha.observation.id,
          onlyBeta.observation.id,
        ]),
      );
      expect(defaultMode.warnings.some((w) => w.code === 'partial_matches')).toBe(true);

      const limited = t.service.search({ project: 'demo', query: 'alpha beta', limit: 2 });
      expect(limited.results).toHaveLength(2);
      expect(limited.results[0]?.id).toBe(complete.observation.id);
      expect(limited.results[0]?.match).toBe('complete');

      const allMode = t.service.search({ project: 'demo', query: 'alpha beta', mode: 'all' });
      expect(allMode.results.map((item) => item.id)).toEqual([complete.observation.id]);
      expect(allMode.results[0]?.match).toBe('complete');

      const anyMode = t.service.search({ project: 'demo', query: 'alpha beta', mode: 'any' });
      expect(anyMode.count).toBe(3);

      const none = t.service.search({ project: 'demo', query: 'zafiro inexistente' });
      expect(none.no_match).toBe(true);
      expect(none.results).toHaveLength(0);
    } finally {
      t.close();
    }
  });

  it('boosts pinned observations within the same match group', () => {
    const t = createTempDb();
    try {
      const first = t.service.save(
        obs({ title: 'Pin no', content: 'Conector de sincronización estable.' }),
      );
      const second = t.service.save(
        obs({ title: 'Pin sí', content: 'Conector de sincronización estable.' }),
      );
      t.service.pinObservation(second.observation.id, { pinned: true });
      const result = t.service.search({ project: 'demo', query: 'conector sincronizacion' });
      expect(result.results).toHaveLength(2);
      expect(result.results[0]?.id).toBe(second.observation.id);
      expect(result.results[0]?.pinned).toBe(true);
      expect(result.results[0]?.score).toBeGreaterThan(result.results[1]?.score ?? 0);
      expect(new Set(result.results.map((item) => item.id))).toEqual(
        new Set([first.observation.id, second.observation.id]),
      );
    } finally {
      t.close();
    }
  });
});

describe('search: filters and isolation', () => {
  it('filters by project, scope, type and status without crossing boundaries', () => {
    const t = createTempDb();
    try {
      const term = 'filtroespecial';
      const aProjectDecision = t.service.save(
        obs({
          project: 'alpha',
          title: 'Alpha decisión',
          content: `Contenido ${term} en alpha.`,
          type: 'decision',
          scope: 'project',
        }),
      );
      const aPrivate = t.service.save(
        obs({
          project: 'alpha',
          title: 'Alpha privado',
          content: `Contenido ${term} privado.`,
          type: 'discovery',
          scope: 'private',
        }),
      );
      const aTeamDraft = t.service.save(
        obs({
          project: 'alpha',
          title: 'Alpha equipo borrador',
          content: `Contenido ${term} de equipo.`,
          type: 'pattern',
          scope: 'team',
        }),
      );
      const aBugfix = t.service.save(
        obs({
          project: 'alpha',
          title: 'Alpha bugfix',
          content: `Contenido ${term} bugfix.`,
          type: 'bugfix',
          scope: 'project',
        }),
      );
      const bProject = t.service.save(
        obs({
          project: 'beta',
          title: 'Beta decisión',
          content: `Contenido ${term} en beta.`,
          type: 'decision',
          scope: 'project',
        }),
      );
      const archived = t.service.save(
        obs({
          project: 'alpha',
          title: 'Alpha archivado',
          content: `Contenido ${term} archivado.`,
          type: 'decision',
          scope: 'project',
        }),
      );
      t.service.review({ archive: archived.observation.id });

      const idsOf = (query: Parameters<typeof t.service.search>[0]) =>
        new Set(t.service.search(query).results.map((item) => item.id));

      const alphaDefault = idsOf({ project: 'alpha', query: term });
      expect(alphaDefault.has(aProjectDecision.observation.id)).toBe(true);
      expect(alphaDefault.has(aBugfix.observation.id)).toBe(true);
      expect(alphaDefault.has(aPrivate.observation.id)).toBe(true);
      expect(alphaDefault.has(aTeamDraft.observation.id)).toBe(false);
      expect(alphaDefault.has(bProject.observation.id)).toBe(false);
      expect(alphaDefault.has(archived.observation.id)).toBe(false);

      const alphaProject = idsOf({ project: 'alpha', query: term, scopes: ['project'] });
      expect(alphaProject).toEqual(
        new Set([aProjectDecision.observation.id, aBugfix.observation.id]),
      );

      const alphaPrivate = idsOf({ project: 'alpha', query: term, scopes: ['private'] });
      expect(alphaPrivate).toEqual(new Set([aPrivate.observation.id]));

      const alphaDecisions = idsOf({
        project: 'alpha',
        query: term,
        type: 'decision',
        scopes: ['project'],
      });
      expect(alphaDecisions).toEqual(new Set([aProjectDecision.observation.id]));

      const drafts = idsOf({ project: 'alpha', query: term, statuses: ['draft'] });
      expect(drafts).toEqual(new Set([aTeamDraft.observation.id]));

      const archivedResults = idsOf({
        project: 'alpha',
        query: term,
        statuses: ['archived'],
      });
      expect(archivedResults).toEqual(new Set([archived.observation.id]));

      const allProjects = idsOf({
        allProjects: true,
        query: term,
        scopes: ['project'],
      });
      expect(allProjects.has(bProject.observation.id)).toBe(true);
      expect(allProjects.has(aProjectDecision.observation.id)).toBe(true);
      expect(allProjects.has(aPrivate.observation.id)).toBe(false);

      const beta = idsOf({ project: 'beta', query: term });
      expect(beta).toEqual(new Set([bProject.observation.id]));
      expect(beta.has(aProjectDecision.observation.id)).toBe(false);

      const missingProject = t.service.search({ project: 'does-not-exist', query: term });
      expect(missingProject.no_match).toBe(true);
    } finally {
      t.close();
    }
  });

  it('filters search and timeline by pinned state', () => {
    const t = createTempDb();
    try {
      const pinned = t.service.save(
        obs({ title: 'Fijada', content: 'Contenido fijadofiltro uno.' }),
      );
      const plain = t.service.save(
        obs({ title: 'Normal', content: 'Contenido fijadofiltro dos.' }),
      );
      t.service.pinObservation(pinned.observation.id, { pinned: true });
      const onlyPinned = t.service.search({
        project: 'demo',
        query: 'fijadofiltro',
        pinned: true,
      });
      expect(onlyPinned.results.map((item) => item.id)).toEqual([pinned.observation.id]);
      const onlyPlain = t.service.search({
        project: 'demo',
        query: 'fijadofiltro',
        pinned: false,
      });
      expect(onlyPlain.results.map((item) => item.id)).toEqual([plain.observation.id]);
      const timelinePinned = t.service.timeline({ project: 'demo', pinned: true });
      expect(timelinePinned.observations.map((item) => item.id)).toEqual([pinned.observation.id]);
      expect(timelinePinned.pinned).toBe(true);
      const timelinePlain = t.service.timeline({ project: 'demo', pinned: false });
      expect(timelinePlain.observations.map((item) => item.id)).toEqual([plain.observation.id]);
      const browsed = t.service.browseObservations({ project: 'demo', pinned: true });
      expect(browsed.observations.map((item) => item.id)).toEqual([pinned.observation.id]);
      expect(browsed.pinned).toBe(true);
      expect(browsed.observations[0]?.pinned_at).not.toBeNull();
    } finally {
      t.close();
    }
  });
});
