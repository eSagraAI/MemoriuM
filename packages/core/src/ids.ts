import { randomBytes } from 'node:crypto';

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_CHARS = 10;
const RANDOM_CHARS = 16;
const MAX_TIME = 0xffffffffffff;

export const ULID_REGEX = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export type IdKind =
  | 'workspace'
  | 'actor'
  | 'project'
  | 'session'
  | 'observation'
  | 'relation'
  | 'prompt'
  | 'ledger'
  | 'mutation'
  | 'skill'
  | 'skill_candidate'
  | 'skill_outcome'
  | 'token'
  | 'bootstrap'
  | 'ui_session'
  | 'approval'
  | 'privacy'
  | 'context'
  | 'rule'
  | 'judgment'
  | 'journal'
  | 'consolidation'
  | 'writeback'
  | 'batch'
  | 'conflict'
  | 'node'
  | 'repair'
  | 'lease'
  | 'automation_run'
  | 'automation_decision';

const PREFIXES: Record<IdKind, string> = {
  workspace: 'ws',
  actor: 'act',
  project: 'prj',
  session: 'ses',
  observation: 'obs',
  relation: 'rel',
  prompt: 'prm',
  ledger: 'evt',
  mutation: 'mut',
  skill: 'skl',
  skill_candidate: 'skc',
  skill_outcome: 'sko',
  token: 'tok',
  bootstrap: 'boot',
  ui_session: 'uises',
  approval: 'apr',
  privacy: 'prv',
  context: 'ctx',
  rule: 'rul',
  judgment: 'jdg',
  journal: 'djn',
  consolidation: 'cns',
  writeback: 'vwb',
  batch: 'imp',
  conflict: 'cfl',
  node: 'node',
  repair: 'rpr',
  lease: 'wl',
  automation_run: 'arun',
  automation_decision: 'adec',
};

let lastTime = -1;
let lastRandom: Uint8Array = new Uint8Array(10);

function encodeTime(time: number): string {
  let value = time;
  const chars = new Array<string>(TIME_CHARS);
  for (let i = TIME_CHARS - 1; i >= 0; i -= 1) {
    chars[i] = ENCODING[value % 32] ?? '0';
    value = Math.floor(value / 32);
  }
  return chars.join('');
}

function encodeRandom(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  const chars = new Array<string>(RANDOM_CHARS);
  for (let i = RANDOM_CHARS - 1; i >= 0; i -= 1) {
    chars[i] = ENCODING[Number(value & 31n)] ?? '0';
    value >>= 5n;
  }
  return chars.join('');
}

function incrementRandom(bytes: Uint8Array): void {
  for (let i = bytes.length - 1; i >= 0; i -= 1) {
    const current = bytes[i] ?? 0;
    if (current === 255) {
      bytes[i] = 0;
    } else {
      bytes[i] = current + 1;
      return;
    }
  }
}

function randomBytes10(): Uint8Array {
  return new Uint8Array(randomBytes(10));
}

function nextMonotonic(time: number): { time: number; random: Uint8Array } {
  if (time > lastTime) {
    lastTime = time;
    lastRandom = randomBytes10();
  } else {
    incrementRandom(lastRandom);
  }
  return { time: lastTime, random: lastRandom };
}

export function ulid(now: number = Date.now()): string {
  const requested = Math.max(0, Math.min(MAX_TIME, Math.floor(now)));
  const { time, random } = nextMonotonic(requested);
  return `${encodeTime(time)}${encodeRandom(random)}`;
}

export function idPrefix(kind: IdKind): string {
  return PREFIXES[kind];
}

export function newId(kind: IdKind, now: number = Date.now()): string {
  return `${PREFIXES[kind]}_${ulid(now)}`;
}

export function isFullId(value: string, kind?: IdKind): boolean {
  if (kind) {
    const prefix = `${PREFIXES[kind]}_`;
    if (!value.startsWith(prefix)) return false;
    return ULID_REGEX.test(value.slice(prefix.length));
  }
  const match = /^([a-z]+)_([0-9A-HJKMNP-TV-Z]{26})$/.exec(value);
  return Boolean(match?.[2] && ULID_REGEX.test(match[2]));
}

export function assertFullId(value: string, kind: IdKind): void {
  if (!isFullId(value, kind)) {
    throw new Error(`Invalid ${kind} id`);
  }
}
