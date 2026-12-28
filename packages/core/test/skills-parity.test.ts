import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MemoriumError,
  MemoryService,
  parseSkillMarkdown,
  serializeSkillMarkdown,
} from '@memorium/core';
import { createClock, createTempDb } from './helpers.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));

function actorService(clock: ReturnType<typeof createClock>, t: ReturnType<typeof createTempDb>, actorKey: string): MemoryService {
  return new MemoryService({
    repository: t.repo,
    cwd: t.dir,
    now: clock.now,
    actorKey,
    actorName: actorKey,
  });
}

function baseSkill(overrides: Record<string, unknown> = {}) {
  return {
    project: 'demo',
    scope: 'project' as const,
    name: 'Refrescar solo lo caducado',
    summary: 'Skill de prueba para frescura selectiva.',
    trigger: 'Cuando un dato técnico de la skill haya caducado',
    steps: ['Revisa la ruta actual en el repositorio', 'Ejecuta la comprobación local'],
    checks: ['La ruta existe en la rama principal', 'La comprobación pasa'],
    why: 'Los detalles técnicos cambian sin que el principio deje de ser cierto.',
    antiPatterns: ['Reescribir toda la skill cuando solo caduca un campo'],
    references: ['docs/guia.md'],
    tags: ['mantenimiento', 'skills'],
    language: 'es',
    ...overrides,
  };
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

describe('Inteligencia de skills: decaimiento selectivo, refresco y consenso', () => {
  it('caduca por campo, expone estado/motivo y refresca solo el bloque caducado sin tocar el resto', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const created = t.service.skillCreate(baseSkill());
      const id = created.skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      expect(t.service.skillGet(id).skill.freshness.expired_fields).toEqual([]);

      // 31 días: details (semivida 30d) caduca; steps (60d), checks/trigger (180d), why (365d) no.
      clock.advanceDays(31);
      const stale = t.service.skillGet(id).skill;
      expect(stale.needs_refresh).toBe(true);
      expect(stale.freshness.expired_fields).toEqual(['details']);
      const details = stale.freshness.blocks.find((block) => block.block === 'details');
      expect(details?.state).toBe('expired');
      expect(details?.needs_refresh).toBe(true);
      expect(details?.reason).toContain('threshold 0.50');
      const steps = stale.freshness.blocks.find((block) => block.block === 'steps');
      expect(steps?.state).not.toBe('expired');
      expect(stale.status).toBe('approved');
      const before = Object.fromEntries(stale.freshness.blocks.map((block) => [block.block, block.verified_at]));

      const refreshed = t.service.skillRefresh(id, {
        blocks: ['details'],
        references: ['docs/guia-actualizada.md'],
        reason: 'Ruta actualizada',
      });
      expect(refreshed.version_created).toBe(2);
      expect(refreshed.refreshed_blocks).toEqual(['details']);
      expect(refreshed.refreshed_fields).toEqual(['details']);
      expect(refreshed.status_reset_to_draft).toBe(true);
      expect(refreshed.skill.status).toBe('draft');
      expect(refreshed.skill.references).toEqual(['docs/guia-actualizada.md']);
      expect(refreshed.skill.needs_refresh).toBe(false);
      expect(refreshed.skill.freshness.expired_fields).toEqual([]);
      const after = Object.fromEntries(refreshed.skill.freshness.blocks.map((block) => [block.block, block.verified_at]));
      expect(after.details).toBe(clock.iso());
      expect(after.why).toBe(before.why);
      expect(after.trigger).toBe(before.trigger);
      expect(after.steps).toBe(before.steps);
      expect(after.checks).toBe(before.checks);
      expect(refreshed.skill.freshness.blocks.find((block) => block.block === 'details')?.freshness).toBe(1);
      expect(refreshed.skill.freshness.blocks.find((block) => block.block === 'why')?.freshness).toBeLessThan(1);

      // Una skill fresca sin bloques explícitos no inventa refresco.
      const fresh = t.service.skillRefresh(id, { trigger: 'Cuando el dato técnico caduque de verdad' });
      expect(fresh.refreshed_blocks).toEqual(['trigger']);
      const freshBefore = t.service.skillGet(id).skill.freshness.blocks.map((block) => [block.block, block.verified_at]);
      expectMemoriumError(() => t.service.skillRefresh(id, {}), 'invalid_argument');
      const freshAfter = t.service.skillGet(id).skill.freshness.blocks.map((block) => [block.block, block.verified_at]);
      expect(freshAfter).toEqual(freshBefore);

      // Estado stale: al refrescar sin bloques se reverifican todos y se limpia stale_at.
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      t.service.skillReportOutcome(id, { outcome: 'stale', source: 'agent_reported' });
      expect(t.service.skillGet(id).skill.freshness.stale_reported).toBe(true);
      const staleRefresh = t.service.skillRefresh(id, {});
      expect(staleRefresh.refreshed_blocks).toEqual(['why', 'trigger', 'steps', 'checks', 'details']);
      expect(staleRefresh.skill.freshness.stale_reported).toBe(false);
      expect(staleRefresh.skill.needs_refresh).toBe(false);
    } finally {
      t.close();
    }
  });

  it('pesa más el consenso de actores distintos y expone componentes aditivos en la ficha y el ledger', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const id = t.service.skillCreate(baseSkill()).skill.id;
      t.service.skillPromote(id, { targetScope: 'project', approve: true });
      const actorB = actorService(clock, t, 'agent-b');
      const actorC = actorService(clock, t, 'agent-c');

      const first = t.service.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Funcionó en local',
      });
      expect(first.skill.outcome_summary.positive_actors).toBe(1);
      expect(first.skill.outcome_summary.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);
      const oneActorStrength = first.skill.strength;

      // Mismo actor otro día: sube h pero no la diversidad/consenso de actores.
      clock.advanceDays(1);
      const repeated = t.service.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Otra vez en local',
      });
      expect(repeated.skill.outcome_summary.positive_actors).toBe(1);
      expect(repeated.skill.outcome_summary.positive_actor_days).toBe(2);
      expect(repeated.skill.outcome_summary.consensus).toBeCloseTo(1 + 0.5 * Math.log(2), 12);

      // Actores distintos: suben actores y consenso; strength mayor que con el mismo patrón de un actor.
      const withB = actorB.skillReportOutcome(id, {
        outcome: 'helped',
        source: 'user_confirmed',
        evidence: 'Funcionó para B',
      });
      expect(withB.skill.outcome_summary.positive_actors).toBe(2);
      const withC = actorC.skillReportOutcome(id, {
        outcome: 'passed',
        source: 'ci',
        evidence: 'Checks en verde',
      });
      expect(withC.skill.outcome_summary.positive_actors).toBe(3);
      expect(withC.skill.outcome_summary.consensus).toBeCloseTo(1 + 0.5 * Math.log(4), 12);
      expect(withC.skill.strength).toBeGreaterThan(oneActorStrength);

      const search = t.service.skillSearch({ project: 'demo', query: 'ruta técnica skill' });
      expect(search.results[0]?.outcome_summary.consensus).toBeCloseTo(1 + 0.5 * Math.log(4), 12);
      const loads = t.repo
        .listLedgerEvents(t.service.workspaceId, 200)
        .filter((event) => event.event_type === 'skill_load' && event.entity_id === id);
      expect(loads.length).toBeGreaterThan(0);
      const metadata = JSON.parse(loads[0]!.metadata_json) as {
        outcome_summary: Record<string, number>;
      };
      expect(metadata.outcome_summary.consensus).toBeCloseTo(1 + 0.5 * Math.log(4), 12);
      expect(metadata.outcome_summary.positive_sessions).toBe(0);
    } finally {
      t.close();
    }
  });
});

describe('Inteligencia de skills: árbol de salud y SKILL.md portable', () => {
  it('árbol por proyecto y ámbito con salud, candidatos explícitos y próxima acción (solo lectura)', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const approved = t.service.skillCreate(baseSkill({ slug: 'aprobada-sin-uso' }));
      t.service.skillPromote(approved.skill.id, { targetScope: 'project', approve: true });
      const draft = t.service.skillCreate(
        baseSkill({ name: 'Borrador viejo', slug: 'borrador-viejo', project: 'otro' }),
      );
      clock.advanceDays(31);
      const legacy = t.service.skillCreate(
        baseSkill({ name: 'Skill retirada', slug: 'skill-retirada', project: 'demo' }),
      );
      t.service.skillPromote(legacy.skill.id, { targetScope: 'project', approve: true });
      t.service.skillDeprecate(legacy.skill.id, { reason: 'obsoleta' });

      const tree = t.service.skillTree({ allProjects: true });
      expect(tree.totals.skills).toBe(3);
      expect(tree.totals.needs_refresh).toBe(2);
      expect(tree.totals.expired_fields).toBe(2);
      expect(tree.totals.review_candidates).toBeGreaterThanOrEqual(2);
      expect(tree.criteria.retirement.old_draft.days).toBe(30);
      expect(tree.criteria.retirement.persistent_needs_refresh.below).toBe(0.25);

      const demoGroup = tree.groups.find((group) => group.project === 'demo');
      expect(demoGroup).toBeDefined();
      const projectScope = demoGroup!.scopes.find((scope) => scope.scope === 'project');
      expect(projectScope?.skills).toHaveLength(2);
      const approvedItem = projectScope!.skills.find((item) => item.id === approved.skill.id)!;
      expect(approvedItem.expired_fields).toEqual(['details']);
      expect(approvedItem.recommended_action.action).toBe('refresh_field');
      expect(approvedItem.recommended_action.field).toBe('details');
      expect(approvedItem.usage.outcome_count).toBe(0);
      expect(approvedItem.freshness.blocks.find((block) => block.block === 'details')?.state).toBe(
        'expired',
      );

      const draftItem = tree.groups
        .flatMap((group) => group.scopes.flatMap((scope) => scope.skills))
        .find((item) => item.id === draft.skill.id)!;
      expect(draftItem.recommended_action.action).toBe('approve_draft');
      expect(draftItem.review_candidate.reasons.map((reason) => reason.code)).toContain('old_draft');

      const legacyItem = projectScope!.skills.find((item) => item.id === legacy.skill.id)!;
      expect(legacyItem.review_candidate.reasons.map((reason) => reason.code)).toContain(
        'deprecated_or_archived',
      );
      expect(legacyItem.recommended_action.action).toBe('review_retirement');

      // Solo lectura: el árbol no cambia estados ni archiva/borra nada.
      expect(t.service.skillGet(approved.skill.id).skill.status).toBe('approved');
      expect(t.service.skillGet(legacy.skill.id).skill.status).toBe('deprecated');
      expect(t.service.skillGet(draft.skill.id).skill.status).toBe('draft');

      // Filtro por proyecto/ámbito respeta permisos y scopes.
      const onlyDemo = t.service.skillTree({ project: 'demo', scopes: ['project'] });
      expect(onlyDemo.totals.skills).toBe(2);
      expect(onlyDemo.groups.every((group) => group.project === 'demo')).toBe(true);
    } finally {
      t.close();
    }
  });

  it('SKILL.md: parse/serialize round-trip sin pérdida y ejemplo público válido', () => {
    const data = {
      name: 'Procedimiento portable',
      description: 'Resumen con acentos y ñ.',
      slug: 'procedimiento-portable',
      tags: ['uno', 'dos'],
      language: 'es',
      trigger: 'Cuando hace falta exportar una skill portable',
      steps: ['Primer paso\ncon continuación', 'Segundo paso'],
      checks: ['Comprobación uno', 'Comprobación dos'],
      why: 'Porque el formato debe sobrevivir al viaje de ida y vuelta.',
      antiPatterns: ['No perder campos'],
      references: ['docs/skills.md'],
    };
    const markdown = serializeSkillMarkdown(data);
    expect(markdown.startsWith('---\nname: ')).toBe(true);
    expect(parseSkillMarkdown(markdown)).toEqual(data);

    const example = fs.readFileSync(path.join(root, 'examples', 'skills', 'SKILL.md'), 'utf8');
    const parsedExample = parseSkillMarkdown(example);
    const pack = JSON.parse(
      fs.readFileSync(path.join(root, 'examples', 'skills', 'pack.json'), 'utf8'),
    ) as { skills: Array<Record<string, unknown>> };
    const first = pack.skills[0]!;
    expect(parsedExample.name).toBe(first.name);
    expect(parsedExample.description).toBe(first.summary);
    expect(parsedExample.trigger).toBe(first.trigger);
    expect(parsedExample.steps).toEqual(first.steps);
    expect(parsedExample.checks).toEqual(first.checks);
    expect(parsedExample.why).toBe(first.why);
    expect(parsedExample.antiPatterns).toEqual(first.anti_patterns);
    expect(parsedExample.references).toEqual(first.references);
    expect(parsedExample.tags).toEqual(first.tags);
    expect(parsedExample.language).toBe(first.language);
    expect(() => parseSkillMarkdown('no frontmatter')).toThrow(/frontmatter/i);
  });

  it('import-md crea siempre borrador, conserva campos, resuelve duplicados y export-md redacta y respeta private', () => {
    const clock = createClock('2026-12-26T12:00:00.000Z');
    const t = createTempDb({ now: clock.now });
    try {
      const example = fs.readFileSync(path.join(root, 'examples', 'skills', 'SKILL.md'), 'utf8');
      const imported = t.service.skillImportMd(example, { project: 'demo' });
      expect(imported.outcome).toBe('created');
      expect(imported.skill.status).toBe('draft');
      expect(imported.skill.slug).toBe('reproduce-bug-before-fix');
      expect(imported.skill.tags).toEqual(['debugging', 'tests', 'calidad']);
      expect(imported.skill.language).toBe('es');
      expect(imported.skill.anti_patterns.length).toBeGreaterThanOrEqual(1);
      expect(imported.skill.references).toEqual(['CONTRIBUTING.md', 'docs/quickstart.md']);
      // Gate intacto: no aparece en búsqueda hasta aprobación explícita.
      expect(t.service.skillSearch({ project: 'demo', query: 'bug reproducción' }).results).toHaveLength(0);
      expectMemoriumError(
        () => t.service.skillPromote(imported.skill.id, { targetScope: 'project' }),
        'approval_required',
      );
      // Mismo contenido: idempotente (mismo id, sin duplicar).
      const again = t.service.skillImportMd(example, { project: 'demo' });
      expect(again.skill.id).toBe(imported.skill.id);
      // Distinto contenido con el mismo slug: conflicto explícito.
      const modified = example.replace('Un usuario reporta un fallo', 'Un usuario describe un fallo');
      expectMemoriumError(
        () => t.service.skillImportMd(modified, { project: 'demo' }),
        'revision_conflict',
      );
      const skipped = t.service.skillImportMd(modified, { project: 'demo', onConflict: 'skip' });
      expect(skipped.outcome).toBe('skipped');
      expect(skipped.skill.id).toBe(imported.skill.id);
      expect(skipped.conflict?.existing_id).toBe(imported.skill.id);

      // Export portable redacta secretos y bloquea private salvo opción explícita.
      const exported = t.service.skillExportMd(imported.skill.id);
      expect(exported.format).toBe('skill-md-v1');
      expect(exported.filename).toBe('reproduce-bug-before-fix.md');
      const roundtrip = parseSkillMarkdown(exported.content);
      expect(roundtrip.steps).toEqual(imported.skill.steps);
      expect(roundtrip.checks).toEqual(imported.skill.checks);
      expect(roundtrip.tags).toEqual(imported.skill.tags);
      expect(roundtrip.language).toBe('es');

      const fakeAwsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
      const secretRow = t.repo.getSkill(t.service.workspaceId, imported.skill.id)!;
      t.repo.updateSkill({
        ...secretRow,
        steps_json: JSON.stringify([`Usa ${fakeAwsKey} para entrar`]),
      });
      const redacted = t.service.skillExportMd(imported.skill.id);
      expect(redacted.redaction.secrets_redacted).toBeGreaterThanOrEqual(1);
      expect(redacted.content).not.toContain(fakeAwsKey);
      expect(redacted.content).toContain('[REDACTED:aws_access_key]');

      const privateSkill = t.service.skillCreate(
        baseSkill({ name: 'Privada', slug: 'privada', scope: 'private', steps: ['Paso con <private>dato</private>'] }),
      );
      expectMemoriumError(
        () => t.service.skillExportMd(privateSkill.skill.id),
        'scope_forbidden',
      );
      const exportedPrivate = t.service.skillExportMd(privateSkill.skill.id, {
        includePrivate: true,
      });
      expect(exportedPrivate.content).toContain('Privada');
      expect(exportedPrivate.content).not.toContain('dato</private>');
      const other = actorService(clock, t, 'otro-actor');
      expectMemoriumError(
        () => other.skillExportMd(privateSkill.skill.id, { includePrivate: true }),
        'not_found',
      );
    } finally {
      t.close();
    }
  });
});
