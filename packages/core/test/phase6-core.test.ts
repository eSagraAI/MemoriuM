import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  applyRepair,
  applySyncMutation,
  buildObservationSyncPayload,
  checkMemoryHealth,
  computeExportChecksum,
  createBackup,
  decryptExportEnvelope,
  encryptExportPayload,
  enqueueLocalMutationsForServer,
  enqueueOfflineMutation,
  ensureNodeIdentity,
  getImportBatch,
  gitExportSync,
  gitImportSync,
  listSyncConflicts,
  migrateEngram,
  previewRepair,
  processOfflineQueue,
  pullServerMutations,
  pushServerMutations,
  resolveSettings,
  resolveSyncConflict,
  restoreBackup,
  rollbackImportBatch,
  syncStatus,
  verifyGitSyncDirectory,
  MemoriumError,
  SqliteDatabase,
  SqliteRepository,
  type ExportPayloadV2,
  type SyncMutation,
} from '@memorium/core';
import { createClock, createTempDb, createTempDir } from './helpers.js';

function approveSkill(repo: ReturnType<typeof createTempDb>['repo'], workspaceId: string, id: string, actorId: string, now: string): void {
  const skill = repo.getSkill(workspaceId, id);
  if (!skill) throw new Error('skill missing');
  repo.updateSkill({
    ...skill,
    status: 'approved',
    approved_by: actorId,
    approved_at: now,
    promotion_state: 'approved_project',
  });
}

function mutateObservation(
  db: ReturnType<typeof createTempDb>,
  workspaceId: string,
  observationId: string,
  overrides: Record<string, unknown>,
  now: string,
): SyncMutation {
  const row = db.repo.getObservation(workspaceId, observationId);
  if (!row) throw new Error('observation missing');
  const payload = buildObservationSyncPayload(db.repo, workspaceId, row);
  return {
    id: `mut_test_${Math.random().toString(36).slice(2)}`,
    entity: 'observation',
    entity_id: observationId,
    op: 'upsert',
    payload: { ...(payload as unknown as Record<string, unknown>), ...overrides },
    base_revision: (overrides.base_revision as number | null | undefined) ?? null,
    client_ts: now,
  };
}

describe('Fase 6 — migración v6, nodo, export v2 cifrado e import legacy', () => {
  it('aplica migración v6 con checksum, node_id persistente y doctor con checks de sync', () => {
    const t = createTempDb();
    try {
      const diag = t.repo.getDiagnostics();
      expect(diag.migrations.currentVersion).toBe(8);
      expect(diag.schema_tables).toEqual(
        expect.arrayContaining([
          'node_identity',
          'sync_mutations',
          'sync_tombstones',
          'sync_conflicts',
          'sync_targets',
          'sync_chunks',
          'sync_chunk_targets',
          'sync_offline_queue',
          'import_batches',
          'import_batch_items',
        ]),
      );
      const node1 = ensureNodeIdentity(t.repo, '2026-12-27T00:00:00.000Z');
      const node2 = ensureNodeIdentity(t.repo, '2026-12-27T00:00:01.000Z');
      expect(node1).toMatch(/^node_/);
      expect(node2).toBe(node1);
      const doctor = t.service.doctorReport();
      expect(doctor.schema_version).toBe(8);
      expect(doctor.healthy).toBe(true);
      expect(doctor.checks.map((check) => check.id)).toEqual(
        expect.arrayContaining(['sync_queue', 'sync_conflicts', 'sync_chunks', 'import_batches']),
      );
      const health = checkMemoryHealth({ repository: t.repo, skipLedgerProbe: true });
      expect(health.checks.some((check) => check.id === 'sync' && check.ok)).toBe(true);
    } finally {
      t.close();
    }
  });

  it('export v2 incluye skills/outcomes/contextos/reglas/journal, cifra con AES-256-GCM+scrypt y falla atómico', () => {
    const clock = createClock('2026-12-27T09:00:00.000Z');
    const source = createTempDb({ now: clock.now });
    const target = createTempDb({ now: clock.now });
    try {
      const obs = source.service.save({
        project: 'alpha',
        title: 'Decisión exportable',
        content: 'Contenido v2 exportable.',
        type: 'decision',
        scope: 'project',
        topicKey: 'export/v2',
        tags: ['uno'],
      });
      source.service.pinObservation(obs.observation.id, { pinned: true });
      source.service.updateObservation(obs.observation.id, { content: 'Contenido v2 actualizado.', reason: 'v2' });

      const draftPrivate = source.service.save({
        project: 'alpha',
        title: 'Privada',
        content: 'SECRETO-PRIVADO-NO-EXPORTAR',
        scope: 'private',
      });
      void draftPrivate;

      const skill = source.service.skillCreate({
        project: 'alpha',
        name: 'Skill exportable',
        trigger: 'cuando se exporta',
        steps: ['paso uno'],
        checks: ['check uno'],
        why: 'porque se prueba',
        tags: ['export'],
        scope: 'project',
      });
      const workspaceId = source.service.workspaceId;
      const actor = source.repo.getActorById(source.service.actorId);
      approveSkill(source.repo, workspaceId, skill.skill.id, actor?.id ?? '', clock.iso());
      clock.advanceDays(1);
      source.service.skillReportOutcome(skill.skill.id, {
        outcome: 'helped',
        source: 'agent_reported',
        evidence: 'funcionó en la prueba',
      });
      source.service.updateObservation(obs.observation.id, { content: 'Contenido v2 actualizado 2.', reason: 'v2b' });

      source.service.projectContextSave({
        project: 'alpha',
        name: 'Contexto alpha',
        goals: ['objetivo'],
        conventions: ['convención'],
        constraints: ['restricción'],
        references: ['referencia'],
        scope: 'project',
      });
      const rule = source.service.decisionRuleCreate({
        project: 'alpha',
        ifText: 'migrar datos',
        thenText: 'exportar todo',
        action: 'apply',
        priority: 5,
      });
      source.service.decisionEvaluate({ situation: 'vamos a migrar datos', project: 'alpha' });

      const payload = source.service.exportData({ project: 'alpha', includePrompts: false });
      expect(payload.schema_version).toBe(2);
      expect(payload.observations).toHaveLength(1);
      expect(payload.observations[0]?.pinned).toBe(true);
      expect(payload.observations[0]?.pinned_at).not.toBeNull();
      expect(payload.observations[0]?.pinned_by).toBeNull();
      expect(payload.skills).toHaveLength(1);
      expect(payload.skill_outcomes).toHaveLength(1);
      expect(payload.project_contexts).toHaveLength(1);
      expect(payload.project_context_versions.length).toBeGreaterThanOrEqual(1);
      expect(payload.decision_rules).toHaveLength(1);
      expect(payload.decision_journal).toHaveLength(1);
      expect(payload.observations[0]?.pinned_local).toBe(1);
      expect(payload.observation_versions).toHaveLength(2);
      expect(JSON.stringify(payload)).not.toContain('SECRETO-PRIVADO-NO-EXPORTAR');
      expect(payload.prompts).toHaveLength(0);
      const allCountsZero = Object.entries(payload.counts)
        .filter(([key]) => ![
          'actors', 'projects', 'observations', 'observation_versions', 'tags',
          'observation_tags', 'skills', 'skill_versions', 'skill_outcomes',
          'project_contexts', 'project_context_versions', 'decision_rules', 'decision_journal',
        ].includes(key))
        .filter(([, value]) => value !== 0);
      expect(allCountsZero).toEqual([]);

      const imported = target.service.importData(payload);
      expect(imported.source_schema_version).toBe(2);
      expect(imported.checksum_verified).toBe(true);
      expect(imported.counts).toEqual(payload.counts);
      expect(target.service.skillSearch({ project: 'alpha', query: 'exportable' }).results.length).toBeGreaterThanOrEqual(1);
      expect(target.service.projectContextList({ project: 'alpha' }).contexts).toHaveLength(1);
      expect(target.service.decisionRuleList({ project: 'alpha' }).rules).toHaveLength(1);
      expect(target.repo.listDecisionJournal(target.service.workspaceId).length).toBe(1);
      const importedObs = target.service.getObservation(obs.observation.id, { history: true });
      expect(importedObs.observation.pinned).toBe(true);
      expect(importedObs.observation.pinned_at).toBe(payload.observations[0]?.pinned_at ?? null);
      expect(importedObs.history?.versions.length).toBeGreaterThanOrEqual(1);
      expect(getImportBatch(target.repo, imported.import_batch_id ?? '')?.kind).toBe('memorium_export');
      expect(rule.rule.id).toMatch(/^rul_/);

      // Encrypted export envelope: correct passphrase roundtrip, wrong passphrase fails.
      const envelope = encryptExportPayload(payload, 'correct horse battery staple');
      expect(envelope.format).toBe('memorium.export.encrypted');
      const json = JSON.stringify(envelope);
      expect(json).not.toContain('Contenido v2 actualizado');
      expect(json).not.toContain('Skill exportable');
      const decrypted = decryptExportEnvelope(envelope, 'correct horse battery staple');
      expect(decrypted.checksum).toBe(payload.checksum);
      expect(() => decryptExportEnvelope(envelope, 'wrong passphrase here')).toThrow(MemoriumError);
      expect(() => encryptExportPayload(payload, 'short')).toThrow(MemoriumError);

      // Legacy v1 adapter: strip v2 collections, keep original v1 checksum shape.
      const v1WithoutChecksum = {
        format: 'memorium.export',
        schema_version: 1,
        exported_at: payload.exported_at,
        generator: payload.generator,
        workspace: payload.workspace,
        actors: payload.actors,
        projects: payload.projects,
        sessions: payload.sessions.map((session) => ({
          id: session.id,
          workspace_id: session.workspace_id,
          project_id: session.project_id,
          host: session.host,
          agent: session.agent,
          directory: session.directory,
          started_at: session.started_at,
          ended_at: session.ended_at,
          summary_observation_id: session.summary_observation_id,
          status: session.status,
          runtime_lease_expires_at: session.runtime_lease_expires_at,
        })),
        observations: payload.observations,
        observation_versions: payload.observation_versions,
        tags: payload.tags,
        observation_tags: payload.observation_tags,
        relations: payload.relations.map(({ judgment_id: _j, detection_source: _d, score: _s, ...rest }) => rest),
        prompts: payload.prompts,
        counts: {
          actors: payload.actors.length,
          projects: payload.projects.length,
          sessions: payload.sessions.length,
          observations: payload.observations.length,
          observation_versions: payload.observation_versions.length,
          tags: payload.tags.length,
          observation_tags: payload.observation_tags.length,
          relations: payload.relations.length,
          prompts: payload.prompts.length,
        },
      };
      const v1Payload = {
        ...v1WithoutChecksum,
        checksum: computeExportChecksum(v1WithoutChecksum),
      };
      const legacyTarget = createTempDb({ now: clock.now });
      try {
        const legacy = legacyTarget.service.importData(v1Payload);
        expect(legacy.source_schema_version).toBe(1);
        expect(legacy.counts.observations).toBe(1);
        expect(legacyTarget.repo.listSkills(legacyTarget.service.workspaceId)).toHaveLength(0);
      } finally {
        legacyTarget.close();
      }

      // v2 dangling reference fails atomically and writes nothing.
      const clean = createTempDb({ now: clock.now });
      try {
        const tampered = structuredClone(payload) as unknown as Record<string, unknown>;
        const skills = tampered.skills as Array<Record<string, unknown>>;
        if (skills[0]) skills[0].author_id = 'act_01J00000000000000000000000';
        const { checksum: _c, ...without } = tampered;
        const dangling = { ...without, checksum: computeExportChecksum(without) };
        expect(() => clean.service.importData(dangling)).toThrow(/dangling reference/i);
        expect(clean.repo.countObservations({ workspaceId: clean.service.workspaceId })).toBe(0);
        expect(clean.repo.listSkills(clean.service.workspaceId)).toHaveLength(0);
        expect(clean.repo.listProjectContexts(clean.service.workspaceId)).toHaveLength(0);
      } finally {
        clean.close();
      }

      // Checksum tampering and unknown version fail whole.
      const tampered2 = structuredClone(payload) as unknown as ExportPayloadV2;
      tampered2.observations[0]!.title = 'editado';
      expect(() => target.service.importData(tampered2)).toThrow(/checksum/i);
    } finally {
      source.close();
      target.close();
    }
  });

  it('sync accepts native pinned and legacy pinned_local payloads, emits pinned metadata and newer pins win', () => {
    const clock = createClock('2026-12-27T09:00:00.000Z');
    const source = createTempDb({ now: clock.now });
    try {
      const workspaceId = source.service.workspaceId;
      const settings = resolveSettings(source.repo.getWorkspaceById(workspaceId)?.settings_json);
      const obs = source.service.save({
        project: 'alpha',
        title: 'Pin sync',
        content: 'Contenido pin sync.',
        type: 'decision',
        scope: 'project',
      });
      const basePayload = buildObservationSyncPayload(
        source.repo,
        workspaceId,
        source.repo.getObservation(workspaceId, obs.observation.id)!,
      ) as unknown as Record<string, unknown>;
      expect(basePayload.pinned).toBe(false);
      expect(basePayload.pinned_local).toBe(0);
      expect(basePayload.pinned_at).toBeNull();
      expect(basePayload.pinned_by).toBeNull();

      const pinnedPayload = {
        ...basePayload,
        revision: 2,
        updated_at: '2026-12-27T10:02:00.000Z',
        pinned: true,
        pinned_local: 1,
        pinned_at: '2026-12-27T10:02:00.000Z',
        pinned_by: 'act_remote_pinner',
      };
      const pushPinned = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:03:00.000Z',
        rawMutations: [
          {
            id: 'pin-1',
            entity: 'observation',
            entity_id: obs.observation.id,
            op: 'upsert',
            payload: pinnedPayload,
            base_revision: null,
            client_ts: '2026-12-27T10:02:00.000Z',
          },
        ],
      });
      expect(pushPinned.accepted[0]?.status).toBe('applied');
      let stored = source.repo.getObservation(workspaceId, obs.observation.id)!;
      expect(stored.pinned_local).toBe(1);
      expect(stored.pinned_at).toBe('2026-12-27T10:02:00.000Z');
      expect(stored.pinned_by).toBe('act_remote_pinner');

      // Older unpin (lower revision) is ignored: the newer pin wins.
      const olderUnpin = {
        ...basePayload,
        revision: 1,
        updated_at: '2026-12-27T10:01:00.000Z',
        pinned: false,
        pinned_local: 0,
        pinned_at: null,
        pinned_by: null,
      };
      pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:04:00.000Z',
        rawMutations: [
          {
            id: 'pin-older',
            entity: 'observation',
            entity_id: obs.observation.id,
            op: 'upsert',
            payload: olderUnpin,
            base_revision: null,
            client_ts: '2026-12-27T10:01:00.000Z',
          },
        ],
      });
      stored = source.repo.getObservation(workspaceId, obs.observation.id)!;
      expect(stored.pinned_local).toBe(1);
      expect(stored.pinned_at).toBe('2026-12-27T10:02:00.000Z');

      // Legacy peer sending only pinned_local still works.
      const second = source.service.save({
        project: 'alpha',
        title: 'Legacy pin',
        content: 'Contenido legacy pin.',
        type: 'decision',
        scope: 'project',
      });
      const legacyBase = buildObservationSyncPayload(
        source.repo,
        workspaceId,
        source.repo.getObservation(workspaceId, second.observation.id)!,
      ) as unknown as Record<string, unknown>;
      const { pinned: _p, pinned_at: _pa, pinned_by: _pb, ...legacyPayload } = legacyBase;
      const legacyPush = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:05:00.000Z',
        rawMutations: [
          {
            id: 'pin-legacy',
            entity: 'observation',
            entity_id: second.observation.id,
            op: 'upsert',
            payload: { ...legacyPayload, revision: 2, updated_at: '2026-12-27T10:05:00.000Z', pinned_local: 1 },
            base_revision: null,
            client_ts: '2026-12-27T10:05:00.000Z',
          },
        ],
      });
      expect(legacyPush.accepted[0]?.status).toBe('applied');
      const legacyStored = source.repo.getObservation(workspaceId, second.observation.id)!;
      expect(legacyStored.pinned_local).toBe(1);
      expect(legacyStored.pinned_at).toBeNull();
    } finally {
      source.close();
    }
  });
});

describe('Fase 6 — sync Git por chunks entre dos nodos offline', () => {
  it('converge insert/update/delete, respeta tombstones, es idempotente y rechaza chunks corruptos', () => {
    const clockA = createClock('2026-12-27T10:00:00.000Z');
    const clockB = createClock('2026-12-27T10:00:00.000Z');
    const nodeA = createTempDb({ now: clockA.now });
    const nodeB = createTempDb({ now: clockB.now });
    const shared = createTempDir('memorium-sync-shared-');
    try {
      const syncDir = path.join(shared.dir, '.memorium-sync');
      // Node A: exportable + private + prompt + draft.
      const aObs = nodeA.service.save({
        project: 'alpha',
        title: 'Memoria A',
        content: 'Contenido A original.',
        type: 'decision',
        scope: 'project',
        topicKey: 'sync/a',
      });
      nodeA.service.save({
        project: 'alpha',
        title: 'Privada A',
        content: 'PRIVADA-A-NO-SALE',
        scope: 'private',
      });
      nodeA.service.savePrompt({ project: 'alpha', content: 'PROMPT-A-NO-SALE', optIn: true });
      nodeA.service.save({
        project: 'alpha',
        title: 'Borrador A',
        content: 'BORRADOR-A-NO-SALE',
        type: 'decision',
        scope: 'team',
      });
      // Ensure the team entry is a draft (local auto-approval only applies to project/private).
      const draftRow = nodeA.repo.queryObservations(
        { workspaceId: nodeA.service.workspaceId, statuses: ['draft'] },
        {},
      )[0];
      expect(draftRow?.title).toBe('Borrador A');

      const exporterA = gitExportSync({
        repo: nodeA.repo,
        workspaceId: nodeA.service.workspaceId,
        dir: syncDir,
        now: clockA.iso(),
      });
      expect(exporterA.chunks_created).toBeGreaterThanOrEqual(1);
      expect(exporterA.mutations).toBeGreaterThanOrEqual(1);
      const manifest = JSON.parse(fs.readFileSync(path.join(syncDir, 'manifest.json'), 'utf8')) as {
        entries: Array<{ chunk_id: string; hash: string; size_bytes: number; seq: number; origin_node: string }>;
      };
      expect(manifest.entries.length).toBe(exporterA.chunks_created);
      for (const entry of manifest.entries) {
        const chunkFile = path.join(syncDir, 'chunks', `${entry.chunk_id}.jsonl.gz`);
        expect(fs.existsSync(chunkFile)).toBe(true);
        const raw = fs.readFileSync(chunkFile);
        const text = gunzipSync(raw).toString('utf8');
        expect(text).not.toContain('PRIVADA-A-NO-SALE');
        expect(text).not.toContain('PROMPT-A-NO-SALE');
        expect(text).not.toContain('BORRADOR-A-NO-SALE');
        expect(text).toContain('Contenido A original.');
        const header = JSON.parse(text.split('\n')[0] ?? '{}') as { schema_version: number; origin_node: string };
        expect(header.schema_version).toBe(1);
        expect(header.origin_node).toBe(exporterA.node_id);
      }
      // Re-export identical state: immutable chunk reused, no new manifest entry.
      const exporterA2 = gitExportSync({
        repo: nodeA.repo,
        workspaceId: nodeA.service.workspaceId,
        dir: syncDir,
        now: clockA.iso(),
      });
      expect(exporterA2.chunks_created).toBe(0);
      expect(exporterA2.chunks_unchanged).toBeGreaterThanOrEqual(1);
      expect(
        (JSON.parse(fs.readFileSync(path.join(syncDir, 'manifest.json'), 'utf8')) as { entries: unknown[] }).entries.length,
      ).toBe(manifest.entries.length);

      // Node B imports: only approved non-private non-prompt data.
      const importB1 = gitImportSync({
        repo: nodeB.repo,
        workspaceId: nodeB.service.workspaceId,
        dir: syncDir,
        now: clockB.iso(),
      });
      expect(importB1.chunks_applied).toBeGreaterThanOrEqual(1);
      expect(importB1.mutations_applied).toBeGreaterThanOrEqual(1);
      const bObs = nodeB.repo.getObservation(nodeB.service.workspaceId, aObs.observation.id);
      expect(bObs?.title).toBe('Memoria A');
      expect(bObs?.content).toBe('Contenido A original.');
      const bAll = JSON.stringify(nodeB.repo.queryObservations({ workspaceId: nodeB.service.workspaceId }, {}));
      expect(bAll).not.toContain('PRIVADA-A-NO-SALE');
      expect(bAll).not.toContain('PROMPT-A-NO-SALE');
      expect(bAll).not.toContain('BORRADOR-A-NO-SALE');
      expect(nodeB.repo.listPrompts(nodeB.service.workspaceId)).toHaveLength(0);
      // Duplicate import is idempotent.
      const importB2 = gitImportSync({
        repo: nodeB.repo,
        workspaceId: nodeB.service.workspaceId,
        dir: syncDir,
        now: clockB.iso(),
      });
      expect(importB2.chunks_skipped).toBe(importB1.chunks_seen);
      expect(importB2.mutations_applied).toBe(0);

      // Node B updates the observation, exports; Node A imports and preserves history.
      clockB.advanceDays(1);
      nodeB.service.updateObservation(aObs.observation.id, { content: 'Contenido B actualizado.', reason: 'update B' });
      const exportB = gitExportSync({
        repo: nodeB.repo,
        workspaceId: nodeB.service.workspaceId,
        dir: syncDir,
        now: clockB.iso(),
      });
      expect(exportB.chunks_created).toBeGreaterThanOrEqual(1);
      const importA = gitImportSync({
        repo: nodeA.repo,
        workspaceId: nodeA.service.workspaceId,
        dir: syncDir,
        now: clockA.iso(),
      });
      expect(importA.mutations_applied).toBeGreaterThanOrEqual(1);
      const aUpdated = nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id);
      expect(aUpdated?.content).toBe('Contenido B actualizado.');
      expect(aUpdated?.title).toBe('Memoria A');
      const history = nodeA.repo.listAllObservationVersions(aObs.observation.id);
      expect(history.some((version) => version.content === 'Contenido A original.')).toBe(true);

      // Delete on B propagates as a tombstone; older upsert blocked, newer update restores.
      clockB.advanceDays(1);
      nodeB.service.deleteObservation(aObs.observation.id);
      const exportDelete = gitExportSync({
        repo: nodeB.repo,
        workspaceId: nodeB.service.workspaceId,
        dir: syncDir,
        now: clockB.iso(),
      });
      expect(exportDelete.chunks_created).toBeGreaterThanOrEqual(1);
      gitImportSync({ repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, dir: syncDir, now: clockA.iso() });
      const aDeleted = nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id);
      expect(aDeleted?.deleted_at).not.toBeNull();
      const tombstone = nodeA.repo
        .database()
        .get(
          "SELECT hard_delete, deleted_at FROM sync_tombstones WHERE workspace_id = ? AND entity = 'observation' AND entity_id = ?",
          nodeA.service.workspaceId,
          aObs.observation.id,
        );
      expect(tombstone?.hard_delete).toBe(0);

      const settings = resolveSettings(nodeA.repo.getWorkspaceById(nodeA.service.workspaceId)?.settings_json);
      const olderUpsert = mutateObservation(
        nodeA,
        nodeA.service.workspaceId,
        aObs.observation.id,
        {
          content: 'Intento viejo',
          revision: 2,
          updated_at: '2026-12-27T11:00:00.000Z',
        },
        '2026-12-27T11:00:00.000Z',
      );
      const blocked = applySyncMutation(
        { repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, settings, now: clockA.iso() },
        olderUpsert,
      );
      expect(blocked.status).toBe('conflict');
      expect(nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id)?.deleted_at).not.toBeNull();
      const conflict = listSyncConflicts(nodeA.repo, nodeA.service.workspaceId, { status: 'open' })[0];
      expect(conflict?.kind).toBe('delete_update_conflict');

      // Strictly newer update than the tombstone restores keeping prior versions.
      clockA.set('2026-12-30T10:00:00.000Z');
      const newerRestore = mutateObservation(
        nodeA,
        nodeA.service.workspaceId,
        aObs.observation.id,
        {
          content: 'Restaurado más nuevo.',
          revision: (aDeleted?.revision ?? 1) + 1,
          updated_at: clockA.iso(),
        },
        clockA.iso(),
      );
      const restoredResult = applySyncMutation(
        { repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, settings, now: clockA.iso() },
        newerRestore,
      );
      expect(restoredResult.status).toBe('applied');
      expect(restoredResult.restored).toBe(true);
      const restored = nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id);
      expect(restored?.deleted_at).toBeNull();
      expect(restored?.content).toBe('Restaurado más nuevo.');
      expect(nodeA.repo.listAllObservationVersions(aObs.observation.id).some((v) => v.content === 'Contenido B actualizado.')).toBe(true);

      // Update vs delete in both directions converges without losing newer text.
      const syncDir2 = path.join(shared.dir, 'second');
      const nodeC = createTempDb({ now: () => new Date('2026-12-28T10:00:00.000Z') });
      const nodeD = createTempDb({ now: () => new Date('2026-12-28T10:00:00.000Z') });
      try {
        nodeC.service.save({
          project: 'beta',
          title: 'Carrera',
          content: 'Base',
          type: 'decision',
          scope: 'project',
        });
        const baseId = nodeC.repo.queryObservations({ workspaceId: nodeC.service.workspaceId }, {})[0]!.id;
        gitExportSync({ repo: nodeC.repo, workspaceId: nodeC.service.workspaceId, dir: syncDir2, now: '2026-12-28T10:00:00.000Z' });
        gitImportSync({ repo: nodeD.repo, workspaceId: nodeD.service.workspaceId, dir: syncDir2, now: '2026-12-28T10:01:00.000Z' });
        const settingsC = resolveSettings(nodeC.repo.getWorkspaceById(nodeC.service.workspaceId)?.settings_json);
        const settingsD = resolveSettings(nodeD.repo.getWorkspaceById(nodeD.service.workspaceId)?.settings_json);
        const updateMutation = mutateObservation(
          nodeC,
          nodeC.service.workspaceId,
          baseId,
          { content: 'Update más nuevo', revision: 2, updated_at: '2026-12-29T12:00:00.000Z' },
          '2026-12-29T12:00:00.000Z',
        );
        const deleteMutation: SyncMutation = {
          id: 'mut_delete_race',
          entity: 'observation',
          entity_id: baseId,
          op: 'delete',
          payload: { id: baseId, project: 'beta', scope: 'project', deleted_at: '2026-12-29T11:00:00.000Z', updated_at: '2026-12-29T11:00:00.000Z' },
          base_revision: null,
          client_ts: '2026-12-29T11:00:00.000Z',
        };
        // C has newer update, D deletes older; each receives the other's mutation.
        applySyncMutation({ repo: nodeC.repo, workspaceId: nodeC.service.workspaceId, settings: settingsC, now: '2026-12-29T12:05:00.000Z' }, updateMutation);
        const dDelete = applySyncMutation(
          { repo: nodeD.repo, workspaceId: nodeD.service.workspaceId, settings: settingsD, now: '2026-12-29T11:00:00.000Z' },
          deleteMutation,
        );
        expect(dDelete.status).toBe('applied');
        const cReceivesDelete = applySyncMutation(
          { repo: nodeC.repo, workspaceId: nodeC.service.workspaceId, settings: settingsC, now: '2026-12-29T12:05:00.000Z' },
          deleteMutation,
        );
        expect(cReceivesDelete.status).toBe('conflict');
        const dReceivesUpdate = applySyncMutation(
          { repo: nodeD.repo, workspaceId: nodeD.service.workspaceId, settings: settingsD, now: '2026-12-29T12:05:00.000Z' },
          updateMutation,
        );
        expect(dReceivesUpdate.status).toBe('applied');
        expect(dReceivesUpdate.restored).toBe(true);
        expect(nodeC.repo.getObservation(nodeC.service.workspaceId, baseId)?.content).toBe('Update más nuevo');
        expect(nodeD.repo.getObservation(nodeD.service.workspaceId, baseId)?.content).toBe('Update más nuevo');
        expect(nodeC.repo.getObservation(nodeC.service.workspaceId, baseId)?.deleted_at).toBeNull();
        expect(nodeD.repo.getObservation(nodeD.service.workspaceId, baseId)?.deleted_at).toBeNull();
      } finally {
        nodeC.close();
        nodeD.close();
      }

      // Hard delete is terminal: never resurrected.
      clockB.advanceDays(1);
      nodeB.service.deleteObservation(aObs.observation.id, { hard: true });
      const statusAfterHard = syncStatus({ repo: nodeB.repo, workspaceId: nodeB.service.workspaceId, dir: syncDir });
      expect(statusAfterHard.tombstones).toBeGreaterThanOrEqual(1);
      gitExportSync({ repo: nodeB.repo, workspaceId: nodeB.service.workspaceId, dir: syncDir, now: clockB.iso() });
      gitImportSync({ repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, dir: syncDir, now: clockA.iso() });
      expect(nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id)).toBeNull();
      const hardTombstone = nodeA.repo
        .database()
        .get(
          "SELECT hard_delete FROM sync_tombstones WHERE workspace_id = ? AND entity = 'observation' AND entity_id = ?",
          nodeA.service.workspaceId,
          aObs.observation.id,
        );
      expect(hardTombstone?.hard_delete).toBe(1);
      clockA.set('2027-01-05T10:00:00.000Z');
      const resurrectionAttempt: SyncMutation = {
        id: 'mut_resurrect',
        entity: 'observation',
        entity_id: aObs.observation.id,
        op: 'upsert',
        base_revision: null,
        client_ts: clockA.iso(),
        payload: {
          id: aObs.observation.id,
          project: 'alpha',
          type: 'decision',
          title: 'Memoria A',
          content: 'No debe resucitar',
          scope: 'project',
          status: 'approved',
          origin: 'agent',
          revision: 99,
          created_at: clockA.iso(),
          updated_at: clockA.iso(),
          tags: [],
        },
      };
      const terminal = applySyncMutation(
        { repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, settings, now: clockA.iso() },
        resurrectionAttempt,
      );
      expect(terminal.status).toBe('conflict');
      expect(nodeA.repo.getObservation(nodeA.service.workspaceId, aObs.observation.id)).toBeNull();
      expect(listSyncConflicts(nodeA.repo, nodeA.service.workspaceId, { status: 'open' }).some((c) => c.kind === 'hard_delete_terminal')).toBe(true);

      // Skill approved conflict: creates human/draft review and never replaces approved skill.
      const skillDir = path.join(shared.dir, 'skills');
      const skillRowA = {
        id: 'skl_01J00000000000000000000001',
        workspace_id: nodeA.service.workspaceId,
        project_id: nodeA.repo.getProjectByCanonicalName(nodeA.service.workspaceId, 'alpha')?.id ?? null,
        slug: 'sync-skill',
        name: 'Skill sync',
        summary: 'resumen',
        scope: 'project' as const,
        status: 'approved' as const,
        version: 1,
        trigger_text: 'cuando sync',
        steps_json: '["uno"]',
        checks_json: '["check"]',
        why_text: 'porque',
        anti_patterns_json: '[]',
        references_json: '[]',
        tags_json: '[]',
        language: null,
        author_id: nodeA.service.actorId,
        approved_by: nodeA.service.actorId,
        approved_at: '2026-12-27T10:00:00.000Z',
        promotion_state: 'approved_project',
        freshness_json: '{}',
        created_at: '2026-12-27T10:00:00.000Z',
        updated_at: '2026-12-27T10:00:00.000Z',
        deleted_at: null,
      };
      nodeA.repo.insertSkill(skillRowA);
      gitExportSync({ repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, dir: skillDir, now: '2026-12-27T10:00:00.000Z' });
      gitImportSync({ repo: nodeB.repo, workspaceId: nodeB.service.workspaceId, dir: skillDir, now: '2026-12-27T10:00:00.000Z' });
      expect(nodeB.repo.getSkill(nodeB.service.workspaceId, skillRowA.id)?.status).toBe('approved');
      const conflictingSkill: SyncMutation = {
        id: 'mut_skill_conflict',
        entity: 'skill',
        entity_id: skillRowA.id,
        op: 'upsert',
        payload: {
          id: skillRowA.id,
          slug: skillRowA.slug,
          project: 'alpha',
          name: 'Skill sync',
          summary: 'resumen cambiado',
          scope: 'project',
          status: 'approved',
          version: 2,
          trigger_text: 'cuando sync distinto',
          steps_json: '["dos"]',
          checks_json: '["check"]',
          why_text: 'porque distinto',
          anti_patterns_json: '[]',
          references_json: '[]',
          tags_json: '[]',
          author_key: 'local-user',
          created_at: '2026-12-27T11:00:00.000Z',
          updated_at: '2026-12-27T11:00:00.000Z',
        },
        base_revision: null,
        client_ts: '2026-12-27T11:00:00.000Z',
      };
      const skillConflict = applySyncMutation(
        { repo: nodeB.repo, workspaceId: nodeB.service.workspaceId, settings: resolveSettings(nodeB.repo.getWorkspaceById(nodeB.service.workspaceId)?.settings_json), now: '2026-12-27T11:00:00.000Z' },
        conflictingSkill,
      );
      expect(skillConflict.status).toBe('conflict');
      expect(nodeB.repo.getSkill(nodeB.service.workspaceId, skillRowA.id)?.version).toBe(1);
      expect(nodeB.repo.getSkill(nodeB.service.workspaceId, skillRowA.id)?.trigger_text).toBe('cuando sync');
      expect(nodeB.repo.listSkillVersions(skillRowA.id).some((v) => v.reason === 'sync_conflict_pending_review')).toBe(true);
      expect(
        nodeB.repo.database().get(
          "SELECT COUNT(*) AS count FROM approval_requests WHERE workspace_id = ? AND entity_type = 'skill' AND entity_id = ? AND action = 'approve_skill:sync_conflict' AND status = 'pending'",
          nodeB.service.workspaceId,
          skillRowA.id,
        )?.count,
      ).toBeGreaterThanOrEqual(1);
      // Human resolution take_remote applies the incoming version explicitly.
      const resolved = resolveSyncConflict({
        repo: nodeB.repo,
        workspaceId: nodeB.service.workspaceId,
        conflictId: skillConflict.conflict_id ?? '',
        resolution: 'take_remote',
        now: '2026-12-27T12:00:00.000Z',
      });
      expect(resolved.status).toBe('resolved_take_remote');
      expect(nodeB.repo.getSkill(nodeB.service.workspaceId, skillRowA.id)?.version).toBe(2);

      // Corrupted chunk: checksum mismatch rejected, never overwrites chunk.
      const corruptDir = path.join(shared.dir, 'corrupt');
      gitExportSync({ repo: nodeA.repo, workspaceId: nodeA.service.workspaceId, dir: corruptDir, now: '2026-12-27T10:00:00.000Z' });
      const corruptManifest = JSON.parse(fs.readFileSync(path.join(corruptDir, 'manifest.json'), 'utf8')) as {
        entries: Array<{ chunk_id: string }>;
      };
      const victim = corruptManifest.entries[0]?.chunk_id ?? '';
      fs.writeFileSync(path.join(corruptDir, 'chunks', `${victim}.jsonl.gz`), gzipSync(Buffer.from('{"type":"chunk"}\n')));
      const nodeE = createTempDb();
      try {
        expect(() =>
          gitImportSync({ repo: nodeE.repo, workspaceId: nodeE.service.workspaceId, dir: corruptDir, now: '2026-12-27T10:00:00.000Z' }),
        ).toThrow(MemoriumError);
        expect(verifyGitSyncDirectory(corruptDir).corrupt_chunks.length).toBeGreaterThanOrEqual(1);
      } finally {
        nodeE.close();
      }
    } finally {
      nodeA.close();
      nodeB.close();
      shared.cleanup();
    }
  });

  it('excluye private/borradores/prompts en Git y servidor y exige política auditada para prompts', () => {
    const node = createTempDb();
    const dir = createTempDir('memorium-sync-priv-');
    try {
      node.service.save({ project: 'alpha', title: 'Privada', content: 'NO-PRIVADA', scope: 'private' });
      node.service.savePrompt({ project: 'alpha', content: 'NO-PROMPT', optIn: true });
      expect(() =>
        gitExportSync({
          repo: node.repo,
          workspaceId: node.service.workspaceId,
          dir: dir.dir,
          includePrompts: true,
        }),
      ).toThrow(/prompts/i);
      const settings = resolveSettings(node.repo.getWorkspaceById(node.service.workspaceId)?.settings_json);
      expect(() =>
        pushServerMutations({
          repo: node.repo,
          workspaceId: node.service.workspaceId,
          actorId: node.service.actorId,
          settings,
          rawMutations: [{ id: 'p1', entity: 'prompt', entity_id: 'prm_x', op: 'upsert', payload: { id: 'prm_x', content: 'x' }, client_ts: '2026-12-27T10:00:00.000Z' }],
        }),
      ).toThrow(/prompts/i);
      expect(() =>
        pushServerMutations({
          repo: node.repo,
          workspaceId: node.service.workspaceId,
          actorId: node.service.actorId,
          settings,
          rawMutations: [{ id: 'p2', entity: 'observation', entity_id: 'obs_x', op: 'upsert', payload: { id: 'obs_x', project: 'alpha', type: 'decision', title: 'P', content: 'x', scope: 'private', status: 'approved', created_at: '2026-12-27T10:00:00.000Z', updated_at: '2026-12-27T10:00:00.000Z' }, client_ts: '2026-12-27T10:00:00.000Z' }],
        }),
      ).toThrow(/private/i);
      expect(() =>
        pushServerMutations({
          repo: node.repo,
          workspaceId: node.service.workspaceId,
          actorId: node.service.actorId,
          settings,
          rawMutations: [{ id: 'p3', entity: 'observation', entity_id: 'obs_y', op: 'upsert', payload: { id: 'obs_y', project: 'alpha', type: 'decision', title: 'D', content: 'x', scope: 'project', status: 'draft', created_at: '2026-12-27T10:00:00.000Z', updated_at: '2026-12-27T10:00:00.000Z' }, client_ts: '2026-12-27T10:00:00.000Z' }],
        }),
      ).toThrow(/draft/i);
      // Secrets never cross Git chunks either (synthetic token assembled at runtime).
      const syntheticToken = ['ghp_', 'A'.repeat(36)].join('');
      node.repo.database().run(
        "INSERT INTO observations (id, workspace_id, project_id, session_id, type, title, content, content_hash, norm_hash, topic_key, scope, status, author_id, origin, language, revision, revision_count, duplicate_count, last_seen_at, pinned_local, review_after, last_confirmed_at, created_at, updated_at, deleted_at, tags, truncation_json) SELECT 'obs_secret_sync', ?, p.id, NULL, 'decision', 'Clave', ?, 'h', 'n', NULL, 'project', 'approved', a.id, 'agent', NULL, 1, 1, 0, '2026-12-27T10:00:00.000Z', 0, NULL, '2026-12-27T10:00:00.000Z', '2026-12-27T10:00:00.000Z', '2026-12-27T10:00:00.000Z', NULL, '', '{}' FROM projects p, actors a WHERE p.workspace_id = ? AND a.workspace_id = ? LIMIT 1",
        node.service.workspaceId,
        syntheticToken,
        node.service.workspaceId,
        node.service.workspaceId,
      );
      expect(() =>
        gitExportSync({ repo: node.repo, workspaceId: node.service.workspaceId, dir: dir.dir }),
      ).toThrow(MemoriumError);
    } finally {
      node.close();
      dir.cleanup();
    }
  });
});

describe('Fase 6 — replicación servidor, cola offline, repair y health', () => {
  it('push/pull con server_seq monótono, idempotencia, base_revision caducada, tombstones y filtros', () => {
    const clock = createClock('2026-12-27T09:00:00.000Z');
    const source = createTempDb({ now: clock.now });
    try {
      const workspaceId = source.service.workspaceId;
      const settings = resolveSettings(source.repo.getWorkspaceById(workspaceId)?.settings_json);
      const obs = source.service.save({
        project: 'alpha',
        title: 'Servidor 1',
        content: 'Contenido servidor 1.',
        type: 'decision',
        scope: 'project',
      });
      const payload = buildObservationSyncPayload(source.repo, workspaceId, source.repo.getObservation(workspaceId, obs.observation.id)!);
      const push1 = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:00:00.000Z',
        rawMutations: [
          { id: 'srv-1', entity: 'observation', entity_id: obs.observation.id, op: 'upsert', payload, base_revision: null, client_ts: '2026-12-27T10:00:00.000Z' },
        ],
      });
      expect(push1.accepted[0]?.status).toBe('applied');
      const seq1 = push1.accepted[0]?.server_seq ?? 0;
      expect(seq1).toBeGreaterThanOrEqual(1);
      const replay = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:01:00.000Z',
        rawMutations: [
          { id: 'srv-1', entity: 'observation', entity_id: obs.observation.id, op: 'upsert', payload, base_revision: null, client_ts: '2026-12-27T10:00:00.000Z' },
        ],
      });
      expect(replay.accepted[0]?.status).toBe('duplicate');
      expect(replay.accepted[0]?.entity_id).toBe(obs.observation.id);
      expect(replay.accepted[0]?.server_seq).toBe(seq1);

      // Stale base_revision or same revision content collision -> sync_conflicts, never overwritten silently.
      const stalePayload = { ...(payload as unknown as Record<string, unknown>), content: 'Contenido distinto basado en viejo', revision: 3, updated_at: '2026-12-27T10:05:00.000Z' };
      const stale = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T10:05:00.000Z',
        rawMutations: [
          { id: 'srv-stale', entity: 'observation', entity_id: obs.observation.id, op: 'upsert', payload: stalePayload, base_revision: 99, client_ts: '2026-12-27T10:05:00.000Z' },
        ],
      });
      expect(stale.accepted[0]?.status).toBe('conflict');
      expect(source.repo.getObservation(workspaceId, obs.observation.id)?.content).toBe('Contenido servidor 1.');
      expect(listSyncConflicts(source.repo, workspaceId, { status: 'open' }).some((c) => c.kind === 'base_revision_stale')).toBe(true);

      // Tombstone soft delete via push; pull includes it.
      clock.set('2026-12-27T11:00:00.000Z');
      const deletePush = pushServerMutations({
        repo: source.repo,
        workspaceId,
        actorId: source.service.actorId,
        settings,
        now: '2026-12-27T11:00:00.000Z',
        rawMutations: [
          { id: 'srv-del', entity: 'observation', entity_id: obs.observation.id, op: 'delete', payload: { id: obs.observation.id, project: 'alpha', scope: 'project', deleted_at: '2026-12-27T11:00:00.000Z', updated_at: '2026-12-27T11:00:00.000Z' }, client_ts: '2026-12-27T11:00:00.000Z' },
        ],
      });
      expect(deletePush.accepted[0]?.status).toBe('applied');

      const pull = pullServerMutations({ repo: source.repo, workspaceId, since: 0, limit: 100, now: '2026-12-27T11:01:00.000Z', backfill: false });
      const delItem = pull.items.find((item) => item.id === 'srv-del');
      expect(delItem?.op).toBe('delete');
      expect((delItem?.payload as { deleted_at?: string }).deleted_at).toBe('2026-12-27T11:00:00.000Z');
      expect(pull.items.map((item) => item.server_seq)).toEqual([...pull.items.map((item) => item.server_seq)].sort((a, b) => a - b));
      const page1 = pullServerMutations({ repo: source.repo, workspaceId, since: 0, limit: 1, now: '2026-12-27T11:01:00.000Z', backfill: false });
      expect(page1.items).toHaveLength(1);
      expect(page1.has_more).toBe(true);
      const page2 = pullServerMutations({ repo: source.repo, workspaceId, since: page1.next_cursor, limit: 10, now: '2026-12-27T11:01:00.000Z', backfill: false });
      expect(page2.items.every((item) => item.server_seq > page1.next_cursor)).toBe(true);

      // Scope/project filtering on pull.
      const popped = pullServerMutations({ repo: source.repo, workspaceId, since: 0, limit: 100, allowedProjects: ['other'], now: '2026-12-27T11:01:00.000Z', backfill: false });
      expect(popped.items.filter((item) => item.entity === 'observation')).toHaveLength(0);
      expect(popped.policy.projects_filtered).toBe(true);

      // Modelo de garantías de tombstones: update viejo bloqueado, hard delete terminal.
      const tombstones = source.repo.database().get(
        "SELECT deleted_at, hard_delete FROM sync_tombstones WHERE workspace_id = ? AND entity = 'observation' AND entity_id = ?",
        workspaceId,
        obs.observation.id,
      );
      expect(tombstones?.deleted_at).toBe('2026-12-27T11:00:00.000Z');
    } finally {
      source.close();
    }
  });

  it('cola offline persiste, reintenta con backoff, ordena por entidad, repair seguro y doctor lo detecta', async () => {
    const node = createTempDb();
    try {
      const workspaceId = node.service.workspaceId;
      node.service.save({ project: 'alpha', title: 'Cola 1', content: 'Contenido cola 1.', type: 'decision', scope: 'project' });
      const enq = enqueueLocalMutationsForServer({ repo: node.repo, workspaceId, targetKey: 'server', now: '2026-12-27T10:00:00.000Z' });
      expect(enq.queued).toBeGreaterThanOrEqual(1);
      const end = enqueueLocalMutationsForServer({ repo: node.repo, workspaceId, targetKey: 'server', now: '2026-12-27T10:01:00.000Z' });
      expect(end.queued).toBe(0);

      // First attempt fails: queue persists as retry with backoff.
      const failed = await processOfflineQueue({
        repo: node.repo,
        workspaceId,
        targetKey: 'server',
        now: () => new Date('2026-12-27T10:02:00.000Z'),
        sender: async () => {
          throw new Error('ECONNREFUSED upstream');
        },
      });
      expect(failed.sent).toBe(0);
      expect(failed.remaining).toBeGreaterThanOrEqual(1);
      const queued = node.repo.database().all(
        "SELECT status, attempts, next_retry_at FROM sync_offline_queue WHERE workspace_id = ? AND target_key = 'server' ORDER BY entity, seq",
        workspaceId,
      );
      expect(queued.every((row) => row.status === 'retry' && Number(row.attempts) === 1)).toBe(true);
      expect(String(queued[0]?.next_retry_at)).toBe('2026-12-27T10:02:02.000Z');

      // Before next_retry_at nothing is attempted; after it, a healthy sender marks synced.
      const early = await processOfflineQueue({
        repo: node.repo,
        workspaceId,
        targetKey: 'server',
        now: () => new Date('2026-12-27T10:02:01.000Z'),
        sender: async () => [],
      });
      expect(early.sent).toBe(0);
      const ok = await processOfflineQueue({
        repo: node.repo,
        workspaceId,
        targetKey: 'server',
        now: () => new Date('2026-12-27T10:02:05.000Z'),
        sender: async (mutations) => mutations.map((mutation) => ({ id: mutation.id, status: 'applied', server_seq: 1 })),
      });
      expect(ok.sent).toBeGreaterThanOrEqual(1);
      expect(ok.remaining).toBe(0);

      // Repair preview/apply: requeues failures and resets rejected chunks without deleting text.
      const savedObs = node.repo.queryObservations({ workspaceId }, {})[0]!;
      enqueueOfflineMutation({
        repo: node.repo,
        workspaceId,
        targetKey: 'server',
        now: '2026-12-27T10:03:00.000Z',
        mutation: {
          id: 'mut_stalled_test',
          entity: 'observation',
          entity_id: savedObs.id,
          op: 'upsert',
          payload: { id: savedObs.id, project: 'alpha', type: 'decision', title: 'x', content: 'x', scope: 'project', status: 'approved' },
          base_revision: null,
          client_ts: '2026-12-27T10:03:00.000Z',
        },
      });
      node.repo.database().run(
        "UPDATE sync_offline_queue SET status = 'failed', attempts = 8, last_error = 'network' WHERE workspace_id = ? AND id = 'mut_stalled_test'",
        workspaceId,
      );
      const preview = previewRepair(node.repo, { workspaceId, now: '2026-12-27T10:04:00.000Z' });
      expect(preview.actions.some((action) => action.id === 'requeue_offline_queue')).toBe(true);
      const doctorBefore = node.service.doctorReport();
      expect(doctorBefore.checks.find((check) => check.id === 'sync_queue')?.ok).toBe(false);
      const applied = applyRepair(node.repo, { workspaceId, actorId: node.service.actorId, now: '2026-12-27T10:05:00.000Z' });
      expect(applied.applied).toBeGreaterThanOrEqual(1);
      const afterRow = node.repo.database().get(
        "SELECT status, attempts FROM sync_offline_queue WHERE workspace_id = ? AND id = 'mut_stalled_test'",
        workspaceId,
      );
      expect(afterRow?.status).toBe('pending');
      expect(Number(afterRow?.attempts)).toBe(0);
      expect(node.repo.getObservation(workspaceId, savedObs.id)?.content).toBe(savedObs.content);
      const doctorAfter = node.service.doctorReport();
      expect(doctorAfter.checks.find((check) => check.id === 'sync_queue')?.ok).toBe(true);
    } finally {
      node.close();
    }
  });
});

describe('Fase 6 — migrador Engram desde fixture oficial', () => {
  const fixture = {
    version: '0.2.0',
    exported_at: '2026-12-27T08:00:00.000Z',
    sessions: [
      {
        id: 'engram-session-1',
        project: 'Alpha Project',
        ownership_mode: 'owned',
        directory: '/repo/alpha',
        started_at: '2026-12-20T09:00:00.000Z',
        ended_at: '2026-12-20T10:00:00.000Z',
        summary: 'Sesión de Engram resumida: se migró la memoria.',
      },
    ],
    observations: [
      {
        id: 1,
        sync_id: '01JENGRAMOBS0000000000000001',
        session_id: 'engram-session-1',
        type: 'architecture',
        title: 'Arquitectura de Engram',
        content: 'Contenido de arquitectura importable.',
        tool_name: 'mem_save',
        project: 'Alpha Project',
        scope: 'project',
        org: null,
        topic_key: 'arch/engram',
        revision_count: 2,
        duplicate_count: 1,
        last_seen_at: '2026-12-21T10:00:00.000Z',
        review_after: '2027-06-21T10:00:00.000Z',
        superseded_by_sync_id: null,
        pinned: true,
        created_at: '2026-12-20T09:30:00.000Z',
        updated_at: '2026-12-21T09:30:00.000Z',
        deleted_at: null,
      },
      {
        id: 2,
        sync_id: '01JENGRAMOBS0000000000000002',
        session_id: 'engram-session-1',
        type: 'bugfix',
        title: 'Bugfix de Engram',
        content: 'Contenido de bugfix importable.',
        project: 'Alpha Project',
        scope: 'project',
        topic_key: 'bugs/engram',
        revision_count: 1,
        duplicate_count: 0,
        pinned: false,
        created_at: '2026-12-20T09:40:00.000Z',
        updated_at: '2026-12-20T09:40:00.000Z',
        deleted_at: null,
      },
      {
        id: 3,
        sync_id: '01JENGRAMOBS0000000000000003',
        session_id: 'engram-session-1',
        type: 'discovery',
        title: 'Privada de Engram',
        content: 'ENGRAM-PRIVADO-NO-MIGRA',
        project: 'Alpha Project',
        scope: 'personal',
        created_at: '2026-12-20T09:50:00.000Z',
        updated_at: '2026-12-20T09:50:00.000Z',
      },
      {
        id: 4,
        sync_id: '01JENGRAMOBS0000000000000004',
        session_id: 'engram-session-1',
        type: 'discovery',
        title: 'Borrada de Engram',
        content: 'borrada',
        project: 'Alpha Project',
        scope: 'project',
        created_at: '2026-12-20T09:55:00.000Z',
        updated_at: '2026-12-20T09:55:00.000Z',
        deleted_at: '2026-12-21T00:00:00.000Z',
      },
    ],
    prompts: [
      {
        source_inbox_id: 'inbox-1',
        id: 10,
        sync_id: '01JENGRAMPROMPT000000000000001',
        session_id: 'engram-session-1',
        content: 'ENGRAM-PROMPT-NO-MIGRA',
        project: 'Alpha Project',
        created_at: '2026-12-20T09:31:00.000Z',
      },
    ],
    relations: [
      {
        sync_id: '01JENGRAMREL00000000000000001',
        source_id: '01JENGRAMOBS0000000000000001',
        target_id: '01JENGRAMOBS0000000000000002',
        relation: 'related',
        reason: 'mismo proyecto',
        evidence: null,
        confidence: 0.9,
        judgment_status: 'judged',
        marked_by_actor: 'agent',
        marked_by_kind: 'agent',
        marked_by_model: null,
        session_id: 'engram-session-1',
        superseded_at: null,
        superseded_by_relation_sync_id: null,
        created_at: '2026-12-20T10:00:00.000Z',
        updated_at: '2026-12-20T10:00:00.000Z',
      },
    ],
    prompt_tombstones: [],
  };

  it('modo sombra por defecto no toca la base destino, reconcilia recuentos y rollback conserva origen', () => {
    const node = createTempDb();
    const shadowDir = createTempDir('memorium-engram-shadow-');
    try {
      const workspaceId = node.service.workspaceId;
      const beforeCounts = node.repo.getDiagnostics().counts;
      const shadow = migrateEngram({ input: fixture, mode: 'shadow', shadowDir: shadowDir.dir });
      expect(shadow.shadow).toBe(true);
      expect(shadow.source_modified).toBe(false);
      expect(shadow.target_modified).toBe(false);
      expect(shadow.counts.sessions).toBe(1);
      expect(shadow.counts.session_summaries).toBe(1);
      expect(shadow.counts.observations).toBe(2);
      expect(shadow.counts.relations).toBe(1);
      expect(shadow.counts.prompts).toBe(0);
      expect(shadow.counts.skipped_prompts).toBe(1);
      expect(shadow.counts.skipped_private).toBe(1);
      expect(shadow.counts.skipped_deleted).toBe(1);
      expect(shadow.counts.observation_versions_synthesized).toBe(1);
      expect(shadow.source_counts.observations).toBe(4);
      expect(shadow.discrepancies.some((entry) => entry.kind === 'synthesized_version')).toBe(true);
      expect(node.repo.getDiagnostics().counts).toEqual(beforeCounts);
      expect(fs.existsSync(path.join(shadowDir.dir, 'memorium.db'))).toBe(true);
      const shadowReportJson = JSON.stringify(shadow);
      expect(shadowReportJson).not.toContain('ENGRAM-PRIVADO-NO-MIGRA');
      expect(shadowReportJson).not.toContain('ENGRAM-PROMPT-NO-MIGRA');

      // Apply requires explicit confirm and records a rollbackable batch.
      expect(() => migrateEngram({ input: fixture, mode: 'apply', repository: node.repo, workspaceId })).toThrow(/confirmation/i);
      const applied = migrateEngram({
        input: fixture,
        mode: 'apply',
        confirm: true,
        repository: node.repo,
        workspaceId,
        now: '2026-12-27T12:00:00.000Z',
      });
      expect(applied.shadow).toBe(false);
      expect(applied.target_modified).toBe(true);
      expect(applied.rollback.available).toBe(true);
      const obsRows = node.repo.queryObservations({ workspaceId }, {});
      const importedContents = obsRows.map((row) => row.content);
      expect(importedContents).toContain('Contenido de arquitectura importable.');
      expect(importedContents).toContain('Contenido de bugfix importable.');
      expect(importedContents).not.toContain('ENGRAM-PRIVADO-NO-MIGRA');
      expect(importedContents).not.toContain('ENGRAM-PROMPT-NO-MIGRA');
      expect(obsRows.some((row) => row.type === 'session_summary' && row.content.includes('Sesión de Engram resumida'))).toBe(true);
      const arch = obsRows.find((row) => row.title === 'Arquitectura de Engram');
      expect(arch?.topic_key).toBe('arch/engram');
      expect(arch?.revision_count).toBe(2);
      expect(arch?.pinned_local).toBe(1);
      expect(arch?.review_after).toBe('2027-06-21T10:00:00.000Z');
      expect(arch?.scope).toBe('project');
      expect(node.repo.listAllObservationVersions(arch!.id)).toHaveLength(1);
      expect(node.repo.listSessions(workspaceId)).toHaveLength(1);
      expect(node.repo.listRelations(workspaceId)).toHaveLength(1);
      expect(node.repo.listPrompts(workspaceId)).toHaveLength(0);
      const batch = getImportBatch(node.repo, applied.batch_id);
      expect(batch?.kind).toBe('engram');
      expect(batch?.legacy_source).toBe('engram');
      expect(batch?.status).toBe('completed');

      // Rollback removes only batch-inserted rows and leaves the Engram source JSON untouched.
      const fixtureBefore = JSON.stringify(fixture);
      const rolled = rollbackImportBatch({ repo: node.repo, batchId: applied.batch_id, now: '2026-12-27T12:05:00.000Z' });
      expect(rolled.status).toBe('rolled_back');
      expect(rolled.total_deleted).toBeGreaterThanOrEqual(5);
      expect(JSON.stringify(fixture)).toBe(fixtureBefore);
      expect(node.repo.queryObservations({ workspaceId }, {})).toHaveLength(0);
      expect(node.repo.listSessions(workspaceId)).toHaveLength(0);
      expect(node.repo.listRelations(workspaceId)).toHaveLength(0);
      expect(getImportBatch(node.repo, applied.batch_id)?.status).toBe('rolled_back');
      expect(() => rollbackImportBatch({ repo: node.repo, batchId: applied.batch_id })).toThrow(MemoriumError);

      // Opt-in prompts/private audited; unknown version and malformed export fail.
      const withOptIn = migrateEngram({
        input: fixture,
        mode: 'apply',
        confirm: true,
        repository: node.repo,
        workspaceId,
        includePrompts: true,
        includePrivate: true,
        now: '2026-12-27T12:10:00.000Z',
      });
      expect(withOptIn.counts.prompts).toBe(1);
      expect(withOptIn.counts.skipped_private).toBe(0);
      expect(node.repo.listPrompts(workspaceId)).toHaveLength(1);
      expect(node.repo.queryObservations({ workspaceId }, {}).some((row) => row.scope === 'private')).toBe(true);
      const auditActions = node.repo.listAllAuditEntries().map((entry) => entry.action);
      expect(auditActions).toEqual(
        expect.arrayContaining(['migration.engram', 'migration.include_prompts', 'migration.include_private', 'migration.rollback']),
      );
      expect(() => migrateEngram({ input: { ...fixture, version: '9.9.9' }, mode: 'shadow' })).toThrow(/Unsupported Engram export version/i);
      expect(() => migrateEngram({ input: { version: '0.2.0', exported_at: 'x', sessions: [], observations: [{ id: 'bad' }], prompts: [] }, mode: 'shadow' })).toThrow(/schema/i);
      // Legacy 0.1.0 without optional collections is accepted.
      const legacy = migrateEngram({
        input: { version: '0.1.0', exported_at: fixture.exported_at, sessions: fixture.sessions, observations: fixture.observations, prompts: [] },
        mode: 'shadow',
      });
      expect(legacy.source_version).toBe('0.1.0');
      expect(legacy.counts.observations).toBe(2);
      // Go's nil slices from the official engram export serialize optional collections as null.
      const nullCollections = migrateEngram({
        input: {
          version: '0.2.0',
          exported_at: fixture.exported_at,
          sessions: fixture.sessions,
          observations: fixture.observations,
          prompts: null,
          relations: null,
          prompt_tombstones: null,
        },
        mode: 'shadow',
      });
      expect(nullCollections.counts.observations).toBe(2);
      expect(nullCollections.counts.relations).toBe(0);
      // A Go nil Sessions slice without omitempty also serializes as null.
      const nullSessions = migrateEngram({
        input: {
          version: '0.2.0',
          exported_at: fixture.exported_at,
          sessions: null,
          observations: [],
          prompts: null,
          relations: null,
          prompt_tombstones: null,
        },
        mode: 'shadow',
      });
      expect(nullSessions.counts.sessions).toBe(0);
      expect(nullSessions.counts.observations).toBe(0);
    } finally {
      node.close();
      shadowDir.cleanup();
    }
  });
});

describe('Fase 6 — backup/restore drill con esquema v6', () => {
  it('crea backup cifrado, restaura en base limpia y conserva datos', async () => {
    const root = createTempDir('memorium-drill-');
    try {
      const dataDir = path.join(root.dir, 'data');
      fs.mkdirSync(dataDir, { recursive: true });
      const db = createTempDb({ dir: dataDir, dbPath: path.join(dataDir, 'memorium.db') });
      let backupPath = '';
      try {
        db.service.save({ project: 'alpha', title: 'Backup', content: 'Contenido backup drill.', type: 'decision', scope: 'project' });
        const backup = await createBackup({ dataDir, passphrase: 'drill passphrase 123' });
        backupPath = backup.file;
        expect(backup.manifest.sqlite_schema_version).toBe(8);
      } finally {
        db.db.close();
      }
      const restored = restoreBackup({ dataDir, backupPath, passphrase: 'drill passphrase 123' });
      expect(restored.restored).toBe(true);
        expect(restored.schema_version).toBe(8);
      expect(restored.previous_database_saved).toBe(true);
      const reopened = new SqliteDatabase(path.join(dataDir, 'memorium.db'));
      try {
        const repo = new SqliteRepository(reopened);
        const workspace = repo.listWorkspaces()[0]!;
        const rows = repo.queryObservations({ workspaceId: workspace.id }, {});
        expect(rows.some((row) => row.content === 'Contenido backup drill.')).toBe(true);
      } finally {
        reopened.close();
      }
    } finally {
      root.cleanup();
    }
  });
});
