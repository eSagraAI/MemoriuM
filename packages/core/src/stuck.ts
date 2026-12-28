import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex, truncateUtf8 } from './redact.js';

export const STUCK_STATE_FILENAME = 'hook-stuck-state.json';

export interface StuckSignalInput {
  dataDir: string;
  host: string;
  sessionId?: string | undefined;
  toolName: string;
  argsHash: string;
  failed?: boolean | undefined;
  success?: boolean | undefined;
  now: string;
  repeatThreshold: number;
  failureThreshold: number;
}

export interface StuckSignalResult {
  stuck: boolean;
  should_offer: boolean;
  already_offered: boolean;
  episode_key: string | null;
  repeated_count: number;
  consecutive_failures: number;
  reason: string;
  candidate_dedupe_key: string | null;
}

export interface StuckStateSession {
  recent: Array<{ tool: string; args_hash: string; failed: boolean; at: string }>;
  consecutive_failures: number;
  offered_episodes: string[];
  updated_at: string;
}

export interface StuckStateFile {
  version: 1;
  sessions: Record<string, StuckStateSession>;
}

function statePath(dataDir: string): string {
  return path.join(dataDir, STUCK_STATE_FILENAME);
}

function emptyState(): StuckStateFile {
  return { version: 1, sessions: {} };
}

export function readStuckState(dataDir: string): StuckStateFile {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath(dataDir), 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      const sessions =
        record.sessions && typeof record.sessions === 'object' && !Array.isArray(record.sessions)
          ? (record.sessions as Record<string, StuckStateSession>)
          : {};
      return { version: 1, sessions };
    }
  } catch {
    // Missing or corrupted local state starts clean.
  }
  return emptyState();
}

function writeStuckState(dataDir: string, state: StuckStateFile): void {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = statePath(dataDir);
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(temp, file);
}

function pruneState(state: StuckStateFile, nowIso: string): void {
  const nowMs = Date.parse(nowIso);
  const cutoff = nowMs - 24 * 3_600_000;
  const keys = Object.keys(state.sessions);
  for (const key of keys) {
    const session = state.sessions[key];
    if (!session) continue;
    if (!Number.isFinite(Date.parse(session.updated_at)) || Date.parse(session.updated_at) < cutoff) {
      delete state.sessions[key];
    }
  }
  const remaining = Object.keys(state.sessions)
    .sort((a, b) => Date.parse(state.sessions[b]?.updated_at ?? '') - Date.parse(state.sessions[a]?.updated_at ?? ''));
  for (const key of remaining.slice(50)) delete state.sessions[key];
}

export function recordStuckSignal(input: StuckSignalInput): StuckSignalResult {
  const state = readStuckState(input.dataDir);
  pruneState(state, input.now);
  const sessionKey = `${input.host}:${input.sessionId ?? 'default'}`;
  const session: StuckStateSession = state.sessions[sessionKey] ?? {
    recent: [],
    consecutive_failures: 0,
    offered_episodes: [],
    updated_at: input.now,
  };
  const failed = input.failed === true || input.success === false;
  session.recent.push({
    tool: input.toolName.slice(0, 80),
    args_hash: input.argsHash.slice(0, 64),
    failed,
    at: input.now,
  });
  if (session.recent.length > 20) session.recent = session.recent.slice(-20);
  session.consecutive_failures = failed ? session.consecutive_failures + 1 : 0;
  session.updated_at = input.now;

  let repeatedCount = 0;
  const tail = session.recent[session.recent.length - 1];
  if (tail) {
    for (let index = session.recent.length - 1; index >= 0; index -= 1) {
      const item = session.recent[index];
      if (item && item.tool === tail.tool && item.args_hash === tail.args_hash) repeatedCount += 1;
      else break;
    }
  }

  const repeatTrigger = repeatedCount >= input.repeatThreshold;
  const failureTrigger = session.consecutive_failures >= input.failureThreshold;
  if (!repeatTrigger && !failureTrigger) {
    state.sessions[sessionKey] = session;
    writeStuckState(input.dataDir, state);
    return {
      stuck: false,
      should_offer: false,
      already_offered: false,
      episode_key: null,
      repeated_count: repeatedCount,
      consecutive_failures: session.consecutive_failures,
      reason: 'below_threshold',
      candidate_dedupe_key: null,
    };
  }

  const episodeKind = repeatTrigger ? 'repeat' : 'failure';
  const episodeKey = sha256Hex(
    `${sessionKey}|${tail?.tool ?? input.toolName}|${tail?.args_hash ?? input.argsHash}|${episodeKind}`,
  ).slice(0, 32);
  const alreadyOffered = session.offered_episodes.includes(episodeKey);
  if (!alreadyOffered) {
    session.offered_episodes.push(episodeKey);
    if (session.offered_episodes.length > 50) {
      session.offered_episodes = session.offered_episodes.slice(-50);
    }
  }
  state.sessions[sessionKey] = session;
  writeStuckState(input.dataDir, state);
  return {
    stuck: true,
    should_offer: !alreadyOffered,
    already_offered: alreadyOffered,
    episode_key: episodeKey,
    repeated_count: repeatedCount,
    consecutive_failures: session.consecutive_failures,
    reason: repeatTrigger ? 'repeated_call' : 'repeated_failures',
    candidate_dedupe_key: `stuck:${episodeKey}`,
  };
}

export function resetStuckState(dataDir: string): void {
  try {
    fs.unlinkSync(statePath(dataDir));
  } catch {
    // Nothing to reset.
  }
}

export function stuckStateSummary(dataDir: string): {
  path: string;
  sessions: number;
  stuck_signals: number;
  offered_episodes: number;
} {
  const state = readStuckState(dataDir);
  const sessions = Object.values(state.sessions);
  return {
    path: statePath(dataDir),
    sessions: sessions.length,
    stuck_signals: sessions.reduce((sum, session) => sum + session.offered_episodes.length, 0),
    offered_episodes: sessions.reduce((sum, session) => sum + session.offered_episodes.length, 0),
  };
}

/**
 * Clave determinista (sin contenido) para señales de objetivo fallido en ledger:
 * solo sesión, skills afectadas, outcome y día UTC.
 */
export function goalSignalKey(input: {
  sessionId?: string | null | undefined;
  skillIds: readonly string[];
  outcome: string;
  day: string;
}): string {
  return sha256Hex(
    [
      input.sessionId ?? 'no-session',
      input.outcome,
      input.day,
      [...input.skillIds].sort().join(','),
    ].join('|'),
  ).slice(0, 32);
}

export function hashToolArgs(value: unknown): string {
  let canonical = '';
  if (typeof value === 'string') canonical = value;
  else {
    try {
      canonical = JSON.stringify(value ?? {});
    } catch {
      canonical = String(value);
    }
  }
  return sha256Hex(canonical).slice(0, 32);
}

export interface PassiveHandbackInput {
  handback?: unknown;
  summary?: unknown;
  output?: unknown;
  key_learnings?: unknown;
  title?: unknown;
}

export interface PassiveHandbackResult {
  text: string;
  source: 'key_learnings' | 'handback' | 'summary';
  bytes: number;
}

const KEY_LEARNINGS_REGEX = /##\s*Key Learnings\s*:?\s*\r?\n([\s\S]*?)(?:\r?\n##\s|$)/i;

export function extractPassiveHandback(
  input: PassiveHandbackInput,
  maxBytes: number,
): PassiveHandbackResult | null {
  const candidates: Array<{ source: PassiveHandbackResult['source']; value: string }> = [];
  if (typeof input.handback === 'string' && input.handback.trim().length > 0) {
    candidates.push({ source: 'handback', value: input.handback });
  }
  if (typeof input.summary === 'string' && input.summary.trim().length > 0) {
    candidates.push({ source: 'summary', value: input.summary });
  }
  if (typeof input.output === 'string' && input.output.trim().length > 0) {
    const match = KEY_LEARNINGS_REGEX.exec(input.output);
    if (match?.[1] && match[1].trim().length > 0) {
      candidates.push({ source: 'key_learnings', value: match[1] });
    }
  }
  if (typeof input.key_learnings === 'string' && input.key_learnings.trim().length > 0) {
    candidates.push({ source: 'key_learnings', value: input.key_learnings });
  } else if (Array.isArray(input.key_learnings)) {
    const items = input.key_learnings
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => `- ${item.trim()}`);
    if (items.length > 0) candidates.push({ source: 'key_learnings', value: items.join('\n') });
  }
  const preferred =
    candidates.find((candidate) => candidate.source === 'key_learnings') ??
    candidates.find((candidate) => candidate.source === 'handback') ??
    candidates[0];
  if (!preferred) return null;
  const clean = preferred.value.replace(/\r\n/g, '\n').trim();
  if (clean.length === 0) return null;
  const limited = truncateUtf8(clean, maxBytes).value;
  return {
    text: limited,
    source: preferred.source,
    bytes: Buffer.byteLength(limited, 'utf8'),
  };
}
