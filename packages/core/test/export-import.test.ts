import { describe, expect, it } from 'vitest';
import {
  computeExportChecksum,
  EXPORT_FORMAT,
  EXPORT_SCHEMA_VERSION,
  MemoriumError,
  type ExportPayloadV2,
} from '@memorium/core';
import { createClock, createTempDb } from './helpers.js';

function comparable(payload: ExportPayloadV2) {
  return {
    projects: payload.projects.map((project) => project.canonical_name).sort(),
    observations: payload.observations
      .map((obs) => ({
        id: obs.id,
        project_id: obs.project_id,
        type: obs.type,
        title: obs.title,
        content: obs.content,
        content_hash: obs.content_hash,
        norm_hash: obs.norm_hash,
        topic_key: obs.topic_key,
        scope: obs.scope,
        status: obs.status,
        origin: obs.origin,
        language: obs.language,
        revision: obs.revision,
        revision_count: obs.revision_count,
        duplicate_count: obs.duplicate_count,
        pinned_local: obs.pinned_local,
        review_after: obs.review_after,
        last_confirmed_at: obs.last_confirmed_at,
        created_at: obs.created_at,
        updated_at: obs.updated_at,
        truncation_json: obs.truncation_json,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    versions: payload.observation_versions
      .map((version) => ({
        observation_id: version.observation_id,
        revision: version.revision,
        title: version.title,
        content: version.content,
        change_reason: version.change_reason,
        created_at: version.created_at,
      }))
      .sort((a, b) => `${a.observation_id}:${a.revision}`.localeCompare(`${b.observation_id}:${b.revision}`)),
    tags: payload.tags.map((tag) => tag.name).sort(),
    observation_tags: payload.observation_tags
      .map((row) => `${row.observation_id}:${row.tag}`)
      .sort(),
    counts: payload.counts,
  };
}

describe('export/import roundtrip and isolation', () => {
  it('exports only allowed scopes/statuses by default, filters by project and excludes prompts', () => {
    const clock = createClock();
    const t = createTempDb({ now: clock.now });
    try {
      const projectObs = t.service.save({
        project: 'alpha',
        title: 'Decisión exportable',
        content: 'Contenido inicial exportable.',
        type: 'decision',
        scope: 'project',
        topicKey: 'export/topic',
        tags: ['uno', 'dos'],
      });
      clock.advanceDays(1);
      t.service.updateObservation(projectObs.observation.id, {
        content: 'Contenido actualizado exportable.',
        reason: 'ajuste',
      });
      t.service.pinObservation(projectObs.observation.id, { pinned: true });

      const teamObs = t.service.save({
        project: 'alpha',
        title: 'Patrón de equipo',
        content: 'Contenido de equipo aprobado.',
        type: 'pattern',
        scope: 'team',
        tags: ['equipo'],
      });
      t.service.review({ approve: teamObs.observation.id });

      const privateObs = t.service.save({
        project: 'alpha',
        title: 'Privada local',
        content: 'Contenido privado no exportable.',
        type: 'discovery',
        scope: 'private',
        topicKey: 'export/topic',
      });

      const betaObs = t.service.save({
        project: 'beta',
        title: 'Beta público',
        content: 'Contenido beta exportable por workspace.',
        type: 'decision',
        scope: 'project',
        tags: ['beta'],
      });

      const draftObs = t.service.save({
        project: 'alpha',
        title: 'Borrador de equipo',
        content: 'Contenido en borrador.',
        type: 'decision',
        scope: 'team',
      });

      const archivedObs = t.service.save({
        project: 'alpha',
        title: 'Archivado alpha',
        content: 'Contenido archivado.',
        type: 'decision',
        scope: 'project',
      });
      t.service.review({ archive: archivedObs.observation.id });

      const prompt = t.service.savePrompt({
        project: 'alpha',
        content: 'Prompt local opt-in que no debe exportarse por defecto.',
        optIn: true,
      });

      const alphaDefault = t.service.exportData({ project: 'alpha' });
      expect(alphaDefault.format).toBe(EXPORT_FORMAT);
      expect(alphaDefault.schema_version).toBe(EXPORT_SCHEMA_VERSION);
      expect(alphaDefault.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);

      const exportedIds = alphaDefault.observations.map((obs) => obs.id).sort();
      expect(exportedIds).toEqual([projectObs.observation.id, teamObs.observation.id].sort());
      expect(exportedIds).not.toContain(privateObs.observation.id);
      expect(exportedIds).not.toContain(betaObs.observation.id);
      expect(exportedIds).not.toContain(draftObs.observation.id);
      expect(exportedIds).not.toContain(archivedObs.observation.id);
      expect(alphaDefault.observation_versions).toHaveLength(1);
      expect(alphaDefault.observation_versions[0]?.content).toBe('Contenido inicial exportable.');
      expect(alphaDefault.observation_versions[0]?.change_reason).toBe('ajuste');
      expect(alphaDefault.tags.map((tag) => tag.name).sort()).toEqual(['dos', 'equipo', 'uno']);
      expect(alphaDefault.observation_tags).toHaveLength(3);
      expect(alphaDefault.projects.map((project) => project.canonical_name)).toEqual(['alpha']);
      expect(alphaDefault.prompts).toHaveLength(0);
      expect(alphaDefault.counts.observations).toBe(2);
      expect(alphaDefault.counts.prompts).toBe(0);

      const alphaJson = JSON.stringify(alphaDefault);
      expect(alphaJson).not.toContain('Contenido privado no exportable.');
      expect(alphaJson).not.toContain('Contenido beta exportable');
      expect(alphaJson).not.toContain('Contenido en borrador.');
      expect(alphaJson).not.toContain('Contenido archivado.');
      expect(alphaJson).not.toContain(prompt.prompt.content);

      const withPrompts = t.service.exportData({ project: 'alpha', includePrompts: true });
      expect(withPrompts.prompts).toHaveLength(1);
      expect(withPrompts.prompts[0]?.content).toBe(prompt.prompt.content);

      const withDrafts = t.service.exportData({ project: 'alpha', includeDrafts: true });
      expect(withDrafts.observations.map((obs) => obs.id)).toContain(draftObs.observation.id);
      expect(withDrafts.observations.map((obs) => obs.id)).not.toContain(archivedObs.observation.id);

      const withArchived = t.service.exportData({ project: 'alpha', includeArchived: true });
      expect(withArchived.observations.map((obs) => obs.id)).toContain(archivedObs.observation.id);
      expect(withArchived.observations.map((obs) => obs.id)).not.toContain(draftObs.observation.id);

      const teamOnly = t.service.exportData({ project: 'alpha', scope: 'team' });
      expect(teamOnly.observations.map((obs) => obs.id)).toEqual([teamObs.observation.id]);

      // Private observations are never exported, even when explicitly requested.
      try {
        t.service.exportData({ project: 'alpha', scope: 'private' });
        expect.unreachable('private export must be forbidden');
      } catch (error) {
        expect(error).toBeInstanceOf(MemoriumError);
        expect((error as MemoriumError).code).toBe('scope_forbidden');
      }

      const workspaceDefault = t.service.exportData();
      expect(workspaceDefault.observations.map((obs) => obs.id).sort()).toEqual(
        [projectObs.observation.id, teamObs.observation.id, betaObs.observation.id].sort(),
      );
      expect(workspaceDefault.projects.map((project) => project.canonical_name).sort()).toEqual([
        'alpha',
        'beta',
      ]);
      expect(JSON.stringify(workspaceDefault)).not.toContain('Contenido privado no exportable.');

      const onlyBeta = t.service.exportData({ project: 'beta' });
      expect(onlyBeta.observations.map((obs) => obs.id)).toEqual([betaObs.observation.id]);
      const betaJson = JSON.stringify(onlyBeta);
      expect(betaJson).not.toContain(projectObs.observation.id);
      expect(betaJson).not.toContain(teamObs.observation.id);
      expect(betaJson).not.toContain('Contenido de equipo aprobado.');
    } finally {
      t.close();
    }
  });

  it('imports into a clean database with equivalent counts and contents', () => {
    const clock = createClock();
    const source = createTempDb({ now: clock.now });
    const target = createTempDb();
    try {
      const obs = source.service.save({
        project: 'alpha',
        title: 'Decisión exportable',
        content: 'Contenido inicial exportable.',
        type: 'decision',
        scope: 'project',
        topicKey: 'export/topic',
        tags: ['uno', 'dos'],
      });
      clock.advanceDays(1);
      source.service.updateObservation(obs.observation.id, {
        content: 'Contenido actualizado exportable con emoji 🔥.',
        reason: 'ajuste',
      });
      source.service.pinObservation(obs.observation.id, { pinned: true });
      const team = source.service.save({
        project: 'alpha',
        title: 'Patrón de equipo',
        content: 'Contenido de equipo aprobado.',
        type: 'pattern',
        scope: 'team',
        tags: ['equipo'],
      });
      source.service.review({ approve: team.observation.id });
      source.service.save({
        project: 'alpha',
        title: 'Privada local',
        content: 'Contenido privado no exportable.',
        scope: 'private',
      });
      const prompt = source.service.savePrompt({
        project: 'alpha',
        content: 'Prompt incluido solo con opt-in.',
        optIn: true,
      });

      const exported = source.service.exportData({ project: 'alpha', includePrompts: true });
      expect(exported.counts).toEqual({
        actors: 1,
        projects: 1,
        project_aliases: 0,
        sessions: 0,
        session_finalizations: 0,
        observations: 2,
        observation_versions: 1,
        tags: 3,
        observation_tags: 3,
        relations: 0,
        prompts: 1,
        skills: 0,
        skill_versions: 0,
        skill_outcomes: 0,
        skill_candidates: 0,
        project_contexts: 0,
        project_context_versions: 0,
        decision_rules: 0,
        decision_journal: 0,
        memory_consolidations: 0,
      });

      const imported = target.service.importData(exported);
      expect(imported.checksum_verified).toBe(true);
      expect(imported.counts).toEqual(exported.counts);

      const importedObs = target.service.getObservation(obs.observation.id, { history: true });
      expect(importedObs.observation.title).toBe('Decisión exportable');
      expect(importedObs.observation.content).toBe(
        'Contenido actualizado exportable con emoji 🔥.',
      );
      expect(importedObs.observation.project).toBe('alpha');
      expect(importedObs.observation.scope).toBe('project');
      expect(importedObs.observation.status).toBe('approved');
      expect(importedObs.observation.topic_key).toBe('export/topic');
      expect(importedObs.observation.tags).toEqual(['dos', 'uno']);
      expect(importedObs.observation.pinned).toBe(true);
      expect(importedObs.observation.revision_count).toBe(2);
      expect(importedObs.observation.review_after).toBe(exported.observations[0]?.review_after);
      expect(importedObs.history?.versions).toHaveLength(1);
      expect(importedObs.history?.versions[0]?.content).toBe('Contenido inicial exportable.');
      expect(importedObs.history?.versions[0]?.change_reason).toBe('ajuste');

      const importedTeam = target.service.getObservation(team.observation.id);
      expect(importedTeam.observation.status).toBe('approved');
      expect(importedTeam.observation.tags).toEqual(['equipo']);

      expect(target.service.search({ project: 'alpha', query: 'actualizado' }).count).toBe(1);
      expect(target.service.search({ project: 'alpha', query: 'equipo' }).count).toBe(1);
      expect(
        target.service.search({ project: 'alpha', query: 'privado' }).count,
      ).toBe(0);
      expect(target.service.search({ project: 'alpha', query: 'Prompt incluido' }).count).toBe(0);

      const reExport = target.service.exportData({ project: 'alpha', includePrompts: true });
      expect(comparable(reExport)).toEqual(comparable(exported));
      expect(reExport.prompts[0]?.content).toBe(prompt.prompt.content);

      const targetDefaultExport = target.service.exportData({ project: 'alpha' });
      expect(targetDefaultExport.prompts).toHaveLength(0);
      expect(JSON.stringify(targetDefaultExport)).not.toContain(prompt.prompt.content);

      // Topic upsert continues to work after import and preserves IDs/revisions.
      const updatedAfterImport = target.service.save({
        project: 'alpha',
        title: 'Decisión exportable',
        content: 'Contenido nuevo tras importar.',
        type: 'decision',
        scope: 'project',
        topicKey: 'export/topic',
      });
      expect(updatedAfterImport.outcome).toBe('updated');
      expect(updatedAfterImport.observation.id).toBe(obs.observation.id);
      expect(updatedAfterImport.observation.revision_count).toBe(3);
    } finally {
      source.close();
      target.close();
    }
  });

  it('fails atomically on invalid checksum, unsupported version and dangling references', () => {
    const source = createTempDb();
    try {
      source.service.save({
        project: 'alpha',
        title: 'Origen',
        content: 'Contenido de origen.',
        type: 'decision',
      });
      const payload = source.service.exportData({ project: 'alpha' });

      const cleanA = createTempDb();
      try {
        const tampered = structuredClone(payload) as unknown as Record<string, unknown>;
        const observations = tampered.observations as Array<Record<string, unknown>>;
        if (observations[0]) observations[0].title = 'Título manipulado';
        try {
          cleanA.service.importData(tampered);
          expect.unreachable('checksum mismatch should fail');
        } catch (error) {
          expect(error).toBeInstanceOf(MemoriumError);
          expect((error as MemoriumError).code).toBe('import_failed');
          expect((error as MemoriumError).message).toMatch(/checksum/i);
        }
        expect(cleanA.repo.countObservations({ workspaceId: cleanA.service.workspaceId })).toBe(0);
      } finally {
        cleanA.close();
      }

      const cleanB = createTempDb();
      try {
        const wrongVersion = structuredClone(payload) as unknown as Record<string, unknown>;
        wrongVersion.schema_version = 999;
        try {
          cleanB.service.importData(wrongVersion);
          expect.unreachable('unsupported version should fail');
        } catch (error) {
          expect(error).toBeInstanceOf(MemoriumError);
          expect((error as MemoriumError).code).toBe('unsupported_version');
        }
        expect(cleanB.repo.countObservations({ workspaceId: cleanB.service.workspaceId })).toBe(0);
      } finally {
        cleanB.close();
      }

      const cleanC = createTempDb();
      try {
        const { checksum: _checksum, ...withoutChecksum } = structuredClone(payload);
        if (withoutChecksum.observations[0]) {
          withoutChecksum.observations[0].project_id = 'prj_01J00000000000000000000000';
        }
        const dangling = {
          ...withoutChecksum,
          checksum: computeExportChecksum(withoutChecksum),
        };
        try {
          cleanC.service.importData(dangling);
          expect.unreachable('dangling reference should fail');
        } catch (error) {
          expect(error).toBeInstanceOf(MemoriumError);
          expect((error as MemoriumError).code).toBe('import_failed');
          expect((error as MemoriumError).message).toMatch(/dangling reference/i);
        }
        expect(cleanC.repo.countObservations({ workspaceId: cleanC.service.workspaceId })).toBe(0);
        expect(cleanC.repo.listProjects(cleanC.service.workspaceId)).toHaveLength(0);
        expect(cleanC.repo.listPrompts(cleanC.service.workspaceId)).toHaveLength(0);
      } finally {
        cleanC.close();
      }

      const cleanD = createTempDb();
      try {
        // Re-importing into a populated target must fail atomically without duplicating rows.
        cleanD.service.importData(payload);
        const beforeCounts = cleanD.repo.getDiagnostics().counts;
        const beforeObs = cleanD.service.getObservation(payload.observations[0]?.id ?? '');
        try {
          cleanD.service.importData(payload);
          expect.unreachable('duplicate import should fail');
        } catch (error) {
          expect(error).toBeInstanceOf(MemoriumError);
          expect((error as MemoriumError).code).toBe('import_failed');
        }
        expect(cleanD.repo.getDiagnostics().counts.observations).toBe(beforeCounts.observations);
        expect(cleanD.repo.getDiagnostics().counts.observation_versions).toBe(
          beforeCounts.observation_versions,
        );
        expect(cleanD.repo.getDiagnostics().counts.projects).toBe(beforeCounts.projects);
        expect(cleanD.repo.getDiagnostics().counts.tags).toBe(beforeCounts.tags);
        const afterObs = cleanD.service.getObservation(payload.observations[0]?.id ?? '');
        expect(afterObs.observation.content).toBe(beforeObs.observation.content);
        expect(cleanD.service.search({ project: 'alpha', query: 'origen' }).count).toBe(1);
      } finally {
        cleanD.close();
      }
    } finally {
      source.close();
    }
  });
});
