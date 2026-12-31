import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  assertLocalDataDir,
  applyRepair,
  applySyncMutation,
  AutomationService,
  createBackup,
  databasePathForDataDir,
  DATABASE_FILENAME,
  decryptExportEnvelope,
  encryptExportPayload,
  enqueueLocalMutationsForServer,
  ensureNodeIdentity,
  ensurePrivateDir,
  ensurePrivateFile,
  gitExportSync,
  gitImportSync,
  GovernanceService,
  isEncryptedExportEnvelope,
  listImportBatches,
  listOfflineQueue,
  listSyncConflicts,
  MEMORIUM_VERSION,
  MemoriumError,
  MemoryService,
  migrateEngram,
  previewRepair,
  processOfflineQueue,
  resolveSettings,
  resolveSyncConflict,
  restoreBackup,
  rollbackImportBatch,
  runDeterministicAutomation,
  syncStatus,
  verifyGitSyncDirectory,
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  ORIGINS,
  resolveDataDir,
  runDoctor,
  SEARCH_MODES,
  SCOPES,
  SKILL_OUTCOME_SOURCES,
  SKILL_OUTCOMES,
  SKILL_STATUSES,
  SqliteDatabase,
  SqliteRepository,
  resetStuckState,
  stuckStateSummary,
  toMemoriumError,
  type AutomationCategory,
  type AutomationRunResult,
  type AutomationRunTrigger,
  type ContextInput,
  type DoctorReport,
  type ExportInput,
  type SyncMutation,
  type GetObservationOptions,
  type ObservationOrigin,
  type ObservationStatus,
  type ObservationType,
  type ReviewInput,
  type SaveObservationInput,
  type Scope,
  type SearchInput,
  type SearchMode,
  type TimelineInput,
  type UpdateObservationInput,
  type ValueReceiptResult,
} from '@memorium/core';
import { isLoopbackHost, startMemoriumServer } from '@memorium/api';
import {
  HOOK_EVENTS,
  isProfileName,
  PROFILE_NAMES,
  runHook,
  runMcpStdio,
  runSetup,
  SETUP_HOSTS,
} from '@memorium/mcp';
import { createProcessIO, type CliIO } from './io.js';
import { formatEvalHuman, runMemoriumEval } from './eval.js';
import {
  commandHelp,
  getCliLang,
  mainHelp,
  resolveCliLang,
  setCliLang,
  t,
  type HelpContext,
} from './i18n.js';

const CLI_ENTRY = fileURLToPath(new URL('./index.js', import.meta.url));

type CliOption = {
  type: 'string' | 'boolean';
  short?: string;
  multiple?: boolean;
};
type Values = Record<string, string | boolean | undefined>;
type OptionMap = Record<string, CliOption>;

const GLOBAL_OPTIONS: OptionMap = {
  'data-dir': { type: 'string' },
  lang: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

function helpContext(): HelpContext {
  return {
    version: MEMORIUM_VERSION,
    observationTypes: OBSERVATION_TYPES,
    profileNames: PROFILE_NAMES,
    hookEvents: HOOK_EVENTS,
    setupHosts: SETUP_HOSTS,
  };
}

function parseCliArgs(args: string[], options: OptionMap = {}): { values: Values; positionals: string[] } {
  try {
    const parsed = parseArgs({
      args,
      options: { ...GLOBAL_OPTIONS, ...options },
      allowPositionals: true,
      strict: true,
    });
    return {
      values: parsed.values as Values,
      positionals: parsed.positionals,
    };
  } catch {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidCliArgs,
      t().errors.runHelp,
    );
  }
}

function stringValue(values: Values, name: string): string | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.optionRequiresString(name),
      t().errors.runHelp,
    );
  }
  return value;
}

function boolValue(values: Values, name: string): boolean {
  return values[name] === true;
}

function intValue(values: Values, name: string): number | undefined {
  const raw = stringValue(values, name);
  if (raw === undefined) return undefined;
  if (!/^-?\d+$/.test(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.optionRequiresInteger(name),
      t().errors.provideWholeNumber,
    );
  }
  return Number(raw);
}

function listValue(raw: string | undefined): string[] | undefined {
  if (raw === undefined) return undefined;
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function scopeFromOption(raw: string | undefined): Scope | undefined {
  if (raw === undefined) return undefined;
  if (!(SCOPES as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidScope,
      t().errors.useScopes,
    );
  }
  return raw as Scope;
}

function scopesFromOption(raw: string | undefined): Scope[] | undefined {
  if (raw === undefined || raw === 'all') return undefined;
  const scope = scopeFromOption(raw);
  return scope ? [scope] : undefined;
}

function pinnedFromOptions(values: Values): boolean | undefined {
  const pinned = boolValue(values, 'pinned');
  const unpinned = boolValue(values, 'unpinned');
  if (pinned && unpinned) {
    throw new MemoriumError(
      'invalid_argument',
      'Use either --pinned or --unpinned, not both.',
      'Run "memorium search --help" or "memorium timeline --help".',
    );
  }
  if (pinned) return true;
  if (unpinned) return false;
  return undefined;
}

function exportScopeFromOption(raw: string | undefined): Scope | 'all' | undefined {
  if (raw === undefined || raw === 'all') return raw;
  return scopeFromOption(raw);
}

function statusesFromOption(raw: string | undefined): ObservationStatus[] | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'all') return ['draft', 'approved', 'archived'];
  if (!(OBSERVATION_STATUSES as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidStatus,
      t().errors.useStatuses,
    );
  }
  return [raw as ObservationStatus];
}

function typeFromOption(raw: string | undefined): ObservationType | undefined {
  if (raw === undefined) return undefined;
  if (!(OBSERVATION_TYPES as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidType,
      t().errors.useTypes(OBSERVATION_TYPES),
    );
  }
  return raw as ObservationType;
}

function originFromOption(raw: string | undefined): ObservationOrigin | undefined {
  if (raw === undefined) return undefined;
  if (!(ORIGINS as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidOrigin,
      t().errors.useOrigins(ORIGINS),
    );
  }
  return raw as ObservationOrigin;
}

function modeFromOption(raw: string | undefined): SearchMode | undefined {
  if (raw === undefined) return undefined;
  if (!(SEARCH_MODES as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.invalidMode,
      t().errors.useModes,
    );
  }
  return raw as SearchMode;
}

function dataDirFrom(values: Values, io: CliIO): string {
  const dataDir = resolveDataDir({
    dataDir: stringValue(values, 'data-dir'),
    env: io.env,
  });
  assertLocalDataDir(dataDir);
  return dataDir;
}

function showHelp(io: CliIO, command?: string): number {
  if (command === '--dashboard') command = 'dashboard';
  const lang = getCliLang();
  const context = helpContext();
  if (command) {
    const text = commandHelp(lang, command, context);
    if (!text) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.unknownHelpCommand,
        t().errors.runHelpList,
      );
    }
    io.stdout(`${text}\n`);
    return 0;
  }
  io.stdout(mainHelp(lang, context));
  return 0;
}

function notInitializedError(): MemoriumError {
  return new MemoriumError(
    'not_found',
    t().errors.notInitialized,
    t().errors.notInitializedRemediation,
    { database: DATABASE_FILENAME },
  );
}

function okOutput(data: unknown, meta: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ ok: true, data, meta }, null, 2)}\n`;
}

function statusLabel(value: string): string {
  return t().labels.status(value);
}

function scopeLabel(value: string): string {
  return t().labels.scope(value);
}

function freshnessLabel(value: string): string {
  return t().labels.freshness(value);
}

function formatDoctor(report: DoctorReport): string {
  const messages = t();
  const lines: string[] = [];
  lines.push(messages.doctor.healthy(report.healthy));
  lines.push(messages.doctor.schema(report.schema_version));
  for (const check of report.checks) {
    lines.push(
      messages.doctor.check(
        check.ok,
        messages.labels.doctorCheck(check.id),
        check.detail,
      ),
    );
  }
  lines.push(messages.doctor.counts(report.counts));
  return `${lines.join('\n')}\n`;
}

function parseReviewDaysOverrides(raw: string): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  for (const part of raw.split(',')) {
    const piece = part.trim();
    if (!piece) continue;
    const eq = piece.indexOf('=');
    if (eq <= 0 || eq === piece.length - 1) {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid format in --review-days.',
        'Use comma-separated pairs tipo=dias, e.g. --review-days config=30,decision=90,learning=null.',
      );
    }
    const type = piece.slice(0, eq).trim();
    const value = piece.slice(eq + 1).trim();
    if (!(OBSERVATION_TYPES as readonly string[]).includes(type)) {
      throw new MemoriumError(
        'invalid_argument',
        'Unknown observation type in --review-days.',
        `Use types: ${OBSERVATION_TYPES.join(', ')}.`,
      );
    }
    if (['null', 'none', 'off'].includes(value.toLowerCase())) {
      result[type] = null;
    } else if (/^\d+$/.test(value) && Number(value) > 0) {
      result[type] = Number(value);
    } else {
      throw new MemoriumError(
        'invalid_argument',
        'Invalid review window in --review-days.',
        'Use a positive number of days or null (e.g. config=30,learning=null).',
      );
    }
  }
  if (Object.keys(result).length === 0) {
    throw new MemoriumError(
      'invalid_argument',
      'No review windows were provided to --review-days.',
      'Use comma-separated pairs tipo=dias, e.g. --review-days config=30.',
    );
  }
  return result;
}

function resolveIdArg(service: MemoryService, raw: string | undefined): string {
  if (!raw || raw.trim().length === 0) {
    throw new MemoriumError(
      'invalid_argument',
      'Missing observation id.',
      'Pass a full obs_<ULID> identifier or a unique prefix.',
    );
  }
  return service.resolveObservationId(raw);
}

function cmdInit(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    'review-days': { type: 'string' },
    'auto-approve': { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'init');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'Unexpected positional argument for init.',
      'Run "memorium init --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dataDir, 0o700);
  } catch {
    // Windows and some filesystems ignore POSIX mode bits.
  }
  const dbPath = databasePathForDataDir(dataDir);
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const overrides: Record<string, unknown> = {};
    const reviewDays = stringValue(values, 'review-days');
    if (reviewDays !== undefined) {
      overrides.review_windows_days = parseReviewDaysOverrides(reviewDays);
    }
    const autoApprove = stringValue(values, 'auto-approve');
    if (autoApprove !== undefined) {
      if (autoApprove !== 'true' && autoApprove !== 'false') {
        throw new MemoriumError(
          'invalid_argument',
          'Option --auto-approve must be true or false.',
          'Use --auto-approve true or --auto-approve false.',
        );
      }
      overrides.auto_approve_local = autoApprove === 'true';
    }
    if (Object.keys(overrides).length > 0) {
      service.updateSettings(overrides);
    }
    const result = service.init();
    try {
      fs.chmodSync(dbPath, 0o600);
    } catch {
      // Ignore on platforms without POSIX permissions.
    }
    if (json) {
      io.stdout(okOutput(result, { workspace_id: result.workspace_id }));
    } else {
      io.stdout(
        [
          t().init.initialized(dataDir),
          t().init.workspace(result.workspace_slug, result.workspace_id),
          t().init.actor(result.actor_id),
          t().init.schema(result.schema_version),
          t().init.autoApprove(result.settings.auto_approve_local),
          t().init.reviewWindows(JSON.stringify(result.settings.review_windows_days)),
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdDoctor(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args);
  if (boolValue(values, 'help')) return showHelp(io, 'doctor');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.unexpectedPositional('doctor'),
      'Run "memorium doctor --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const report = runDoctor(dataDir, { cwd: io.cwd });
  if (json) {
    const envelope: Record<string, unknown> = {
      ok: report.healthy,
      data: report,
      meta: { healthy: report.healthy },
    };
    if (!report.healthy) {
      envelope.error = {
        code: 'unavailable',
        message: 'One or more doctor checks failed.',
        remediation: 'Review the checks array and fix the reported issues.',
        details: {},
      };
    }
    io.stdout(`${JSON.stringify(envelope, null, 2)}\n`);
  } else {
    io.stdout(formatDoctor(report));
  }
  return report.healthy ? 0 : 1;
}

function deriveTitleFromContent(content: string, maxChars = 80): string {
  const collapsed = content.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  const chars = Array.from(collapsed);
  if (chars.length <= maxChars) return collapsed;
  const limit = maxChars - 1;
  const slice = chars.slice(0, limit);
  let cut = slice.length;
  for (let index = slice.length - 1; index >= Math.floor(limit * 0.5); index -= 1) {
    if (/\s/u.test(slice[index] ?? '')) {
      cut = index;
      break;
    }
  }
  return `${slice.slice(0, cut).join('').trimEnd()}…`;
}

async function cmdSave(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    title: { type: 'string' },
    content: { type: 'string' },
    type: { type: 'string' },
    scope: { type: 'string' },
    origin: { type: 'string' },
    project: { type: 'string' },
    'topic-key': { type: 'string' },
    tags: { type: 'string' },
    language: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'save');
  if (positionals.length > 1) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.saveTooManyPositionals,
      'Run "memorium save --help".',
    );
  }
  const json = boolValue(values, 'json');
  const contentRaw = stringValue(values, 'content');
  const positional = positionals[0];
  if (positional !== undefined && contentRaw !== undefined) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.savePositionalConflict,
      'Run "memorium save --help".',
    );
  }
  let content: string;
  let title: string;
  if (positional !== undefined) {
    content = positional;
    if (content.trim().length === 0) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.emptyContent,
        t().errors.missingContentRemediation,
      );
    }
    title = stringValue(values, 'title') ?? deriveTitleFromContent(content);
  } else {
    const titleFlag = stringValue(values, 'title');
    if (titleFlag === undefined) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.missingTitle,
        t().errors.missingTitleRemediation,
      );
    }
    if (contentRaw === undefined) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.missingContent,
        t().errors.missingContentRemediation,
      );
    }
    title = titleFlag;
    content = contentRaw === '-' ? io.readStdin() : contentRaw;
    if (content.trim().length === 0) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.emptyContent,
        t().errors.missingContentRemediation,
      );
    }
  }
  const scopeRaw = stringValue(values, 'scope');
  const scope = scopeFromOption(scopeRaw);
  const typeOption = typeFromOption(stringValue(values, 'type'));
  const origin = originFromOption(stringValue(values, 'origin'));
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: SaveObservationInput = { title, content };
    if (typeOption !== undefined) input.type = typeOption;
    if (scope !== undefined) input.scope = scope;
    if (origin !== undefined) input.origin = origin;
    const topicKey = stringValue(values, 'topic-key');
    if (topicKey !== undefined) input.topicKey = topicKey;
    const tags = listValue(stringValue(values, 'tags'));
    if (tags !== undefined) input.tags = tags;
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const language = stringValue(values, 'language');
    if (language !== undefined) input.language = language;
    const result = await service.saveAsync(input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const messages = t();
      const lines: string[] = [];
      lines.push(
        messages.save.observation(
          result.observation.id,
          messages.labels.outcome(result.outcome),
          result.observation.project,
        ),
      );
      lines.push(
        messages.save.meta(
          result.observation.type,
          messages.labels.scope(result.observation.scope),
          messages.labels.status(result.observation.status),
        ),
      );
      lines.push(
        messages.save.revisions(
          result.observation.revision_count,
          result.observation.duplicate_count,
        ),
      );
      if (result.previous_revision !== null) {
        lines.push(messages.save.previous(result.previous_revision));
      }
      if (result.duplicate_of !== null) {
        lines.push(messages.save.duplicateOf(result.duplicate_of));
      }
      const redactions = result.capture.redaction;
      if (redactions.private_tags_removed > 0 || redactions.secrets_redacted > 0) {
        lines.push(
          messages.save.redaction(
            redactions.private_tags_removed,
            redactions.secrets_redacted,
          ),
        );
      }
      const truncation = result.capture.truncation;
      if (truncation.title.truncated || truncation.content.truncated) {
        lines.push(messages.save.truncation);
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

async function cmdSearch(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    scope: { type: 'string' },
    type: { type: 'string' },
    status: { type: 'string' },
    mode: { type: 'string' },
    pinned: { type: 'boolean' },
    unpinned: { type: 'boolean' },
    limit: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'search');
  const json = boolValue(values, 'json');
  const query = positionals.join(' ').trim();
  if (!query) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.missingQuery,
      t().errors.missingQueryRemediation,
    );
  }
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: SearchInput = {
      query,
      allProjects: boolValue(values, 'all-projects'),
    };
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const scopes = scopesFromOption(stringValue(values, 'scope'));
    if (scopes !== undefined) input.scopes = scopes;
    const type = typeFromOption(stringValue(values, 'type'));
    if (type !== undefined) input.type = type;
    const statuses = statusesFromOption(stringValue(values, 'status'));
    if (statuses !== undefined) input.statuses = statuses;
    const mode = modeFromOption(stringValue(values, 'mode'));
    if (mode !== undefined) input.mode = mode;
    const pinned = pinnedFromOptions(values);
    if (pinned !== undefined) input.pinned = pinned;
    const limit = intValue(values, 'limit');
    if (limit !== undefined) input.limit = limit;
    const result = await service.searchAsync(input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const messages = t();
      const lines: string[] = [];
      lines.push(
        messages.search.results(
          result.count,
          result.mode,
          result.project ?? messages.search.allProjects,
        ),
      );
      if (result.no_match) {
        lines.push(messages.search.noResults);
      } else {
        for (const item of result.results) {
          const match =
            item.match === 'complete' ? messages.search.complete : messages.search.partial;
          const pinned = item.pinned ? `, ${messages.search.pinned}` : '';
          lines.push(
            `- [${item.id}] [${match}] (${item.type}/${messages.labels.scope(item.scope)}/${messages.labels.status(item.status)}, ${messages.labels.freshness(item.freshness_state)}${pinned}) ${item.title} — ${item.snippet}`,
          );
        }
      }
      for (const warning of result.warnings) {
        if (warning.code === 'partial_matches') {
          lines.push(messages.search.warningPartial);
        } else if (warning.code === 'no_searchable_terms') {
          lines.push(messages.search.warningNoTerms);
        }
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdGet(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    history: { type: 'boolean' },
    limit: { type: 'string' },
    cursor: { type: 'string' },
    'include-deleted': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'get');
  if (positionals.length !== 1) {
    throw new MemoriumError(
      'invalid_argument',
      'get requires exactly one observation id or prefix.',
      'Run "memorium get <obs_id|prefijo> [--history]".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const id = resolveIdArg(service, positionals[0]);
    const options: GetObservationOptions = {
      history: boolValue(values, 'history'),
      includeDeleted: boolValue(values, 'include-deleted'),
    };
    const limit = intValue(values, 'limit');
    if (limit !== undefined) options.historyLimit = limit;
    const cursor = stringValue(values, 'cursor');
    if (cursor !== undefined) options.historyCursor = cursor;
    const result = service.getObservation(id, options);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const obs = result.observation;
      const lines: string[] = [];
      lines.push(`Observación ${obs.id}`);
      lines.push(`Proyecto: ${obs.project} · Tipo: ${obs.type} · Ámbito: ${scopeLabel(obs.scope)} · Estado: ${statusLabel(obs.status)}`);
      lines.push(`Título: ${obs.title}`);
      if (obs.topic_key) lines.push(`topic_key: ${obs.topic_key}`);
      if (obs.tags.length > 0) lines.push(`Etiquetas: ${obs.tags.join(', ')}`);
      lines.push(
        `Frescura: ${freshnessLabel(obs.freshness_state)} · Revisar después: ${obs.review_after ?? 'sin ventana'} · Confirmada: ${obs.last_confirmed_at}`,
      );
      lines.push(
        `Creada: ${obs.created_at} · Actualizada: ${obs.updated_at} · Revisiones de contenido: ${obs.revision_count} · Duplicados: ${obs.duplicate_count} · Fijada: ${obs.pinned ? 'sí' : 'no'}`,
      );
      if (obs.deleted_at) lines.push(`Eliminada (soft): ${obs.deleted_at}`);
      lines.push('---');
      lines.push(obs.content);
      if (result.history) {
        lines.push('');
        lines.push(
          `Historial: ${result.history.count} de ${result.history.total} versiones (límite ${result.history.limit}${result.history.next_cursor ? `, siguiente cursor: ${result.history.next_cursor}` : ''})`,
        );
        for (const version of result.history.versions) {
          lines.push(
            `- revisión ${version.revision} · ${version.created_at} · motivo: ${version.change_reason ?? '—'}`,
          );
          lines.push(`  título: ${version.title}`);
          lines.push(`  contenido: ${version.content}`);
        }
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdTimeline(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    scope: { type: 'string' },
    type: { type: 'string' },
    status: { type: 'string' },
    pinned: { type: 'boolean' },
    unpinned: { type: 'boolean' },
    since: { type: 'string' },
    until: { type: 'string' },
    limit: { type: 'string' },
    offset: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'timeline');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'timeline does not accept positional arguments.',
      'Run "memorium timeline --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: TimelineInput = {
      allProjects: boolValue(values, 'all-projects'),
    };
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const scopes = scopesFromOption(stringValue(values, 'scope'));
    if (scopes !== undefined) input.scopes = scopes;
    const type = typeFromOption(stringValue(values, 'type'));
    if (type !== undefined) input.type = type;
    const statuses = statusesFromOption(stringValue(values, 'status'));
    if (statuses !== undefined) input.statuses = statuses;
    const pinned = pinnedFromOptions(values);
    if (pinned !== undefined) input.pinned = pinned;
    const since = stringValue(values, 'since');
    if (since !== undefined) input.since = since;
    const until = stringValue(values, 'until');
    if (until !== undefined) input.until = until;
    const limit = intValue(values, 'limit');
    if (limit !== undefined) input.limit = limit;
    const offset = intValue(values, 'offset');
    if (offset !== undefined) input.offset = offset;
    const result = service.timeline(input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const lines: string[] = [];
      lines.push(`Línea de tiempo (proyecto: ${result.project ?? 'todos'}, ${result.count} resultados)`);
      if (result.observations.length === 0) lines.push('Sin observaciones.');
      for (const item of result.observations) {
        lines.push(
          `- ${item.updated_at} [${item.id}] (${item.type}/${scopeLabel(item.scope)}/${statusLabel(item.status)}${item.pinned ? ', fijada' : ''}) ${item.title} — ${item.snippet}`,
        );
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdContext(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    scope: { type: 'string' },
    type: { type: 'string' },
    'budget-bytes': { type: 'string' },
    compact: { type: 'boolean' },
    'older-history': { type: 'boolean' },
    limit: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'context');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'context does not accept positional arguments.',
      'Run "memorium context --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: ContextInput = {
      allProjects: boolValue(values, 'all-projects'),
      compact: boolValue(values, 'compact'),
      olderHistory: boolValue(values, 'older-history'),
    };
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const scopes = scopesFromOption(stringValue(values, 'scope'));
    if (scopes !== undefined) input.scopes = scopes;
    const type = typeFromOption(stringValue(values, 'type'));
    if (type !== undefined) input.type = type;
    const budget = intValue(values, 'budget-bytes');
    if (budget !== undefined) input.budgetBytes = budget;
    const limit = intValue(values, 'limit');
    if (limit !== undefined) input.limit = limit;
    const result = service.context(input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(result.text);
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdUpdate(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    title: { type: 'string' },
    content: { type: 'string' },
    type: { type: 'string' },
    scope: { type: 'string' },
    'topic-key': { type: 'string' },
    'clear-topic-key': { type: 'boolean' },
    tags: { type: 'string' },
    reason: { type: 'string' },
    'expected-revision': { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'update');
  if (positionals.length !== 1) {
    throw new MemoriumError(
      'invalid_argument',
      'update requires exactly one observation id or prefix.',
      'Run "memorium update <obs_id|prefijo> [options]".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const id = resolveIdArg(service, positionals[0]);
    const input: UpdateObservationInput = {};
    const title = stringValue(values, 'title');
    if (title !== undefined) input.title = title;
    const contentRaw = stringValue(values, 'content');
    if (contentRaw !== undefined) input.content = contentRaw === '-' ? io.readStdin() : contentRaw;
    const type = typeFromOption(stringValue(values, 'type'));
    if (type !== undefined) input.type = type;
    const scopeRaw = stringValue(values, 'scope');
    const scope = scopeFromOption(scopeRaw);
    if (scope !== undefined) input.scope = scope;
    const topicKey = stringValue(values, 'topic-key');
    if (topicKey !== undefined) input.topicKey = topicKey;
    if (boolValue(values, 'clear-topic-key')) {
      if (topicKey !== undefined) {
        throw new MemoriumError(
          'invalid_argument',
          'Use either --topic-key or --clear-topic-key, not both.',
          'Choose one option.',
        );
      }
      input.topicKey = null;
    }
    const tagsRaw = stringValue(values, 'tags');
    if (tagsRaw !== undefined) input.tags = listValue(tagsRaw) ?? [];
    const reason = stringValue(values, 'reason');
    if (reason !== undefined) input.reason = reason;
    const expectedRevision = intValue(values, 'expected-revision');
    if (expectedRevision !== undefined) input.expectedRevision = expectedRevision;
    const result = service.updateObservation(id, input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const lines: string[] = [];
      lines.push(`Observación ${result.observation.id} actualizada.`);
      lines.push(
        `  revisiones de contenido: ${result.observation.revision_count} · estado: ${statusLabel(result.observation.status)} · ámbito: ${scopeLabel(result.observation.scope)}`,
      );
      if (result.previous_revision !== null) {
        lines.push(`  versión previa guardada: revisión ${result.previous_revision}`);
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdDelete(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    hard: { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'delete');
  if (positionals.length !== 1) {
    throw new MemoriumError(
      'invalid_argument',
      'delete requires exactly one observation id or prefix.',
      'Run "memorium delete <obs_id|prefijo> [--hard]".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const id = resolveIdArg(service, positionals[0]);
    const result = service.deleteObservation(id, { hard: boolValue(values, 'hard') });
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(
        `Observación ${result.id} eliminada (${result.hard ? 'definitiva' : 'soft'}).\n`,
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdPin(args: string[], io: CliIO, pinned: boolean): number {
  const command = pinned ? 'pin' : 'unpin';
  const { values, positionals } = parseCliArgs(args);
  if (boolValue(values, 'help')) return showHelp(io, command);
  if (positionals.length !== 1) {
    throw new MemoriumError(
      'invalid_argument',
      `${command} requires exactly one observation id or prefix.`,
      `Run "memorium ${command} <obs_id|prefijo>".`,
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const id = resolveIdArg(service, positionals[0]);
    const result = service.pinObservation(id, { pinned });
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(
        pinned
          ? `Observación ${result.observation.id} fijada.\n`
          : `Observación ${result.observation.id} desfijada.\n`,
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdReview(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    scope: { type: 'string' },
    limit: { type: 'string' },
    confirm: { type: 'string' },
    approve: { type: 'string' },
    archive: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'review');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'review does not accept positional arguments.',
      'Use --confirm/--approve/--archive <id> or run "memorium review --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: ReviewInput = {
      allProjects: boolValue(values, 'all-projects'),
    };
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const scopes = scopesFromOption(stringValue(values, 'scope'));
    if (scopes !== undefined) input.scopes = scopes;
    const limit = intValue(values, 'limit');
    if (limit !== undefined) input.limit = limit;
    const confirm = stringValue(values, 'confirm');
    if (confirm !== undefined) input.confirm = resolveIdArg(service, confirm);
    const approve = stringValue(values, 'approve');
    if (approve !== undefined) input.approve = resolveIdArg(service, approve);
    const archive = stringValue(values, 'archive');
    if (archive !== undefined) input.archive = resolveIdArg(service, archive);
    const result = service.review(input);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else if (result.action === 'list') {
      const lines: string[] = [];
      lines.push(`Revisión (proyecto: ${result.project ?? 'todos'})`);
      lines.push(`Pendientes por frescura: ${result.counts.due}`);
      if (result.due.length === 0) lines.push('  Ninguna.');
      for (const item of result.due) {
        lines.push(
          `  - [${item.id}] (${item.type}/${scopeLabel(item.scope)}) ${item.title} · revisar después: ${item.review_after ?? 'sin ventana'}`,
        );
      }
      lines.push(`Borradores pendientes de aprobación: ${result.counts.drafts}`);
      if (result.drafts.length === 0) lines.push('  Ninguno.');
      for (const item of result.drafts) {
        lines.push(
          `  - [${item.id}] (${item.type}/${scopeLabel(item.scope)}) ${item.title}`,
        );
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    } else {
      const actionLabel =
        result.action === 'confirm'
          ? 'revisión confirmada'
          : result.action === 'approve'
            ? 'aprobada'
            : 'archivada';
      io.stdout(
        `Observación ${result.observation.id}: ${actionLabel} (estado: ${statusLabel(result.observation.status)}).\n`,
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function passphraseForExport(values: Values, io: CliIO): string {
  const explicitFile = stringValue(values, 'passphrase-file');
  if (explicitFile !== undefined) {
    const resolved = path.resolve(io.cwd, explicitFile);
    if (!fs.existsSync(resolved)) {
      throw new MemoriumError(
        'invalid_argument',
        'Passphrase file not found.',
        'Check the --passphrase-file path; passphrases are never accepted in argv.',
      );
    }
    const text = fs.readFileSync(resolved, 'utf8').trim();
    if (text.length > 0) return text;
  }
  const envPass = io.env.MEMORIUM_EXPORT_PASSPHRASE ?? io.env.MEMORIUM_BACKUP_PASSPHRASE;
  if (envPass && envPass.length > 0) return envPass;
  const envFile = io.env.MEMORIUM_EXPORT_PASSPHRASE_FILE ?? io.env.MEMORIUM_BACKUP_PASSPHRASE_FILE;
  if (envFile && envFile.length > 0 && fs.existsSync(envFile)) {
    const text = fs.readFileSync(envFile, 'utf8').trim();
    if (text.length > 0) return text;
  }
  if (boolValue(values, 'passphrase-stdin')) {
    const text = io.readStdin().trim();
    if (text.length > 0) return text;
  }
  throw new MemoriumError(
    'invalid_argument',
    'Export passphrase is missing.',
    'Use MEMORIUM_EXPORT_PASSPHRASE, --passphrase-file <fichero> or --passphrase-stdin. Never pass it in argv.',
  );
}

function cmdExport(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    out: { type: 'string' },
    project: { type: 'string' },
    scope: { type: 'string' },
    'include-prompts': { type: 'boolean' },
    'include-drafts': { type: 'boolean' },
    'include-archived': { type: 'boolean' },
    encrypt: { type: 'boolean' },
    'passphrase-file': { type: 'string' },
    'passphrase-stdin': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'export');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'export does not accept positional arguments.',
      'Run "memorium export --help".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const input: ExportInput = {
      includePrompts: boolValue(values, 'include-prompts'),
      includeDrafts: boolValue(values, 'include-drafts'),
      includeArchived: boolValue(values, 'include-archived'),
    };
    const project = stringValue(values, 'project');
    if (project !== undefined) input.project = project;
    const scope = exportScopeFromOption(stringValue(values, 'scope'));
    if (scope !== undefined) input.scope = scope;
    const payload = service.exportData(input);
    const encrypted = boolValue(values, 'encrypt');
    const outputPayload = encrypted
      ? encryptExportPayload(payload, passphraseForExport(values, io))
      : payload;
    const outRaw = stringValue(values, 'out');
    if (outRaw === undefined || outRaw === '-') {
      io.stdout(`${JSON.stringify(outputPayload, null, 2)}\n`);
      return 0;
    }
    const outPath = path.resolve(io.cwd, outRaw);
    try {
      fs.writeFileSync(outPath, `${JSON.stringify(outputPayload, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      try {
        fs.chmodSync(outPath, 0o600);
      } catch {
        // Ignore on platforms without POSIX permissions.
      }
    } catch {
      throw new MemoriumError(
        'export_failed',
        'Could not write export file.',
        'Check that the output path exists and is writable.',
      );
    }
    const summary = {
      out: outRaw,
      counts: payload.counts,
      checksum: payload.checksum,
      schema_version: payload.schema_version,
      encrypted,
    };
    if (json) {
      io.stdout(okOutput(summary, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(
        [
          `Exportación escrita en ${outRaw} (schema_version ${payload.schema_version}, checksum ${payload.checksum.slice(0, 15)}…${encrypted ? ', cifrado AES-256-GCM+scrypt' : ''}).`,
          `  observaciones=${payload.counts.observations} versiones=${payload.counts.observation_versions} proyectos=${payload.counts.projects} etiquetas=${payload.counts.tags} prompts=${payload.counts.prompts} relaciones=${payload.counts.relations} skills=${payload.counts.skills} contextos=${payload.counts.project_contexts} reglas=${payload.counts.decision_rules}`,
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdImport(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    'passphrase-file': { type: 'string' },
    'passphrase-stdin': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'import');
  if (positionals.length !== 1) {
    throw new MemoriumError(
      'invalid_argument',
      'import requires exactly one export file path.',
      'Run "memorium import <archivo.json>".',
    );
  }
  const json = boolValue(values, 'json');
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const filePath = path.resolve(io.cwd, positionals[0] ?? '');
  let parsed: unknown;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      throw new Error('not a file');
    }
    if (stat.size > 256 * 1024 * 1024) {
      throw new MemoriumError(
        'import_failed',
        'Import file is too large.',
        'Exports larger than 256 MiB are not supported.',
      );
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    parsed = JSON.parse(raw) as unknown;
    if (isEncryptedExportEnvelope(parsed)) {
      parsed = decryptExportEnvelope(parsed, passphraseForExport(values, io));
    }
  } catch (error) {
    if (error instanceof MemoriumError) throw error;
    throw new MemoriumError(
      'import_failed',
      'Import file could not be read or is not valid JSON.',
      'Provide an existing JSON file produced by "memorium export".',
    );
  }
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    const result = service.importData(parsed);
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(
        [
          `Importación completada en workspace "${result.workspace}" (schema_version origen ${result.source_schema_version}). Checksum verificado.`,
          `  observaciones=${result.counts.observations} versiones=${result.counts.observation_versions} proyectos=${result.counts.projects} actores=${result.counts.actors} etiquetas=${result.counts.tags} relaciones=${result.counts.relations} prompts=${result.counts.prompts} skills=${result.counts.skills} contextos=${result.counts.project_contexts} reglas=${result.counts.decision_rules}`,
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function withCliService<T>(values: Values, io: CliIO, fn: (service: MemoryService) => T): T {
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    return fn(service);
  } finally {
    db.close();
  }
}

async function withCliServiceAsync<T>(
  values: Values,
  io: CliIO,
  fn: (service: MemoryService) => Promise<T>,
): Promise<T> {
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    return await fn(service);
  } finally {
    db.close();
  }
}

function arrayOption(raw: string | undefined, field: string): string[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
        throw new Error('not string array');
      }
      return parsed;
    } catch {
      throw new MemoriumError(
        'invalid_argument',
        `Option --${field} must be a JSON array of strings or a |-separated list.`,
        `Example: --${field} '["paso 1","paso 2"]' or --${field} "paso 1|paso 2".`,
      );
    }
  }
  return trimmed
    .split(/\r?\n|\|/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function skillStatusFromOption(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  if (!(SKILL_STATUSES as readonly string[]).includes(raw)) {
    throw new MemoriumError(
      'invalid_argument',
      'Invalid skill status option.',
      `Use one of: ${SKILL_STATUSES.join(', ')}.`,
    );
  }
  return raw;
}

function cmdSkill(args: string[], io: CliIO): number {
  const options: OptionMap = {
    name: { type: 'string' },
    slug: { type: 'string' },
    summary: { type: 'string' },
    trigger: { type: 'string' },
    steps: { type: 'string' },
    checks: { type: 'string' },
    why: { type: 'string' },
    'anti-patterns': { type: 'string' },
    references: { type: 'string' },
    tags: { type: 'string' },
    scope: { type: 'string' },
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    language: { type: 'string' },
    history: { type: 'boolean' },
    'history-limit': { type: 'string' },
    query: { type: 'string' },
    queries: { type: 'string' },
    source: { type: 'string' },
    evidence: { type: 'string' },
    session: { type: 'string' },
    host: { type: 'string' },
    'skill-version': { type: 'string' },
    'actor-key': { type: 'string' },
    approve: { type: 'boolean' },
    reason: { type: 'string' },
    archive: { type: 'boolean' },
    'dedupe-key': { type: 'string' },
    decision: { type: 'string' },
    status: { type: 'string' },
    limit: { type: 'string' },
    'expected-version': { type: 'string' },
    'client-request-id': { type: 'string' },
    mode: { type: 'string' },
    'force-no-match': { type: 'boolean' },
    'include-drafts': { type: 'boolean' },
    outcome: { type: 'string' },
    blocks: { type: 'string' },
    'include-private': { type: 'boolean' },
    'on-conflict': { type: 'string' },
    out: { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  const subcommand = positionals[0];
  if (boolValue(values, 'help') || !subcommand) return showHelp(io, 'skill');
  const json = boolValue(values, 'json');
  const rest = positionals.slice(1);
  const clientRequestId = stringValue(values, 'client-request-id');
  const run = <T>(fn: (service: MemoryService) => T, render: (result: T) => string): number =>
    withCliService(values, io, (service) => {
      const result = fn(service);
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else io.stdout(render(result));
      return 0;
    });

  switch (subcommand) {
    case 'import': {
      const file = rest[0];
      if (!file) {
        throw new MemoriumError('invalid_argument', 'skill import requires a pack JSON file.', 'Run "memorium skill import examples/skills/pack.json --project <nombre>".');
      }
      const project = stringValue(values, 'project');
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const raw = readJsonFileArg(file, io);
      return run(
        (service) =>
          service.skillImportPack(raw, {
            ...(project !== undefined ? { project } : {}),
            ...(scope !== undefined ? { scope } : {}),
            cwd: io.cwd,
          }),
        (result) =>
          [
            `Skills importadas como borrador: ${result.count}`,
            ...result.skills.map((skill) => `- [${skill.id}] ${skill.slug} (${skill.status}, ${skill.scope}) — ${skill.name}`),
            ...result.next_actions.map((action) => `- ${action}`),
            '',
          ].join('\n'),
      );
    }
    case 'create': {
      const name = stringValue(values, 'name');
      const trigger = stringValue(values, 'trigger');
      const why = stringValue(values, 'why');
      const steps = arrayOption(stringValue(values, 'steps'), 'steps');
      const checks = arrayOption(stringValue(values, 'checks'), 'checks');
      if (!name || !trigger || !why || !steps || !checks) {
        throw new MemoriumError(
          'invalid_argument',
          'skill create requires --name, --trigger, --steps, --checks and --why.',
          'Run "memorium skill create --help".',
        );
      }
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const language = stringValue(values, 'language');
      const project = stringValue(values, 'project');
      const slug = stringValue(values, 'slug');
      const summary = stringValue(values, 'summary');
      const tags = listValue(stringValue(values, 'tags'));
      const antiPatterns = arrayOption(stringValue(values, 'anti-patterns'), 'anti-patterns');
      const references = arrayOption(stringValue(values, 'references'), 'references');
      return run(
        (service) =>
          service.skillCreate({
            name,
            trigger,
            steps,
            checks,
            why,
            ...(slug !== undefined ? { slug } : {}),
            ...(summary !== undefined ? { summary } : {}),
            ...(antiPatterns !== undefined ? { antiPatterns } : {}),
            ...(references !== undefined ? { references } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(scope !== undefined ? { scope } : {}),
            ...(project !== undefined ? { project } : {}),
            ...(language !== undefined ? { language } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id} creada en borrador (draft), slug "${result.skill.slug}", ámbito ${scopeLabel(result.skill.scope)}.`,
            ...result.next_actions.map((action) => `- ${action}`),
            '',
          ].join('\n'),
      );
    }
    case 'update': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill update requires a skill id.', 'Run "memorium skill update <id> ...".');
      }
      const steps = arrayOption(stringValue(values, 'steps'), 'steps');
      const checks = arrayOption(stringValue(values, 'checks'), 'checks');
      const antiPatterns = arrayOption(stringValue(values, 'anti-patterns'), 'anti-patterns');
      const references = arrayOption(stringValue(values, 'references'), 'references');
      const tags = listValue(stringValue(values, 'tags'));
      const name = stringValue(values, 'name');
      const summary = stringValue(values, 'summary');
      const trigger = stringValue(values, 'trigger');
      const why = stringValue(values, 'why');
      const reason = stringValue(values, 'reason');
      const expectedVersion = intValue(values, 'expected-version');
      return run(
        (service) =>
          service.skillUpdate(id, {
            ...(name !== undefined ? { name } : {}),
            ...(summary !== undefined ? { summary } : {}),
            ...(trigger !== undefined ? { trigger } : {}),
            ...(steps !== undefined ? { steps } : {}),
            ...(checks !== undefined ? { checks } : {}),
            ...(why !== undefined ? { why } : {}),
            ...(antiPatterns !== undefined ? { antiPatterns } : {}),
            ...(references !== undefined ? { references } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(expectedVersion !== undefined ? { expectedVersion } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id} actualizada a v${result.version_created}${result.status_reset_to_draft ? ' (vuelve a borrador: requiere aprobación explícita)' : ''}.`,
            `  estado: ${result.skill.status} · versión anterior: ${result.previous_version ?? 'sin cambios'}`,
            `  frescura: min=${result.skill.freshness.min_fresh.toFixed(2)} · bloque más viejo: ${result.skill.freshness.oldest_block}${result.skill.needs_refresh ? ' · necesita refresco' : ''}`,
            '',
          ].join('\n'),
      );
    }
    case 'tree': {
      const project = stringValue(values, 'project');
      const scopeRaw = stringValue(values, 'scope');
      const scope = scopeFromOption(scopeRaw);
      const statusRaw = stringValue(values, 'status');
      const statuses = statusRaw
        ? statusRaw.split(',').map((value) => skillStatusFromOption(value.trim()) as (typeof SKILL_STATUSES)[number])
        : undefined;
      return run(
        (service) =>
          service.skillTree({
            allProjects: boolValue(values, 'all-projects'),
            ...(project !== undefined ? { project } : {}),
            ...(scope !== undefined ? { scopes: [scope] } : {}),
            ...(statuses !== undefined ? { statuses } : {}),
          }),
        (result) =>
          [
            `Árbol de skills: ${result.totals.skills} skills · ${result.totals.needs_refresh} por refrescar · ${result.totals.expired_fields} campos caducados · ${result.totals.review_candidates} candidatas a revisión`,
            ...result.groups.flatMap((group) => [
              `${group.project ?? 'Sin proyecto'} (${group.count})`,
              ...group.scopes.flatMap((scopeGroup) => [
                `  [${scopeLabel(scopeGroup.scope)}] (${scopeGroup.count})`,
                ...scopeGroup.skills.map((skill) => {
                  const action = skill.recommended_action.action === 'refresh_field'
                    ? `${skill.recommended_action.action}:${skill.recommended_action.field}`
                    : skill.recommended_action.action;
                  return `    - [${skill.id}] ${skill.name} (v${skill.version}, ${skill.status}, ${skill.scope}) fuerza=${skill.strength.toFixed(2)}(${skill.band}) frescura=${skill.freshness.state}${skill.expired_fields.length ? ` campos_caducados=${skill.expired_fields.join(',')}` : ''} usos=${skill.usage.outcome_count} actores=${skill.usage.positive_actors} sesiones=${skill.usage.positive_sessions} consenso=${skill.usage.consensus.toFixed(2)}${skill.review_candidate.eligible ? ` retirada=[${skill.review_candidate.reasons.map((reason) => reason.code).join(',')}]` : ''} siguiente=${action}`;
                }),
              ]),
            ]),
            '',
          ].join('\n'),
      );
    }
    case 'refresh': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill refresh requires a skill id.', 'Run "memorium skill refresh <id> [--blocks details|steps|trigger|checks|why] [--reason <motivo>]".');
      }
      const blocksRaw = stringValue(values, 'blocks');
      const blocks = blocksRaw !== undefined ? listValue(blocksRaw) : undefined;
      const steps = arrayOption(stringValue(values, 'steps'), 'steps');
      const checks = arrayOption(stringValue(values, 'checks'), 'checks');
      const antiPatterns = arrayOption(stringValue(values, 'anti-patterns'), 'anti-patterns');
      const references = arrayOption(stringValue(values, 'references'), 'references');
      const trigger = stringValue(values, 'trigger');
      const why = stringValue(values, 'why');
      const reason = stringValue(values, 'reason');
      const expectedVersion = intValue(values, 'expected-version');
      return run(
        (service) =>
          service.skillRefresh(id, {
            ...(blocks !== undefined ? { blocks: blocks as never } : {}),
            ...(trigger !== undefined ? { trigger } : {}),
            ...(steps !== undefined ? { steps } : {}),
            ...(checks !== undefined ? { checks } : {}),
            ...(why !== undefined ? { why } : {}),
            ...(antiPatterns !== undefined ? { antiPatterns } : {}),
            ...(references !== undefined ? { references } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(expectedVersion !== undefined ? { expectedVersion } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id} refrescada a v${result.version_created}${result.status_reset_to_draft ? ' (vuelve a borrador: requiere aprobación explícita)' : ''}.`,
            `  bloques refrescados: ${result.refreshed_fields.join(', ')} · estado: ${result.skill.status}`,
            `  frescura: ${result.skill.freshness.state} · min=${result.skill.freshness.min_fresh.toFixed(2)} · campos caducados=${result.skill.freshness.expired_fields.join(',') || 'ninguno'}`,
            '',
          ].join('\n'),
      );
    }
    case 'export-md': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill export-md requires a skill id or slug.', 'Run "memorium skill export-md <id|slug> [--out SKILL.md] [--include-private]".');
      }
      const out = stringValue(values, 'out');
      return run(
        (service) => service.skillExportMd(id, { includePrivate: boolValue(values, 'include-private') }),
        (result) => {
          if (out === undefined || out === '-') return result.content;
          const outPath = path.resolve(io.cwd, out);
          fs.writeFileSync(outPath, result.content, { encoding: 'utf8', mode: 0o600 });
          return [
            `SKILL.md escrito en ${out} (${result.filename}, ${result.skill_id}, v${result.version}, ${result.scope}).`,
            `  redacción: secretos=${result.redaction.secrets_redacted} private=${result.redaction.private_tags_removed}`,
            '',
          ].join('\n');
        },
      );
    }
    case 'import-md': {
      const file = rest[0];
      if (!file) {
        throw new MemoriumError('invalid_argument', 'skill import-md requires a SKILL.md file.', 'Run "memorium skill import-md examples/skills/SKILL.md --project <nombre>".');
      }
      const filePath = path.resolve(io.cwd, file);
      if (!fs.existsSync(filePath)) {
        throw new MemoriumError('not_found', 'SKILL.md file not found.', 'Check the path and retry.');
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const project = stringValue(values, 'project');
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const onConflictRaw = stringValue(values, 'on-conflict');
      if (onConflictRaw !== undefined && onConflictRaw !== 'error' && onConflictRaw !== 'skip') {
        throw new MemoriumError('invalid_argument', 'Invalid --on-conflict.', 'Use error or skip.');
      }
      return run(
        (service) =>
          service.skillImportMd(raw, {
            ...(project !== undefined ? { project } : {}),
            ...(scope !== undefined ? { scope } : {}),
            ...(onConflictRaw !== undefined ? { onConflict: onConflictRaw } : {}),
            cwd: io.cwd,
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            result.outcome === 'skipped'
              ? `SKILL.md omitido: ya existía "${result.conflict?.slug}" (${result.conflict?.existing_id}).`
              : `Skill ${result.skill.id} importada como borrador (draft), slug "${result.skill.slug}", ámbito ${scopeLabel(result.skill.scope)}.`,
            `  estado: ${result.skill.status} · versión: ${result.skill.version}`,
            ...(result.conflict ? [`  conflicto: slug=${result.conflict.slug} existente=${result.conflict.existing_id}`] : []),
            ...result.next_actions.map((action) => `- ${action}`),
            '',
          ].join('\n'),
      );
    }
    case 'get': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill get requires a skill id or slug.', 'Run "memorium skill get <id|slug>".');
      }
      const historyLimit = intValue(values, 'history-limit');
      return run(
        (service) =>
          service.skillGet(id, {
            history: boolValue(values, 'history'),
            ...(historyLimit !== undefined ? { historyLimit } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id} — ${result.skill.name} (slug ${result.skill.slug})`,
            `  estado: ${result.skill.status} · versión: ${result.skill.version} · ámbito: ${scopeLabel(result.skill.scope)} · proyecto: ${result.skill.project ?? 'global'}`,
            `  trigger: ${result.skill.trigger}`,
            `  pasos: ${result.skill.steps.map((step, index) => `${index + 1}) ${step}`).join(' | ')}`,
            `  checks: ${result.skill.checks.join(' | ')}`,
            `  por qué: ${result.skill.why}`,
            `  fuerza: ${result.skill.strength.toFixed(3)} · éxito=${result.skill.outcome_summary.posterior.toFixed(2)} · actores=${result.skill.outcome_summary.positive_actors} · sesiones=${result.skill.outcome_summary.positive_sessions} · diversidad=${result.skill.outcome_summary.diversity.toFixed(2)} · consenso=${result.skill.outcome_summary.consensus.toFixed(2)} · recencia=${result.skill.outcome_summary.recency.toFixed(2)}`,
            `  frescura: ${result.skill.freshness.state} · min=${result.skill.freshness.min_fresh.toFixed(2)} · bloque más viejo=${result.skill.freshness.oldest_block} · campos caducados=${result.skill.freshness.expired_fields.join(',') || 'ninguno'}${result.skill.needs_refresh ? ' · necesita refresco' : ''}`,
            ...(result.skill.needs_refresh ? ['  aviso: no se oculta ni se borra; usa "skill refresh <id> --blocks <campo>" o actualiza solo los bloques tocados.'] : []),
            ...(result.history
              ? [`  historial: ${result.history.count}/${result.history.total} versiones (${result.history.versions.map((version) => `v${version.version}`).join(', ')})`]
              : []),
            '',
          ].join('\n'),
      );
    }
    case 'search': {
      const query = [stringValue(values, 'query'), ...rest].filter(Boolean).join(' ').trim();
      const mode = modeFromOption(stringValue(values, 'mode'));
      const limit = intValue(values, 'limit');
      const project = stringValue(values, 'project');
      const scopes = scopesFromOption(stringValue(values, 'scope'));
      const statusRaw = stringValue(values, 'status');
      const statuses = statusRaw
        ? statusRaw.split(',').map((value) => skillStatusFromOption(value.trim()) as (typeof SKILL_STATUSES)[number])
        : undefined;
      return run(
        (service) =>
          service.skillSearch({
            ...(query.length > 0 ? { query } : {}),
            allProjects: boolValue(values, 'all-projects'),
            includeDrafts: boolValue(values, 'include-drafts'),
            forceNoMatch: boolValue(values, 'force-no-match'),
            ...(project !== undefined ? { project } : {}),
            ...(scopes !== undefined ? { scopes } : {}),
            ...(statuses !== undefined ? { statuses } : {}),
            ...(mode !== undefined ? { mode } : {}),
            ...(limit !== undefined ? { limit } : {}),
          }),
        (result) =>
          [
            `Skills: ${result.count} (modo: ${result.mode}, proyecto: ${result.project ?? 'todos'})`,
            ...(result.no_match
              ? [`Sin coincidencias útiles (no_match): ${result.reason ?? 'unknown'}.`, ...result.suggested_queries.map((suggestion) => `  sugerencia: ${suggestion}`)]
              : result.results.map(
                  (item) =>
                    `- [${item.id}] ${item.name} (v${item.version}, ${item.scope}, ${item.status}) score=${item.score.toFixed(5)} strength=${item.strength.toFixed(2)} freshness=${item.freshness.min_fresh.toFixed(2)}${item.needs_refresh ? ' [necesita refresco]' : ''} — ${item.reason}`,
                )),
            '',
          ].join('\n'),
      );
    }
    case 'test': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill test requires a skill id.', 'Run "memorium skill test <id>".');
      }
      const query = stringValue(values, 'query');
      const queries = arrayOption(stringValue(values, 'queries'), 'queries');
      return run(
        (service) =>
          service.skillTest(id, {
            ...(query !== undefined ? { query } : {}),
            ...(queries !== undefined ? { queries } : {}),
          }),
        (result) =>
          [
            `Skill test ${result.passed ? 'superado' : 'fallido'} para ${result.skill.id} (${result.bytes}/${result.max_bytes} bytes).`,
            ...result.checks.map((check) => `  [${check.ok ? 'ok' : 'fallo'}] ${check.id}: ${check.detail}`),
            `  privacidad: ${result.privacy.clean ? 'limpia' : 'con incidencias'}`,
            '',
          ].join('\n'),
      );
    }
    case 'outcome': {
      const id = rest[0];
      const outcomeRaw = rest[1] ?? stringValue(values, 'outcome');
      const sourceRaw = stringValue(values, 'source');
      if (!id || !outcomeRaw || !sourceRaw) {
        throw new MemoriumError(
          'invalid_argument',
          'skill outcome requires <id> <outcome> --source <source>.',
          `Outcomes: ${SKILL_OUTCOMES.join(', ')}. Sources: ${SKILL_OUTCOME_SOURCES.join(', ')}.`,
        );
      }
      if (!(SKILL_OUTCOMES as readonly string[]).includes(outcomeRaw)) {
        throw new MemoriumError('invalid_argument', 'Invalid outcome.', `Use one of: ${SKILL_OUTCOMES.join(', ')}.`);
      }
      if (!(SKILL_OUTCOME_SOURCES as readonly string[]).includes(sourceRaw)) {
        throw new MemoriumError('invalid_argument', 'Invalid source.', `Use one of: ${SKILL_OUTCOME_SOURCES.join(', ')}.`);
      }
      const evidence = stringValue(values, 'evidence');
      const session = stringValue(values, 'session');
      const host = stringValue(values, 'host');
      const skillVersion = intValue(values, 'skill-version');
      const actorKey = stringValue(values, 'actor-key');
      return run(
        (service) =>
          service.skillReportOutcome(id, {
            outcome: outcomeRaw as (typeof SKILL_OUTCOMES)[number],
            source: sourceRaw as (typeof SKILL_OUTCOME_SOURCES)[number],
            ...(evidence !== undefined ? { evidence } : {}),
            ...(session !== undefined ? { sessionId: session } : {}),
            ...(host !== undefined ? { host } : {}),
            ...(skillVersion !== undefined ? { skillVersion } : {}),
            ...(actorKey !== undefined ? { actorKey } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Outcome ${result.outcome.outcome}/${result.outcome.source} registrado para ${result.skill.id} (peso ${result.outcome.weight.toFixed(2)}).`,
            `  fuerza: ${result.skill.strength.toFixed(3)} · actores positivos: ${result.skill.outcome_summary.positive_actors} · sesiones: ${result.skill.outcome_summary.positive_sessions} · consenso: ${result.skill.outcome_summary.consensus.toFixed(2)} · frescura: ${result.skill.freshness.state}`,
            ...(result.refresh_triggered ? ['  steps/checks refrescados por helped/passed con evidencia.'] : []),
            ...(result.stale_opened ? ['  stale reportado: la skill pide refresco (no se oculta ni se borra).'] : []),
            '',
          ].join('\n'),
      );
    }
    case 'candidates': {
      const decision = stringValue(values, 'decision');
      if (decision !== undefined && decision !== 'drafted' && decision !== 'dismissed') {
        throw new MemoriumError('invalid_argument', 'Invalid --decision.', 'Use drafted or dismissed.');
      }
      const dedupeKey = stringValue(values, 'dedupe-key');
      const evidence = stringValue(values, 'evidence');
      const project = stringValue(values, 'project');
      const status = stringValue(values, 'status');
      const limit = intValue(values, 'limit');
      return run(
        (service) =>
          service.skillCandidates({
            ...(dedupeKey !== undefined ? { dedupeKey } : {}),
            ...(evidence !== undefined ? { evidence } : {}),
            ...(decision !== undefined ? { decision } : {}),
            ...(project !== undefined ? { project } : {}),
            ...(status !== undefined ? { status: status as 'offered' | 'drafted' | 'dismissed' } : {}),
            ...(limit !== undefined ? { limit } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            ...(result.candidate
              ? [`Candidato ${result.candidate.id} (${result.candidate.dedupe_key}) estado ${result.candidate.status}${result.already_offered ? ' — ya ofertado antes' : ''}.`]
              : []),
            `Candidatos: ${result.count}`,
            ...result.candidates.map((candidate) => `- [${candidate.id}] ${candidate.dedupe_key} (${candidate.status})`),
            '',
          ].join('\n'),
      );
    }
    case 'promote': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill promote requires a skill id.', 'Run "memorium skill promote <id> --approve [--scope project|team|global|private]".');
      }
      const targetScope = scopeFromOption(stringValue(values, 'scope'));
      const reason = stringValue(values, 'reason');
      return run(
        (service) =>
          service.skillPromote(id, {
            approve: boolValue(values, 'approve'),
            ...(targetScope !== undefined ? { targetScope } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id} ${result.outcome === 'approved' ? `aprobada en ámbito ${result.skill.scope}` : 'sin cambios'}.`,
            `  evidence: requerida=${result.eligibility.evidence.required} ok=${result.eligibility.evidence.ok} actores=${result.eligibility.evidence.distinct_positive_actors}/${result.eligibility.evidence.min_positive_actors} éxito=${result.eligibility.evidence.weighted_success.toFixed(2)}`,
            `  gates: test=${result.eligibility.skill_test.ok ? 'ok' : 'fallo'} privacidad=${result.eligibility.privacy.ok ? 'limpia' : 'fallo'} conflictos=${result.eligibility.conflicts.open}`,
            '',
          ].join('\n'),
      );
    }
    case 'deprecate': {
      const id = rest[0];
      if (!id) {
        throw new MemoriumError('invalid_argument', 'skill deprecate requires a skill id.', 'Run "memorium skill deprecate <id> [--archive]".');
      }
      const reason = stringValue(values, 'reason');
      return run(
        (service) =>
          service.skillDeprecate(id, {
            archive: boolValue(values, 'archive'),
            ...(reason !== undefined ? { reason } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Skill ${result.skill.id}: ${result.outcome === 'unchanged' ? 'sin cambios' : result.outcome} (estado ${result.skill.status}).`,
            ...(result.reason ? [`  motivo: ${result.reason}`] : []),
            '',
          ].join('\n'),
      );
    }
    default:
      throw new MemoriumError(
        'invalid_argument',
        'Unknown skill subcommand.',
        'Use create, update, refresh, get, tree, search, test, outcome, candidates, promote, deprecate, import-md or export-md.',
      );
  }
}

function renderValueReceipt(result: ValueReceiptResult): string {
  const labels = t().stats;
  const english = getCliLang() === 'en';
  const own = result.own;
  const pctOrDash = (value: number | null): string => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
  const percent = (value: number): string => `${value.toFixed(1)}%`;
  const lines: string[] = [];
  lines.push(labels.title(result.project.label ?? result.project.filter ?? t().search.allProjects, result.window.days, result.window.from, result.window.to));
  const teamSample = result.team
    ? `active_actors=${result.sample.team.active_actors ?? 0} events=${result.sample.team.events ?? 0}`
    : english ? 'suppressed' : 'suprimido';
  lines.push(labels.sample(result.sample.own.events, teamSample));
  lines.push(labels.ownHeader());
  lines.push(
    labels.assistLine(
      own.assist.calls,
      own.assist.injected_tokens,
      own.assist.baseline_dump_tokens,
      own.assist.saved_tokens,
      own.assist.saved_percent,
      pctOrDash(own.assist.hit_rate),
      own.assist.no_match_calls,
    ),
  );
  lines.push(
    labels.searchLine(
      own.search.memory.hits,
      own.search.memory.no_matches,
      own.search.skill.hits,
      own.search.skill.no_matches,
      pctOrDash(own.search.combined.hit_rate),
    ),
  );
  const reasons = own.no_match.by_reason.map((item) => `${item.reason}=${item.count}`).join(', ');
  lines.push(labels.noMatchLine(own.no_match.count, pctOrDash(own.no_match.rate), reasons));
  if (own.skills.items.length === 0) {
    lines.push(labels.none());
  } else {
    lines.push(labels.skillsHeader());
    for (const skill of own.skills.items) {
      const name = skill.name ?? skill.slug ?? skill.skill_id;
      const breakEven = skill.break_even?.break_even_reuses;
      lines.push(
        labels.skillLine(
          name,
          skill.loads,
          skill.outcomes,
          skill.positive_outcomes,
          breakEven === null || breakEven === undefined ? '—' : String(breakEven),
        ),
      );
    }
  }
  lines.push(labels.teamHeader());
  if (!result.team) {
    lines.push(labels.teamSuppressed(result.suppression.min_active_actors));
  } else {
    lines.push(
      labels.teamLine(
        result.team.events,
        result.sample.team.active_actors ?? 0,
        result.team.assist.calls,
        result.team.assist.saved_tokens,
        result.team.assist.saved_percent,
        pctOrDash(result.team.assist.hit_rate),
      ),
    );
  }
  lines.push(labels.breakEvenHeader());
  lines.push(labels.estimateNote());
  for (const skill of result.skill_break_even.skills) {
    if (!skill.break_even) continue;
    const be = skill.break_even;
    lines.push(
      labels.breakEvenLine(
        skill.name ?? skill.slug ?? skill.skill_id,
        be.total_cost_tokens,
        be.saving_per_reuse_tokens,
        be.break_even_reuses === null ? '—' : String(be.break_even_reuses),
        be.recovered_estimate
          ? `${english ? 'yes' : 'sí'} (${percent(be.recovered_estimate_percent ?? 0)})`
          : english ? 'no' : 'no',
      ),
    );
  }
  lines.push(labels.basisHeader());
  lines.push(`  counts: ${result.basis.counts}`);
  lines.push(`  tokens: ${result.basis.tokens}`);
  lines.push(`  baseline_dump: ${result.basis.baseline_dump}`);
  lines.push(`  assist_savings: ${result.basis.assist_savings}`);
  lines.push(`  search_hit_rate: ${result.basis.search_hit_rate}`);
  lines.push(`  no_match_rate: ${result.basis.no_match_rate}`);
  lines.push(`  break_even: ${result.basis.break_even}`);
  lines.push('');
  return lines.join('\n');
}

function cmdStats(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    days: { type: 'string' },
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'stats');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      t().errors.unexpectedPositional('stats'),
      'Run "memorium stats --help".',
    );
  }
  const json = boolValue(values, 'json');
  const days = intValue(values, 'days');
  const project = stringValue(values, 'project');
  return withCliService(values, io, (service) => {
    const result = service.valueReceipt({
      ...(days !== undefined ? { days } : {}),
      ...(project !== undefined ? { project } : {}),
      ...(boolValue(values, 'all-projects') ? { allProjects: true } : {}),
    });
    if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    else io.stdout(renderValueReceipt(result));
    return 0;
  });
}

function cmdLedger(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, {
    'event-type': { type: 'string' },
    'entity-type': { type: 'string' },
    'entity-id': { type: 'string' },
    skill: { type: 'string' },
    'query-hash': { type: 'string' },
    session: { type: 'string' },
    actor: { type: 'string' },
    limit: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'ledger');
  const json = boolValue(values, 'json');
  const eventType = stringValue(values, 'event-type');
  const entityType = stringValue(values, 'entity-type');
  const entityId = stringValue(values, 'entity-id');
  const skillId = stringValue(values, 'skill');
  const queryHash = stringValue(values, 'query-hash');
  const sessionId = stringValue(values, 'session');
  const actorId = stringValue(values, 'actor');
  const limit = intValue(values, 'limit');
  return withCliService(values, io, (service) => {
    const result = service.ledger({
      ...(eventType !== undefined ? { eventType } : {}),
      ...(entityType !== undefined ? { entityType } : {}),
      ...(entityId !== undefined ? { entityId } : {}),
      ...(skillId !== undefined ? { skillId } : {}),
      ...(queryHash !== undefined ? { queryHash } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
      ...(actorId !== undefined ? { actorId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      const lines = [`Ledger: ${result.count} evento(s)`];
      for (const event of result.events) {
        const meta = JSON.stringify(event.metadata);
        lines.push(
          `- ${event.ts} ${event.event_type}${event.entity_id ? ` ${event.entity_type ?? 'entity'}=${event.entity_id}` : ''}${event.trigger ? ` trigger=${event.trigger}` : ''} ${meta}`,
        );
      }
      lines.push('');
      io.stdout(lines.join('\n'));
    }
    return 0;
  });
}

function cmdSettings(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, {
    set: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'settings');
  const json = boolValue(values, 'json');
  const raw = stringValue(values, 'set');
  return withCliService(values, io, (service) => {
    if (raw !== undefined) {
      let override: unknown;
      try {
        override = JSON.parse(raw) as unknown;
      } catch {
        throw new MemoriumError(
          'invalid_argument',
          '--set must be valid JSON.',
          'Example: memorium settings --set \'{"skill_freshness_half_lives_days":{"details":14}}\'',
        );
      }
      const settings = service.updateSettings(override);
      if (json) io.stdout(okOutput({ settings }, { workspace_id: service.workspaceId }));
      else io.stdout(`${JSON.stringify(settings, null, 2)}\n`);
      return 0;
    }
    const settings = service.settings;
    if (json) io.stdout(okOutput({ settings }, { workspace_id: service.workspaceId }));
    else io.stdout(`${JSON.stringify(settings, null, 2)}\n`);
    return 0;
  });
}

function cmdProject(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    name: { type: 'string' },
    'include-archived': { type: 'boolean' },
    confirm: { type: 'string' },
    force: { type: 'boolean' },
    purge: { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'project');
  const json = boolValue(values, 'json');
  const subcommand = positionals[0] ?? 'list';
  const allowedSubcommands = [
    'list',
    'alias',
    'aliases',
    'alias-remove',
    'rename',
    'archive',
    'unarchive',
    'delete',
  ] as const;
  if (!allowedSubcommands.includes(subcommand as (typeof allowedSubcommands)[number])) {
    throw new MemoriumError(
      'invalid_argument',
      'Unknown project subcommand.',
      'Use "memorium project <list|alias|aliases|alias-remove|rename|archive|unarchive|delete>".',
    );
  }
  const needOne = (sub: string, usage: string): string => {
    if (positionals.length !== 2) {
      throw new MemoriumError(
        'invalid_argument',
        `project ${sub} requires exactly one project argument.`,
        usage,
      );
    }
    return positionals[1] ?? '';
  };
  if (subcommand === 'list' && positionals.length > 1) {
    throw new MemoriumError(
      'invalid_argument',
      'project list does not accept extra positional arguments.',
      'Run "memorium project list [--include-archived]".',
    );
  }
  if (subcommand === 'alias' && positionals.length !== 2) {
    throw new MemoriumError(
      'invalid_argument',
      'project alias requires an alias argument.',
      'Run "memorium project alias <alias> --project <nombre>".',
    );
  }
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const service = new MemoryService({ repository: repo, cwd: io.cwd, env: io.env });
    if (subcommand === 'list') {
      const result = service.listProjects({
        includeArchived: boolValue(values, 'include-archived'),
      });
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        const lines = result.projects.map(
          (project) =>
            `- ${project.canonical_name} (${project.id}) · ${project.observation_count} observación(es)${project.archived_at ? ` · archivado ${project.archived_at}` : ''}`,
        );
        if (lines.length === 0) lines.push('Sin proyectos.');
        lines.push('');
        io.stdout(lines.join('\n'));
      }
      return 0;
    }
    if (subcommand === 'alias') {
      const projectName = stringValue(values, 'project');
      if (projectName === undefined) {
        throw new MemoriumError(
          'invalid_argument',
          'Missing --project for project alias.',
          'Run "memorium project alias <alias> --project <nombre>".',
        );
      }
      const result = service.addProjectAlias({
        alias: positionals[1] ?? '',
        project: projectName,
      });
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        io.stdout(
          `Alias "${result.alias}" ${result.added ? 'añadido' : 'ya existía'} para el proyecto "${result.project.canonical_name}".\n`,
        );
      }
      return 0;
    }
    if (subcommand === 'aliases') {
      const projectRef = needOne('aliases', 'Run "memorium project aliases <nombre|id>".');
      const result = service.listProjectAliases(projectRef);
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        const lines = result.aliases.map(
          (alias) => `- ${alias.alias} (${alias.kind}) · ${alias.created_at}`,
        );
        if (lines.length === 0) lines.push(`El proyecto "${result.project.canonical_name}" no tiene alias.`);
        lines.push('');
        io.stdout(lines.join('\n'));
      }
      return 0;
    }
    if (subcommand === 'alias-remove') {
      const alias = needOne(
        'alias-remove',
        'Run "memorium project alias-remove <alias> --project <nombre>".',
      );
      const projectName = stringValue(values, 'project');
      if (projectName === undefined) {
        throw new MemoriumError(
          'invalid_argument',
          'Missing --project for project alias-remove.',
          'Run "memorium project alias-remove <alias> --project <nombre>".',
        );
      }
      const result = service.removeProjectAlias(projectName, { alias });
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        io.stdout(`Alias "${result.alias}" eliminado del proyecto.\n`);
      }
      return 0;
    }
    if (subcommand === 'rename') {
      const projectRef = needOne('rename', 'Run "memorium project rename <nombre|id> --name <nuevo>".');
      const name = stringValue(values, 'name');
      if (name === undefined) {
        throw new MemoriumError(
          'invalid_argument',
          'Missing --name for project rename.',
          'Run "memorium project rename <nombre|id> --name <nuevo>".',
        );
      }
      const result = service.renameProject(projectRef, { name });
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        io.stdout(
          result.renamed
            ? `Proyecto renombrado: "${result.previous_name}" -> "${result.project.canonical_name}".\n`
            : `El proyecto ya se llama "${result.project.canonical_name}".\n`,
        );
      }
      return 0;
    }
    if (subcommand === 'archive' || subcommand === 'unarchive') {
      const projectRef = needOne(subcommand, `Run "memorium project ${subcommand} <nombre|id>".`);
      const result = service.archiveProject(projectRef, {
        archived: subcommand === 'archive',
      });
      if (json) {
        io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      } else {
        if (!result.changed) {
          io.stdout(
            `El proyecto "${result.project.canonical_name}" ya estaba ${subcommand === 'archive' ? 'archivado' : 'desarchivado'}.\n`,
          );
        } else {
          io.stdout(
            `Proyecto "${result.project.canonical_name}" ${subcommand === 'archive' ? 'archivado' : 'desarchivado'}.\n`,
          );
        }
      }
      return 0;
    }
    const projectRef = needOne(
      'delete',
      'Run "memorium project delete <nombre|id> --confirm <nombre> [--force|--purge]".',
    );
    const confirm = stringValue(values, 'confirm');
    if (confirm === undefined) {
      throw new MemoriumError(
        'invalid_argument',
        'Missing --confirm for project delete.',
        'Pass --confirm with the exact project canonical name; for non-empty projects add --force or --purge.',
      );
    }
    const result = service.deleteProject(projectRef, {
      confirm,
      force: boolValue(values, 'force') || boolValue(values, 'purge'),
    });
    if (json) {
      io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    } else {
      io.stdout(
        result.mode === 'purged'
          ? `Proyecto "${result.canonical_name}" purgado: observaciones=${result.deleted_counts.observations}, skills=${result.deleted_counts.skills}, contextos=${result.deleted_counts.project_contexts}, reglas=${result.deleted_counts.decision_rules}, prompts=${result.deleted_counts.prompts}.\n`
          : `Proyecto vacío "${result.canonical_name}" eliminado.\n`,
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function passphraseForBackup(values: Values, io: CliIO): string {
  const explicitFile = stringValue(values, 'passphrase-file');
  if (explicitFile !== undefined) {
    if (!fs.existsSync(explicitFile)) {
      throw new MemoriumError(
        'invalid_argument',
        'Passphrase file not found.',
        'Check the --passphrase-file path; passphrases are never accepted in argv.',
      );
    }
    const text = fs.readFileSync(explicitFile, 'utf8').trim();
    if (text.length > 0) return text;
  }
  const envPass = io.env.MEMORIUM_BACKUP_PASSPHRASE;
  if (envPass && envPass.length > 0) return envPass;
  const envFile = io.env.MEMORIUM_BACKUP_PASSPHRASE_FILE;
  if (envFile && envFile.length > 0 && fs.existsSync(envFile)) {
    const text = fs.readFileSync(envFile, 'utf8').trim();
    if (text.length > 0) return text;
  }
  if (boolValue(values, 'passphrase-stdin')) {
    const text = io.readStdin().trim();
    if (text.length > 0) return text;
  }
  throw new MemoriumError(
    'invalid_argument',
    'Backup passphrase is missing.',
    'Use MEMORIUM_BACKUP_PASSPHRASE, MEMORIUM_BACKUP_PASSPHRASE_FILE, --passphrase-file <fichero> or --passphrase-stdin. Never pass it in argv.',
  );
}

function openLocalGovernance(
  values: Values,
  io: CliIO,
  options: { useWorkspace?: boolean; allowEmpty?: boolean } = {},
): { dataDir: string; db: SqliteDatabase; repo: SqliteRepository; governance: GovernanceService } {
  const dataDir = dataDirFrom(values, io);
  ensurePrivateDir(dataDir);
  const dbPath = databasePathForDataDir(dataDir);
  const db = new SqliteDatabase(dbPath);
  ensurePrivateFile(dbPath);
  const repo = new SqliteRepository(db);
  const workspaceSlug = options.useWorkspace === false ? undefined : stringValue(values, 'workspace');
  const governance = new GovernanceService({
    repository: repo,
    ...(workspaceSlug !== undefined ? { workspaceSlug } : {}),
    localAdmin: true,
    dataDir,
    env: io.env,
    ...(options.allowEmpty ? { noDefaultWorkspace: true } : {}),
  });
  return { dataDir, db, repo, governance };
}

async function cmdServe(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    host: { type: 'string' },
    port: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'serve');
  if (positionals.length > 0) {
    throw new MemoriumError('invalid_argument', 'Unexpected positional argument for serve.', 'Run "memorium serve --help".');
  }
  const dataDir = dataDirFrom(values, io);
  const host = stringValue(values, 'host');
  const port = intValue(values, 'port');
  if (port !== undefined && (port < 0 || port > 65535)) {
    throw new MemoriumError('invalid_argument', 'Port must be between 0 and 65535.', 'Use --port 8787 or omit it.');
  }
  const server = await startMemoriumServer({
    dataDir,
    env: io.env,
    logRequests: true,
    ...(host !== undefined ? { host } : {}),
    ...(port !== undefined ? { port } : {}),
  });
  io.stdout(
    `${JSON.stringify({
      ok: true,
      data: {
        url: server.url,
        host: server.host,
        port: server.port,
        bootstrap_token_file: server.bootstrapTokenFile ? path.basename(server.bootstrapTokenFile) : null,
        tls: server.config.cookieSecure ? 'secure_cookies' : 'behind_reverse_proxy_required',
      },
      meta: { version: MEMORIUM_VERSION },
    })}\n`,
  );
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
  });
  await server.close();
  return 0;
}

function openDashboardUrl(url: string, io: CliIO): void {
  try {
    let command: string;
    let args: string[];
    if (process.platform === 'win32') {
      command = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }
    const child = spawn(command, args, { stdio: 'ignore', detached: true, env: io.env });
    child.on('error', () => {
      io.stderr('No se pudo abrir el navegador automáticamente. Abre la URL del dashboard manualmente.\n');
    });
    child.unref();
  } catch {
    io.stderr('No se pudo abrir el navegador automáticamente. Abre la URL del dashboard manualmente.\n');
  }
}

async function cmdDashboard(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    host: { type: 'string' },
    port: { type: 'string' },
    open: { type: 'boolean' },
    'no-open': { type: 'boolean' },
    workspace: { type: 'string' },
    project: { type: 'string' },
    'no-auth': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'dashboard');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'Unexpected positional argument for dashboard.',
      'Run "memorium dashboard --help".',
    );
  }
  if (boolValue(values, 'open') && boolValue(values, 'no-open')) {
    throw new MemoriumError(
      'invalid_argument',
      'Use either --open or --no-open, not both.',
      'Pick one of the two flags.',
    );
  }
  const dataDir = dataDirFrom(values, io);
  const hostRaw = stringValue(values, 'host') ?? io.env.MEMORIUM_DASHBOARD_HOST?.trim() ?? '127.0.0.1';
  const host = hostRaw.replace(/^\[|\]$/g, '').trim();
  if (!host || !/^[A-Za-z0-9.:-]+$/.test(host)) {
    throw new MemoriumError(
      'invalid_argument',
      'Invalid --host value.',
      'Use a hostname or IP literal such as 127.0.0.1, localhost, ::1 or 0.0.0.0.',
    );
  }
  const port = intValue(values, 'port') ?? (Number(io.env.MEMORIUM_DASHBOARD_PORT) > 0 ? Number(io.env.MEMORIUM_DASHBOARD_PORT) : 8788);
  if (port < 0 || port > 65535) {
    throw new MemoriumError('invalid_argument', 'Port must be between 0 and 65535.', 'Use --port 8788 or --port 0 for an ephemeral port.');
  }
  const workspaceSlug = stringValue(values, 'workspace')?.trim() || undefined;
  const projectName = stringValue(values, 'project')?.trim() || undefined;
  const json = boolValue(values, 'json');
  const loopback = isLoopbackHost(host);
  const noAuth = boolValue(values, 'no-auth');
  const dashboardLocalAuth = loopback && !noAuth;
  const explicitOpen = boolValue(values, 'open');
  const noOpen = boolValue(values, 'no-open');
  const wantsOpen = explicitOpen ? true : noOpen ? false : (!json && Boolean(process.stdout.isTTY));
  const envRate = Number(io.env.MEMORIUM_RATE_LIMIT_PER_MINUTE);
  const server = await startMemoriumServer({
    dataDir,
    env: io.env,
    host,
    port,
    logRequests: false,
    autoBootstrap: !dashboardLocalAuth,
    dashboardLocalAuth,
    ...(workspaceSlug !== undefined ? { dashboardWorkspace: workspaceSlug } : {}),
    ...(projectName !== undefined ? { dashboardProject: projectName } : {}),
    ...(!(Number.isFinite(envRate) && envRate > 0) ? { rateLimitPerMinute: 1200 } : {}),
  });
  const dashboardUrl = `${server.url}/dashboard`;
  if (json) {
    io.stdout(
      okOutput(
        {
          url: server.url,
          dashboard_url: dashboardUrl,
          api_url: `${server.url}/api/v1`,
          host: server.host,
          port: server.port,
          data_dir: dataDir,
          local_auth: dashboardLocalAuth,
          workspace: dashboardLocalAuth ? (workspaceSlug ?? 'personal') : null,
          project: projectName ?? null,
          bootstrap_token_file: server.bootstrapTokenFile ? path.basename(server.bootstrapTokenFile) : null,
          open_browser: Boolean(wantsOpen && !json),
        },
        { version: MEMORIUM_VERSION },
      ),
    );
  } else {
    io.stdout(
      [
        `Dashboard MemoriuM: ${dashboardUrl}`,
        `API local: ${server.url}/api/v1`,
        dashboardLocalAuth
          ? 'Autenticación local automática en loopback (sesión de UI con rol owner del workspace local).'
          : 'Autenticación local desactivada: inicia sesión en el dashboard con token de API o bootstrap.',
        server.bootstrapTokenFile ? `Bootstrap token de un solo uso: ${server.bootstrapTokenFile}` : null,
        projectName ? `Proyecto inicial: ${projectName}` : null,
        'Pulsa Ctrl+C para detener el servidor.',
        '',
      ]
        .filter((line): line is string => line !== null)
        .join('\n'),
    );
  }
  if (wantsOpen && !json) openDashboardUrl(dashboardUrl, io);
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
    process.once('SIGBREAK', finish);
  });
  await server.close();
  return 0;
}

function renderAutomationRun(result: AutomationRunResult): string {
  const lines = [
    `automatización ${result.enabled ? 'ejecutada' : 'deshabilitada'} (${result.trigger}${result.dry_run ? ', dry-run' : ''}) workspace=${result.workspace_id}`,
    `política preset=${result.policy.preset} v${result.policy.version} scopes=${result.policy.allowed_scopes.join(',')}`,
    `decisiones: resueltas=${result.counts.resolved} planificadas=${result.counts.planned} omitidas=${result.counts.skipped} fallidas=${result.counts.failed}`,
  ];
  for (const decision of result.decisions) {
    lines.push(
      `  ${decision.decision_id ? '✓' : '·'} [${decision.queue}] ${decision.item_id} · ${decision.action} (${decision.rule_id}, conf=${decision.confidence}) — ${decision.reason}`,
    );
  }
  const remaining = Object.entries(result.remaining);
  if (remaining.length > 0) {
    lines.push(`pendiente: ${remaining.map(([queue, count]) => `${queue}=${count}`).join(', ')}`);
  }
  return lines.join('\n');
}

function renderAutomationInbox(result: Record<string, unknown>): string {
  const items = Array.isArray(result.items) ? (result.items as Array<Record<string, unknown>>) : [];
  const counts = (result.counts ?? {}) as Record<string, number>;
  const lines = [
    `bandeja workspace=${String(result.workspace_id)} total=${String(result.total)} (${Object.entries(counts).map(([q, c]) => `${q}=${c}`).join(', ') || 'vacía'})`,
  ];
  for (const item of items) {
    lines.push(
      `  [${String(item.queue)}] ${String(item.id)} · ${String(item.title)} · modo=${String(item.mode)} acciones=${Array.isArray(item.actions) ? item.actions.join('|') : ''} lease=${item.lease ? String((item.lease as Record<string, unknown>).status) : '—'}`,
    );
  }
  return lines.join('\n');
}

function renderAutomationStatus(result: Record<string, unknown>): string {
  const automation = (result.automation ?? {}) as Record<string, unknown>;
  const queues = (result.queues ?? {}) as Record<string, { mode?: string; pending?: number; claimable?: number; claimed?: number }>;
  const lines = [
    `automatización workspace=${String(result.workspace_id)} enabled=${String(automation.enabled)} preset=${String(automation.preset)} v${String(automation.version)}`,
    `scopes=${Array.isArray(automation.allowed_scopes) ? automation.allowed_scopes.join(',') : ''} lease=${String(automation.lease_seconds)}s max_claims=${String(automation.max_claims)}`,
  ];
  for (const [queue, info] of Object.entries(queues)) {
    lines.push(`  ${queue}: modo=${info.mode} pendientes=${info.pending} reclamables=${info.claimable} reclamados=${info.claimed}`);
  }
  return lines.join('\n');
}

async function cmdAutomation(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    queue: { type: 'string' },
    project: { type: 'string' },
    limit: { type: 'string' },
    set: { type: 'string' },
    'dry-run': { type: 'boolean' },
    loop: { type: 'boolean' },
    interval: { type: 'string' },
    'max-items': { type: 'string' },
  });
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'automation');
  if (positionals.length > 1) {
    throw new MemoriumError('invalid_argument', 'Unexpected positional argument for automation.', 'Run "memorium automation --help".');
  }
  if (sub !== 'status' && sub !== 'inbox' && sub !== 'run' && sub !== 'policy') {
    throw new MemoriumError('invalid_argument', 'Unknown automation subcommand.', 'Use status, inbox, run or policy.');
  }
  const json = boolValue(values, 'json');
  if (sub === 'run') {
    const dataDir = dataDirFrom(values, io);
    const { db, governance } = openLocalGovernance(values, io);
    try {
      const queues = listValue(stringValue(values, 'queue')) as AutomationCategory[] | undefined;
      const dryRun = boolValue(values, 'dry-run');
      const maxItems = intValue(values, 'max-items');
      const workspaceId = governance.workspaceId;
      const actorId = governance.actorId;
      const runOnce = (trigger: AutomationRunTrigger): AutomationRunResult =>
        runDeterministicAutomation({
          repository: governance.repo,
          workspaceId,
          trigger,
          dryRun,
          ...(queues && queues.length > 0 ? { queues } : {}),
          ...(maxItems !== undefined ? { maxItems } : {}),
          triggeredByActorId: actorId,
          sharedTransport: false,
          strictPrivacy: false,
          dataDir,
          cwd: io.cwd,
          env: io.env,
        });
      if (!boolValue(values, 'loop')) {
        const result = runOnce('cli');
        if (json) io.stdout(okOutput(result));
        else io.stdout(`${renderAutomationRun(result)}\n`);
        return 0;
      }
      if (dryRun) {
        throw new MemoriumError('invalid_argument', '--loop cannot be combined with --dry-run.', 'Run a single dry-run pass or a real worker loop.');
      }
      const intervalSeconds = intValue(values, 'interval') ?? 60;
      if (intervalSeconds < 1 || intervalSeconds > 86_400) {
        throw new MemoriumError('invalid_argument', '--interval must be between 1 and 86400 seconds.', 'Use a positive integer interval.');
      }
      let stopped = false;
      let resolveStop: (() => void) | null = null;
      const stopPromise = new Promise<void>((resolve) => {
        resolveStop = resolve;
      });
      const onSignal = (): void => {
        stopped = true;
        resolveStop?.();
      };
      process.once('SIGINT', onSignal);
      process.once('SIGTERM', onSignal);
      process.once('SIGBREAK', onSignal);
      try {
        while (!stopped) {
          const result = runOnce('worker');
          if (json) io.stdout(`${JSON.stringify({ ok: true, data: result, meta: {} })}\n`);
          else io.stdout(`${renderAutomationRun(result)}\n`);
          if (stopped) break;
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, intervalSeconds * 1_000);
            stopPromise.then(() => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
      } finally {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        process.removeListener('SIGBREAK', onSignal);
      }
      return 0;
    } finally {
      db.close();
    }
  }
  const dataDir = dataDirFrom(values, io);
  const { db, governance } = openLocalGovernance(values, io);
  try {
    const work = new AutomationService({
      repository: governance.repo,
      workspaceId: governance.workspaceId,
      ...(governance.actorId !== null ? { actorId: governance.actorId } : {}),
      localAdmin: true,
      role: 'owner',
      authKind: 'local',
      sharedTransport: false,
      strictPrivacy: false,
      dataDir,
      cwd: io.cwd,
      env: io.env,
    });
    if (sub === 'status') {
      const result = work.status('human');
      if (json) io.stdout(okOutput(result));
      else io.stdout(`${renderAutomationStatus(result)}\n`);
      return 0;
    }
    if (sub === 'inbox') {
      const queues = listValue(stringValue(values, 'queue')) as AutomationCategory[] | undefined;
      const project = stringValue(values, 'project');
      const limit = intValue(values, 'limit');
      const result = work.inbox({
        view: 'human',
        ...(queues && queues.length > 0 ? { queues } : {}),
        ...(project !== undefined ? { project } : {}),
        ...(limit !== undefined ? { limit } : {}),
      });
      if (json) io.stdout(okOutput(result));
      else io.stdout(`${renderAutomationInbox(result as unknown as Record<string, unknown>)}\n`);
      return 0;
    }
    const raw = stringValue(values, 'set');
    const workspaceRef = stringValue(values, 'workspace');
    if (raw === undefined) {
      const result = {
        workspace_id: work.workspaceId,
        settings_version: work.settings.automation.version,
        automation: work.automationSettings,
      };
      if (json) io.stdout(okOutput(result));
      else io.stdout(`${JSON.stringify(result, null, 2)}\n`);
      return 0;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new MemoriumError(
        'invalid_argument',
        '--set must be valid JSON.',
        'Example: memorium automation policy --set \'{"preset":"personal"}\'',
      );
    }
    const automationOverride =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && 'automation' in parsed
        ? (parsed as Record<string, unknown>).automation
        : parsed;
    const updated = governance.updateWorkspaceSettings({ automation: automationOverride }, workspaceRef);
    const result = {
      workspace_id: updated.workspace_id,
      workspace_slug: updated.workspace_slug,
      changed_keys: updated.changed_keys,
      settings_version: updated.settings.automation.version,
      automation: updated.settings.automation,
    };
    if (json) io.stdout(okOutput(result));
    else io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } finally {
    db.close();
  }
}

async function cmdBackup(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    out: { type: 'string' },
    'passphrase-file': { type: 'string' },
    'passphrase-stdin': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'backup');
  if (positionals.length > 0) {
    throw new MemoriumError('invalid_argument', 'Unexpected positional argument for backup.', 'Run "memorium backup --help".');
  }
  const dataDir = dataDirFrom(values, io);
  const passphrase = passphraseForBackup(values, io);
  const out = stringValue(values, 'out');
  const nowFn = (): Date => new Date();
  const result = await createBackup({
    dataDir,
    passphrase,
    now: nowFn,
    ...(out !== undefined ? { outPath: out } : {}),
  });
  if (boolValue(values, 'json')) {
    io.stdout(okOutput(result, { file: result.file, checksum: result.manifest.encrypted_sha256 }));
  } else {
    io.stdout(
      [
        `backup creado: ${result.file}`,
        `manifest: ${result.manifest_file}`,
        `sha256 (cifrado): ${result.manifest.encrypted_sha256}`,
        `sha256 (snapshot): ${result.manifest.database_sha256}`,
        `esquema SQLite: v${result.manifest.sqlite_schema_version}`,
        '',
      ].join('\n'),
    );
  }
  return 0;
}

function cmdRestore(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    'passphrase-file': { type: 'string' },
    'passphrase-stdin': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'restore');
  const backupPath = positionals[0];
  if (!backupPath) {
    throw new MemoriumError('invalid_argument', 'Missing backup path.', 'Run "memorium restore <archivo.mrmbk>".');
  }
  if (positionals.length > 1) {
    throw new MemoriumError('invalid_argument', 'Unexpected positional arguments for restore.', 'Pass a single backup path.');
  }
  const dataDir = dataDirFrom(values, io);
  const passphrase = passphraseForBackup(values, io);
  const result = restoreBackup({ dataDir, backupPath, passphrase });
  if (boolValue(values, 'json')) {
    io.stdout(okOutput(result, { restored: true }));
  } else {
    io.stdout(
      [
        'backup restaurado y validado',
        `esquema SQLite: v${result.schema_version}`,
        `sha256 snapshot: ${result.database_sha256}`,
        `base previa conservada: ${result.previous_database_saved ? 'sí' : 'no'}`,
        '',
      ].join('\n'),
    );
  }
  return 0;
}

function cmdWorkspace(args: string[], io: CliIO): number {
  const options: OptionMap = {
    workspace: { type: 'string' },
    slug: { type: 'string' },
    name: { type: 'string' },
    kind: { type: 'string' },
    'owner-key': { type: 'string' },
    'owner-name': { type: 'string' },
    'no-bootstrap': { type: 'boolean' },
    'actor-key': { type: 'string' },
    'expires-minutes': { type: 'string' },
    set: { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'workspace');
  const json = boolValue(values, 'json');
  if (sub === 'create') {
    const { db, governance } = openLocalGovernance(values, io, { useWorkspace: false, allowEmpty: true });
    try {
      const result = governance.createWorkspace({
        slug: stringValue(values, 'slug') ?? '',
        name: stringValue(values, 'name') ?? '',
        ...(stringValue(values, 'kind') !== undefined ? { kind: stringValue(values, 'kind') as never } : {}),
        ...(stringValue(values, 'owner-key') !== undefined ? { ownerKey: stringValue(values, 'owner-key') } : {}),
        ...(stringValue(values, 'owner-name') !== undefined ? { ownerName: stringValue(values, 'owner-name') } : {}),
        bootstrap: !boolValue(values, 'no-bootstrap'),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: (result.workspace as { id?: string }).id ?? null }));
      else {
        io.stdout(
          [
            `workspace creado: ${String((result.workspace as { slug?: string }).slug ?? '')} (${String((result.workspace as { id?: string }).id ?? '')})`,
            `owner: ${result.owner.actor_key} (${result.owner.actor_id}) rol owner`,
            result.bootstrap_token
              ? `bootstrap token (se muestra una sola vez, un solo uso): ${result.bootstrap_token}`
              : 'sin bootstrap token (--no-bootstrap)',
            '',
          ].join('\n'),
        );
      }
      return 0;
    } finally {
      db.close();
    }
  }
  if (sub === 'list') {
    const { db, governance } = openLocalGovernance(values, io, { useWorkspace: false, allowEmpty: true });
    try {
      const result = governance.listWorkspaces();
      if (json) io.stdout(okOutput(result));
      else io.stdout(`${result.workspaces.map((ws) => `${String(ws.slug)} (${String(ws.kind)}, ${String(ws.actor_count)} actores) id=${String(ws.id)}`).join('\n')}\n`);
      return 0;
    } finally {
      db.close();
    }
  }
  if (sub === 'bootstrap') {
    const { db, governance } = openLocalGovernance(values, io, { useWorkspace: false });
    try {
      const result = governance.createBootstrapToken({
        ...(stringValue(values, 'workspace') !== undefined ? { workspaceRef: stringValue(values, 'workspace') } : {}),
        ...(stringValue(values, 'actor-key') !== undefined ? { actorKey: stringValue(values, 'actor-key') } : {}),
        ...(intValue(values, 'expires-minutes') !== undefined ? { expiresMinutes: intValue(values, 'expires-minutes') } : {}),
      });
      if (json) io.stdout(okOutput(result));
      else io.stdout(`bootstrap token (se muestra una sola vez): ${result.bootstrap_token}\nexpira: ${result.expires_at}\nworkspace: ${result.workspace_slug}\n`);
      return 0;
    } finally {
      db.close();
    }
  }
  if (sub === 'settings') {
    const raw = stringValue(values, 'set');
    if (raw === undefined) {
      throw new MemoriumError('invalid_argument', 'Missing --set JSON.', 'Pass --set \'{"global_sharing_enabled":true}\'.');
    }
    let overrides: unknown;
    try {
      overrides = JSON.parse(raw);
    } catch {
      throw new MemoriumError('invalid_argument', 'Invalid JSON in --set.', 'Pass a JSON object with workspace settings overrides.');
    }
    const { db, governance } = openLocalGovernance(values, io, { useWorkspace: false });
    try {
      const workspaceRef = stringValue(values, 'workspace');
      const result = governance.updateWorkspaceSettings(
        overrides,
        workspaceRef,
      );
      if (json) io.stdout(okOutput(result));
      else io.stdout(`settings actualizados en ${result.workspace_slug}: ${result.changed_keys.join(', ')}\n`);
      return 0;
    } finally {
      db.close();
    }
  }
  throw new MemoriumError('invalid_argument', 'Unknown workspace subcommand.', 'Use create, list, bootstrap or settings.');
}

function cmdMembership(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    'actor-key': { type: 'string' },
    'actor-name': { type: 'string' },
    role: { type: 'string' },
    'actor-kind': { type: 'string' },
    'actor-id': { type: 'string' },
  });
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'membership');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    let result: unknown;
    if (sub === 'add') {
      result = governance.addMembership({
        actorKey: stringValue(values, 'actor-key') ?? '',
        role: (stringValue(values, 'role') ?? '') as never,
        ...(stringValue(values, 'actor-name') !== undefined ? { actorName: stringValue(values, 'actor-name') } : {}),
        ...(stringValue(values, 'actor-kind') !== undefined ? { actorKind: stringValue(values, 'actor-kind') as never } : {}),
      });
    } else if (sub === 'list') {
      result = governance.listMemberships();
    } else if (sub === 'remove') {
      result = governance.removeMembership({
        ...(stringValue(values, 'actor-key') !== undefined ? { actorKey: stringValue(values, 'actor-key') } : {}),
        ...(stringValue(values, 'actor-id') !== undefined ? { actorId: stringValue(values, 'actor-id') } : {}),
      });
    } else {
      throw new MemoriumError('invalid_argument', 'Unknown membership subcommand.', 'Use add, list or remove.');
    }
    if (json) io.stdout(okOutput(result));
    else io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } finally {
    db.close();
  }
}

function cmdToken(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    'actor-key': { type: 'string' },
    'actor-name': { type: 'string' },
    role: { type: 'string' },
    label: { type: 'string' },
    'expires-days': { type: 'string' },
    'expires-at': { type: 'string' },
    scopes: { type: 'string' },
    id: { type: 'string' },
    prefix: { type: 'string' },
  });
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'token');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    let result: unknown;
    if (sub === 'create') {
      const rawScopes = stringValue(values, 'scopes');
      let scopes: unknown;
      if (rawScopes !== undefined) {
        try {
          scopes = JSON.parse(rawScopes);
        } catch {
          throw new MemoriumError('invalid_argument', 'Invalid JSON in --scopes.', 'Pass a JSON object like {"profile":"agent","scopes":["project","team"]}.');
        }
      }
      result = governance.createToken({
        actorKey: stringValue(values, 'actor-key') ?? '',
        role: (stringValue(values, 'role') ?? '') as never,
        ...(stringValue(values, 'actor-name') !== undefined ? { actorName: stringValue(values, 'actor-name') } : {}),
        ...(stringValue(values, 'label') !== undefined ? { label: stringValue(values, 'label') } : {}),
        ...(Number(stringValue(values, 'expires-days')) > 0 ? { expiresInDays: Number(stringValue(values, 'expires-days')) } : {}),
        ...(stringValue(values, 'expires-at') !== undefined ? { expiresAt: stringValue(values, 'expires-at') } : {}),
        ...(scopes !== undefined ? { scopes } : {}),
      });
      if (json) io.stdout(okOutput(result));
      else {
        const created = result as { token: string; token_meta: { prefix: string; id: string; expires_at: string | null }; actor: { actor_key: string; role: string } };
        io.stdout(
          [
            `token creado para ${created.actor.actor_key} (${created.actor.role}); prefijo ${created.token_meta.prefix}; id ${created.token_meta.id}`,
            `token (se muestra UNA sola vez): ${created.token}`,
            `expira: ${created.token_meta.expires_at ?? 'sin expiración'}`,
            '',
          ].join('\n'),
        );
      }
    } else if (sub === 'list') {
      result = governance.listTokens();
      if (json) io.stdout(okOutput(result));
      else {
        const listed = result as { tokens: Array<{ id: string; prefix: string; actor_id: string; scopes: unknown; revoked_at: string | null; expires_at: string | null }> };
        io.stdout(`${listed.tokens.map((t) => `${t.id} prefix=${t.prefix} actor=${t.actor_id} revoked=${t.revoked_at ?? 'no'} expires=${t.expires_at ?? 'never'} scopes=${JSON.stringify(t.scopes)}`).join('\n')}\n`);
      }
    } else if (sub === 'revoke') {
      result = governance.revokeToken({
        ...(stringValue(values, 'id') !== undefined ? { tokenId: stringValue(values, 'id') } : {}),
        ...(stringValue(values, 'prefix') !== undefined ? { prefix: stringValue(values, 'prefix') } : {}),
      });
      if (json) io.stdout(okOutput(result));
      else io.stdout(`token revocado: ${(result as { token: { id: string; revoked_at: string | null } }).token.id} (${(result as { token: { revoked_at: string | null } }).token.revoked_at ?? 'ya estaba revocado'})\n`);
    } else {
      throw new MemoriumError('invalid_argument', 'Unknown token subcommand.', 'Use create, list or revoke.');
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdApproval(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    status: { type: 'string' },
    'entity-type': { type: 'string' },
    'entity-id': { type: 'string' },
    decision: { type: 'string' },
    reason: { type: 'string' },
    limit: { type: 'string' },
  });
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'approval');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    let result: unknown;
    if (sub === 'list') {
      result = governance.listApprovals({
        ...(stringValue(values, 'status') !== undefined ? { status: stringValue(values, 'status') as never } : {}),
        ...(stringValue(values, 'entity-type') !== undefined ? { entityType: stringValue(values, 'entity-type') } : {}),
        ...(stringValue(values, 'entity-id') !== undefined ? { entityId: stringValue(values, 'entity-id') } : {}),
        ...(intValue(values, 'limit') !== undefined ? { limit: intValue(values, 'limit') } : {}),
      });
    } else if (sub === 'decide') {
      const id = positionals[1];
      if (!id) throw new MemoriumError('invalid_argument', 'Missing approval id.', 'Run "memorium approval decide <approval_id> --decision approve|reject".');
      result = governance.decideApproval({
        id,
        decision: (stringValue(values, 'decision') ?? '') as never,
        ...(stringValue(values, 'reason') !== undefined ? { reason: stringValue(values, 'reason') } : {}),
      });
    } else {
      throw new MemoriumError('invalid_argument', 'Unknown approval subcommand.', 'Use list or decide.');
    }
    if (json) io.stdout(okOutput(result));
    else io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } finally {
    db.close();
  }
}

function cmdPrivacy(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    status: { type: 'string' },
    decision: { type: 'string' },
    reason: { type: 'string' },
    limit: { type: 'string' },
  });
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'privacy');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    let result: unknown;
    if (sub === 'list') {
      result = governance.listPrivacyReviews({
        ...(stringValue(values, 'status') !== undefined ? { status: stringValue(values, 'status') as never } : {}),
        ...(intValue(values, 'limit') !== undefined ? { limit: intValue(values, 'limit') } : {}),
      });
    } else if (sub === 'scan') {
      const entityType = positionals[1];
      const entityId = positionals[2];
      if (!entityType || !entityId) {
        throw new MemoriumError('invalid_argument', 'Missing entity type or id.', 'Use "memorium privacy scan <observation|skill> <entity_id>".');
      }
      result = governance.scanPrivacy({ entityType, entityId });
    } else if (sub === 'decide') {
      const reviewId = positionals[1];
      const decision = stringValue(values, 'decision');
      if (!reviewId || !decision) {
        throw new MemoriumError('invalid_argument', 'Missing review id or decision.', 'Use "memorium privacy decide <review_id> --decision redact|keep|suppress".');
      }
      result = governance.decidePrivacy({
        reviewId,
        decision: decision as never,
        ...(stringValue(values, 'reason') !== undefined ? { reason: stringValue(values, 'reason') } : {}),
      });
    } else {
      throw new MemoriumError('invalid_argument', 'Unknown privacy subcommand.', 'Use list, scan or decide.');
    }
    if (json) io.stdout(okOutput(result));
    else io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } finally {
    db.close();
  }
}

function cmdForgetSubject(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    workspace: { type: 'string' },
    'dry-run': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'forget-subject');
  const subject = positionals[0];
  if (!subject) {
    throw new MemoriumError('invalid_argument', 'Missing subject.', 'Use "memorium forget-subject <subject>".');
  }
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    const result = governance.forgetSubject({ subject, dryRun: boolValue(values, 'dry-run') });
    if (json) io.stdout(okOutput(result));
    else {
      io.stdout(
        [
          `${result.dry_run ? 'simulación' : 'purga completada'} (subject_hash ${result.subject_hash.slice(0, 12)}…)`,
          `observaciones=${result.counts.observations} skills=${result.counts.skills} prompts=${result.counts.prompts} evidencia_outcomes=${result.counts.outcome_evidence}`,
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

function cmdAudit(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, {
    workspace: { type: 'string' },
    limit: { type: 'string' },
    'after-seq': { type: 'string' },
    'no-verify': { type: 'boolean' },
    verify: { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'audit');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    const result = governance.auditLog({
      ...(intValue(values, 'limit') !== undefined ? { limit: intValue(values, 'limit') } : {}),
      ...(intValue(values, 'after-seq') !== undefined ? { afterSeq: intValue(values, 'after-seq') } : {}),
      verify: !boolValue(values, 'no-verify'),
    });
    const verified = result.verification.checked ? result.verification.ok : true;
    if (json) {
      const envelope: Record<string, unknown> = {
        ok: verified,
        data: result,
        meta: { verified: result.verification.checked ? result.verification.ok : null },
      };
      if (!verified) {
        envelope.error = {
          code: 'integrity_failed',
          message: 'Audit hash chain verification failed.',
          remediation: 'Inspect audit_log; a modified or missing entry must be investigated.',
          details: { broken_at_seq: result.verification.broken_at_seq, reason: result.verification.reason },
        };
      }
      io.stdout(`${JSON.stringify(envelope, null, 2)}\n`);
    } else {
      io.stdout(
        [
          `audit: ${result.count} entradas; cadena: ${result.verification.checked ? (result.verification.ok ? 'válida' : `ROTA en seq ${result.verification.broken_at_seq} (${result.verification.reason})`) : 'no verificada'}`,
          ...result.entries.map((entry) => `#${entry.seq} ${entry.ts} ${entry.action} ${entry.entity_type ?? '-'} ${entry.entity_id ?? '-'} hash=${entry.hash.slice(0, 12)}…`),
          '',
        ].join('\n'),
      );
    }
    return verified ? 0 : 1;
  } finally {
    db.close();
  }
}

function cmdHealth(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, { workspace: { type: 'string' } });
  if (boolValue(values, 'help')) return showHelp(io, 'health');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    const report = governance.health('local');
    if (json) {
      const envelope: Record<string, unknown> = {
        ok: report.healthy,
        data: report,
        meta: { status: report.status },
      };
      if (!report.healthy) {
        envelope.error = {
          code: 'unavailable',
          message: 'Memorium health check failed.',
          remediation: 'Review report.checks; persistence, schema or integrity checks must pass.',
          details: { status: report.status },
        };
      }
      io.stdout(`${JSON.stringify(envelope, null, 2)}\n`);
    } else {
      const lines = [
        `estado: ${report.status}`,
        `versión: ${report.version} perfil=${report.profile ?? 'local'} esquema=v${report.schema_version}`,
        ...report.checks.map((check) => `[${check.ok ? 'ok' : check.critical ? 'fallo' : 'aviso'}] ${check.id}: ${check.detail}`),
        '',
      ];
      io.stdout(lines.join('\n'));
    }
    return report.healthy ? 0 : 1;
  } finally {
    db.close();
  }
}

function cmdMetrics(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, { workspace: { type: 'string' }, days: { type: 'string' } });
  if (boolValue(values, 'help')) return showHelp(io, 'metrics');
  const json = boolValue(values, 'json');
  const { db, governance } = openLocalGovernance(values, io);
  try {
    const result = governance.teamMetrics({
      ...(intValue(values, 'days') !== undefined ? { days: intValue(values, 'days') } : {}),
    });
    if (json) io.stdout(okOutput(result));
    else {
      const lines = [
        `ventana: ${result.window.from} → ${result.window.to} (${result.window.days} días)`,
        `días suprimidos (<${result.suppression.min_active_actors} actores activos): ${result.suppressed_days}`,
        `totales: ${result.totals_suppressed ? 'anulados' : JSON.stringify(result.totals)}`,
        ...result.days.map((day) => `${day.date}: ${day.suppressed ? 'suprimido' : `actores=${day.active_actors} eventos=${day.events}`}`),
        '',
      ];
      io.stdout(lines.join('\n'));
    }
    return 0;
  } finally {
    db.close();
  }
}

async function cmdMcp(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    profile: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'mcp');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'Unexpected positional argument for mcp.',
      'Run "memorium mcp --help".',
    );
  }
  const profileRaw = stringValue(values, 'profile') ?? io.env.MEMORIUM_PROFILE ?? 'agent';
  if (!isProfileName(profileRaw)) {
    throw new MemoriumError(
      'invalid_argument',
      `Invalid MCP profile "${profileRaw}".`,
      `Use one of: ${PROFILE_NAMES.join(', ')}.`,
    );
  }
  const dataDir = dataDirFrom(values, io);
  await runMcpStdio({ dataDir, profile: profileRaw, cwd: io.cwd, env: io.env });
  return 0;
}

async function cmdHook(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args);
  if (boolValue(values, 'help')) return showHelp(io, 'hook');
  const host = positionals[0] ?? '';
  const event = positionals[1] ?? '';
  const dataDir = dataDirFrom(values, io);
  let stdin = '';
  try {
    stdin = io.readStdin();
  } catch {
    stdin = '';
  }
  const output = await runHook({
    host,
    event,
    input: stdin,
    dataDir,
    cwd: io.cwd,
    env: io.env,
  });
  io.stdout(`${JSON.stringify(output)}\n`);
  return 0;
}

const SETUP_ACTION_LABEL: Record<string, string> = {
  create: 'crear',
  update: 'actualizar',
  unchanged: 'sin cambios',
  conflict: 'conflicto',
};

async function cmdSetup(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    profile: { type: 'string' },
    'target-dir': { type: 'string' },
    print: { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'setup');
  if (positionals.length > 1) {
    throw new MemoriumError(
      'invalid_argument',
      'Too many positional arguments for setup.',
      'Run "memorium setup [host] --help".',
    );
  }
  const host = positionals[0] ?? 'generic';
  if (!(SETUP_HOSTS as readonly string[]).includes(host)) {
    throw new MemoriumError(
      'invalid_argument',
      `Unknown setup host "${host}".`,
      `Use one of: ${SETUP_HOSTS.join(', ')}.`,
    );
  }
  const json = boolValue(values, 'json');
  const targetDir = path.resolve(stringValue(values, 'target-dir') ?? io.cwd);
  const dataDirFlag = stringValue(values, 'data-dir');
  const dataDir = dataDirFlag !== undefined ? path.resolve(dataDirFlag) : undefined;
  const result = runSetup({
    host,
    targetDir,
    cliEntry: CLI_ENTRY,
    ...(dataDir !== undefined ? { dataDir } : {}),
    ...(stringValue(values, 'profile') !== undefined
      ? { profile: stringValue(values, 'profile') }
      : {}),
    printOnly: boolValue(values, 'print'),
  });
  if (json) {
    if (result.conflicts.length > 0) {
      throw new MemoriumError(
        'invalid_argument',
        'Existing configuration conflicts with Memorium setup; no files were modified.',
        'Resolve the conflicting entries or choose another --target-dir. Existing configuration was not overwritten.',
        { host: result.host, files: result.files, conflicts: result.conflicts },
      );
    }
    io.stdout(okOutput(result, { host: result.host, mode: result.mode }));
    return 0;
  }
  if (result.mode === 'print' && result.host !== 'claude-code' && result.conflicts.length === 0 && result.snippet !== undefined) {
    io.stdout(result.snippet);
    return 0;
  }
  const lines: string[] = [];
  lines.push(
    `Memorium setup — host: ${result.host} · perfil: ${result.profile} · modo: ${result.mode === 'apply' ? 'aplicar' : 'imprimir'} · formato: ${result.matrix.format}`,
  );
  if (result.snippet !== undefined && result.mode === 'print') {
    lines.push('Plan de configuración MCP:');
    lines.push(result.snippet.trimEnd());
  }
  for (const file of result.files) {
    const state = file.applied ? 'aplicado' : file.action === 'conflict' ? 'conflicto' : 'sin escribir';
    lines.push(
      `[${SETUP_ACTION_LABEL[file.action] ?? file.action}${file.action === 'create' || file.action === 'update' ? `, ${state}` : ''}] ${file.file}: ${file.detail}`,
    );
  }
  if (result.diff.length > 0) {
    lines.push('diff:');
    lines.push(...result.diff);
  }
  if (result.conflicts.length > 0) {
    lines.push('Conflictos detectados; no se modificó ningún archivo.');
    io.stdout(`${lines.join('\n')}\n`);
    return 1;
  }
  for (const change of result.changes) lines.push(`cambio: ${change}`);
  lines.push('');
  io.stdout(`${lines.join('\n')}\n`);
  return 0;
}

function parseConfidence(values: Values): number {
  const raw = stringValue(values, 'confidence');
  if (raw === undefined) {
    throw new MemoriumError('invalid_argument', 'Missing --confidence.', 'Provide a number between 0 and 1.');
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new MemoriumError('invalid_argument', 'Invalid --confidence.', 'Provide a number between 0 and 1.');
  }
  return parsed;
}

function readContentArg(raw: string | undefined, io: CliIO): string | undefined {
  if (raw === undefined) return undefined;
  if (raw === '-') return io.readStdin();
  return raw;
}

function readJsonFileArg(file: string, io: CliIO, maxBytes = 2 * 1024 * 1024): unknown {
  const resolved = path.resolve(io.cwd, file);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new MemoriumError('not_found', 'JSON file could not be read.', 'Check the path and permissions.');
  }
  if (!stat.isFile()) {
    throw new MemoriumError('invalid_argument', 'Path is not a regular file.', 'Pass a JSON file path.');
  }
  if (stat.size > maxBytes) {
    throw new MemoriumError('budget_exceeded', 'JSON file exceeds the allowed size.', `Use a file up to ${maxBytes} bytes.`, { limit_bytes: maxBytes });
  }
  try {
    return JSON.parse(fs.readFileSync(resolved, 'utf8')) as unknown;
  } catch {
    throw new MemoriumError('invalid_argument', 'JSON file is not valid JSON.', 'Fix the JSON syntax and retry.');
  }
}

function cmdProjectContext(args: string[], io: CliIO): number {
  const options: OptionMap = {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    name: { type: 'string' },
    scope: { type: 'string' },
    goals: { type: 'string' },
    conventions: { type: 'string' },
    constraints: { type: 'string' },
    references: { type: 'string' },
    reason: { type: 'string' },
    'expected-version': { type: 'string' },
    history: { type: 'boolean' },
    'history-limit': { type: 'string' },
    'client-request-id': { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'project-context');
  const json = boolValue(values, 'json');
  const run = <T>(fn: (service: MemoryService) => T, render: (result: T) => string): number =>
    withCliService(values, io, (service) => {
      const result = fn(service);
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else io.stdout(render(result));
      return 0;
    });
  switch (sub) {
    case 'import': {
      const file = positionals[1];
      const project = stringValue(values, 'project');
      if (!file || !project) {
        throw new MemoriumError('invalid_argument', 'project-context import requires <file> and --project.', 'Run "memorium project-context import examples/contexts/service-api.json --project <nombre>".');
      }
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const name = stringValue(values, 'name');
      const reason = stringValue(values, 'reason');
      const raw = readJsonFileArg(file, io);
      return run(
        (service) =>
          service.projectContextImportTemplate(raw, {
            project,
            ...(name !== undefined ? { name } : {}),
            ...(scope !== undefined ? { scope } : {}),
            ...(reason !== undefined ? { reason } : {}),
            cwd: io.cwd,
          }),
        (result) =>
          [
            `Contexto ${result.context.id} importado en v${result.context.version} (${result.context.status}).`,
            ...(result.approval_required ? [`  borrador: aprobación pendiente (${result.approval_id})`] : []),
            ...result.next_actions.map((action) => `- ${action}`),
            '',
          ].join('\n'),
      );
    }
    case 'get': {
      const project = stringValue(values, 'project');
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const historyLimit = intValue(values, 'history-limit');
      return run(
        (service) =>
          service.projectContextGet({
            history: boolValue(values, 'history'),
            ...(historyLimit !== undefined ? { historyLimit } : {}),
            ...(project !== undefined ? { project } : {}),
            ...(scope !== undefined ? { scope } : {}),
          }),
        (result) =>
          result.context
            ? [
                `Contexto ${result.context.id} — ${result.context.name} v${result.context.version} (${result.context.status}, ${result.context.scope})`,
                `  proyecto: ${result.context.project ?? '-'}`,
                `  objetivos: ${result.context.goals.join(' | ') || '-'}`,
                `  convenciones: ${result.context.conventions.join(' | ') || '-'}`,
                `  restricciones: ${result.context.constraints.join(' | ') || '-'}`,
                `  referencias: ${result.context.references.join(' | ') || '-'}`,
                ...(result.history ? [`  historial: ${result.history.count} versiones`] : []),
                '',
              ].join('\n')
            : 'Sin contexto de proyecto.\n',
      );
    }
    case 'list': {
      const project = stringValue(values, 'project');
      return run(
        (service) =>
          service.projectContextList({
            allProjects: boolValue(values, 'all-projects'),
            ...(project !== undefined ? { project } : {}),
          }),
        (result) =>
          [
            `Contextos: ${result.count}`,
            ...result.contexts.map(
              (context) => `- [${context.id}] ${context.name} v${context.version} (${context.status}, ${context.scope}) — ${context.project ?? '-'}`,
            ),
            '',
          ].join('\n'),
      );
    }
    case 'save': {
      const project = stringValue(values, 'project');
      if (!project) {
        throw new MemoriumError('invalid_argument', 'project-context save requires --project.', 'Pass --project <nombre>.');
      }
      const name = stringValue(values, 'name');
      const scope = scopeFromOption(stringValue(values, 'scope'));
      const goals = arrayOption(stringValue(values, 'goals'), 'goals');
      const conventions = arrayOption(stringValue(values, 'conventions'), 'conventions');
      const constraints = arrayOption(stringValue(values, 'constraints'), 'constraints');
      const references = arrayOption(stringValue(values, 'references'), 'references');
      const reason = stringValue(values, 'reason');
      const expectedVersion = intValue(values, 'expected-version');
      const clientRequestId = stringValue(values, 'client-request-id');
      return run(
        (service) =>
          service.projectContextSave({
            project,
            ...(name !== undefined ? { name } : {}),
            ...(scope !== undefined ? { scope } : {}),
            ...(goals !== undefined ? { goals } : {}),
            ...(conventions !== undefined ? { conventions } : {}),
            ...(constraints !== undefined ? { constraints } : {}),
            ...(references !== undefined ? { references } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(expectedVersion !== undefined ? { expectedVersion } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) =>
          [
            `Contexto ${result.context.id} ${result.outcome === 'created' ? 'creado' : 'actualizado'} en v${result.context.version} (${result.context.status}).`,
            ...(result.approval_required ? [`  borrador: aprobación pendiente (${result.approval_id})`] : []),
            ...result.next_actions.map((action) => `- ${action}`),
            '',
          ].join('\n'),
      );
    }
    case 'delete': {
      const id = positionals[1];
      if (!id) throw new MemoriumError('invalid_argument', 'project-context delete requires an id.', 'Pass ctx_<ULID>.');
      const reason = stringValue(values, 'reason');
      return run(
        (service) => service.projectContextDelete(id, { ...(reason !== undefined ? { reason } : {}) }),
        (result) => `Contexto ${result.id} borrado (soft) en ${result.deleted_at}.\n`,
      );
    }
    default:
      throw new MemoriumError('invalid_argument', 'Unknown project-context subcommand.', 'Use get, list, save or delete.');
  }
}

function cmdDecision(args: string[], io: CliIO): number {
  const options: OptionMap = {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    if: { type: 'string' },
    then: { type: 'string' },
    'if-tags': { type: 'string' },
    tags: { type: 'string' },
    action: { type: 'string' },
    priority: { type: 'string' },
    skill: { type: 'string' },
    reason: { type: 'string' },
    status: { type: 'string' },
    limit: { type: 'string' },
    rule: { type: 'string' },
    'include-workspace-wide': { type: 'boolean' },
    'expected-updated-at': { type: 'string' },
    'client-request-id': { type: 'string' },
    situation: { type: 'string' },
    'budget-bytes': { type: 'string' },
    'include-superseded': { type: 'boolean' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'decision');
  const json = boolValue(values, 'json');
  const run = <T>(fn: (service: MemoryService) => T, render: (result: T) => string): number =>
    withCliService(values, io, (service) => {
      const result = fn(service);
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else io.stdout(render(result));
      return 0;
    });
  const renderRule = (rule: { id: string; status: string; action: string; priority: number; if_text: string; then_text: string; project: string | null }) =>
    `- [${rule.id}] ${rule.status}/${rule.action} p=${rule.priority} (${rule.project ?? 'workspace'}) IF ${rule.if_text} THEN ${rule.then_text}`;
  switch (sub) {
    case 'create': {
      const ifText = stringValue(values, 'if');
      const thenText = stringValue(values, 'then');
      const action = stringValue(values, 'action') ?? 'apply';
      if (!ifText || !thenText) {
        throw new MemoriumError('invalid_argument', 'decision create requires --if and --then.', 'Example: memorium decision create --if "deploy falla" --then "revisa variables" --action ask.');
      }
      const ifTags = listValue(stringValue(values, 'if-tags'));
      const project = stringValue(values, 'project');
      const priority = intValue(values, 'priority') ?? 0;
      const skill = stringValue(values, 'skill');
      const reason = stringValue(values, 'reason');
      const clientRequestId = stringValue(values, 'client-request-id');
      return run(
        (service) =>
          service.decisionRuleCreate({
            ifText,
            thenText,
            action: action as never,
            priority,
            ...(ifTags !== undefined ? { ifTags } : {}),
            ...(project !== undefined ? { project } : {}),
            ...(skill !== undefined ? { skillId: skill } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(clientRequestId !== undefined ? { clientRequestId } : {}),
          }),
        (result) => `${renderRule(result.rule)}${result.approval_required ? `\n  borrador: aprobación pendiente (${result.approval_id})` : '\n'}`,
      );
    }
    case 'update': {
      const id = positionals[1];
      if (!id) throw new MemoriumError('invalid_argument', 'decision update requires a rule id.', 'Pass rul_<ULID>.');
      const ifText = stringValue(values, 'if');
      const thenText = stringValue(values, 'then');
      const ifTags = listValue(stringValue(values, 'if-tags'));
      const action = stringValue(values, 'action');
      const priority = intValue(values, 'priority');
      const skill = stringValue(values, 'skill');
      const reason = stringValue(values, 'reason');
      const expectedUpdatedAt = stringValue(values, 'expected-updated-at');
      return run(
        (service) =>
          service.decisionRuleUpdate(id, {
            ...(ifText !== undefined ? { ifText } : {}),
            ...(thenText !== undefined ? { thenText } : {}),
            ...(ifTags !== undefined ? { ifTags } : {}),
            ...(action !== undefined ? { action: action as never } : {}),
            ...(priority !== undefined ? { priority } : {}),
            ...(skill !== undefined ? { skillId: skill } : {}),
            ...(reason !== undefined ? { reason } : {}),
            ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
          }),
        (result) => `${renderRule(result.rule)}\n`,
      );
    }
    case 'rules':
    case 'list': {
      const project = stringValue(values, 'project');
      const status = stringValue(values, 'status');
      const limit = intValue(values, 'limit');
      return run(
        (service) =>
          service.decisionRuleList({
            allProjects: boolValue(values, 'all-projects'),
            includeWorkspaceWide: !boolValue(values, 'all-projects') && values['include-workspace-wide'] !== false,
            ...(project !== undefined ? { project } : {}),
            ...(status !== undefined ? { status: status as never } : {}),
            ...(limit !== undefined ? { limit } : {}),
          }),
        (result) => [
          `Reglas: ${result.count} (proyecto: ${result.project ?? 'todos/workspace'})`,
          ...result.rules.map(renderRule),
          '',
        ].join('\n'),
      );
    }
    case 'decide':
    case 'approve':
    case 'deprecate': {
      const id = sub === 'decide' ? positionals[1] : positionals[1];
      const decisionRaw =
        sub === 'decide' ? positionals[2] ?? stringValue(values, 'action') : sub === 'approve' ? 'approve' : 'deprecate';
      if (!id || !decisionRaw) {
        throw new MemoriumError('invalid_argument', 'decision decide requires <id> approve|deprecate.', 'Run "memorium decision --help".');
      }
      const reason = stringValue(values, 'reason');
      return run(
        (service) =>
          service.decisionRuleDecide(id, {
            decision: decisionRaw as never,
            ...(reason !== undefined ? { reason } : {}),
          }),
        (result) => `${renderRule(result)}\n`,
      );
    }
    case 'evaluate': {
      const situation = [stringValue(values, 'situation'), ...positionals.slice(1)].filter(Boolean).join(' ').trim();
      if (!situation) throw new MemoriumError('invalid_argument', 'decision evaluate requires a situation.', 'Pass the situation text.');
      const tags = listValue(stringValue(values, 'tags')) ?? [];
      const project = stringValue(values, 'project');
      return run(
        (service) =>
          service.decisionEvaluate({
            situation,
            tags,
            ...(project !== undefined ? { project } : {}),
          }),
        (result) => [
          `Decisión: ${result.action} (${result.outcome}) — ${result.reason}`,
          ...(result.question ? [`  pregunta: ${result.question}`] : []),
          ...(result.suggestions.length > 0 ? [`  sugerencias: ${result.suggestions.join(' | ')}`] : []),
          ...(result.warnings.length > 0 ? result.warnings.map((warning) => `  aviso: ${warning}`) : []),
          `  journal: ${result.journal_id} · situación hash: ${result.situation_hash}`,
          '',
        ].join('\n'),
      );
    }
    case 'for': {
      const situation = [stringValue(values, 'situation'), ...positionals.slice(1)].filter(Boolean).join(' ').trim();
      if (!situation) {
        throw new MemoriumError('invalid_argument', 'decision for requires a situation.', 'Example: memorium decision for "deploy falla en producción" --project demo.');
      }
      const project = stringValue(values, 'project');
      const budgetBytes = intValue(values, 'budget-bytes');
      const limit = intValue(values, 'limit');
      return run(
        (service) =>
          service.decisionFor({
            situation,
            ...(project !== undefined ? { project } : {}),
            allProjects: boolValue(values, 'all-projects'),
            ...(budgetBytes !== undefined ? { budgetBytes } : {}),
            includeSuperseded: boolValue(values, 'include-superseded'),
            ...(limit !== undefined ? { limit } : {}),
          }),
        (result) => {
          const tag = (item: { supersedes: Array<{ id: string; title: string }>; superseded_by: Array<{ id: string; title: string }>; current: boolean }): string => {
            const parts: string[] = [];
            if (!item.current) parts.push('reemplazada');
            if (item.superseded_by.length > 0) {
              parts.push(`reemplazada_por=${item.superseded_by.map((ref) => `${ref.id} (${ref.title})`).join(', ')}`);
            }
            if (item.supersedes.length > 0) {
              parts.push(`reemplaza_a=${item.supersedes.map((ref) => `${ref.id} (${ref.title})`).join(', ')}`);
            }
            return parts.length > 0 ? ` · ${parts.join(' · ')}` : '';
          };
          const renderItem = (item: {
            id: string; title: string; revision: number; updated_at: string; content: string;
            applicability: string | null; alternatives: string[]; discarded: string[];
            supersedes: Array<{ id: string; title: string }>; superseded_by: Array<{ id: string; title: string }>;
            current: boolean; truncated: boolean;
          }): string[] => [
            `- [${item.id}] ${item.title} (rev ${item.revision}, ${item.updated_at})${tag(item)}`,
            ...(item.applicability ? [`    aplica: ${item.applicability}`] : []),
            ...(item.alternatives.length > 0 ? [`    alternativas: ${item.alternatives.join(' | ')}`] : []),
            ...(item.discarded.length > 0 ? [`    descartadas: ${item.discarded.join(' | ')}`] : []),
            ...item.content.split(/\r?\n/u).slice(0, 12).map((line) => `    ${line}`),
            ...(item.truncated ? ['    [contenido truncado por presupuesto]'] : []),
          ];
          const lines: string[] = [
            `Decisiones vigentes: ${result.count}${result.no_match ? ` (no_match: ${result.reason ?? 'sin coincidencias'})` : ''}`,
            ...result.decisions.flatMap(renderItem),
            ...(result.superseded.length > 0
              ? [`Reemplazadas: ${result.superseded.length}`, ...result.superseded.flatMap(renderItem)]
              : []),
            `  bytes=${result.bytes}/${result.budget_bytes} truncado=${result.truncated ? 'sí' : 'no'}`,
            `  base: ${result.basis}`,
            '',
          ];
          return lines.join('\n');
        },
      );
    }
    case 'journal': {
      const ruleId = stringValue(values, 'rule');
      const limit = intValue(values, 'limit');
      return run(
        (service) =>
          service.decisionJournal({
            ...(ruleId !== undefined ? { ruleId } : {}),
            ...(limit !== undefined ? { limit } : {}),
          }),
        (result) =>
          [
            `Decisiones registradas: ${result.count}`,
            ...result.events.map(
              (event) => `- ${event.ts} [${event.branch}/${event.outcome}] regla=${event.rule_id ?? '-'} hash=${event.situation_hash.slice(0, 12)}…`,
            ),
            '',
          ].join('\n'),
      );
    }
    default:
      throw new MemoriumError('invalid_argument', 'Unknown decision subcommand.', 'Use create, update, rules, decide, evaluate, for or journal.');
  }
}

function cmdJudge(args: string[], io: CliIO): number {
  if (args[0] === 'compare') return cmdCompare(args.slice(1), io);
  const options: OptionMap = {
    relation: { type: 'string' },
    confidence: { type: 'string' },
    'judgment-id': { type: 'string' },
    'relation-id': { type: 'string' },
    source: { type: 'string' },
    target: { type: 'string' },
    reason: { type: 'string' },
    evidence: { type: 'string' },
    'client-request-id': { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  if (boolValue(values, 'help')) return showHelp(io, 'judge');
  const json = boolValue(values, 'json');
  const judgmentId = positionals[0] ?? stringValue(values, 'judgment-id');
  const relationId = stringValue(values, 'relation-id');
  const sourceId = stringValue(values, 'source');
  const targetId = stringValue(values, 'target');
  const relation = stringValue(values, 'relation');
  if (!relation) throw new MemoriumError('invalid_argument', 'judge requires --relation.', 'Use related|compatible|scoped|conflicts_with|supersedes|not_conflict.');
  const confidence = parseConfidence(values);
  const reason = stringValue(values, 'reason');
  const evidence = stringValue(values, 'evidence');
  const clientRequestId = stringValue(values, 'client-request-id');
  return withCliService(values, io, (service) => {
    const result = service.judge({
      relation: relation as never,
      confidence,
      ...(judgmentId !== undefined ? { judgmentId } : {}),
      ...(relationId !== undefined ? { relationId } : {}),
      ...(sourceId !== undefined ? { sourceId } : {}),
      ...(targetId !== undefined ? { targetId } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
      ...(clientRequestId !== undefined ? { clientRequestId } : {}),
    });
    if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    else {
      io.stdout(
        [
          `Relación ${result.relation.id} juzgada como ${result.relation.relation} (confianza ${result.relation.confidence ?? '-'}).`,
          ...(result.must_confirm && result.guidance ? [`  aviso: ${result.guidance}`] : []),
          ...(result.suppressed_future_candidates ? ['  not_conflict: suprime futuros candidatos y no aparece en listados de conflicto.'] : []),
          '',
        ].join('\n'),
      );
    }
    return 0;
  });
}

function cmdCompare(args: string[], io: CliIO): number {
  const options: OptionMap = {
    relation: { type: 'string' },
    confidence: { type: 'string' },
    reason: { type: 'string' },
    evidence: { type: 'string' },
    'client-request-id': { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  if (boolValue(values, 'help')) return showHelp(io, 'compare');
  const json = boolValue(values, 'json');
  const sourceId = positionals[0];
  const targetId = positionals[1];
  const relation = stringValue(values, 'relation');
  if (!sourceId || !targetId || !relation) {
    throw new MemoriumError(
      'invalid_argument',
      'compare requires <source_id> <target_id> --relation <tipo> --confidence 0..1.',
      'Run "memorium compare --help".',
    );
  }
  const confidence = parseConfidence(values);
  const reason = stringValue(values, 'reason');
  const evidence = stringValue(values, 'evidence');
  const clientRequestId = stringValue(values, 'client-request-id');
  return withCliService(values, io, (service) => {
    const result = service.compare({
      sourceId,
      targetId,
      relation: relation as never,
      confidence,
      ...(reason !== undefined ? { reason } : {}),
      ...(evidence !== undefined ? { evidence } : {}),
      ...(clientRequestId !== undefined ? { clientRequestId } : {}),
    });
    if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    else {
      io.stdout(
        `Relación ${result.relation.id}: ${result.relation.source_observation_id} ${result.relation.relation} ${result.relation.target_observation_id} (confianza ${result.relation.confidence ?? '-'})${result.must_confirm ? '\n  aviso: confianza < 0.7; pregunta al usuario.' : ''}\n`,
      );
    }
    return 0;
  });
}

function cmdConflicts(args: string[], io: CliIO): number {
  const { values } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    'include-not-conflict': { type: 'boolean' },
    limit: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'conflicts');
  const json = boolValue(values, 'json');
  const project = stringValue(values, 'project');
  const limit = intValue(values, 'limit');
  return withCliService(values, io, (service) => {
    const result = service.listConflicts({
      allProjects: boolValue(values, 'all-projects'),
      includeNotConflict: boolValue(values, 'include-not-conflict'),
      ...(project !== undefined ? { project } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    else {
      io.stdout(
        [
          `Relaciones: ${result.count} · pendientes: ${result.pending} · conflictos juzgados: ${result.judged_conflicts}`,
          ...result.relations.map(
            (relation) =>
              `- [${relation.id}] ${relation.status}/${relation.relation} (${relation.source_title ?? relation.source_observation_id} ↔ ${relation.target_title ?? relation.target_observation_id}) judgment=${relation.judgment_id ?? '-'}`,
          ),
          '',
        ].join('\n'),
      );
    }
    return 0;
  });
}

function cmdConsolidate(args: string[], io: CliIO): number {
  const options: OptionMap = {
    title: { type: 'string' },
    content: { type: 'string' },
    tags: { type: 'string' },
    reason: { type: 'string' },
    confirm: { type: 'boolean' },
    fingerprint: { type: 'string' },
    'client-request-id': { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  if (boolValue(values, 'help')) return showHelp(io, 'consolidate');
  const json = boolValue(values, 'json');
  const sourceId = positionals[0];
  const targetId = positionals[1];
  if (!sourceId || !targetId) {
    throw new MemoriumError('invalid_argument', 'consolidate requires <source_id> <target_id>.', 'Run "memorium consolidate --help".');
  }
  const title = stringValue(values, 'title');
  const content = readContentArg(stringValue(values, 'content'), io);
  const tags = listValue(stringValue(values, 'tags'));
  const reason = stringValue(values, 'reason');
  const fingerprint = stringValue(values, 'fingerprint');
  const clientRequestId = stringValue(values, 'client-request-id');
  return withCliService(values, io, (service) => {
    const result = service.consolidate({
      sourceId,
      targetId,
      confirm: boolValue(values, 'confirm'),
      ...(title !== undefined ? { title } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(tags !== undefined ? { tags } : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(fingerprint !== undefined ? { fingerprint } : {}),
      ...(clientRequestId !== undefined ? { clientRequestId } : {}),
    });
    if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
    else {
      io.stdout(
        [
          `Consolidación: ${result.wrote ? 'ESCRITA' : 'no escrita'} (confirmada=${result.confirmed}, stale=${result.stale}, already_completed=${result.already_completed})`,
          `  motivo: ${result.reason}`,
          `  fingerprint: ${result.fingerprint}`,
          `  plan: ${result.preview.source_id} -> ${result.preview.target_id} (archiva origen, supersedes, ${result.preview.target_after.content_bytes} bytes destino)`,
          ...(result.wrote ? [`  destino v${result.target?.revision_count} · origen estado ${result.source?.status}`] : ['  confirma repitiendo los mismos argumentos con --confirm --fingerprint <fp>.']),
          '',
        ].join('\n'),
      );
    }
    return 0;
  });
}

async function cmdEmbeddings(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    project: { type: 'string' },
    'all-projects': { type: 'boolean' },
    force: { type: 'boolean' },
  });
  const sub = positionals[0] ?? 'status';
  if (boolValue(values, 'help')) return showHelp(io, 'embeddings');
  const json = boolValue(values, 'json');
  const project = stringValue(values, 'project');
  return withCliServiceAsync(values, io, async (service) => {
    if (sub === 'status') {
      const result = service.embeddingsStatus({
        ...(boolValue(values, 'all-projects') ? { allProjects: true } : {}),
        ...(project !== undefined ? { project } : {}),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Embeddings: ${result.enabled ? 'activos' : 'desactivados'} (${result.reason ?? 'ok'}) · proveedor=${result.provider} modelo=${result.model || '-'}`,
            `  vectores almacenados: ${result.stored_vectors}/${result.eligible_observations} elegibles · faltan: ${result.missing_vectors} · obsoletos: ${result.stale_vectors}`,
            `  almacenamiento: ${result.storage} · umbral coseno híbrido: ${result.min_cosine}`,
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    if (sub === 'reindex') {
      const result = await service.embeddingsReindex({
        allProjects: boolValue(values, 'all-projects'),
        force: boolValue(values, 'force'),
        ...(project !== undefined ? { project } : {}),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Reindexado: indexados=${result.indexed} sin_cambios=${result.unchanged} privados_excluidos=${result.skipped_private}`,
            ...(result.failed ? [`  fallo del proveedor (${result.error_code ?? 'unavailable'}): se mantiene el fallback léxico.`] : []),
            '',
          ].join('\n'),
        );
      }
      return result.failed ? 1 : 0;
    }
    throw new MemoriumError('invalid_argument', 'Unknown embeddings subcommand.', 'Use status or reindex.');
  });
}

function cmdObsidian(args: string[], io: CliIO): number {
  const options: OptionMap = {
    vault: { type: 'string' },
    project: { type: 'string' },
    'graph-config': { type: 'string' },
    'on-human-edit': { type: 'string' },
    'include-archived': { type: 'boolean' },
    'include-globs': { type: 'string' },
    'exclude-globs': { type: 'string' },
    'max-file-bytes': { type: 'string' },
    'max-files': { type: 'string' },
    'include-private': { type: 'boolean' },
    limit: { type: 'string' },
    note: { type: 'string' },
    reason: { type: 'string' },
  };
  const { values, positionals } = parseCliArgs(args, options);
  const sub = positionals[0];
  if (boolValue(values, 'help') || !sub) return showHelp(io, 'obsidian');
  const json = boolValue(values, 'json');
  const vaultPath = stringValue(values, 'vault');
  const requireVault = (): string => {
    if (!vaultPath) {
      throw new MemoriumError('invalid_argument', 'This obsidian command requires --vault <ruta>.', 'Pass the vault directory.');
    }
    return vaultPath;
  };
  return withCliService(values, io, (service) => {
    if (sub === 'status') {
      const result = service.obsidianStatus({ ...(vaultPath !== undefined ? { vaultPath } : {}) });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Obsidian: bóveda ${result.vault_path_configured ? 'configurada' : 'no indicada'} · namespace presente=${result.namespace_present} · entradas estado=${result.sync_state_entries ?? '-'} · grafo=${result.graph_config_present}`,
            `  índice: ${result.index ? `${result.index.entry_count} notas (excluidas ${result.index.excluded_count}, omitidas ${result.index.skipped_count})` : 'sin indexar'}`,
            `  writebacks pendientes: ${result.pending_writebacks}`,
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    if (sub === 'export') {
      const vault = requireVault();
      const project = stringValue(values, 'project');
      const graphConfig = stringValue(values, 'graph-config') ?? 'preserve';
      const onHumanEdit = stringValue(values, 'on-human-edit') ?? 'preserve';
      const result = service.obsidianExport({
        vaultPath: vault,
        graphConfig: graphConfig as never,
        onHumanEdit: onHumanEdit as never,
        includeArchived: boolValue(values, 'include-archived'),
        ...(project !== undefined ? { project } : {}),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Exportación Obsidian: ${result.notes} notas (${result.observations} observaciones, ${result.skills} skills) en namespace memorium/`,
            `  escritas=${result.files_written} actualizadas=${result.files_updated} sin_cambios=${result.files_unchanged} borradas=${result.files_deleted}`,
            `  ediciones humanas preservadas: ${result.skipped_human_edited.length} · archivos ajenos omitidos: ${result.skipped_foreign.length}`,
            `  grafo: ${result.graph_config} · estado: ${result.state_entries} entradas`,
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    if (sub === 'index') {
      const vault = requireVault();
      const includeGlobs = listValue(stringValue(values, 'include-globs'));
      const excludeGlobs = listValue(stringValue(values, 'exclude-globs'));
      const maxFileBytes = intValue(values, 'max-file-bytes');
      const maxFiles = intValue(values, 'max-files');
      const result = service.obsidianIndex({
        vaultPath: vault,
        includePrivate: boolValue(values, 'include-private'),
        ...(includeGlobs !== undefined ? { includeGlobs } : {}),
        ...(excludeGlobs !== undefined ? { excludeGlobs } : {}),
        ...(maxFileBytes !== undefined ? { maxFileBytes } : {}),
        ...(maxFiles !== undefined ? { maxFiles } : {}),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Índice de bóveda (solo lectura): entradas=${result.entries} indexadas=${result.indexed} sin_cambios=${result.unchanged} eliminadas=${result.removed}`,
            `  excluidas=${result.excluded} omitidas=${result.skipped}`,
            ...result.citations.slice(0, 10).map((citation) => `  cita: ${citation}`),
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    if (sub === 'search') {
      const query = [stringValue(values, 'query'), ...positionals.slice(1)].filter(Boolean).join(' ').trim();
      if (!query) throw new MemoriumError('invalid_argument', 'obsidian search requires a query.', 'Pass the query.');
      const limit = intValue(values, 'limit');
      const result = service.obsidianSearch({ query, ...(limit !== undefined ? { limit } : {}) });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Citas en bóveda: ${result.count}`,
            ...result.results.map((item) => `- ${item.citation} — ${item.title} (score ${item.score})`),
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    if (sub === 'writeback') {
      const vault = requireVault();
      const notePath = stringValue(values, 'note');
      if (!notePath) throw new MemoriumError('invalid_argument', 'obsidian writeback requires --note <ruta_nota>.', 'Pass a note path inside {vault}/memorium/.');
      const reason = stringValue(values, 'reason');
      const result = service.obsidianWriteback({
        vaultPath: vault,
        notePath,
        ...(reason !== undefined ? { reason } : {}),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: service.workspaceId }));
      else {
        io.stdout(
          [
            `Writeback: ${result.status} (nota no modificada)`,
            `  nota: ${result.note_path} · gestionada=${result.managed} · hash_coincide=${result.hash_matches}`,
            ...(result.queue_id ? [`  cola de revisión: ${result.queue_id}`] : []),
            ...(result.approval_id ? [`  aprobación pendiente: ${result.approval_id}`] : []),
            `  motivo: ${result.reason}`,
            '',
          ].join('\n'),
        );
      }
      return 0;
    }
    throw new MemoriumError('invalid_argument', 'Unknown obsidian subcommand.', 'Use export, index, search, writeback or status.');
  });
}

function cmdGoal(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    outcome: { type: 'string' },
    session: { type: 'string' },
    skill: { type: 'string' },
    host: { type: 'string' },
    'client-request-id': { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'goal');
  const sub = positionals[0] ?? 'report';
  if (sub !== 'report' || positionals.length > 1) {
    throw new MemoriumError(
      'invalid_argument',
      'Unknown goal subcommand.',
      'Use "memorium goal report --outcome unmet [--session <id>] [--skill <id>]".',
    );
  }
  const outcomeRaw = stringValue(values, 'outcome') ?? 'unmet';
  if (outcomeRaw !== 'met' && outcomeRaw !== 'unmet') {
    throw new MemoriumError(
      'invalid_argument',
      'Invalid goal outcome.',
      'Use --outcome met or --outcome unmet.',
    );
  }
  const session = stringValue(values, 'session');
  const skillIds = listValue(stringValue(values, 'skill'));
  const host = stringValue(values, 'host');
  const clientRequestId = stringValue(values, 'client-request-id');
  const json = boolValue(values, 'json');
  return withCliService(values, io, (service) => {
    const result = service.goalReport({
      outcome: outcomeRaw,
      ...(session !== undefined ? { sessionId: session } : {}),
      ...(skillIds !== undefined ? { skillIds } : {}),
      ...(host !== undefined ? { host } : {}),
      ...(clientRequestId !== undefined ? { clientRequestId } : {}),
    });
    if (json) {
      io.stdout(okOutput(result, { outcome: result.outcome }));
    } else if (!result.reported) {
      io.stdout(`Objetivo "${result.outcome}" registrado sin penalización de skills.\n`);
    } else {
      const lines = [
        `Señal local goal_unmet registrada (sin contenido).`,
        `  sesión: ${result.session_id ?? '-'} · skills afectadas: ${result.skill_ids.length} · ledger: ${result.ledger_event_id ?? '-'}`,
        ...result.affected_skills.map(
          (skill) =>
            `  - ${skill.id} ${skill.name}: fuerza ${skill.strength_before.toFixed(3)} → ${skill.strength_after.toFixed(3)} (${skill.outcome_applied})`,
        ),
        '',
      ];
      io.stdout(lines.join('\n'));
    }
    return 0;
  });
}

function cmdEval(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    cases: { type: 'string' },
    k: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'eval');
  if (positionals.length > 0) {
    throw new MemoriumError(
      'invalid_argument',
      'eval does not accept positional arguments.',
      'Run "memorium eval --help".',
    );
  }
  const casesPath = stringValue(values, 'cases');
  const k = intValue(values, 'k');
  const result = runMemoriumEval({
    ...(casesPath !== undefined ? { casesPath } : {}),
    ...(k !== undefined ? { k } : {}),
  });
  if (boolValue(values, 'json')) {
    io.stdout(okOutput(result, { fixture_version: result.fixture_version, k: result.sample.k }));
  } else {
    io.stdout(formatEvalHuman(result));
  }
  return 0;
}

function cmdStuck(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {});
  if (boolValue(values, 'help')) return showHelp(io, 'stuck');
  const sub = positionals[0] ?? 'status';
  const dataDir = dataDirFrom(values, io);
  const json = boolValue(values, 'json');
  if (sub === 'reset') {
    resetStuckState(dataDir);
    if (json) io.stdout(okOutput({ reset: true }));
    else io.stdout('Estado local de atascado reiniciado.\n');
    return 0;
  }
  if (sub !== 'status') {
    throw new MemoriumError('invalid_argument', 'Unknown stuck subcommand.', 'Use status or reset.');
  }
  const summary = stuckStateSummary(dataDir);
  if (json) io.stdout(okOutput(summary));
  else {
    io.stdout(
      [
        `Señales locales de atascado: sesiones=${summary.sessions} episodios_ofertados=${summary.offered_episodes}`,
        `  estado: ${summary.path} (sin telemetría remota)`,
        '',
      ].join('\n'),
    );
  }
  return 0;
}

function openSyncRepo(
  values: Values,
  io: CliIO,
  options: { allowEmpty?: boolean } = {},
): { dataDir: string; db: SqliteDatabase; repo: SqliteRepository; workspace: { id: string; slug: string; settings_json: string } } {
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) {
    if (options.allowEmpty) {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    } else {
      throw notInitializedError();
    }
  }
  const db = new SqliteDatabase(dbPath);
  const repo = new SqliteRepository(db);
  const workspace = repo.getOrCreateDefaultWorkspace(new Date().toISOString());
  return { dataDir, db, repo, workspace };
}

function serverAuthToken(values: Values, io: CliIO): string {
  const tokenFile = stringValue(values, 'token-file');
  if (tokenFile !== undefined) {
    const resolved = path.resolve(io.cwd, tokenFile);
    if (!fs.existsSync(resolved)) {
      throw new MemoriumError('invalid_argument', 'Token file not found.', 'Check --token-file; tokens are never accepted in argv.');
    }
    const text = fs.readFileSync(resolved, 'utf8').trim();
    if (text.length > 0) return text;
  }
  const envToken = io.env.MEMORIUM_HTTP_TOKEN?.trim();
  if (envToken) return envToken;
  throw new MemoriumError(
    'invalid_argument',
    'Server token is missing.',
    'Use MEMORIUM_HTTP_TOKEN or --token-file <fichero>; tokens are never accepted in argv.',
  );
}

function normalizeServerUrl(raw: string | undefined): string {
  if (!raw) {
    throw new MemoriumError(
      'invalid_argument',
      'Missing --url for server sync.',
      'Pass --url http://127.0.0.1:8787 (or https via Caddy/Tailscale/Cloudflare Tunnel).',
    );
  }
  const trimmed = raw.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new MemoriumError('invalid_argument', 'Server URL must start with http:// or https://.', 'Pass --url http://127.0.0.1:8787.');
  }
  return trimmed;
}

async function cmdSync(args: string[], io: CliIO): Promise<number> {
  const { values, positionals } = parseCliArgs(args, {
    dir: { type: 'string' },
    'include-prompts': { type: 'boolean' },
    'include-private': { type: 'boolean' },
    status: { type: 'string' },
    limit: { type: 'string' },
    'keep-local': { type: 'boolean' },
    'take-remote': { type: 'boolean' },
    dismiss: { type: 'boolean' },
    url: { type: 'string' },
    'token-file': { type: 'string' },
    since: { type: 'string' },
    target: { type: 'string' },
    batch: { type: 'string' },
    verify: { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'sync');
  const sub = positionals[0];
  const json = boolValue(values, 'json');
  const dir = path.resolve(io.cwd, stringValue(values, 'dir') ?? '.memorium-sync');

  if (sub === 'init') {
    const opened = openSyncRepo(values, io, { allowEmpty: true });
    try {
      fs.mkdirSync(dir, { recursive: true });
      const manifest = path.resolve(dir, 'manifest.json');
      if (!fs.existsSync(manifest)) {
        fs.writeFileSync(
          manifest,
          `${JSON.stringify({ format: 'memorium.sync.manifest', schema_version: 1, entries: [] }, null, 2)}\n`,
          'utf8',
        );
      }
      const nodeId = ensureNodeIdentity(opened.repo, new Date().toISOString());
      const status = syncStatus({ repo: opened.repo, workspaceId: opened.workspace.id, dir });
      const data = { initialized: true, dir, node_id: nodeId, status };
      if (json) io.stdout(okOutput(data, { workspace_id: opened.workspace.id }));
      else io.stdout(`Sync Git inicializado en ${dir} (node_id ${nodeId}).\n`);
      return 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'export' || sub === 'push') {
    if (sub === 'push' && stringValue(values, 'url') !== undefined) {
      return await cmdSyncServerPush(values, io);
    }
    const opened = openSyncRepo(values, io);
    try {
      const result = gitExportSync({
        repo: opened.repo,
        workspaceId: opened.workspace.id,
        dir,
        includePrompts: boolValue(values, 'include-prompts'),
        includePrivate: boolValue(values, 'include-private'),
      });
      if (json) io.stdout(okOutput(result, { workspace_id: opened.workspace.id }));
      else {
        io.stdout(
          `Sync Git exportado en ${result.dir}: ${result.mutations} mutaciones, chunks nuevos=${result.chunks_created}, sin cambios=${result.chunks_unchanged}, manifest=${result.manifest_entries}.\n  private excluido=${result.policy.private_excluded} prompts excluidos=${result.policy.prompts_excluded} borradores excluidos=${result.policy.drafts_excluded}\n`,
        );
      }
      return 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'import' || sub === 'pull') {
    const opened = openSyncRepo(values, io);
    try {
      const result = gitImportSync({ repo: opened.repo, workspaceId: opened.workspace.id, dir });
      if (json) io.stdout(okOutput(result, { workspace_id: opened.workspace.id }));
      else {
        io.stdout(
          `Sync Git importado desde ${result.dir}: chunks aplicados=${result.chunks_applied}, omitidos=${result.chunks_skipped}, propios=${result.chunks_owned}, mutaciones=${result.mutations_applied}, duplicadas=${result.mutations_duplicate}, conflictos=${result.conflicts}, pendientes=${result.pending_chunks}.\n`,
        );
      }
      return 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'status' || sub === undefined) {
    const opened = openSyncRepo(values, io);
    try {
      const status = syncStatus({ repo: opened.repo, workspaceId: opened.workspace.id, dir });
      const verified = boolValue(values, 'verify') ? verifyGitSyncDirectory(dir) : null;
      const data = { ...status, ...(verified ? { verified } : {}) };
      if (json) io.stdout(okOutput(data, { workspace_id: opened.workspace.id }));
      else {
        io.stdout(
          [
            `Sync estado — workspace=${opened.workspace.slug} nodo=${status.node_id}`,
            `  manifest=${status.manifest_entries} pendientes=${status.pending_chunks} aplicados=${status.applied_chunks} rechazados=${status.rejected_chunks} corruptos=${status.corrupt_chunks.length}`,
            `  conflictos abiertos=${status.conflicts_open} mutaciones=${status.mutations} tombstones=${status.tombstones}`,
            `  cola offline: pending=${status.queue.pending ?? 0} retry=${status.queue.retry ?? 0} failed=${status.queue.failed ?? 0} synced=${status.queue.synced ?? 0} conflict=${status.queue.conflict ?? 0}`,
            `  import_batches: completed=${status.import_batches.completed} rolled_back=${status.import_batches.rolled_back} failed=${status.import_batches.failed} pending=${status.import_batches.pending}`,
            '',
          ].join('\n'),
        );
      }
      return status.corrupt_chunks.length > 0 || status.conflicts_open > 0 ? 1 : 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'conflicts') {
    const opened = openSyncRepo(values, io);
    try {
      const status = stringValue(values, 'status');
      const conflicts = listSyncConflicts(opened.repo, opened.workspace.id, {
        ...(status ? { status } : {}),
        ...(stringValue(values, 'limit') ? { limit: Number(stringValue(values, 'limit')) } : {}),
      });
      if (json) io.stdout(okOutput({ conflicts, count: conflicts.length }, { workspace_id: opened.workspace.id }));
      else if (conflicts.length === 0) io.stdout('Sin conflictos de sync.\n');
      else {
        io.stdout(
          conflicts
            .map(
              (c) =>
                `${String(c.id)} · ${String(c.status)} · ${String(c.kind)} · ${String(c.entity)}:${String(c.entity_id)}`,
            )
            .join('\n') + '\n',
        );
      }
      return 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'resolve') {
    const conflictId = positionals[1];
    if (!conflictId) {
      throw new MemoriumError('invalid_argument', 'Missing conflict id.', 'Run "memorium sync resolve <id> --keep-local|--take-remote|--dismiss".');
    }
    const flags = [boolValue(values, 'keep-local'), boolValue(values, 'take-remote'), boolValue(values, 'dismiss')].filter(Boolean);
    if (flags.length !== 1) {
      throw new MemoriumError('invalid_argument', 'Choose exactly one of --keep-local, --take-remote or --dismiss.', 'Run "memorium sync resolve <id> --keep-local|--take-remote|--dismiss".');
    }
    const resolution = boolValue(values, 'take-remote') ? 'take_remote' : boolValue(values, 'dismiss') ? 'dismissed' : 'keep_local';
    const opened = openSyncRepo(values, io);
    try {
      const actor = opened.repo.getOrCreateDefaultActor(opened.workspace.id, new Date().toISOString());
      const result = resolveSyncConflict({
        repo: opened.repo,
        workspaceId: opened.workspace.id,
        conflictId,
        resolution,
        actorId: actor.id,
      });
      if (json) io.stdout(okOutput(result, { workspace_id: opened.workspace.id }));
      else io.stdout(`Conflicto ${String(result.id)} resuelto: ${String(result.status)}.\n`);
      return 0;
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'queue') {
    const action = positionals[1] ?? 'list';
    const opened = openSyncRepo(values, io);
    try {
      if (action === 'list') {
        const rows = listOfflineQueue({
          repo: opened.repo,
          workspaceId: opened.workspace.id,
          ...(stringValue(values, 'target') ? { targetKey: stringValue(values, 'target') } : {}),
          ...(stringValue(values, 'status') ? { status: stringValue(values, 'status') } : {}),
        });
        if (json) io.stdout(okOutput({ queue: rows, count: rows.length }, { workspace_id: opened.workspace.id }));
        else io.stdout(`Cola offline: ${rows.length} entradas.\n`);
        return 0;
      }
      if (action === 'enqueue') {
        const targetKey = stringValue(values, 'target') ?? 'server';
        const result = enqueueLocalMutationsForServer({
          repo: opened.repo,
          workspaceId: opened.workspace.id,
          targetKey,
          includePrompts: boolValue(values, 'include-prompts'),
        });
        if (json) io.stdout(okOutput({ target_key: targetKey, ...result }, { workspace_id: opened.workspace.id }));
        else io.stdout(`Cola offline (${targetKey}): encoladas=${result.queued}, ya existentes=${result.skipped}.\n`);
        return 0;
      }
      throw new MemoriumError('invalid_argument', `Unknown sync queue action "${action}".`, 'Use "memorium sync queue list|enqueue".');
    } finally {
      opened.db.close();
    }
  }

  if (sub === 'server-pull') {
    return await cmdSyncServerPull(values, io);
  }

  throw new MemoriumError(
    'invalid_argument',
    `Unknown sync subcommand "${sub ?? ''}".`,
    'Use: init | export | import | pull | status | conflicts | resolve | queue | push --url | server-pull --url.',
  );
}

async function cmdSyncServerPush(
  values: Values,
  io: CliIO,
): Promise<number> {
  const url = normalizeServerUrl(stringValue(values, 'url'));
  const token = serverAuthToken(values, io);
  const opened = openSyncRepo(values, io);
  try {
    const targetKey = `server:${url}`;
    const enqueued = enqueueLocalMutationsForServer({
      repo: opened.repo,
      workspaceId: opened.workspace.id,
      targetKey,
      includePrompts: boolValue(values, 'include-prompts'),
    });
    const result = await processOfflineQueue({
      repo: opened.repo,
      workspaceId: opened.workspace.id,
      targetKey,
      sender: async (mutations) => {
        const response = await fetch(`${url}/api/v1/sync/push`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ mutations }),
        });
        const parsed = (await response.json()) as {
          ok?: boolean;
          data?: { accepted?: Array<{ id: string; status?: string; conflict_id?: string | null; server_seq?: number | null }> };
          error?: { code?: string; message?: string };
        };
        if (!response.ok || parsed.ok !== true) {
          throw new Error(`${response.status} ${parsed.error?.code ?? 'sync_push_failed'}`);
        }
        return parsed.data?.accepted ?? [];
      },
    });
    const data = { url, target_key: targetKey, enqueued, ...result };
    if (boolValue(values, 'json')) io.stdout(okOutput(data, { workspace_id: opened.workspace.id }));
    else {
      io.stdout(
        [
          `Sync servidor (${url}): encoladas=${enqueued.queued}, enviadas=${result.sent}, conflictos=${result.conflicts}, fallidas=${result.failed}, pendientes=${result.remaining}.`,
          ...(result.errors.length > 0 ? [`  errores: ${result.errors.join('; ')} (la cola conserva reintentos con backoff).`] : []),
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    opened.db.close();
  }
}

async function cmdSyncServerPull(values: Values, io: CliIO): Promise<number> {
  const url = normalizeServerUrl(stringValue(values, 'url'));
  const token = serverAuthToken(values, io);
  const opened = openSyncRepo(values, io);
  try {
    const sinceRaw = stringValue(values, 'since');
    const since = sinceRaw && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : 0;
    const limit = stringValue(values, 'limit') ?? '100';
    const response = await fetch(`${url}/api/v1/sync/pull?since=${since}&limit=${limit}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const parsed = (await response.json()) as {
      ok?: boolean;
      data?: {
        workspace_id: string;
        next_cursor: number;
        has_more: boolean;
        items: Array<{
          id: string;
          entity: string;
          entity_id: string;
          op: string;
          payload: Record<string, unknown>;
          base_revision: number | null;
          client_ts: string;
        }>;
      };
      error?: { code?: string; message?: string };
    };
    if (!response.ok || parsed.ok !== true || !parsed.data) {
      throw new MemoriumError('unavailable', `Server pull failed: ${parsed.error?.code ?? response.status}.`, 'Check URL/token and retry; the client queue is unaffected.');
    }
    const workspaceRow = opened.repo.getWorkspaceById(opened.workspace.id);
    const settings = resolveSettings(opened.workspace.settings_json, workspaceRow?.kind);
    const now = new Date().toISOString();
    let applied = 0;
    let duplicates = 0;
    let conflicts = 0;
    for (const item of parsed.data.items) {
      if (item.entity === 'prompt' && !settings.shared_transport_allow_prompts) continue;
      const mutation: SyncMutation = {
        id: item.id,
        entity: item.entity as SyncMutation['entity'],
        entity_id: item.entity_id,
        op: item.op as SyncMutation['op'],
        payload: item.payload,
        base_revision: item.base_revision,
        client_ts: item.client_ts,
      };
      const result = applySyncMutation(
        { repo: opened.repo, workspaceId: opened.workspace.id, actorId: null, settings, now },
        mutation,
        { sharedTransport: true, originNode: 'server' },
      );
      if (result.status === 'applied') applied += 1;
      else if (result.status === 'duplicate') duplicates += 1;
      else if (result.status === 'conflict') conflicts += 1;
    }
    const targetKey = `server:${url}`;
    opened.repo.database().run(
      `INSERT INTO sync_targets (workspace_id, target_key, kind, location, cursor_seq, last_pull_at, last_push_at, status_json, created_at, updated_at)
       VALUES (?, ?, 'server', ?, ?, ?, NULL, ?, ?, ?)
       ON CONFLICT(workspace_id, target_key) DO UPDATE SET
         cursor_seq = MAX(sync_targets.cursor_seq, excluded.cursor_seq),
         last_pull_at = excluded.last_pull_at,
         status_json = excluded.status_json,
         updated_at = excluded.updated_at`,
      opened.workspace.id,
      targetKey,
      url,
      parsed.data.next_cursor,
      now,
      JSON.stringify({ applied, duplicates, conflicts, has_more: parsed.data.has_more }),
      now,
      now,
    );
    const data = {
      url,
      next_cursor: parsed.data.next_cursor,
      has_more: parsed.data.has_more,
      items: parsed.data.items.length,
      applied,
      duplicates,
      conflicts,
    };
    if (boolValue(values, 'json')) io.stdout(okOutput(data, { workspace_id: opened.workspace.id }));
    else {
      io.stdout(
        `Sync pull servidor: recibidas=${data.items}, aplicadas=${applied}, duplicadas=${duplicates}, conflictos=${conflicts}, next_cursor=${data.next_cursor}, has_more=${data.has_more}.\n`,
      );
    }
    return conflicts > 0 ? 1 : 0;
  } finally {
    opened.db.close();
  }
}

function cmdMigrate(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    apply: { type: 'boolean' },
    confirm: { type: 'boolean' },
    shadow: { type: 'boolean' },
    'shadow-dir': { type: 'string' },
    'include-prompts': { type: 'boolean' },
    'include-private': { type: 'boolean' },
    workspace: { type: 'string' },
    limit: { type: 'string' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'migrate');
  const sub = positionals[0] ?? 'engram';
  const json = boolValue(values, 'json');
  if (sub === 'engram') {
    const file = positionals[1];
    if (!file) {
      throw new MemoriumError(
        'invalid_argument',
        'Missing Engram export JSON file.',
        'Run "memorium migrate engram <engram-export.json> [--shadow] [--apply --confirm]".',
      );
    }
    const filePath = path.resolve(io.cwd, file);
    let input: unknown;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) throw new Error('not a file');
      if (stat.size > 512 * 1024 * 1024) {
        throw new MemoriumError('import_failed', 'Engram export file is too large.', 'Exports larger than 512 MiB are not supported.');
      }
      input = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    } catch (error) {
      if (error instanceof MemoriumError) throw error;
      throw new MemoriumError(
        'import_failed',
        'Engram export file could not be read or is not valid JSON.',
        'Provide the JSON file produced by "engram export" (never the internal SQLite database).',
        { source_modified: false },
      );
    }
    const apply = boolValue(values, 'apply');
    if (boolValue(values, 'shadow') && apply) {
      throw new MemoriumError('invalid_argument', 'Use either --shadow or --apply --confirm, not both.', 'Run shadow first, review, then apply.');
    }
    const dataDir = apply ? dataDirFrom(values, io) : undefined;
    const report = migrateEngram({
      input,
      mode: apply ? 'apply' : 'shadow',
      ...(dataDir ? { dataDir } : {}),
      confirm: boolValue(values, 'confirm'),
      ...(stringValue(values, 'shadow-dir') ? { shadowDir: stringValue(values, 'shadow-dir') } : {}),
      includePrompts: boolValue(values, 'include-prompts'),
      includePrivate: boolValue(values, 'include-private'),
      ...(stringValue(values, 'workspace') ? { workspaceSlug: stringValue(values, 'workspace') } : {}),
    });
    if (json) io.stdout(okOutput(report));
    else {
      io.stdout(
        [
          `Migración Engram (${report.mode}) — batch ${report.batch_id} · origen versión ${report.source_version} · origen intacto=${!report.source_modified}`,
          `  fuente: sesiones=${report.source_counts.sessions} observaciones=${report.source_counts.observations} prompts=${report.source_counts.prompts} relaciones=${report.source_counts.relations}`,
          `  importado: proyectos=${report.counts.projects} sesiones=${report.counts.sessions} resúmenes=${report.counts.session_summaries} observaciones=${report.counts.observations} relaciones=${report.counts.relations} prompts=${report.counts.prompts} versiones_sintetizadas=${report.counts.observation_versions_synthesized}`,
          `  omitidos: private=${report.counts.skipped_private} prompts=${report.counts.skipped_prompts} borrados=${report.counts.skipped_deleted} relaciones_colgantes=${report.counts.skipped_dangling_relations} existentes=${report.counts.skipped_existing}`,
          `  discrepancias=${report.discrepancies.length} avisos=${report.warnings.length} rollback=${report.rollback.available ? `memorium migrate rollback ${report.rollback.batch_id}` : 'no disponible en sombra'}`,
          '',
        ].join('\n'),
      );
      if (report.mode === 'shadow') {
        io.stdout('Modo sombra: no se modificó la base destino; revisa el informe y repite con --apply --confirm para cutover.\n');
      }
    }
    return 0;
  }
  if (sub === 'rollback') {
    const batchId = positionals[1];
    if (!batchId) {
      throw new MemoriumError('invalid_argument', 'Missing import batch id.', 'Run "memorium migrate rollback <batch-id>".');
    }
    const dataDir = dataDirFrom(values, io);
    const dbPath = databasePathForDataDir(dataDir);
    if (!fs.existsSync(dbPath)) throw notInitializedError();
    const db = new SqliteDatabase(dbPath);
    try {
      const repo = new SqliteRepository(db);
      const result = rollbackImportBatch({ repo, batchId });
      if (json) io.stdout(okOutput(result));
      else {
        io.stdout(
          `Batch ${result.batch_id} revertido (${result.status}); entidades eliminadas=${result.total_deleted} (${Object.entries(result.deleted)
            .map(([key, value]) => `${key}=${value}`)
            .join(', ')}). Origen Engram intacto.\n`,
        );
      }
      return 0;
    } finally {
      db.close();
    }
  }
  if (sub === 'batches' || sub === 'status') {
    const dataDir = dataDirFrom(values, io);
    const dbPath = databasePathForDataDir(dataDir);
    if (!fs.existsSync(dbPath)) throw notInitializedError();
    const db = new SqliteDatabase(dbPath);
    try {
      const repo = new SqliteRepository(db);
      const workspace = stringValue(values, 'workspace')
        ? repo.getWorkspaceBySlug(stringValue(values, 'workspace') ?? '')
        : null;
      if (stringValue(values, 'workspace') && !workspace) {
        throw new MemoriumError('not_found', 'Workspace not found.', 'Check the workspace slug.');
      }
      const batches = listImportBatches(
        repo,
        workspace?.id,
        stringValue(values, 'limit') ? Number(stringValue(values, 'limit')) : 100,
      );
      if (json) io.stdout(okOutput({ batches, count: batches.length }));
      else if (batches.length === 0) io.stdout('Sin batches de importación.\n');
      else {
        io.stdout(
          batches
            .map(
              (batch) =>
                `${batch.id} · ${batch.kind} · ${batch.status} · sombra=${batch.shadow} · ${batch.created_at}`,
            )
            .join('\n') + '\n',
        );
      }
      return 0;
    } finally {
      db.close();
    }
  }
  throw new MemoriumError(
    'invalid_argument',
    `Unknown migrate subcommand "${sub}".`,
    'Use: migrate engram <file> [--shadow] [--apply --confirm] | migrate rollback <batch-id> | migrate batches.',
  );
}

function cmdRepair(args: string[], io: CliIO): number {
  const { values, positionals } = parseCliArgs(args, {
    confirm: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  });
  if (boolValue(values, 'help')) return showHelp(io, 'repair');
  if (positionals.length > 0) {
    throw new MemoriumError('invalid_argument', 'repair does not accept positional arguments.', 'Run "memorium repair [--dry-run|--confirm]".');
  }
  const dataDir = dataDirFrom(values, io);
  const dbPath = databasePathForDataDir(dataDir);
  if (!fs.existsSync(dbPath)) throw notInitializedError();
  const db = new SqliteDatabase(dbPath);
  try {
    const repo = new SqliteRepository(db);
    const workspace = repo.getOrCreateDefaultWorkspace(new Date().toISOString());
    const confirm = boolValue(values, 'confirm') && !boolValue(values, 'dry-run');
    const data = confirm
      ? applyRepair(repo, { workspaceId: workspace.id, actorId: repo.getOrCreateDefaultActor(workspace.id, new Date().toISOString()).id })
      : previewRepair(repo, { workspaceId: workspace.id });
    if (boolValue(values, 'json')) io.stdout(okOutput(data, { workspace_id: workspace.id, mode: confirm ? 'apply' : 'preview' }));
    else {
      const preview = 'preview' in data ? data.preview : data;
      io.stdout(
        [
          `Repair ${confirm ? 'aplicado' : '(previsualización; usa --confirm para aplicar)'} — acciones seguras=${preview.actions.length}, entidades=${preview.total_actions}`,
          ...preview.actions.map((action) => `  ${action.id}: ${action.count} — ${action.description}`),
          `  incidencias no automáticas: conflictos abiertos=${preview.issues.open_conflicts}, batches incompletos=${preview.issues.incomplete_batches}`,
          'Repair no borra contenido ni resuelve conflictos; usa "memorium sync conflicts/resolve" y "memorium migrate rollback".',
          '',
        ].join('\n'),
      );
    }
    return 0;
  } finally {
    db.close();
  }
}

export async function main(rawArgv: string[], io: CliIO = createProcessIO()): Promise<number> {
  const resolution = resolveCliLang(rawArgv, io.env);
  setCliLang(resolution.lang);
  const argv = resolution.args;
  const jsonRequested = argv.includes('--json');
  try {
    if (resolution.invalidFlag !== undefined) {
      throw new MemoriumError(
        'invalid_argument',
        t().errors.unsupportedLang(resolution.invalidFlag),
        t().errors.unsupportedLangRemediation,
      );
    }
    if (argv.length === 0) {
      io.stdout(mainHelp(getCliLang(), helpContext()));
      return 0;
    }
    let first = argv[0];
    if (first === '--help' || first === '-h' || first === 'help') {
      return showHelp(io, argv[1]);
    }
    if (first === '--version' || first === '-V') {
      io.stdout(`memorium ${MEMORIUM_VERSION}\n`);
      return 0;
    }
    if (first === '--dashboard') first = 'dashboard';
    const rest = argv.slice(1);
    switch (first) {
      case 'init':
        return cmdInit(rest, io);
      case 'doctor':
        return cmdDoctor(rest, io);
      case 'save':
        return await cmdSave(rest, io);
      case 'search':
        return await cmdSearch(rest, io);
      case 'get':
        return cmdGet(rest, io);
      case 'timeline':
        return cmdTimeline(rest, io);
      case 'context':
        return cmdContext(rest, io);
      case 'update':
        return cmdUpdate(rest, io);
      case 'delete':
        return cmdDelete(rest, io);
      case 'pin':
        return cmdPin(rest, io, true);
      case 'unpin':
        return cmdPin(rest, io, false);
      case 'review':
        return cmdReview(rest, io);
      case 'export':
        return cmdExport(rest, io);
      case 'import':
        return cmdImport(rest, io);
      case 'project':
        return cmdProject(rest, io);
      case 'skill':
        return cmdSkill(rest, io);
      case 'ledger':
        return cmdLedger(rest, io);
      case 'stats':
        return cmdStats(rest, io);
      case 'settings':
        return cmdSettings(rest, io);
      case 'serve':
        return await cmdServe(rest, io);
      case 'dashboard':
        return await cmdDashboard(rest, io);
      case 'backup':
        return await cmdBackup(rest, io);
      case 'restore':
        return cmdRestore(rest, io);
      case 'workspace':
        return cmdWorkspace(rest, io);
      case 'membership':
        return cmdMembership(rest, io);
      case 'token':
        return cmdToken(rest, io);
      case 'approval':
        return cmdApproval(rest, io);
      case 'privacy':
        return cmdPrivacy(rest, io);
      case 'automation':
        return await cmdAutomation(rest, io);
      case 'forget-subject':
        return cmdForgetSubject(rest, io);
      case 'audit':
        return cmdAudit(rest, io);
      case 'health':
        return cmdHealth(rest, io);
      case 'metrics':
        return cmdMetrics(rest, io);
      case 'project-context':
        return cmdProjectContext(rest, io);
      case 'decision':
        return cmdDecision(rest, io);
      case 'judge':
        return cmdJudge(rest, io);
      case 'compare':
        return cmdCompare(rest, io);
      case 'conflicts':
        return cmdConflicts(rest, io);
      case 'consolidate':
        return cmdConsolidate(rest, io);
      case 'embeddings':
        return await cmdEmbeddings(rest, io);
      case 'obsidian':
        return cmdObsidian(rest, io);
      case 'stuck':
        return cmdStuck(rest, io);
      case 'goal':
        return cmdGoal(rest, io);
      case 'eval':
        return cmdEval(rest, io);
      case 'sync':
        return await cmdSync(rest, io);
      case 'migrate':
        return cmdMigrate(rest, io);
      case 'repair':
        return cmdRepair(rest, io);
      case 'mcp':
        return await cmdMcp(rest, io);
      case 'hook':
        return await cmdHook(rest, io);
      case 'setup':
        return await cmdSetup(rest, io);
      default:
        throw new MemoriumError(
          'invalid_argument',
          t().errors.unknownCommand,
          t().errors.runHelpList,
        );
    }
  } catch (error) {
    const err = toMemoriumError(error);
    if (jsonRequested) {
      io.stderr(`${JSON.stringify(err.toJSON(), null, 2)}\n`);
    } else {
      io.stderr(
        `${t().errors.errorLabel} [${err.code}]: ${err.message}\n${t().errors.remediationLabel}: ${err.remediation}\n`,
      );
    }
    return 1;
  }
}
