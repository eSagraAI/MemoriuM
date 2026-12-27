import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MemoryService,
  parseContextTemplate,
  parseSkillPack,
  redactText,
  SqliteDatabase,
  SqliteRepository,
} from '@memorium/core';

const root = fileURLToPath(new URL('..', import.meta.url));
const cliEntry = path.join(root, 'packages', 'cli', 'dist', 'index.js');

function readJson(relative: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8')) as unknown;
}

describe('Paquete curado de skills y plantillas de contexto', () => {
  it('pack v1 válido, curado y sin secretos: 6–10 skills con trigger/pasos/checks/why', () => {
    const pack = parseSkillPack(readJson('examples/skills/pack.json'));
    expect(pack.format).toBe('memorium.skills.pack');
    expect(pack.version).toBe(1);
    expect(pack.skills.length).toBeGreaterThanOrEqual(6);
    expect(pack.skills.length).toBeLessThanOrEqual(10);
    const slugs = new Set<string>();
    for (const skill of pack.skills) {
      expect(skill.name.length).toBeGreaterThan(4);
      expect(skill.trigger.length).toBeGreaterThan(10);
      expect(skill.steps.length).toBeGreaterThanOrEqual(2);
      expect(skill.checks.length).toBeGreaterThanOrEqual(1);
      expect(skill.why.length).toBeGreaterThan(10);
      expect((skill.anti_patterns ?? []).length).toBeGreaterThanOrEqual(1);
      expect(skill.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(slugs.has(skill.slug as string)).toBe(false);
      slugs.add(skill.slug as string);
      const scanText = [skill.name, skill.summary ?? '', skill.trigger, ...skill.steps, ...skill.checks, skill.why, ...(skill.anti_patterns ?? []), ...(skill.references ?? [])].join('\n');
      const scan = redactText(scanText);
      expect(scan.report.secrets_redacted).toBe(0);
      expect(scan.report.private_tags_removed).toBe(0);
    }
    // Malformed packs are rejected with a structured error.
    expect(() => parseSkillPack({ format: 'memorium.skills.pack', version: 1, skills: [] })).toThrow(/does not match/i);
    expect(() => parseSkillPack({ format: 'memorium.skills.pack', version: 1, skills: [pack.skills[0], pack.skills[0]] })).toThrow(/duplicate/i);
  });

  it('import idempotente como borradores, gates de promoción y visibilidad tras aprobar', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-pack-'));
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    try {
      const repo = new SqliteRepository(db);
      const service = new MemoryService({ repository: repo, cwd: dir });
      service.init();
      const pack = readJson('examples/skills/pack.json');
      const first = service.skillImportPack(pack, { project: 'demo' });
      expect(first.count).toBe(8);
      expect(first.skills.every((skill) => skill.status === 'draft')).toBe(true);
      const second = service.skillImportPack(pack, { project: 'demo' });
      expect(second.count).toBe(8);
      expect(second.skills.map((skill) => skill.id)).toEqual(first.skills.map((skill) => skill.id));
      for (const skill of first.skills) {
        const tested = service.skillTest(skill.id);
        expect(tested.passed, `${skill.slug} failed skill_test: ${JSON.stringify(tested.checks)}`).toBe(true);
        expect(tested.privacy.clean).toBe(true);
        // Drafts are not visible to other actors.
        const other = new MemoryService({ repository: repo, cwd: dir, actorKey: 'pack-reviewer', actorName: 'Reviewer' });
        expect(() => other.skillGet(skill.id)).toThrow();
      }
      const target = first.skills.find((skill) => skill.slug === 'triage-failing-test');
      expect(target).toBeDefined();
      const promoted = service.skillPromote(target!.id, { targetScope: 'project', approve: true, reason: 'Paquete revisado' });
      expect(promoted.skill.status).toBe('approved');
      const search = service.skillSearch({ project: 'demo', query: 'test que falla en local' });
      expect(search.count).toBeGreaterThanOrEqual(1);
      expect(search.results.some((item) => item.slug === 'triage-failing-test')).toBe(true);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('plantillas de contexto v1 válidas, importables, idempotentes y dentro de 4 KiB', () => {
    const files = ['service-api.json', 'library-cli.json', 'selfhost-deployment.json'];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-context-tpl-'));
    const db = new SqliteDatabase(path.join(dir, 'memorium.db'));
    try {
      const repo = new SqliteRepository(db);
      const service = new MemoryService({ repository: repo, cwd: dir });
      service.init();
      for (const file of files) {
        const raw = readJson(`examples/contexts/${file}`);
        const template = parseContextTemplate(raw);
        expect(template.format).toBe('memorium.context.template');
        expect(template.version).toBe(1);
        expect(template.goals?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(template.conventions?.length ?? 0).toBeGreaterThanOrEqual(1);
        expect(Buffer.byteLength(JSON.stringify(raw), 'utf8')).toBeLessThanOrEqual(4096);
        const project = `demo-${file.replace('.json', '')}`;
        const imported = service.projectContextImportTemplate(raw, { project });
        expect(imported.context.name).toBe(template.name);
        expect(imported.context.goals).toEqual(template.goals ?? []);
        const again = service.projectContextImportTemplate(raw, { project });
        expect(again.context.id).toBe(imported.context.id);
        expect(again.context.version).toBe(1);
      }
      const listed = service.projectContextList({ allProjects: true });
      expect(listed.count).toBe(files.length);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    // Malformed template rejected.
    expect(() => parseContextTemplate({ format: 'other', version: 1, name: 'x' })).toThrow(/does not match/i);
  });

  it('CLI real: skill import y project-context import por proceso hijo', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memorium-pack-cli-'));
    const dataDir = path.join(dir, 'data');
    try {
      const run = (args: string[]) =>
        spawnSync(process.execPath, [cliEntry, ...args, '--data-dir', dataDir, '--json'], {
          cwd: dir,
          encoding: 'utf8',
          env: { ...process.env, MEMORIUM_DATA_DIR: dataDir },
        });
      const init = run(['init']);
      expect(init.status, init.stderr).toBe(0);
      const imported = run(['skill', 'import', path.join(root, 'examples/skills/pack.json'), '--project', 'demo']);
      expect(imported.status, imported.stderr).toBe(0);
      const payload = JSON.parse(imported.stdout) as { ok: boolean; data: { count: number; skills: Array<{ status: string }> } };
      expect(payload.ok).toBe(true);
      expect(payload.data.count).toBe(8);
      expect(payload.data.skills.every((skill) => skill.status === 'draft')).toBe(true);
      const ctx = run(['project-context', 'import', path.join(root, 'examples/contexts/service-api.json'), '--project', 'demo']);
      expect(ctx.status, ctx.stderr).toBe(0);
      expect(JSON.parse(ctx.stdout).data.context.name).toBe('Service API');
      const bad = run(['skill', 'import', path.join(dir, 'missing.json'), '--project', 'demo']);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('not_found');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
