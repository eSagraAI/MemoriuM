import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MemoriumError } from './errors.js';
import { sha256Hex } from './redact.js';

export interface ProjectConfigData {
  project: string;
  path: string;
}

export interface GitSignals {
  root: string;
  remoteUrl: string | null;
  remoteName: string | null;
  isWorktree: boolean;
}

export interface ParsedRemote {
  alias: string;
  repoName: string | null;
}

export interface ProjectSignals {
  cwd: string;
  dirName: string;
  config: ProjectConfigData | null;
  git: GitSignals | null;
}

const ProjectConfigSchema = z
  .object({
    project: z.string().min(1),
  })
  .passthrough();

export function normalizeProjectName(raw: string): string {
  return raw
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isValidProjectName(name: string): boolean {
  return /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name) && name.length <= 100;
}

export function normalizeCwdAlias(cwd: string): string {
  const resolved = path.resolve(cwd);
  try {
    return fs.realpathSync.native(resolved).replace(/\\/g, '/').toLowerCase();
  } catch {
    return resolved.replace(/\\/g, '/').toLowerCase();
  }
}

export function aliasHash(alias: string): string {
  return sha256Hex(alias);
}

function repoNameFromSegment(segment: string): string | null {
  const clean = segment.replace(/\.git$/i, '').trim();
  if (!clean) return null;
  const normalized = normalizeProjectName(clean);
  if (!normalized || !isValidProjectName(normalized)) return null;
  return normalized;
}

/**
 * Parses HTTPS/SSH/scp-like/local Git remotes into a credential-free alias and
 * a normalized repository name. Credentials, tokens and userinfo are never
 * included in the returned alias.
 */
export function parseGitRemote(raw: string): ParsedRemote | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isWindowsDrive = /^[A-Za-z]:[\\/]/.test(trimmed);
  const isLocalPath =
    isWindowsDrive ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('~');

  if (!isLocalPath && /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    const protocol = url.protocol.toLowerCase();
    if (protocol === 'file:') {
      const localPath = decodeURIComponentSafe(url.pathname);
      return parseLocalRepoPath(localPath);
    }
    const host = url.host.toLowerCase();
    const rawPath = url.pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    if (!host || !rawPath) return null;
    const segments = rawPath.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    if (!last) return null;
    const repoName = repoNameFromSegment(last);
    return {
      alias: `${host}/${rawPath.toLowerCase()}`,
      repoName,
    };
  }

  if (!isLocalPath) {
    const scp = /^(?:[^@\s/:]+@)?([^:/\s]+):(.+)$/.exec(trimmed);
    if (scp) {
      const host = (scp[1] ?? '').toLowerCase();
      const remotePath = (scp[2] ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
      if (!host || !remotePath) return null;
      const segments = remotePath.split('/').filter(Boolean);
      const last = segments[segments.length - 1];
      if (!last) return null;
      return {
        alias: `${host}/${remotePath.toLowerCase()}`,
        repoName: repoNameFromSegment(last),
      };
    }
  }

  return parseLocalRepoPath(trimmed);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseLocalRepoPath(rawPath: string): ParsedRemote | null {
  const clean = rawPath.replace(/\\/g, '/').replace(/\/+$/g, '');
  const base = clean.split('/').pop() ?? '';
  const repoName = repoNameFromSegment(base);
  if (!repoName) return null;
  return {
    alias: `file:${clean.toLowerCase()}`,
    repoName,
  };
}

function runGit(cwd: string, args: string[]): string | null {
  try {
    const output = execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      timeout: 3_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const trimmed = output.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function runGitLines(cwd: string, args: string[]): string[] | null {
  const output = runGit(cwd, args);
  if (!output) return null;
  return output.split(/\r?\n/).map((line) => line.trim());
}

export function findProjectConfig(cwd: string, stopDir?: string | null): ProjectConfigData | null {
  let dir = path.resolve(cwd);
  const stop = stopDir ? path.resolve(stopDir) : null;
  while (true) {
    const file = path.join(dir, '.memorium', 'config.json');
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      let raw: unknown;
      try {
        raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
      } catch {
        throw new MemoriumError(
          'invalid_argument',
          'Project config is not valid JSON.',
          'Write .memorium/config.json as {"project":"<name>"} or remove the file.',
          { config: '.memorium/config.json' },
        );
      }
      const parsed = ProjectConfigSchema.safeParse(raw);
      if (!parsed.success || parsed.data.project.trim().length === 0) {
        throw new MemoriumError(
          'invalid_argument',
          'Project config does not contain a valid project name.',
          'Write .memorium/config.json as {"project":"<name>"}.',
          { config: '.memorium/config.json' },
        );
      }
      return { project: parsed.data.project, path: file };
    }
    if (stop && dir === stop) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function detectGitSignals(cwd: string): GitSignals | null {
  const lines = runGitLines(cwd, [
    'rev-parse',
    '--is-inside-work-tree',
    '--show-toplevel',
    '--git-dir',
    '--git-common-dir',
  ]);
  if (!lines || lines[0] !== 'true') return null;
  const rootRaw = lines[1];
  if (!rootRaw) return null;
  const root = path.resolve(rootRaw);

  const gitDirRaw = lines[2];
  const commonDirRaw = lines[3];
  let isWorktree = false;
  if (gitDirRaw && commonDirRaw) {
    const gitDir = path.resolve(cwd, gitDirRaw);
    const commonDir = path.resolve(cwd, commonDirRaw);
    try {
      isWorktree = fs.realpathSync.native(gitDir) !== fs.realpathSync.native(commonDir);
    } catch {
      isWorktree = gitDir !== commonDir;
    }
  }

  let remoteName: string | null = null;
  let remoteUrl: string | null = null;
  const origin = runGit(root, ['remote', 'get-url', 'origin']);
  if (origin) {
    remoteUrl = origin;
    remoteName = 'origin';
  } else {
    const remotesRaw = runGit(root, ['remote']);
    const remotes = remotesRaw
      ? remotesRaw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      : [];
    const only = remotes[0];
    if (remotes.length === 1 && only) {
      const url = runGit(root, ['remote', 'get-url', only]);
      if (url) {
        remoteUrl = url;
        remoteName = only;
      }
    }
  }

  return { root, remoteUrl, remoteName, isWorktree };
}

export function detectProjectSignals(input: { cwd: string }): ProjectSignals {
  let cwd = path.resolve(input.cwd);
  try {
    cwd = fs.realpathSync.native(cwd);
  } catch {
    // Keep resolved path when the directory does not exist yet.
  }
  const git = detectGitSignals(cwd);
  const config = findProjectConfig(cwd, git ? git.root : null);
  const dirName = path.basename(git ? git.root : cwd);
  return { cwd, dirName, config, git };
}
