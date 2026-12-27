import fs from 'node:fs';
import path from 'node:path';
import { MemoriumError } from '@memorium/core';
import { isProfileName, type ProfileName } from './profiles.js';

export const SETUP_HOSTS = [
  'generic',
  'claude-code',
  'codex',
  'opencode',
  'cursor',
  'gemini',
  'windsurf',
] as const;
export type SetupHost = (typeof SETUP_HOSTS)[number];

export interface SetupHostDescriptor {
  host: SetupHost;
  files: string[];
  format: 'json' | 'toml';
  hooks: boolean;
  transport: 'stdio' | 'http';
  verified_versions: string[];
  notes: string;
}

/** Matriz de compatibilidad por host (mantener sincronizada con docs/protocol/hosts.md). */
export const SETUP_HOST_MATRIX: Record<SetupHost, SetupHostDescriptor> = {
  generic: {
    host: 'generic',
    files: ['.mcp.json'],
    format: 'json',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['.mcp.json mcpServers (clientes MCP genéricos)'],
    notes: 'Stdio con command/args; para HTTP/Bearer configura la URL /mcp con Authorization: Bearer (ver docs/protocol/hosts.md).',
  },
  'claude-code': {
    host: 'claude-code',
    files: ['.mcp.json', '.claude/settings.json'],
    format: 'json',
    hooks: true,
    transport: 'stdio',
    verified_versions: ['Claude Code settings.json hooks SessionStart/PreCompact/SessionEnd/UserPromptSubmit/PostToolUse/SubagentStop'],
    notes: 'MCP de proyecto + hooks nativos; no pisa hooks ajenos ni entradas MCP conflictivas.',
  },
  codex: {
    host: 'codex',
    files: ['.codex/config.toml'],
    format: 'toml',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['Codex config.toml [mcp_servers.memorium]'],
    notes: 'Bloque TOML idempotente; no reescribe el resto del archivo. Los hooks de Codex no se instalan sin formato estable.',
  },
  opencode: {
    host: 'opencode',
    files: ['opencode.json'],
    format: 'json',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['OpenCode opencode.json mcp.memorium type=local'],
    notes: 'Usa command como array [node, cli, mcp, --profile, ...].',
  },
  cursor: {
    host: 'cursor',
    files: ['.cursor/mcp.json'],
    format: 'json',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['Cursor .cursor/mcp.json mcpServers'],
    notes: 'Configuración MCP de proyecto; hooks no soportados de forma estable.',
  },
  gemini: {
    host: 'gemini',
    files: ['.gemini/settings.json'],
    format: 'json',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['Gemini CLI .gemini/settings.json mcpServers'],
    notes: 'Solo configuración MCP; no toca instrucciones ni hooks del host.',
  },
  windsurf: {
    host: 'windsurf',
    files: ['.windsurf/mcp_config.json'],
    format: 'json',
    hooks: false,
    transport: 'stdio',
    verified_versions: ['Windsurf .windsurf/mcp_config.json mcpServers'],
    notes: 'Configuración MCP local del proyecto; hooks no soportados.',
  },
};

export interface SetupOptions {
  host: string;
  targetDir: string;
  cliEntry: string;
  nodePath?: string | undefined;
  dataDir?: string | undefined;
  profile?: string | undefined;
  printOnly?: boolean | undefined;
}

export interface SetupFileResult {
  file: string;
  action: 'create' | 'update' | 'unchanged' | 'conflict';
  applied: boolean;
  detail: string;
  diff?: string[];
}

export interface SetupConflict {
  file: string;
  detail: string;
}

export interface SetupResult {
  host: SetupHost;
  profile: ProfileName;
  mode: 'apply' | 'print';
  files: SetupFileResult[];
  conflicts: SetupConflict[];
  changes: string[];
  diff: string[];
  matrix: SetupHostDescriptor;
  snippet?: string | undefined;
  format?: 'json' | 'toml' | undefined;
}

export interface McpServerConfig {
  command: string;
  args: string[];
}

function assertHost(host: string): SetupHost {
  if (!(SETUP_HOSTS as readonly string[]).includes(host)) {
    throw new MemoriumError(
      'invalid_argument',
      `Unknown setup host "${host}".`,
      `Use one of: ${SETUP_HOSTS.join(', ')}.`,
    );
  }
  return host as SetupHost;
}

function resolveSetupProfile(raw: string | undefined): ProfileName {
  const candidate = raw ?? 'agent';
  if (!isProfileName(candidate)) {
    throw new MemoriumError(
      'invalid_argument',
      `Invalid profile "${candidate}".`,
      'Use one of: core, agent, admin.',
    );
  }
  return candidate;
}

export function buildMcpServerConfig(options: {
  cliEntry: string;
  nodePath?: string | undefined;
  dataDir?: string | undefined;
  profile: ProfileName;
}): McpServerConfig {
  const args = [options.cliEntry, 'mcp', '--profile', options.profile];
  if (options.dataDir) args.push('--data-dir', options.dataDir);
  return {
    command: options.nodePath ?? process.execPath,
    args,
  };
}

function mcpServersSnippet(server: McpServerConfig): Record<string, unknown> {
  return { mcpServers: { memorium: server } };
}

function opencodeSnippet(server: McpServerConfig): Record<string, unknown> {
  return {
    mcp: {
      memorium: {
        type: 'local',
        command: [server.command, ...server.args],
        enabled: true,
      },
    },
  };
}

function codexSnippet(server: McpServerConfig): string {
  return `[mcp_servers.memorium]\ncommand = ${JSON.stringify(server.command)}\nargs = ${JSON.stringify(server.args)}\n`;
}

function quoteCommandArg(arg: string): string {
  if (arg.length > 0 && !/[\s"'&|<>^]/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function buildHookCommand(options: {
  nodePath: string;
  cliEntry: string;
  event: string;
  dataDir?: string | undefined;
}): string {
  const args = [options.nodePath, options.cliEntry, 'hook', 'claude-code', options.event];
  if (options.dataDir) args.push('--data-dir', options.dataDir);
  return args.map(quoteCommandArg).join(' ');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function simpleDiff(relative: string, before: string, after: string): string[] {
  const oldLines = before.length > 0 ? before.replace(/\r\n/g, '\n').split('\n') : [];
  const newLines = after.length > 0 ? after.replace(/\r\n/g, '\n').split('\n') : [];
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const removed = oldLines.slice(prefix, oldLines.length - suffix);
  const added = newLines.slice(prefix, newLines.length - suffix);
  if (removed.length === 0 && added.length === 0) return [];
  const lines = [`--- ${relative}`, `+++ ${relative}`, `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`];
  for (const line of removed) lines.push(`-${line}`);
  for (const line of added) lines.push(`+${line}`);
  if (lines.length > 80) {
    return [...lines.slice(0, 77), `... (${lines.length - 77} more diff lines)`];
  }
  return lines;
}

interface ReadJsonResult {
  exists: boolean;
  data: Record<string, unknown>;
  raw: string;
  error: string | null;
}

function readJsonFile(filePath: string, relative: string): ReadJsonResult {
  if (!fs.existsSync(filePath)) {
    return { exists: false, data: {}, raw: '', error: null };
  }
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return { exists: true, data: {}, raw: '', error: `${relative} could not be read.` };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return { exists: true, data: {}, raw, error: `${relative} is not a JSON object.` };
    }
    return { exists: true, data: parsed, raw, error: null };
  } catch {
    return { exists: true, data: {}, raw, error: `${relative} is not valid JSON.` };
  }
}

interface PlannedFile {
  relative: string;
  absolute: string;
  action: 'create' | 'update' | 'unchanged' | 'conflict';
  content?: string;
  before?: string;
  detail: string;
}

function planMcpJsonAt(
  targetDir: string,
  relative: string,
  server: McpServerConfig,
  shape: 'mcpServers' | 'opencode' = 'mcpServers',
): { planned: PlannedFile; conflict?: SetupConflict } {
  const absolute = path.join(targetDir, relative);
  const read = readJsonFile(absolute, relative);
  if (read.error) {
    return {
      planned: { relative, absolute, action: 'conflict', detail: read.error, before: read.raw },
      conflict: { file: relative, detail: read.error },
    };
  }
  const data = read.data;
  const nextServer = shape === 'opencode' ? opencodeSnippet(server) : mcpServersSnippet(server);
  if (shape === 'opencode') {
    const currentMcp = data.mcp;
    if (currentMcp !== undefined && !isPlainObject(currentMcp)) {
      const detail = `${relative} has a non-object "mcp" entry.`;
      return {
        planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
        conflict: { file: relative, detail },
      };
    }
    const mcp: Record<string, unknown> = currentMcp ? { ...currentMcp } : {};
    const existing = mcp.memorium;
    const desired = (nextServer as { mcp: { memorium: unknown } }).mcp.memorium;
    if (existing !== undefined) {
      if (canonical(existing) === canonical(desired)) {
        return {
          planned: { relative, absolute, action: 'unchanged', detail: 'mcp.memorium already matches.', before: read.raw },
        };
      }
      const detail = `${relative} already has a different mcp.memorium entry.`;
      return {
        planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
        conflict: { file: relative, detail },
      };
    }
    mcp.memorium = desired;
    const next = { ...data, mcp };
    return {
      planned: {
        relative,
        absolute,
        action: read.exists ? 'update' : 'create',
        content: `${JSON.stringify(next, null, 2)}\n`,
        before: read.raw,
        detail: read.exists
          ? 'adds mcp.memorium while preserving existing settings.'
          : 'creates OpenCode MCP config for Memorium.',
      },
    };
  }
  const currentServers = data.mcpServers;
  if (currentServers !== undefined && !isPlainObject(currentServers)) {
    const detail = `${relative} has a non-object "mcpServers" entry.`;
    return {
      planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
      conflict: { file: relative, detail },
    };
  }
  const servers: Record<string, unknown> = currentServers ? { ...currentServers } : {};
  const existing = servers.memorium;
  const desired = (nextServer as { mcpServers: { memorium: unknown } }).mcpServers.memorium;
  if (existing !== undefined) {
    if (canonical(existing) === canonical(desired)) {
      return {
        planned: {
          relative,
          absolute,
          action: 'unchanged',
          detail: 'mcpServers.memorium already matches.',
          before: read.raw,
        },
      };
    }
    const detail = `${relative} already has a different mcpServers.memorium entry.`;
    return {
      planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
      conflict: { file: relative, detail },
    };
  }
  servers.memorium = desired;
  const next = { ...data, mcpServers: servers };
  return {
    planned: {
      relative,
      absolute,
      action: read.exists ? 'update' : 'create',
      content: `${JSON.stringify(next, null, 2)}\n`,
      before: read.raw,
      detail: read.exists
        ? 'adds mcpServers.memorium while preserving existing servers.'
        : 'creates project MCP config for Memorium.',
    },
  };
}

function extractTomlSection(text: string, header: string): string | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const index = lines.findIndex((line) => line.trim() === header);
  if (index < 0) return null;
  const section: string[] = [lines[index] ?? header];
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const line = lines[cursor] ?? '';
    if (/^\s*\[/.test(line)) break;
    section.push(line);
  }
  return section.join('\n').trim();
}

function planCodexToml(targetDir: string, server: McpServerConfig): { planned: PlannedFile; conflict?: SetupConflict } {
  const relative = '.codex/config.toml';
  const absolute = path.join(targetDir, relative);
  const desired = codexSnippet(server).trim();
  let exists = false;
  let raw = '';
  if (fs.existsSync(absolute)) {
    try {
      const stat = fs.statSync(absolute);
      if (!stat.isFile()) {
        const detail = `${relative} is not a regular file.`;
        return { planned: { relative, absolute, action: 'conflict', detail }, conflict: { file: relative, detail } };
      }
      raw = fs.readFileSync(absolute, 'utf8');
      exists = true;
    } catch {
      const detail = `${relative} could not be read.`;
      return { planned: { relative, absolute, action: 'conflict', detail }, conflict: { file: relative, detail } };
    }
  }
  const existingSection = extractTomlSection(raw, '[mcp_servers.memorium]');
  if (existingSection !== null) {
    if (existingSection === desired) {
      return { planned: { relative, absolute, action: 'unchanged', detail: '[mcp_servers.memorium] already matches.', before: raw } };
    }
    const detail = `${relative} already has a different [mcp_servers.memorium] section.`;
    return { planned: { relative, absolute, action: 'conflict', detail, before: raw }, conflict: { file: relative, detail } };
  }
  const next = exists
    ? `${raw.replace(/\s*$/, '')}\n\n${desired}\n`
    : `${desired}\n`;
  return {
    planned: {
      relative,
      absolute,
      action: exists ? 'update' : 'create',
      content: next,
      before: raw,
      detail: exists
        ? 'appends [mcp_servers.memorium] preserving the rest of config.toml.'
        : 'creates Codex config.toml with [mcp_servers.memorium].',
    },
  };
}

const HOOK_EVENTS = [
  'SessionStart',
  'PreCompact',
  'SessionEnd',
  'UserPromptSubmit',
  'PostToolUse',
  'SubagentStop',
] as const;
const HOOK_CLI_EVENTS: Record<(typeof HOOK_EVENTS)[number], string> = {
  SessionStart: 'session-start',
  PreCompact: 'pre-compact',
  SessionEnd: 'session-end',
  UserPromptSubmit: 'user-prompt',
  PostToolUse: 'stuck-signal',
  SubagentStop: 'subagent-stop',
};

interface HookEntry {
  matcher?: string;
  hooks: Array<{ type: 'command'; command: string }>;
}

function isHookEntryList(value: unknown): value is HookEntry[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (entry) =>
      isPlainObject(entry) &&
      Array.isArray(entry.hooks) &&
      entry.hooks.every(
        (hook) =>
          isPlainObject(hook) &&
          typeof hook.type === 'string' &&
          typeof hook.command === 'string',
      ),
  );
}

function planClaudeHooks(
  targetDir: string,
  options: {
    nodePath: string;
    cliEntry: string;
    dataDir?: string | undefined;
  },
): { planned: PlannedFile; conflict?: SetupConflict } {
  const relative = '.claude/settings.json';
  const absolute = path.join(targetDir, '.claude', 'settings.json');
  const read = readJsonFile(absolute, relative);
  if (read.error) {
    return {
      planned: { relative, absolute, action: 'conflict', detail: read.error, before: read.raw },
      conflict: { file: relative, detail: read.error },
    };
  }
  const data = read.data;
  const currentHooks = data.hooks;
  if (currentHooks !== undefined && !isPlainObject(currentHooks)) {
    const detail = '.claude/settings.json has a non-object "hooks" entry.';
    return {
      planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
      conflict: { file: relative, detail },
    };
  }
  const hooks: Record<string, unknown> = currentHooks ? { ...currentHooks } : {};
  let changed = false;
  for (const event of HOOK_EVENTS) {
    const existingList = hooks[event];
    if (existingList !== undefined && !isHookEntryList(existingList)) {
      const detail = `.claude/settings.json has an unexpected hooks.${event} shape.`;
      return {
        planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
        conflict: { file: relative, detail },
      };
    }
    const list: HookEntry[] = existingList ? [...existingList] : [];
    const command = buildHookCommand({
      nodePath: options.nodePath,
      cliEntry: options.cliEntry,
      event: HOOK_CLI_EVENTS[event],
      dataDir: options.dataDir,
    });
    const already = list.some((entry) =>
      entry.hooks.some((hook) => hook.type === 'command' && hook.command === command),
    );
    if (already) continue;
    const conflicting = list.some((entry) =>
      entry.hooks.some(
        (hook) =>
          hook.type === 'command' &&
          hook.command.includes('memorium') &&
          hook.command.includes(`hook claude-code ${HOOK_CLI_EVENTS[event]}`),
      ),
    );
    if (conflicting) {
      const detail = `.claude/settings.json already has a different Memorium hook for ${event}.`;
      return {
        planned: { relative, absolute, action: 'conflict', detail, before: read.raw },
        conflict: { file: relative, detail },
      };
    }
    list.push({
      matcher: '',
      hooks: [{ type: 'command', command }],
    });
    hooks[event] = list;
    changed = true;
  }
  if (!changed) {
    return {
      planned: {
        relative,
        absolute,
        action: 'unchanged',
        detail: 'Memorium hooks are already installed for all events.',
        before: read.raw,
      },
    };
  }
  const next = { ...data, hooks };
  return {
    planned: {
      relative,
      absolute,
      action: read.exists ? 'update' : 'create',
      content: `${JSON.stringify(next, null, 2)}\n`,
      before: read.raw,
      detail: 'adds Memorium SessionStart/PreCompact/SessionEnd/UserPromptSubmit/PostToolUse/SubagentStop hooks while preserving existing settings.',
    },
  };
}

function writeIfNeeded(planned: PlannedFile): void {
  if (!planned.content) return;
  fs.mkdirSync(path.dirname(planned.absolute), { recursive: true });
  fs.writeFileSync(planned.absolute, planned.content, 'utf8');
}

function snippetForHost(host: SetupHost, server: McpServerConfig): { snippet: string; format: 'json' | 'toml' } {
  if (host === 'codex') return { snippet: codexSnippet(server), format: 'toml' };
  if (host === 'opencode') {
    return { snippet: `${JSON.stringify(opencodeSnippet(server), null, 2)}\n`, format: 'json' };
  }
  return { snippet: `${JSON.stringify(mcpServersSnippet(server), null, 2)}\n`, format: 'json' };
}

export function runSetup(options: SetupOptions): SetupResult {
  const host = assertHost(options.host);
  const profile = resolveSetupProfile(options.profile);
  const nodePath = options.nodePath ?? process.execPath;
  const server = buildMcpServerConfig({
    cliEntry: options.cliEntry,
    nodePath,
    profile,
    dataDir: options.dataDir,
  });
  const matrix = SETUP_HOST_MATRIX[host];
  const printOnly = options.printOnly === true;
  const planned: PlannedFile[] = [];
  const snippetInfo = snippetForHost(host, server);

  if (host === 'claude-code') {
    const plannedMcp = planMcpJsonAt(options.targetDir, '.mcp.json', server);
    const plannedHooks = planClaudeHooks(options.targetDir, {
      nodePath,
      cliEntry: options.cliEntry,
      dataDir: options.dataDir,
    });
    planned.push(plannedMcp.planned, plannedHooks.planned);
  } else if (host === 'codex') {
    planned.push(planCodexToml(options.targetDir, server).planned);
  } else if (host === 'opencode') {
    planned.push(planMcpJsonAt(options.targetDir, 'opencode.json', server, 'opencode').planned);
  } else {
    const relative = matrix.files[0] ?? '.mcp.json';
    planned.push(planMcpJsonAt(options.targetDir, relative, server).planned);
  }

  const conflicts: SetupConflict[] = planned
    .filter((file) => file.action === 'conflict')
    .map((file) => ({ file: file.relative, detail: file.detail }));
  if (conflicts.length === 0 && !printOnly) {
    for (const file of planned) writeIfNeeded(file);
  }

  const files: SetupFileResult[] = planned.map((file) => {
    const diff =
      file.action === 'create' || file.action === 'update'
        ? simpleDiff(file.relative, file.before ?? '', file.content ?? '')
        : [];
    return {
      file: file.relative,
      action: file.action,
      applied: file.action !== 'conflict' && file.action !== 'unchanged' && !printOnly,
      detail: file.detail,
      ...(diff.length > 0 ? { diff } : {}),
    };
  });
  const changes =
    conflicts.length > 0
      ? []
      : files
          .filter((file) => file.action !== 'unchanged' && file.action !== 'conflict')
          .map((file) => {
            const verb = printOnly ? 'plan' : file.action;
            return `${verb} ${file.file}: ${file.detail}`;
          });
  if (conflicts.length === 0 && files.every((file) => file.action === 'unchanged')) {
    changes.push('No changes needed; Memorium setup is already configured in this project.');
  }
  const diff = files.flatMap((file) => file.diff ?? []);
  return {
    host,
    profile,
    mode: printOnly ? 'print' : 'apply',
    files,
    conflicts,
    changes,
    diff,
    matrix,
    ...(host !== 'claude-code' || printOnly
      ? { snippet: snippetInfo.snippet, format: snippetInfo.format }
      : {}),
  };
}
