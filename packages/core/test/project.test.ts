import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MemoryService,
  MemoriumError,
  normalizeProjectName,
  parseGitRemote,
  SqliteRepository,
  SqliteDatabase,
} from '@memorium/core';
import { createTempDir } from './helpers.js';

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function runGit(cwd: string, args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  });
}

function initRepo(dir: string, remoteUrl?: string): void {
  fs.mkdirSync(dir, { recursive: true });
  runGit(dir, ['init', '-q']);
  if (remoteUrl) runGit(dir, ['remote', 'add', 'origin', remoteUrl]);
}

describe('project normalization and remote parsing', () => {
  it('normalizes NFC, lowercase and whitespace without merging hyphen and underscore', () => {
    expect(normalizeProjectName('  Mi   Proyecto  ')).toBe('mi-proyecto');
    expect(normalizeProjectName('Cafe\u0301')).toBe('café');
    expect(normalizeProjectName('a_b')).not.toBe(normalizeProjectName('a-b'));
    expect(normalizeProjectName('---')).toBe('');
  });

  it('parses https/ssh/scp/local remotes without credentials in the alias', () => {
    const https = parseGitRemote('https://user:super-secret@github.com/Org/Repo.git');
    expect(https?.repoName).toBe('repo');
    expect(https?.alias).toBe('github.com/org/repo');
    expect(https?.alias).not.toContain('user');
    expect(https?.alias).not.toContain('super-secret');

    const scp = parseGitRemote('git@github.com:Org/Repo.git');
    expect(scp?.repoName).toBe('repo');
    expect(scp?.alias).toBe('github.com/org/repo');

    const ssh = parseGitRemote('ssh://git@gitlab.example.com/team/repo.git');
    expect(ssh?.repoName).toBe('repo');
    expect(ssh?.alias).toBe('gitlab.example.com/team/repo');

    const local = parseGitRemote('C:\\repos\\LocalRepo.git');
    expect(local?.repoName).toBe('localrepo');
    expect(local?.alias.startsWith('file:')).toBe(true);
  });
});

describe('project detection', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  });

  function temp(): string {
    const { dir, cleanup } = createTempDir('memorium-project-');
    cleanups.push(cleanup);
    return dir;
  }

  function openService(dir: string, cwd: string, env?: Record<string, string | undefined>): {
    db: SqliteDatabase;
    repo: SqliteRepository;
    service: MemoryService;
  } {
    const dbPath = path.join(dir, 'memorium.db');
    const db = new SqliteDatabase(dbPath);
    cleanups.push(() => db.close());
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd, env });
    return { db, repo, service };
  }

  it('uses .memorium/config.json found from a subdirectory', () => {
    const root = temp();
    const sub = path.join(root, 'packages', 'core');
    fs.mkdirSync(sub, { recursive: true });
    fs.mkdirSync(path.join(root, '.memorium'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.memorium', 'config.json'),
      JSON.stringify({ project: 'Configured Project' }),
    );
    const { service } = openService(temp(), sub);
    const resolved = service.resolveProject({ cwd: sub });
    expect(resolved.source).toBe('config');
    expect(resolved.name).toBe('configured-project');
    const saved = service.save({
      title: 'Config project',
      content: 'Se guarda en el proyecto configurado.',
      cwd: sub,
    });
    expect(saved.observation.project).toBe('configured-project');
  });

  it('rejects invalid project config with a clear remediation', () => {
    const root = temp();
    fs.mkdirSync(path.join(root, '.memorium'), { recursive: true });
    fs.writeFileSync(path.join(root, '.memorium', 'config.json'), '{not json');
    const { service } = openService(temp(), root);
    expect(() => service.resolveProject({ cwd: root })).toThrowError(MemoriumError);
    try {
      service.resolveProject({ cwd: root });
    } catch (error) {
      expect((error as MemoriumError).code).toBe('invalid_argument');
      expect((error as MemoriumError).remediation).toContain('.memorium/config.json');
    }
  });

  it('lets explicit project and environment override the config', () => {
    const root = temp();
    fs.mkdirSync(path.join(root, '.memorium'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.memorium', 'config.json'),
      JSON.stringify({ project: 'configured' }),
    );
    const { service } = openService(temp(), root);
    expect(service.resolveProject({ cwd: root, project: 'Explicit' }).name).toBe('explicit');
    expect(service.resolveProject({ cwd: root, envProject: 'EnvProj' }).name).toBe('envproj');
  });

  it('resolves key aliases and rejects conflicting aliases', () => {
    const root = temp();
    const { service } = openService(temp(), root);
    service.save({
      project: 'alpha',
      title: 'Alpha',
      content: 'Proyecto alpha.',
    });
    service.save({
      project: 'beta',
      title: 'Beta',
      content: 'Proyecto beta.',
    });
    const added = service.addProjectAlias({ project: 'alpha', alias: 'AliasKey' });
    expect(added.added).toBe(true);
    expect(added.alias).toBe('aliaskey');
    expect(service.resolveProject({ project: 'aliaskey' }).name).toBe('alpha');
    expect(service.resolveProject({ cwd: root, envProject: 'aliaskey' }).name).toBe('alpha');

    expect(() => service.addProjectAlias({ project: 'beta', alias: 'aliaskey' })).toThrowError(
      /already points/,
    );
    expect(() => service.addProjectAlias({ project: 'alpha', alias: 'beta' })).toThrowError(
      /conflicts with an existing project name/,
    );
  });

  it('rejects ambiguity between remote-derived and directory-derived projects with a remedy', () => {
    const root = temp();
    const repoDir = path.join(root, 'bar');
    const dataDir = temp();
    const { service } = openService(dataDir, root);
    service.save({ project: 'foo', title: 'Foo', content: 'Proyecto foo.' });
    service.save({ project: 'bar', title: 'Bar', content: 'Proyecto bar.' });
    initRepo(repoDir, 'https://github.com/org/foo.git');

    try {
      service.resolveProject({ cwd: repoDir });
      expect.unreachable('expected project_ambiguous');
    } catch (error) {
      expect(error).toBeInstanceOf(MemoriumError);
      const memoriumError = error as MemoriumError;
      expect(memoriumError.code).toBe('project_ambiguous');
      expect(memoriumError.remediation).toContain('--project');
      expect(memoriumError.details.candidates).toEqual(['bar', 'foo']);
    }
    expect(service.resolveProject({ cwd: repoDir, project: 'foo' }).name).toBe('foo');
  });

  it.skipIf(!hasGit())(
    'registers git root/remote aliases, resolves another clone and linked worktrees to the same project',
    () => {
      const root = temp();
      const repoDir = path.join(root, 'main-repo');
      const dataDir = temp();
      const remote = 'https://user:super-secret@github.com/Org/Remote-Demo.git';
      initRepo(repoDir, remote);
      fs.writeFileSync(path.join(repoDir, 'README.md'), '# demo\n');
      runGit(repoDir, ['add', 'README.md']);
      runGit(repoDir, ['commit', '-q', '-m', 'init']);

      const { service, repo } = openService(dataDir, repoDir);
      const resolved = service.resolveProject({ cwd: repoDir });
      expect(resolved.name).toBe('remote-demo');
      expect(resolved.source).toBe('git_remote');

      const saved = service.save({
        title: 'Memoria desde repo git',
        content: 'Detección por remoto y directorio.',
      });
      expect(saved.observation.project).toBe('remote-demo');

      const project = service.listProjects().projects.find((p) => p.canonical_name === 'remote-demo');
      expect(project).toBeDefined();
      const aliases = project ? repo.listProjectAliases(project.id) : [];
      const kinds = aliases.map((alias) => alias.kind).sort();
      expect(kinds).toContain('cwd');
      expect(kinds).toContain('git_remote');
      for (const alias of aliases) {
        expect(alias.alias).not.toContain('super-secret');
        expect(alias.alias).not.toContain('user:');
      }

      const cloneDir = path.join(root, 'another-clone');
      initRepo(cloneDir, remote);
      expect(service.resolveProject({ cwd: cloneDir }).name).toBe('remote-demo');

      const worktreeDir = path.join(root, 'wt-feature');
      runGit(repoDir, ['worktree', 'add', '-q', '-b', 'feature', worktreeDir]);
      const worktreeResolved = service.resolveProject({ cwd: worktreeDir });
      expect(worktreeResolved.name).toBe('remote-demo');
      expect(worktreeResolved.git?.isWorktree).toBe(true);
      const savedInWorktree = service.save({
        cwd: worktreeDir,
        title: 'Memoria desde worktree',
        content: 'El worktree comparte proyecto con el repo principal.',
      });
      expect(savedInWorktree.observation.project).toBe('remote-demo');
      const worktreeAliases = project ? repo.listProjectAliases(project.id) : [];
      const cwdAliases = worktreeAliases.filter((alias) => alias.kind === 'cwd');
      expect(cwdAliases.length).toBeGreaterThanOrEqual(2);
    },
  );

  it('requires a project when no name can be derived', () => {
    const { service } = openService(temp(), os.tmpdir());
    const rootPath = path.parse(os.tmpdir()).root;
    expect(() => service.resolveProject({ cwd: rootPath })).toThrowError(MemoriumError);
    try {
      service.resolveProject({ cwd: rootPath });
    } catch (error) {
      const memoriumError = error as MemoriumError;
      expect(memoriumError.code).toBe('project_required');
      expect(memoriumError.remediation).toContain('--project');
    }
  });
});
