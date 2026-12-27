import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex, truncateUtf8 } from './redact.js';

export const OBSIDIAN_NAMESPACE = 'memorium';

export interface ObsidianNoteInput {
  id: string;
  kind: 'observation' | 'skill';
  title: string;
  body: string;
  project: string | null;
  projectSlug: string;
  scope: string;
  type: string;
  topicKey: string | null;
  sessionId: string | null;
  tags: readonly string[];
  author: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  slug?: string | undefined;
  freshness?: Record<string, unknown> | undefined;
  skill?: {
    trigger: string;
    steps: readonly string[];
    checks: readonly string[];
    why: string;
    needs_refresh: boolean;
    oldest_block: string;
  } | undefined;
}

export type ObsidianGraphConfigMode = 'preserve' | 'force' | 'skip';
export type ObsidianHumanEditMode = 'preserve' | 'force';

export interface ObsidianExportOptions {
  vaultPath: string;
  workspaceSlug: string;
  notes: readonly ObsidianNoteInput[];
  graphConfig?: ObsidianGraphConfigMode | undefined;
  onHumanEdit?: ObsidianHumanEditMode | undefined;
  now: string;
}

export interface ObsidianExportResult {
  namespace: string;
  graph_config: ObsidianGraphConfigMode;
  files_written: number;
  files_updated: number;
  files_unchanged: number;
  files_deleted: number;
  skipped_human_edited: string[];
  skipped_foreign: string[];
  state_path: string;
  state_entries: number;
  graph_config_path: string | null;
}

interface SyncStateEntry {
  id: string;
  kind: string;
  content_hash: string;
  exported_at: string;
}

interface SyncStateFile {
  version: 1;
  workspace: string;
  entries: Record<string, SyncStateEntry>;
}

export function slugifyPath(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'item';
}

export function anchorForHeading(heading: string): string {
  const slug = heading
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

export function parseFrontmatter(raw: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  if (!raw.startsWith('---')) return { frontmatter: {}, body: raw };
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!match) return { frontmatter: {}, body: raw };
  const lines = (match[1] ?? '').split(/\r?\n/);
  // Null-prototype record so keys such as "__proto__" stay inert data.
  const frontmatter = Object.create(null) as Record<string, unknown>;
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value) as string;
      } catch {
        value = value.slice(1, -1);
      }
    }
    if (value === 'true') frontmatter[key] = true;
    else if (value === 'false') frontmatter[key] = false;
    else if (/^-?\d+$/.test(value)) frontmatter[key] = Number(value);
    else if (value.startsWith('[') && value.endsWith(']')) {
      frontmatter[key] = value
        .slice(1, -1)
        .split(',')
        .map((item) => item.trim().replace(/^"|"$/g, ''))
        .filter(Boolean);
    } else frontmatter[key] = value;
  }
  return { frontmatter, body: raw.slice(match[0].length) };
}

export function extractHeadings(body: string): Array<{ level: number; text: string; anchor: string }> {
  const out: Array<{ level: number; text: string; anchor: string }> = [];
  for (const line of body.split(/\r?\n/)) {
    const match = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!match) continue;
    const text = (match[2] ?? '').trim();
    if (!text) continue;
    out.push({ level: match[1]?.length ?? 1, text, anchor: anchorForHeading(text) });
  }
  return out;
}

export function extractWikilinks(body: string): string[] {
  const links = new Set<string>();
  const regex = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    const target = (match[1] ?? '').trim();
    if (target) links.add(target);
  }
  return [...links];
}

function yamlValue(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function yamlArray(values: readonly string[]): string {
  return `[${values.map((value) => JSON.stringify(value)).join(', ')}]`;
}

export function buildFrontmatter(
  fields: Record<string, string | number | boolean | null | readonly string[] | undefined>,
): string {
  const lines: string[] = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) lines.push(`${key}: ${yamlArray(value)}`);
    else lines.push(`${key}: ${yamlValue(value as string | number | boolean | null)}`);
  }
  lines.push('---');
  return `${lines.join('\n')}\n`;
}

export function wikilink(relativePath: string, label: string): string {
  const withoutExt = relativePath.replace(/\.md$/i, '');
  return `[[${withoutExt}|${label}]]`;
}

function notePathFor(note: ObsidianNoteInput): string {
  if (note.kind === 'skill') {
    const project = note.projectSlug || 'global';
    return `skills/${project}/${slugifyPath(note.slug ?? note.title)}.md`;
  }
  const project = note.projectSlug || 'global';
  const name = note.topicKey ? slugifyPath(note.topicKey) : note.id;
  return `observations/${project}/${name}.md`;
}

function buildVaultFiles(notes: readonly ObsidianNoteInput[]): Map<string, { content: string; note: ObsidianNoteInput }> {
  const files = new Map<string, { content: string; note: ObsidianNoteInput }>();
  const projectHub = (projectSlug: string): string => `hubs/projects/${projectSlug}.md`;
  const topicHub = (projectSlug: string, topicSlug: string): string =>
    `hubs/topics/${projectSlug}/${topicSlug}.md`;
  const sessionHub = (sessionId: string): string => `hubs/sessions/${slugifyPath(sessionId)}.md`;

  const projectEntries = new Map<string, ObsidianNoteInput[]>();
  const topicEntries = new Map<string, ObsidianNoteInput[]>();
  const sessionEntries = new Map<string, ObsidianNoteInput[]>();
  const observationEntries: ObsidianNoteInput[] = [];
  const skillEntries: ObsidianNoteInput[] = [];

  for (const note of notes) {
    const relPath = notePathFor(note);
    if (files.has(relPath)) continue;
    const projectSlug = note.projectSlug || 'global';
    const links: string[] = [
      wikilink(projectHub(projectSlug), note.project ?? 'global'),
    ];
    if (note.sessionId) {
      links.push(wikilink(sessionHub(note.sessionId), `Sesión ${note.sessionId.slice(0, 12)}`));
    }
    if (note.topicKey) {
      const topicSlug = slugifyPath(note.topicKey);
      links.push(wikilink(topicHub(projectSlug, topicSlug), note.topicKey));
    }
    links.push(wikilink('hubs/collections/observations.md', 'Observaciones'));
    links.push(wikilink('hubs/collections/skills.md', 'Skills'));

    const sections: string[] = [`# ${note.title}`, '', note.body.trim(), ''];
    if (note.kind === 'skill' && note.skill) {
      sections.push('## Trigger', note.skill.trigger, '');
      sections.push('## Steps');
      note.skill.steps.forEach((step, index) => sections.push(`${index + 1}. ${step}`));
      sections.push('', '## Checks');
      for (const check of note.skill.checks) sections.push(`- ${check}`);
      sections.push('', '## Why', note.skill.why, '');
      sections.push(
        `> Frescura: ${note.skill.needs_refresh ? `necesita refresco (bloque más viejo: ${note.skill.oldest_block})` : 'fresca'}`,
        '',
      );
    }
    sections.push('## Relaciones');
    for (const link of links) sections.push(`- ${link}`);
    sections.push('');
    const body = sections.join('\n');
    const hash = sha256Hex(body);
    const frontmatter = buildFrontmatter({
      id: note.id,
      type: note.kind,
      observation_type: note.kind === 'observation' ? note.type : undefined,
      scope: note.scope,
      topic_key: note.topicKey,
      session: note.sessionId,
      tags: note.tags,
      author: note.author,
      created_at: note.createdAt,
      updated_at: note.updatedAt,
      version: note.version,
      memorium_managed: true,
      memorium_hash: hash,
    });
    files.set(relPath, { content: `${frontmatter}${body}`, note });

    projectEntries.set(projectSlug, [...(projectEntries.get(projectSlug) ?? []), note]);
    if (note.topicKey) {
      const key = `${projectSlug}|${slugifyPath(note.topicKey)}`;
      topicEntries.set(key, [...(topicEntries.get(key) ?? []), note]);
    }
    if (note.sessionId) {
      sessionEntries.set(note.sessionId, [...(sessionEntries.get(note.sessionId) ?? []), note]);
    }
    if (note.kind === 'observation') observationEntries.push(note);
    else skillEntries.push(note);
  }

  const hubFile = (
    relPath: string,
    title: string,
    items: readonly ObsidianNoteInput[],
    intro: string,
  ): void => {
    const body = [
      `# ${title}`,
      '',
      intro,
      '',
      ...[...items]
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((note) => `- ${wikilink(notePathFor(note), note.title)}`),
      '',
    ].join('\n');
    const hash = sha256Hex(body);
    const hubId = `hub_${sha256Hex(relPath).slice(0, 16)}`;
    const frontmatter = buildFrontmatter({
      id: hubId,
      type: 'hub',
      scope: 'project',
      memorium_managed: true,
      memorium_hash: hash,
    });
    const hubNote = placeholderNote();
    hubNote.id = hubId;
    hubNote.title = title;
    files.set(relPath, { content: `${frontmatter}${body}`, note: hubNote });
  };

  for (const [projectSlug, items] of projectEntries) {
    hubFile(projectHub(projectSlug), `Proyecto ${projectSlug}`, items, 'Hub de proyecto exportado por Memorium.');
  }
  for (const [key, items] of topicEntries) {
    const [projectSlug = 'global', topicSlug = 'topic'] = key.split('|');
    hubFile(
      topicHub(projectSlug, topicSlug),
      `Tema ${topicSlug}`,
      items,
      'Hub de tema exportado por Memorium.',
    );
  }
  for (const [sessionId, items] of sessionEntries) {
    hubFile(
      sessionHub(sessionId),
      `Sesión ${sessionId}`,
      items,
      `Hub de sesión ${sessionId} exportado por Memorium.`,
    );
  }
  hubFile('hubs/collections/observations.md', 'Observaciones', observationEntries, 'Colección de observaciones exportadas.');
  hubFile('hubs/collections/skills.md', 'Skills', skillEntries, 'Colección de skills exportadas (con trigger, pasos, checks, why y frescura).');
  return files;
}

function placeholderNote(): ObsidianNoteInput {
  return {
    id: 'hub',
    kind: 'observation',
    title: 'hub',
    body: '',
    project: null,
    projectSlug: 'global',
    scope: 'project',
    type: 'discovery',
    topicKey: null,
    sessionId: null,
    tags: [],
    author: 'memorium',
    createdAt: '',
    updatedAt: '',
    version: 1,
  };
}

export function assertInsideRoot(rootReal: string, relativePosix: string): string {
  if (!relativePosix || relativePosix.includes('\0') || path.isAbsolute(relativePosix) || /^[A-Za-z]:/.test(relativePosix)) {
    throw new Error('Invalid relative path.');
  }
  const segments = relativePosix.replace(/\\/g, '/').split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new Error('Path traversal is not allowed.');
    }
  }
  const resolved = path.resolve(rootReal, ...segments);
  const prefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
  if (!resolved.startsWith(prefix)) throw new Error('Path escapes the managed namespace.');
  let cursor = rootReal;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) throw new Error('Symlinks are not allowed in the managed namespace.');
    } catch (error) {
      if (error instanceof Error && (error.message.includes('Symlink') || error.message.includes('Symlinks'))) throw error;
      // Missing component is fine.
    }
  }
  return resolved;
}

function atomicWrite(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(temp, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, filePath);
}

function pruneEmptyDirs(dir: string, stopAt: string): void {
  let cursor = dir;
  while (cursor.startsWith(stopAt) && cursor !== stopAt) {
    try {
      if (fs.readdirSync(cursor).length === 0) fs.rmdirSync(cursor);
      else break;
    } catch {
      break;
    }
    cursor = path.dirname(cursor);
  }
}

function resolveVaultNamespace(vaultPath: string): {
  vaultReal: string;
  rootReal: string;
  namespacePath: string;
} {
  if (!vaultPath || vaultPath.includes('\0')) throw new Error('Invalid vault path.');
  const resolved = path.resolve(vaultPath);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('Vault directory does not exist.');
  }
  if (!stat.isDirectory()) throw new Error('Vault path is not a directory.');
  const vaultReal = fs.realpathSync(resolved);
  const namespacePath = path.join(vaultReal, OBSIDIAN_NAMESPACE);
  const rootReal = namespacePath;
  try {
    const nsStat = fs.lstatSync(namespacePath);
    if (nsStat.isSymbolicLink()) {
      // A symlinked namespace could alias .obsidian/ or another vault folder; reject it outright.
      throw new Error('Managed namespace must not be a symlink.');
    }
    if (!nsStat.isDirectory()) {
      throw new Error('Managed namespace path is not a directory.');
    }
  } catch (error) {
    if (error instanceof Error && (error.message.includes('symlink') || error.message.includes('not a directory'))) {
      throw error;
    }
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (!fs.existsSync(rootReal)) fs.mkdirSync(rootReal, { recursive: true, mode: 0o700 });
  const realRoot = fs.realpathSync(rootReal);
  const prefix = vaultReal.endsWith(path.sep) ? vaultReal : `${vaultReal}${path.sep}`;
  if (!realRoot.startsWith(prefix)) throw new Error('Namespace escapes the vault.');
  return { vaultReal, rootReal: realRoot, namespacePath };
}

function readSyncState(statePath: string, workspaceSlug: string): SyncStateFile {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      const entries = record.entries && typeof record.entries === 'object' && !Array.isArray(record.entries)
        ? (record.entries as Record<string, SyncStateEntry>)
        : {};
      return {
        version: 1,
        workspace: typeof record.workspace === 'string' ? record.workspace : workspaceSlug,
        entries,
      };
    }
  } catch {
    // Missing or unreadable state starts clean.
  }
  return { version: 1, workspace: workspaceSlug, entries: {} };
}

export function exportObsidianVault(options: ObsidianExportOptions): ObsidianExportResult {
  const { rootReal } = resolveVaultNamespace(options.vaultPath);
  const graphMode = options.graphConfig ?? 'preserve';
  const humanMode = options.onHumanEdit ?? 'preserve';
  const statePath = path.join(rootReal, '.sync-state.json');
  const previousState = readSyncState(statePath, options.workspaceSlug);
  const generated = buildVaultFiles(options.notes);
  const nextState: SyncStateFile = {
    version: 1,
    workspace: options.workspaceSlug,
    entries: {},
  };

  const result: ObsidianExportResult = {
    namespace: rootReal,
    graph_config: graphMode,
    files_written: 0,
    files_updated: 0,
    files_unchanged: 0,
    files_deleted: 0,
    skipped_human_edited: [],
    skipped_foreign: [],
    state_path: statePath,
    state_entries: 0,
    graph_config_path: null,
  };

  for (const [relPath, generatedFile] of [...generated.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    let absolute: string;
    try {
      absolute = assertInsideRoot(rootReal, relPath);
    } catch {
      result.skipped_foreign.push(relPath);
      continue;
    }
    const content = generatedFile.content;
    let existing: string | null = null;
    try {
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        result.skipped_foreign.push(relPath);
        continue;
      }
      if (!stat.isFile()) {
        result.skipped_foreign.push(relPath);
        continue;
      }
      existing = fs.readFileSync(absolute, 'utf8');
    } catch {
      existing = null;
    }
    if (existing === null) {
      atomicWrite(absolute, content);
      result.files_written += 1;
    } else if (existing === content) {
      result.files_unchanged += 1;
    } else {
      const parsed = parseFrontmatter(existing);
      const managed = parsed.frontmatter.memorium_managed === true;
      const declaredHash =
        typeof parsed.frontmatter.memorium_hash === 'string' ? parsed.frontmatter.memorium_hash : null;
      const actualBodyHash = sha256Hex(parsed.body);
      const humanEdited = managed && declaredHash !== null && declaredHash !== actualBodyHash;
      if (!managed) {
        result.skipped_foreign.push(relPath);
        continue;
      }
      if (humanEdited && humanMode === 'preserve') {
        result.skipped_human_edited.push(relPath);
        const prev = previousState.entries[relPath];
        nextState.entries[relPath] = prev ?? {
          id: generatedFile.note.id,
          kind: generatedFile.note.kind,
          content_hash: sha256Hex(existing),
          exported_at: options.now,
        };
        continue;
      }
      atomicWrite(absolute, content);
      result.files_updated += 1;
    }
    nextState.entries[relPath] = {
      id: generatedFile.note.id,
      kind: generatedFile.note.kind,
      content_hash: sha256Hex(content),
      exported_at: options.now,
    };
  }

  // Cleanup stale managed files from previous exports (renames/deletes), preserving human edits.
  for (const relPath of Object.keys(previousState.entries).sort()) {
    if (generated.has(relPath)) continue;
    let absolute: string;
    try {
      absolute = assertInsideRoot(rootReal, relPath);
    } catch {
      continue;
    }
    let existing: string | null = null;
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      existing = fs.readFileSync(absolute, 'utf8');
    } catch {
      continue;
    }
    const parsed = parseFrontmatter(existing);
    const managed = parsed.frontmatter.memorium_managed === true;
    const declaredHash =
      typeof parsed.frontmatter.memorium_hash === 'string' ? parsed.frontmatter.memorium_hash : null;
    const humanEdited = managed && declaredHash !== null && declaredHash !== sha256Hex(parsed.body);
    if (!managed) continue;
    if (humanEdited && humanMode === 'preserve') {
      result.skipped_human_edited.push(relPath);
      nextState.entries[relPath] = previousState.entries[relPath] as SyncStateEntry;
      continue;
    }
    try {
      fs.unlinkSync(absolute);
      result.files_deleted += 1;
      pruneEmptyDirs(path.dirname(absolute), rootReal);
    } catch {
      // Leave file and state untouched if deletion fails.
      nextState.entries[relPath] = previousState.entries[relPath] as SyncStateEntry;
    }
  }

  result.state_entries = Object.keys(nextState.entries).length;
  atomicWrite(statePath, `${JSON.stringify(nextState, null, 2)}\n`);

  const graphPath = assertInsideRoot(rootReal, 'graph-config.json');
  if (graphMode === 'skip') {
    result.graph_config_path = null;
  } else if (graphMode === 'preserve' && fs.existsSync(graphPath)) {
    result.graph_config_path = graphPath;
  } else {
    const graph = {
      schema: 'memorium.graph-config.v1',
      namespace: OBSIDIAN_NAMESPACE,
      managed_by: 'memorium',
      updated_at: options.now,
      note: 'Configuración gestionada dentro de memorium/; Memorium nunca modifica .obsidian/ ni archivos fuera de su namespace.',
    };
    atomicWrite(graphPath, `${JSON.stringify(graph, null, 2)}\n`);
    result.graph_config_path = graphPath;
  }
  return result;
}

export interface ObsidianVaultScanInput {
  vaultPath: string;
  includeGlobs?: readonly string[] | undefined;
  excludeGlobs?: readonly string[] | undefined;
  maxFileBytes?: number | undefined;
  maxFiles?: number | undefined;
  includePrivate?: boolean | undefined;
}

export interface ObsidianIndexedFile {
  path: string;
  content_hash: string;
  mtime_ms: number;
  size_bytes: number;
  frontmatter: Record<string, unknown>;
  headings: Array<{ level: number; text: string; anchor: string }>;
  wikilinks: string[];
  content: string;
  citations: string[];
}

export interface ObsidianIndexScanResult {
  files: ObsidianIndexedFile[];
  excluded: string[];
  skipped: Array<{ path: string; reason: string }>;
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  let out = '^';
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index] ?? '';
    if (char === '*') {
      if (normalized[index + 1] === '*') {
        if (normalized[index + 2] === '/') {
          out += '(?:.*/)?';
          index += 2;
        } else {
          out += '.*';
          index += 1;
        }
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if ('\\^$+?.()|{}[]'.includes(char)) out += `\\${char}`;
    else out += char;
  }
  out += '$';
  return new RegExp(out);
}

export function matchesGlob(relativePath: string, globs: readonly string[]): boolean {
  const normalized = relativePath.replace(/\\/g, '/');
  return globs.some((glob) => globToRegExp(glob).test(normalized));
}

function walkVault(vaultReal: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(dir, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(absolute);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        visit(absolute);
      } else if (stat.isFile()) {
        const rel = path.relative(vaultReal, absolute).split(path.sep).join('/');
        out.push(rel);
      }
    }
  };
  visit(vaultReal);
  return out;
}

function isPrivateFrontmatter(frontmatter: Record<string, unknown>): boolean {
  return (
    frontmatter.private === true ||
    frontmatter.scope === 'private' ||
    frontmatter.visibility === 'private'
  );
}

export function scanVaultIndex(input: ObsidianVaultScanInput): ObsidianIndexScanResult {
  const resolved = path.resolve(input.vaultPath);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('Vault directory does not exist.');
  }
  if (!stat.isDirectory()) throw new Error('Vault path is not a directory.');
  const vaultReal = fs.realpathSync(resolved);
  const includes =
    input.includeGlobs && input.includeGlobs.length > 0 ? input.includeGlobs : ['**/*.md'];
  const excludes =
    input.excludeGlobs && input.excludeGlobs.length > 0
      ? input.excludeGlobs
      : ['.obsidian/**', '.trash/**', `${OBSIDIAN_NAMESPACE}/**`];
  const maxFileBytes = input.maxFileBytes ?? 256 * 1024;
  const maxFiles = input.maxFiles ?? 10_000;
  const files: ObsidianIndexedFile[] = [];
  const excluded: string[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];

  for (const rel of walkVault(vaultReal)) {
    if (!matchesGlob(rel, includes)) continue;
    if (matchesGlob(rel, excludes)) {
      excluded.push(rel);
      continue;
    }
    const absolute = path.join(vaultReal, ...rel.split('/'));
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(absolute);
    } catch {
      skipped.push({ path: rel, reason: 'unreadable' });
      continue;
    }
    if (lstat.isSymbolicLink()) {
      skipped.push({ path: rel, reason: 'symlink' });
      continue;
    }
    let realFile: string;
    try {
      realFile = fs.realpathSync(absolute);
    } catch {
      skipped.push({ path: rel, reason: 'unreadable' });
      continue;
    }
    const prefix = vaultReal.endsWith(path.sep) ? vaultReal : `${vaultReal}${path.sep}`;
    if (!realFile.startsWith(prefix)) {
      skipped.push({ path: rel, reason: 'symlink_escape' });
      continue;
    }
    if (lstat.size > maxFileBytes) {
      skipped.push({ path: rel, reason: 'too_large' });
      continue;
    }
    if (files.length >= maxFiles) {
      skipped.push({ path: rel, reason: 'max_files' });
      continue;
    }
    let raw: string;
    try {
      raw = fs.readFileSync(absolute, 'utf8');
    } catch {
      skipped.push({ path: rel, reason: 'unreadable' });
      continue;
    }
    const parsed = parseFrontmatter(raw);
    if (!input.includePrivate && isPrivateFrontmatter(parsed.frontmatter)) {
      excluded.push(rel);
      continue;
    }
    const headings = extractHeadings(parsed.body);
    const wikilinks = extractWikilinks(parsed.body);
    const indexableText = raw.length > 200_000 ? truncateUtf8(parsed.body, 200_000).value : parsed.body;
    const citations = headings.length > 0
      ? headings.slice(0, 20).map((heading) => `vault://${rel}#${heading.anchor}`)
      : [`vault://${rel}#note`];
    files.push({
      path: rel,
      content_hash: sha256Hex(raw),
      mtime_ms: Math.round(lstat.mtimeMs),
      size_bytes: lstat.size,
      frontmatter: parsed.frontmatter,
      headings,
      wikilinks,
      content: indexableText,
      citations,
    });
  }
  return { files, excluded, skipped };
}

export interface ManagedNoteInfo {
  relPath: string;
  frontmatter: Record<string, unknown>;
  body: string;
  declaredHash: string | null;
  actualHash: string;
  hashMatches: boolean;
  managed: boolean;
}

export function resolveManagedNote(
  vaultPath: string,
  notePath: string,
): ManagedNoteInfo {
  const { rootReal, vaultReal } = resolveVaultNamespace(vaultPath);
  const rawNote = notePath.replace(/\\/g, '/');
  let relPath: string;
  if (path.isAbsolute(notePath)) {
    const resolved = path.resolve(notePath);
    const namespacePrefix = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
    if (!resolved.startsWith(namespacePrefix)) {
      throw new Error('Note is outside the managed namespace.');
    }
    relPath = path.relative(rootReal, resolved).split(path.sep).join('/');
  } else if (rawNote.startsWith(`${OBSIDIAN_NAMESPACE}/`)) {
    relPath = rawNote.slice(OBSIDIAN_NAMESPACE.length + 1);
  } else {
    relPath = rawNote;
  }
  const absolute = assertInsideRoot(rootReal, relPath);
  const prefix = vaultReal.endsWith(path.sep) ? vaultReal : `${vaultReal}${path.sep}`;
  let realFile: string;
  try {
    realFile = fs.realpathSync(absolute);
  } catch {
    throw new Error('Managed note does not exist.');
  }
  if (!realFile.startsWith(prefix)) throw new Error('Managed note escapes the vault.');
  const raw = fs.readFileSync(absolute, 'utf8');
  const parsed = parseFrontmatter(raw);
  const declaredHash =
    typeof parsed.frontmatter.memorium_hash === 'string' ? parsed.frontmatter.memorium_hash : null;
  const actualHash = sha256Hex(parsed.body);
  return {
    relPath,
    frontmatter: parsed.frontmatter,
    body: parsed.body,
    declaredHash,
    actualHash,
    hashMatches: declaredHash !== null && declaredHash === actualHash,
    managed: parsed.frontmatter.memorium_managed === true,
  };
}

export function vaultCitation(pathRel: string, anchor?: string | undefined): string {
  return `vault://${pathRel}#${anchor && anchor.length > 0 ? anchor : 'note'}`;
}
