import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendAuditEntry,
  assertLocalDataDir,
  checkMemoryHealth,
  createBackup,
  evaluateBackupHealth,
  GovernanceService,
  MemoriumError,
  MemoryService,
  restoreBackup,
  runDoctor,
  SqliteDatabase,
  SqliteRepository,
  verifyAuditLog,
} from '@memorium/core';
import { createClock, createTempDb, type TempDb } from './helpers.js';

function newWorkspaceSetup(options: {
  slug: string;
  kind?: 'personal' | 'team' | 'org';
  now?: () => Date;
}): {
  t: TempDb;
  governance: GovernanceService;
  workspaceId: string;
  bootstrapToken: string;
} {
  const t = createTempDb(options.now ? { now: options.now } : {});
  const governance = new GovernanceService({
    repository: t.repo,
    localAdmin: true,
    dataDir: t.dir,
    ...(options.now ? { now: options.now } : {}),
  });
  const created = governance.createWorkspace({
    slug: options.slug,
    name: options.slug,
    kind: options.kind ?? 'team',
    ownerKey: 'owner',
    bootstrap: true,
  });
  const workspace = created.workspace as { id: string };
  const boundGovernance = new GovernanceService({
    repository: t.repo,
    workspaceSlug: options.slug,
    localAdmin: true,
    dataDir: t.dir,
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    t,
    governance: boundGovernance,
    workspaceId: workspace.id,
    bootstrapToken: created.bootstrap_token as string,
  };
}

function serviceFor(
  t: TempDb,
  workspaceId: string,
  actorId: string,
  options: { now?: () => Date; sharedTransport?: boolean; strictPrivacy?: boolean; allowedScopes?: readonly ('private' | 'project' | 'team' | 'global')[] } = {},
): MemoryService {
  return new MemoryService({
    repository: t.repo,
    workspaceId,
    actorId,
    cwd: t.dir,
    dataDir: t.dir,
    sharedTransport: options.sharedTransport ?? true,
    strictPrivacy: options.strictPrivacy ?? true,
    ...(options.allowedScopes ? { allowedScopes: options.allowedScopes } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
}

describe('Fase 4 — identidad, tokens, RBAC, gobernanza y privacidad (núcleo)', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  it('bootstrap de un solo uso, scrypt+salt, expiración, revocación, memberships y scopes', () => {
    const clock = createClock('2026-12-26T10:00:00.000Z');
    const { t, governance, bootstrapToken } = newWorkspaceSetup({ slug: 'acme', now: clock.now });
    cleanups.push(t.close);
    try {
      const session = governance.exchangeBootstrapToken(bootstrapToken);
      expect(session.session_token.length).toBeGreaterThan(30);
      expect(session.csrf_token.length).toBeGreaterThan(20);
      expect(session.role).toBe('owner');
      expect(() => governance.exchangeBootstrapToken(bootstrapToken)).toThrowError(/already been used/i);

      const auth = governance.authenticateSession(session.session_token);
      expect(auth.workspace.slug).toBe('acme');
      expect(auth.role).toBe('owner');
      expect(() => governance.verifyCsrf(auth, 'wrong')).toThrowError(MemoriumError);

      const memberToken = governance.createToken({
        actorKey: 'alice',
        role: 'member',
        workspaceRef: 'acme',
      });
      expect(memberToken.token).toMatch(/^mrm_[a-z0-9]{8}_[A-Za-z0-9_-]{16,}$/);
      expect(memberToken.token_meta.scopes.role).toBe('member');
      const serializedToken = JSON.stringify(memberToken.token_meta);
      const memberSecretPart = memberToken.token.split('_').slice(2).join('_');
      expect(memberSecretPart.length).toBeGreaterThanOrEqual(16);
      expect(serializedToken).not.toContain(memberSecretPart);
      const row = t.repo.getTokenByPrefix(memberToken.token_meta.prefix);
      expect(row?.secret_hash).toMatch(/^scrypt\$/);
      expect(row?.secret_hash).toContain('$');
      expect(row?.secret_hash).not.toContain(memberSecretPart);

      const memberAuth = governance.authenticateToken(memberToken.token);
      expect(memberAuth.role).toBe('member');
      expect(memberAuth.workspace.id).toBe(t.repo.getWorkspaceBySlug('acme')?.id);
      const memberGovernance = new GovernanceService({
        repository: t.repo,
        auth: memberAuth,
        dataDir: t.dir,
        now: clock.now,
      });
      expect(() => memberGovernance.listTokens()).toThrowError(/not allowed/i);
      expect(() => memberGovernance.updateWorkspaceSettings({ shared_transport_allow_private: true })).toThrowError(/not allowed/i);

      const scopedToken = governance.createToken({
        actorKey: 'scoped',
        role: 'member',
        workspaceRef: 'acme',
        scopes: { scopes: ['project'], profile: 'agent' },
      });
      const scopedService = serviceFor(t, memberAuth.workspace.id, scopedToken.actor.actor_id, {
        allowedScopes: ['project'],
      });
      expect(() =>
        scopedService.save({ title: 'Team', content: 'x', project: 'demo', scope: 'team' }),
      ).toThrowError(/does not allow/i);

      const expiring = governance.createToken({
        actorKey: 'temp',
        role: 'reader',
        workspaceRef: 'acme',
        expiresInDays: 1,
      });
      expect(governance.authenticateToken(expiring.token).role).toBe('reader');
      clock.advanceDays(2);
      try {
        governance.authenticateToken(expiring.token);
        expect.unreachable('expired token should fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('token_revoked');
      }
      clock.set('2026-12-26T10:00:00.000Z');

      const revoked = governance.revokeToken({ tokenId: memberToken.token_meta.id });
      expect(revoked.revoked).toBe(true);
      try {
        governance.authenticateToken(memberToken.token);
        expect.unreachable('revoked token should fail');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('token_revoked');
      }

      const addApprover = governance.addMembership({ actorKey: 'bob', role: 'approver' });
      expect(addApprover.role).toBe('approver');
      const members = governance.listMemberships();
      expect(members.memberships.some((m) => m.actor_key === 'bob' && m.role === 'approver')).toBe(true);
      expect(members.memberships.some((m) => m.actor_key === 'carol')).toBe(false);
      governance.addMembership({ actorKey: 'carol', role: 'metrics' });
      expect(governance.listMemberships().memberships.some((m) => m.role === 'metrics')).toBe(true);

      const ownerMembership = members.memberships.find((m) => m.role === 'owner');
      expect(ownerMembership).toBeDefined();
      expect(() => governance.removeMembership({ actorId: ownerMembership?.actor_id })).toThrowError(/last owner/i);
      expect(() =>
        governance.createToken({ actorKey: ownerMembership!.actor_key, role: 'member', workspaceRef: 'acme' }),
      ).toThrowError(/last owner/i);
      expect(() =>
        governance.addMembership({ actorKey: ownerMembership!.actor_key, role: 'member', workspaceRef: 'acme' }),
      ).toThrowError(/last owner/i);
      expect(governance.listMemberships().memberships.find((m) => m.actor_key === ownerMembership!.actor_key)?.role).toBe('owner');
      governance.addMembership({ actorKey: 'second-owner', role: 'owner', workspaceRef: 'acme' });
      expect(
        governance.addMembership({ actorKey: ownerMembership!.actor_key, role: 'member', workspaceRef: 'acme' }).role,
      ).toBe('member');
    } finally {
      t.close();
    }
  });

  it('aísla dos workspaces en búsqueda, assist, ledger, métricas, export e identidad', () => {
    const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-iso-'));
    const db = new SqliteDatabase(path.join(dbDir, 'memorium.db'));
    const repo = new SqliteRepository(db);
    const local = new GovernanceService({ repository: repo, localAdmin: true, dataDir: dbDir });
    local.createWorkspace({ slug: 'alpha', name: 'Alpha', kind: 'team', ownerKey: 'owner' });
    local.createWorkspace({ slug: 'beta', name: 'Beta', kind: 'team', ownerKey: 'owner' });
    const tokenAlpha = local.createToken({ actorKey: 'alice', role: 'owner', workspaceRef: 'alpha' });
    const tokenBeta = local.createToken({ actorKey: 'bruno', role: 'owner', workspaceRef: 'beta' });
    const govAlpha = new GovernanceService({ repository: repo, auth: local.authenticateToken(tokenAlpha.token), dataDir: dbDir });
    const govBeta = new GovernanceService({ repository: repo, auth: local.authenticateToken(tokenBeta.token), dataDir: dbDir });
    const alphaAuth = govAlpha.authContext!;
    const betaAuth = govBeta.authContext!;
    const alpha = new MemoryService({
      repository: repo,
      workspaceId: alphaAuth.workspace.id,
      actorId: alphaAuth.actor.id,
      sharedTransport: true,
      strictPrivacy: true,
      dataDir: dbDir,
      cwd: dbDir,
    });
    const beta = new MemoryService({
      repository: repo,
      workspaceId: betaAuth.workspace.id,
      actorId: betaAuth.actor.id,
      sharedTransport: true,
      strictPrivacy: true,
      dataDir: dbDir,
      cwd: dbDir,
    });
    try {
      const savedAlpha = alpha.save({
        title: 'Secreto alpha',
        content: 'Contenido exclusivo de alpha con palabra única zafiro.',
        project: 'shared-name',
        scope: 'project',
      });
      const savedBeta = beta.save({
        title: 'Secreto beta',
        content: 'Contenido exclusivo de beta con palabra única zafiro.',
        project: 'shared-name',
        scope: 'project',
      });
      expect(savedAlpha.observation.status).toBe('draft');
      // Aprobar observaciones para que sean visibles en búsqueda/assist/export.
      for (const [gov, obsId] of [
        [govAlpha, savedAlpha.observation.id],
        [govBeta, savedBeta.observation.id],
      ] as const) {
        const approvals = gov.listApprovals({ status: 'pending', entityId: obsId });
        expect(approvals.count).toBe(1);
        gov.decideApproval({ id: approvals.approvals[0]!.id, decision: 'approve', reason: 'ok' });
      }
      const searchedAlpha = alpha.search({ query: 'zafiro', project: 'shared-name' });
      expect(searchedAlpha.results.map((item) => item.id)).toEqual([savedAlpha.observation.id]);
      expect(JSON.stringify(searchedAlpha)).not.toContain('Secreto beta');
      const searchedBeta = beta.search({ query: 'zafiro', project: 'shared-name' });
      expect(searchedBeta.results.map((item) => item.id)).toEqual([savedBeta.observation.id]);
      const assistedAlpha = alpha.assist({ project: 'shared-name' });
      expect(JSON.stringify(assistedAlpha)).not.toContain('Secreto beta');
      const ledgerAlpha = alpha.ledger({ limit: 200 });
      expect(JSON.stringify(ledgerAlpha)).not.toContain(savedBeta.observation.id);
      expect(ledgerAlpha.events.every((event) => event.entity_id !== savedBeta.observation.id)).toBe(true);
      const exported = alpha.exportData({ project: 'shared-name' });
      expect(exported.observations.map((row) => row.id)).toEqual([savedAlpha.observation.id]);
      expect(JSON.stringify(exported)).not.toContain('Secreto beta');
      // Governance: cada token solo ve su workspace y sus métricas/audit.
      expect(govAlpha.listWorkspaces().workspaces.map((ws) => ws.slug)).toEqual(['alpha']);
      expect(govBeta.listWorkspaces().workspaces.map((ws) => ws.slug)).toEqual(['beta']);
      const auditsAlpha = govAlpha.auditLog({ limit: 200 });
      expect(JSON.stringify(auditsAlpha)).not.toContain(savedBeta.observation.id);
      expect(JSON.stringify(auditsAlpha)).not.toContain('Secreto beta');
      const metricsAlpha = govAlpha.teamMetrics({ days: 1 });
      expect(metricsAlpha.workspace_id).toBe(alphaAuth.workspace.id);
      expect(metricsAlpha.workspace_id).not.toBe(betaAuth.workspace.id);
      // Token de alpha no puede leer recurso de beta por id.
      expect(() => beta.getObservation(savedAlpha.observation.id)).toThrowError(MemoriumError);
      // Payload workspace_id distinto no cambia el workspace autenticado.
      expect(() => govAlpha.updateWorkspaceSettings({ shared_transport_allow_private: true }, 'beta')).toThrowError(/authenticated workspace/i);
    } finally {
      db.close();
      fs.rmSync(dbDir, { recursive: true, force: true });
    }
  });

  it('rechaza private y prompts en transporte compartido por defecto y acepta opt-in auditado', () => {
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'policy' });
    cleanups.push(t.close);
    try {
      const token = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'policy' });
      const auth = new GovernanceService({
        repository: t.repo,
        auth: governance.authenticateToken(token.token),
        dataDir: t.dir,
      }).authContext!;
      const service = serviceFor(t, workspaceId, auth.actor.id);
      expect(() =>
        service.save({ title: 'Priv', content: 'solo local', project: 'demo', scope: 'private' }),
      ).toThrowError(/rejected on shared transport/i);
      expect(() =>
        service.save({ title: 'Global', content: 'global', project: 'demo', scope: 'global' }),
      ).toThrowError(/Global scope is disabled/i);
      expect(() =>
        service.savePrompt({ content: 'prompt del usuario', optIn: true, project: 'demo' }),
      ).toThrowError(/Prompts are rejected/i);
      expect(() => service.search({ query: 'algo', project: 'demo', scopes: ['private'] })).toThrowError(/rejected on shared transport/i);
      expect(() => service.exportData({ includePrompts: true })).toThrowError(/Prompts cannot be exported/i);

      // Opt-in explícito de owner + auditoría para private/prompts.
      governance.updateWorkspaceSettings({
        shared_transport_allow_private: true,
        shared_transport_allow_prompts: true,
      });
      const refreshed = serviceFor(t, workspaceId, auth.actor.id);
      const priv = refreshed.save({ title: 'Priv', content: 'ahora permitido', project: 'demo', scope: 'private' });
      expect(priv.observation.scope).toBe('private');
      const prompt = refreshed.savePrompt({ content: 'prompt permitido', optIn: true, project: 'demo' });
      expect(prompt.outcome).toBe('created');
      const audit = governance.auditLog({ limit: 100 });
      expect(audit.entries.some((entry) => entry.action === 'workspace.settings_update')).toBe(true);
      // Prompt guardado con opt-in de servidor queda auditado.
      const refreshedGov = new GovernanceService({ repository: t.repo, workspaceId, localAdmin: true, dataDir: t.dir });
      const allAudit = refreshedGov.auditLog({ limit: 100 });
      expect(allAudit.entries.some((entry) => entry.action === 'prompt.save_shared')).toBe(true);
    } finally {
      t.close();
    }
  });

  it('escáner de secretos bloquea duro, PII es flag suave y revisión decide redact/keep/suppress auditado', () => {
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'privacy' });
    cleanups.push(t.close);
    try {
      const ownerTok = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'privacy' });
      const approverTok = governance.createToken({ actorKey: 'reviewer', role: 'approver', workspaceRef: 'privacy' });
      const ownerAuth = new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(ownerTok.token), dataDir: t.dir }).authContext!;
      const approverAuth = new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(approverTok.token), dataDir: t.dir }).authContext!;
      const ownerGov = new GovernanceService({ repository: t.repo, auth: ownerAuth, dataDir: t.dir });
      const approverGov = new GovernanceService({ repository: t.repo, auth: approverAuth, dataDir: t.dir });
      const service = serviceFor(t, workspaceId, ownerAuth.actor.id);

      const secret = ['ghp_', 'Z'.repeat(40)].join('');
      try {
        service.save({
          title: 'Token filtrado',
          content: `El token es ${secret} y no debe guardarse.`,
          project: 'demo',
          scope: 'project',
        });
        expect.unreachable('secret should be blocked');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('secret_detected');
        const details = (error as MemoriumError).details as Record<string, unknown>;
        expect(String(details.redacted_preview)).toContain('[REDACTED:github_token]');
        expect(String(details.redacted_preview)).not.toContain(secret);
        expect(JSON.stringify(details)).not.toContain(secret);
        expect(t.repo.queryObservations({ workspaceId: authWorkspaceId(ownerGov) }, {})).toHaveLength(0);
      }

      // PII: se guarda con flag suave y revisión pendiente, previsualización siempre redactada.
      const pii = service.save({
        title: 'Contacto cliente',
        content: 'Escribe a ana@example.com o llama al +34 612 345 678; dirección Calle Mayor 12.',
        project: 'demo',
        scope: 'project',
      });
      expect(pii.warnings.some((warning) => /PII flags/i.test(warning))).toBe(true);
      const reviews = approverGov.listPrivacyReviews({ status: 'pending' });
      expect(reviews.count).toBe(1);
      const review = reviews.reviews[0]!;
      expect(review.redacted_preview).toContain('[REDACTED:pii_email]');
      expect(review.redacted_preview).not.toContain('ana@example.com');
      expect(review.redacted_preview).not.toContain('612 345 678');
      expect(review.redacted_preview).not.toContain('Calle Mayor');
      expect(JSON.stringify(review)).not.toContain('ana@example.com');

      expect(() => approverGov.decidePrivacy({ reviewId: review.id, decision: 'keep' })).toThrowError(/requires a reason/i);
      const kept = approverGov.decidePrivacy({ reviewId: review.id, decision: 'keep', reason: 'contacto de cliente legítimo' });
      expect(kept.review.status).toBe('kept');
      expect(service.getObservation(pii.observation.id).observation.content).toContain('ana@example.com');
      const auditKeep = approverGov.auditLog({ limit: 100 });
      expect(auditKeep.entries.some((entry) => entry.action === 'privacy.decide' && entry.payload.decision === 'keep')).toBe(true);
      expect(JSON.stringify(auditKeep)).not.toContain('ana@example.com');

      // Segunda observación con PII: redact modifica el contenido y elimina PII.
      const pii2 = service.save({
        title: 'Contacto dos',
        content: 'Correo: luis@example.org',
        project: 'demo',
        scope: 'project',
      });
      const pending2 = approverGov.listPrivacyReviews({ status: 'pending' });
      expect(pending2.count).toBe(1);
      const redacted = approverGov.decidePrivacy({
        reviewId: pending2.reviews[0]!.id,
        decision: 'redact',
        reason: 'no almacenar PII',
      });
      expect(redacted.decision).toBe('redact');
      expect(redacted.entity_updated).toBe(true);
      const stored = service.getObservation(pii2.observation.id).observation.content;
      expect(stored).toContain('[REDACTED:pii_email]');
      expect(stored).not.toContain('luis@example.org');

      // Tercera: suppress oculta la observación y cancela aprobaciones pendientes.
      const pii3 = service.save({
        title: 'Contacto tres',
        content: 'Teléfono +34 699 111 222',
        project: 'demo',
        scope: 'project',
      });
      const pending3 = approverGov.listPrivacyReviews({ status: 'pending' });
      expect(pending3.count).toBe(1);
      const suppressed = approverGov.decidePrivacy({
        reviewId: pending3.reviews[0]!.id,
        decision: 'suppress',
        reason: 'solicitud del titular',
      });
      expect(suppressed.review.status).toBe('suppressed');
      expect(() => service.getObservation(pii3.observation.id)).toThrowError(MemoriumError);
      const approvals = approverGov.listApprovals({ entityId: pii3.observation.id });
      expect(approvals.approvals[0]?.status).toBe('cancelled');

      // Secretos no se pueden conservar: keep prohibido, redact limpia.
      const row = t.repo.getObservation(workspaceId, pii2.observation.id)!;
      t.repo.updateObservation({
        ...row,
        content: `AWS ${['AKIA', 'ABCDEFGHIJKLMNOP'].join('')} presente`,
        content_hash: 'x',
        norm_hash: 'y',
        updated_at: new Date().toISOString(),
      });
      const scan = approverGov.scanPrivacy({ entityType: 'observation', entityId: row.id });
      expect(scan.review.status).toBe('pending');
      expect(JSON.stringify(scan)).not.toContain('AKIA');
      expect(() =>
        approverGov.decidePrivacy({ reviewId: scan.review.id, decision: 'keep', reason: 'quiero conservarlo' }),
      ).toThrowError(MemoriumError);
      const cleaned = approverGov.decidePrivacy({ reviewId: scan.review.id, decision: 'redact', reason: 'limpiar' });
      expect(cleaned.entity_updated).toBe(true);
      expect(service.getObservation(row.id).observation.content).not.toContain('AKIA');
      expect(service.getObservation(row.id).observation.content).toContain('[REDACTED:aws_access_key]');
    } finally {
      t.close();
    }
  });

  it('gates de aprobación y promoción: observación con PII bloquea; skill sin test/evidencia/privacidad bloquea; con evidencia y aprobador pasa', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'gates', now: clock.now });
    cleanups.push(t.close);
      const owner = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'gates' }).token;
      const approver = governance.createToken({ actorKey: 'approver', role: 'approver', workspaceRef: 'gates' }).token;
      const authOf = (token: string) =>
        new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(token), dataDir: t.dir }).authContext!;
      const govOf = (token: string) => new GovernanceService({ repository: t.repo, auth: authOf(token), dataDir: t.dir });
      const svcOf = (token: string, actorId: string) => serviceFor(t, workspaceId, actorId, { now: clock.now });
      const ownerAuth = authOf(owner);
      const approverGov = govOf(approver);
      const svcOwner = svcOf(owner, ownerAuth.actor.id);

      // Observación con PII: aprobación bloqueada hasta decisión de privacidad.
      const piiObs = svcOwner.save({
        title: 'Cliente',
        content: 'correo cliente@example.com',
        project: 'gates-demo',
        scope: 'team',
      });
      const obsApprovals = approverGov.listApprovals({ status: 'pending', entityId: piiObs.observation.id });
      expect(obsApprovals.count).toBe(1);
      try {
        approverGov.decideApproval({ id: obsApprovals.approvals[0]!.id, decision: 'approve' });
        expect.unreachable('PII without privacy decision should block approval');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('privacy_blocked');
      }
      expect(approverGov.auditLog({ limit: 100 }).entries.some((entry) => entry.action === 'approval.blocked')).toBe(true);
      const reviews = approverGov.listPrivacyReviews({ status: 'pending', entityId: piiObs.observation.id });
      approverGov.decidePrivacy({ reviewId: reviews.reviews[0]!.id, decision: 'redact', reason: 'redactar PII' });
      const approvedObs = approverGov.decideApproval({
        id: obsApprovals.approvals[0]!.id,
        decision: 'approve',
        reason: 'contenido redactado',
      });
      expect(approvedObs.result.approved).toBe(true);
      expect(svcOwner.getObservation(piiObs.observation.id).observation.status).toBe('approved');

      // Skill: aprobar una skill team sin evidencia falla; skill con test roto falla.
      const baseSkill = {
        name: 'Verificar deploy seguro',
        trigger: 'El deploy falla porque falta la variable de entorno en el panel del proveedor',
        steps: ['Abre el panel del proveedor', 'Comprueba la variable en runtime'],
        checks: ['El endpoint /health responde 200'],
        why: 'El runner no lee archivos .env locales; las variables se resuelven en runtime.',
        tags: ['deploy'],
      };
      const brokenSkill = svcOwner.skillCreate({
        ...baseSkill,
        name: 'Corta',
        trigger: 'corto',
        project: 'gates-demo',
        scope: 'project',
      });
      const brokenApprovals = approverGov.listApprovals({ status: 'pending', entityId: brokenSkill.skill.id });
      // La solicitud pendiente puede corresponder al scope project; decidir bloquea por skill_test.
      expect(brokenApprovals.count).toBeGreaterThanOrEqual(1);
      try {
        approverGov.decideApproval({ id: brokenApprovals.approvals[0]!.id, decision: 'approve', reason: 'intento' });
        expect.unreachable('broken structure should fail gates');
      } catch (error) {
        expect(['gate_failed', 'privacy_blocked']).toContain((error as MemoriumError).code);
      }

      const skill = svcOwner.skillCreate({ ...baseSkill, project: 'gates-demo', scope: 'project' });
      const firstApproval = approverGov
        .listApprovals({ status: 'pending', entityId: skill.skill.id })
        .approvals.find((a) => a.action === 'approve_skill:project');
      expect(firstApproval).toBeDefined();
      const approvedProject = approverGov.decideApproval({
        id: firstApproval!.id,
        decision: 'approve',
        reason: 'estructura y privacidad ok',
      });
      expect(approvedProject.result.skill_status).toBe('approved');

      // team sin approve: se exige aprobación explícita.
      try {
        svcOwner.skillPromote(skill.skill.id, { targetScope: 'team', approve: false });
        expect.unreachable('should require approval');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('approval_required');
      }
  });

  it('promoción team pasa solo con 3 actores positivos, skill_test, privacidad limpia y aprobador; audit encadenado', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'promote', now: clock.now });
    cleanups.push(t.close);
    try {
      const owner = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'promote' }).token;
      const approver = governance.createToken({ actorKey: 'approver', role: 'approver', workspaceRef: 'promote' }).token;
      const t2 = governance.createToken({ actorKey: 'u2', role: 'member', workspaceRef: 'promote' }).token;
      const t3 = governance.createToken({ actorKey: 'u3', role: 'member', workspaceRef: 'promote' }).token;
      const authOf = (token: string) =>
        new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(token), dataDir: t.dir }).authContext!;
      const govOf = (token: string) => new GovernanceService({ repository: t.repo, auth: authOf(token), dataDir: t.dir });
      const svcOf = (token: string) => serviceFor(t, workspaceId, authOf(token).actor.id, { now: clock.now });
      const ownerGov = govOf(owner);
      const approverGov = govOf(approver);
      const ownerSvc = svcOf(owner);

      const created = ownerSvc.skillCreate({
        name: 'Verificar deploy seguro',
        trigger: 'El deploy falla porque falta la variable de entorno en el panel del proveedor',
        steps: ['Abre el panel del proveedor', 'Comprueba la variable en runtime'],
        checks: ['El endpoint /health responde 200'],
        why: 'El runner no lee archivos .env locales; las variables se resuelven en runtime.',
        tags: ['deploy'],
        project: 'promote-demo',
        scope: 'project',
      });
      const projectApproval = approverGov
        .listApprovals({ status: 'pending', entityId: created.skill.id })
        .approvals.find((a) => a.action === 'approve_skill:project');
      approverGov.decideApproval({ id: projectApproval!.id, decision: 'approve', reason: 'ok proyecto' });

      // Solicitud de promoción a team sin approve.
      let approvalId: string | null = null;
      try {
        ownerSvc.skillPromote(created.skill.id, { targetScope: 'team', approve: false });
        expect.unreachable('approval required');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('approval_required');
      }
      const teamApprovals = approverGov.listApprovals({
        status: 'pending',
        entityId: created.skill.id,
      });
      const teamReq = teamApprovals.approvals.find((a) => a.action === 'approve_skill:team');
      expect(teamReq).toBeDefined();
      approvalId = teamReq!.id;

      // Con 2 actores la evidencia aún no basta (incluye al owner como actor? solo outcomes cuentan).
      ownerSvc.skillReportOutcome(created.skill.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Los checks pasaron en el deploy',
        actorKey: 'u1',
      });
      svcOf(t2).skillReportOutcome(created.skill.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'verificado por u2',
      });
      try {
        approverGov.decideApproval({ id: approvalId!, decision: 'approve', reason: 'aún falta evidencia' });
        expect.unreachable('2 actors should not satisfy team evidence');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('gate_failed');
      }
      const blockedAudit = ownerGov.auditLog({ limit: 200 });
      expect(blockedAudit.entries.some((entry) => entry.action === 'approval.blocked')).toBe(true);
      expect(approverGov.listApprovals({ status: 'pending', entityId: created.skill.id }).approvals.some((a) => a.id === approvalId)).toBe(true);

      // Tercer actor positivo -> aprobación pasa.
      svcOf(t3).skillReportOutcome(created.skill.id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'verificado por u3',
      });
      const promoted = approverGov.decideApproval({ id: approvalId!, decision: 'approve', reason: '3 actores y checks ok' });
      expect(promoted.result.approved).toBe(true);
      expect(promoted.result.skill_status).toBe('approved');
      expect(promoted.result.target_scope).toBe('team');
      const finalAudit = approverGov.auditLog({ limit: 200, verify: true });
      expect(finalAudit.verification.ok).toBe(true);
      expect(finalAudit.entries.some((entry) => entry.action === 'approval.approve' && entry.entity_id === created.skill.id)).toBe(true);
      expect(finalAudit.entries.some((entry) => entry.action === 'approval.blocked')).toBe(true);

      // Aprobar/rechazar exige razón en rechazo y queda auditado.
      const draftObs = ownerSvc.save({
        title: 'Borrador equipo',
        content: 'Contenido para rechazo',
        project: 'promote-demo',
        scope: 'team',
      });
      const obsApproval = approverGov
        .listApprovals({ status: 'pending', entityId: draftObs.observation.id })
        .approvals[0]!;
      expect(() => approverGov.decideApproval({ id: obsApproval.id, decision: 'reject' })).toThrowError(/requires a reason/i);
      const rejected = approverGov.decideApproval({ id: obsApproval.id, decision: 'reject', reason: 'información incompleta' });
      expect(rejected.approval.status).toBe('rejected');
      expect(ownerGov.auditLog({ limit: 200 }).entries.some((entry) => entry.action === 'approval.reject')).toBe(true);

      // Privacidad: skill con secreto inyectado no puede promoverse (privacy_blocked).
      const bad = ownerSvc.skillCreate({
        name: 'Skill con secreto',
        trigger: 'Un trigger suficientemente largo para pasar la estructura sin problemas',
        steps: ['Paso uno'],
        checks: ['Check uno'],
        why: 'Una razón suficientemente larga para el test de estructura.',
        project: 'promote-demo',
        scope: 'project',
      });
      const rawSkill = t.repo.getSkill(workspaceId, bad.skill.id)!;
      const fakeAwsKey = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
      t.repo.updateSkill({
        ...rawSkill,
        trigger_text: `Usa la clave ${fakeAwsKey} para autenticar el deploy siempre`,
      });
      try {
        ownerSvc.skillPromote(bad.skill.id, { targetScope: 'project', approve: true });
        // puede fallar antes por gates de test? debe fallar por privacidad
        expect.unreachable('secret skill should be blocked');
      } catch (error) {
        expect((error as MemoriumError).code).toBe('privacy_blocked');
      }
    } finally {
      t.close();
    }
  });

  it('audit_log detecta manipulación y doctor verifica cadena', () => {
    const { t, governance } = newWorkspaceSetup({ slug: 'audit' });
    cleanups.push(t.close);
    try {
      governance.addMembership({ actorKey: 'xx', role: 'member' });
      governance.addMembership({ actorKey: 'yy', role: 'reader' });
      expect(verifyAuditLog(t.repo).ok).toBe(true);
      expect(governance.auditLog({ verify: true }).verification.ok).toBe(true);
      t.db.run(
        "UPDATE audit_log SET payload_json = '{\"tampered\":true}' WHERE seq = (SELECT MIN(seq) FROM audit_log)",
      );
      const verification = verifyAuditLog(t.repo);
      expect(verification.ok).toBe(false);
      expect(verification.reason).toBe('payload_hash_mismatch');
      expect(verification.broken_at_seq).toBe(1);
      expect(governance.auditLog({ verify: true }).verification.ok).toBe(false);
      // doctor sobre la misma base (cerrar conexión y reabrir) reporta cadena rota.
      t.db.close();
      const report = runDoctor(t.dir);
      expect(report.healthy).toBe(false);
      expect(report.checks.find((check) => check.id === 'audit_chain')?.ok).toBe(false);
    } finally {
      t.close();
    }
  });

  it('forget_subject purga observaciones, skills, prompts y evidencia; audit/ledger solo guardan hash', () => {
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'forget' });
    cleanups.push(t.close);
    try {
      const ownerTok = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'forget' }).token;
      const auth = new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(ownerTok), dataDir: t.dir }).authContext!;
      const gov = new GovernanceService({ repository: t.repo, auth, dataDir: t.dir });
      governance.updateWorkspaceSettings({ shared_transport_allow_prompts: true });
      const service = serviceFor(t, workspaceId, auth.actor.id);
      const subject = 'persona-zafiro-42';
      const obs = service.save({
        title: `Nota sobre ${subject}`,
        content: `Detalhes privados de ${subject} que deben desaparecer.`,
        project: 'demo',
        scope: 'project',
      });
      const skill = service.skillCreate({
        name: `Procedimiento ${subject}`,
        trigger: `Cuando aparece ${subject} en el sistema hay que actuar rápido`,
        steps: ['Paso uno'],
        checks: ['Check uno'],
        why: 'Explicación durable del procedimiento para el equipo.',
        project: 'demo',
        scope: 'project',
      });
      const prompt = service.savePrompt({ content: `prompt con ${subject}`, optIn: true, project: 'demo' });
      const dry = gov.forgetSubject({ subject, dryRun: true });
      expect(dry.counts.observations).toBe(1);
      expect(dry.counts.skills).toBe(1);
      expect(dry.counts.prompts).toBe(1);
      expect(gov.forgetSubject({ subject }).counts.observations).toBe(1);
      expect(() => service.getObservation(obs.observation.id)).toThrowError(MemoriumError);
      expect(t.repo.getSkill(workspaceId, skill.skill.id)).toBeNull();
      expect(t.repo.listPrompts(workspaceId).some((row) => row.id === prompt.prompt.id)).toBe(false);
      const audit = gov.auditLog({ limit: 100 });
      expect(audit.entries.some((entry) => entry.action === 'privacy.forget_subject')).toBe(true);
      expect(JSON.stringify(audit)).not.toContain(subject);
      expect(JSON.stringify(service.ledger({ limit: 200 }))).not.toContain(subject);
      const exported = service.exportData({ project: 'demo' });
      expect(JSON.stringify(exported)).not.toContain(subject);
    } finally {
      t.close();
    }
  });

  it('métricas de equipo suprimen días con <3 activos, anulan totales y nunca exponen contenido', () => {
    const clock = createClock('2026-12-10T09:00:00.000Z');
    const { t, governance, workspaceId } = newWorkspaceSetup({ slug: 'metrics', now: clock.now });
    cleanups.push(t.close);
    try {
      const owner = governance.createToken({ actorKey: 'owner', role: 'owner', workspaceRef: 'metrics' }).token;
      const metric = governance.createToken({ actorKey: 'metric', role: 'metrics', workspaceRef: 'metrics' }).token;
      const members = ['m1', 'm2', 'm3'].map((key) =>
        governance.createToken({ actorKey: key, role: 'member', workspaceRef: 'metrics' }).token,
      );
      const authOf = (token: string) =>
        new GovernanceService({ repository: t.repo, auth: governance.authenticateToken(token), dataDir: t.dir }).authContext!;
      const govOf = (token: string) => new GovernanceService({ repository: t.repo, auth: authOf(token), dataDir: t.dir, now: clock.now });
      const govOwner = govOf(owner);
      const govMetric = govOf(metric);

      // Día 1: 3 actores activos.
      for (const [index, token] of members.entries()) {
        const svc = serviceFor(t, workspaceId, authOf(token).actor.id, { now: clock.now });
        svc.save({
          title: `Conocimiento ${index} contenido-único-${index}`,
          content: `Texto reservado del equipo ${index} con palabra harpia.`,
          project: 'metrics-demo',
          scope: 'project',
        });
        svc.search({ query: 'inexistente-xyz', project: 'metrics-demo' });
      }
      const oneDay = govMetric.teamMetrics({ days: 1 });
      expect(oneDay.days).toHaveLength(1);
      expect(oneDay.days[0]?.suppressed).toBe(false);
      expect(oneDay.days[0]?.active_actors).toBe(3);
      expect(oneDay.totals_suppressed).toBe(false);
      expect(oneDay.totals.events).toBeGreaterThan(0);
      expect(JSON.stringify(oneDay)).not.toContain('harpia');
      expect(JSON.stringify(oneDay)).not.toContain('Conocimiento');
      expect(JSON.stringify(oneDay)).not.toContain('inexistente');

      // Día 2: solo 1 actor activo -> día suprimido y totales anulados.
      clock.advanceDays(1);
      const svcM1 = serviceFor(t, workspaceId, authOf(members[0]!).actor.id, { now: clock.now });
      svcM1.search({ query: 'otra-ausente', project: 'metrics-demo' });
      const twoDays = govMetric.teamMetrics({ days: 2 });
      expect(twoDays.days).toHaveLength(2);
      expect(twoDays.days[0]?.suppressed).toBe(false);
      expect(twoDays.days[1]?.suppressed).toBe(true);
      expect(twoDays.days[1]?.active_actors).toBeNull();
      expect(twoDays.days[1]?.events).toBeNull();
      expect(twoDays.suppressed_days).toBe(1);
      expect(twoDays.totals_suppressed).toBe(true);
      expect(twoDays.totals.events).toBeNull();
      expect(twoDays.totals.active_actors).toBeNull();
      expect(twoDays.weak_topics).toEqual([]);
      expect(twoDays.never_content).toBe(true);
      expect(JSON.stringify(twoDays)).not.toContain('harpia');

      // Rol member no puede leer métricas; owner sí; metrics sí.
      const memberGov = govOf(members[0]!);
      expect(() => memberGov.teamMetrics({ days: 1 })).toThrowError(/not allowed/i);
      expect(() => govOwner.teamMetrics({ days: 1 })).not.toThrow();
      expect(() => govMetric.teamMetrics({ days: 1 })).not.toThrow();
    } finally {
      t.close();
    }
  });

  it('backup cifrado AES-256-GCM + scrypt, manifest/checksum, restore validado y health real', async () => {
    const t = createTempDb();
    cleanups.push(t.close);
    const dataDir = t.dir;
    const workspace = t.service.workspaceId;
    t.service.save({ title: 'Dato persistente', content: 'Contenido que debe sobrevivir al restore.', project: 'backup-demo' });

    const passphrase = 'correct horse battery staple';
    const badDir = path.join(dataDir, 'backup');
    fs.mkdirSync(badDir, { recursive: true });
    const backup = await createBackup({ dataDir, passphrase, outPath: path.join(badDir, 'snap.mrmbk') });
    expect(fs.existsSync(backup.file)).toBe(true);
    expect(fs.existsSync(`${backup.file}.manifest.json`)).toBe(true);
    expect(backup.manifest.algorithm).toBe('aes-256-gcm');
    expect(backup.manifest.kdf).toBe('scrypt');
    expect(backup.manifest.sqlite_schema_version).toBe(7);
    expect(fs.readFileSync(backup.file).subarray(0, 6).toString('ascii')).not.toContain('SQLite');
    const rawBytes = fs.readFileSync(backup.file);
    expect(rawBytes.includes(Buffer.from('Dato persistente'))).toBe(false);
    expect(fs.readFileSync(`${backup.file}.manifest.json`, 'utf8')).not.toContain(passphrase);

    const healthBefore = checkMemoryHealth({ repository: t.repo, dataDir, workspaceId: workspace });
    expect(healthBefore.healthy).toBe(true);
    expect(healthBefore.checks.find((check) => check.id === 'ledger')?.ok).toBe(true);
    expect(healthBefore.checks.some((check) => check.id === 'audit_chain')).toBe(true);
    expect(healthBefore.version).toBe('1.0.1');
    // La sonda de persistencia se guarda en ledger y es visible.
    expect(healthBefore.probe_event_id).toBeTruthy();

    // Backup reciente -> health ok/degraded solo por otros checks no críticos.
    const afterBackup = checkMemoryHealth({ repository: t.repo, dataDir, workspaceId: workspace });
    expect(afterBackup.checks.find((check) => check.id === 'backup')?.ok).toBe(true);
    expect(afterBackup.status).toBe('ok');

    // Doctor verifica backup reciente y cadena.
    const doctor = runDoctor(dataDir);
    expect(doctor.checks.find((check) => check.id === 'backup')?.ok).toBe(true);
    expect(doctor.checks.find((check) => check.id === 'audit_chain')?.ok).toBe(true);

    // Backup antiguo -> health/doctor marcan backup no reciente.
    const old = evaluateBackupHealth({ dataDir, maxAgeHours: 1, now: new Date(Date.parse(backup.manifest.created_at) + 5 * 3_600_000) });
    expect(old.ok).toBe(false);
    expect(old.exists).toBe(true);

    // Restore con passphrase incorrecta falla sin tocar la base.
    t.db.close();
    expect(() =>
      restoreBackup({ dataDir, backupPath: backup.file, passphrase: 'passphrase incorrecta' }),
    ).toThrowError(/decryption failed|wrong passphrase/i);
    expect(fs.existsSync(t.dbPath)).toBe(true);

    // Manipular el archivo cifrado -> checksum del manifest falla.
    const tamperedPath = path.join(badDir, 'tampered.mrmbk');
    fs.copyFileSync(backup.file, tamperedPath);
    fs.copyFileSync(`${backup.file}.manifest.json`, `${tamperedPath}.manifest.json`);
    const tampered = fs.readFileSync(tamperedPath);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    fs.writeFileSync(tamperedPath, tampered);
    expect(() => restoreBackup({ dataDir, backupPath: tamperedPath, passphrase })).toThrowError(/checksum/i);

    // Restore válido: datos intactos, migraciones al día, base previa conservada.
    const restored = restoreBackup({ dataDir, backupPath: backup.file, passphrase });
    expect(restored.restored).toBe(true);
    expect(restored.schema_version).toBe(7);
    expect(restored.previous_database_saved).toBe(true);
    const reopenedDb = new SqliteDatabase(t.dbPath);
    const reopenedRepo = new SqliteRepository(reopenedDb);
    const reopenedService = new MemoryService({ repository: reopenedRepo, cwd: dataDir, dataDir });
    try {
      const found = reopenedService.search({ query: 'sobrevivir', project: 'backup-demo' });
      expect(found.results.some((item) => item.title === 'Dato persistente')).toBe(true);
    } finally {
      reopenedDb.close();
    }
    const statePath = path.join(dataDir, 'backup-state.json');
    expect(fs.existsSync(statePath)).toBe(true);
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as { last_restore: { restored_at: string } | null };
    expect(state.last_restore?.restored_at).toBeTruthy();

    // Persistencia fallida -> health no devuelve OK.
    const roDb = new SqliteDatabase(t.dbPath, { readOnly: true, applyMigrations: false });
    try {
      const roRepo = new SqliteRepository(roDb);
      const unhealthy = checkMemoryHealth({ repository: roRepo, dataDir });
      expect(unhealthy.healthy).toBe(false);
      expect(unhealthy.checks.find((check) => check.id === 'ledger')?.ok).toBe(false);
    } finally {
      roDb.close();
    }

    expect(() => assertLocalDataDir('//server/share/memorium')).toThrowError(/local filesystem/i);
    expect(() => assertLocalDataDir('\\\\server\\share\\memorium')).toThrowError(/local filesystem/i);
  });

  it('audit append-only conserva orden y payload_hash; appendAuditEntry encadena', () => {
    const { t, governance } = newWorkspaceSetup({ slug: 'chain' });
    cleanups.push(t.close);
    try {
      const first = appendAuditEntry(t.repo, {
        workspaceId: governance.workspaceId,
        actorId: null,
        action: 'test.one',
        payload: { a: 1 },
        ts: '2026-12-26T00:00:00.000Z',
      });
      const second = appendAuditEntry(t.repo, {
        workspaceId: governance.workspaceId,
        actorId: null,
        action: 'test.two',
        payload: { b: 2 },
        ts: '2026-12-26T00:00:01.000Z',
      });
      expect(second.prev_hash).toBe(first.hash);
      expect(second.hash).not.toBe(first.hash);
      const rows = t.repo.listAllAuditEntries();
      expect(rows.every((row, index) => index === 0 || row.prev_hash === rows[index - 1]?.hash)).toBe(true);
      expect(verifyAuditLog(t.repo).ok).toBe(true);
    } finally {
      t.close();
    }
  });
});

function authWorkspaceId(gov: GovernanceService): string {
  return gov.workspaceId;
}
