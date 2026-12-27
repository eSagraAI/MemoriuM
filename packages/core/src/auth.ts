import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { z } from 'zod';
import { SCOPES } from './types.js';
import { ROLES } from './types.js';

export const API_TOKEN_PREFIX = 'mrm';
export const BOOTSTRAP_TOKEN_PREFIX = 'mboot';
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const PREFIX_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export const TokenScopesSchema = z
  .object({
    role: z.enum(ROLES).optional(),
    profile: z.enum(['core', 'agent', 'admin']).optional(),
    projects: z.array(z.string().min(1).max(200)).max(200).optional(),
    scopes: z.array(z.enum(SCOPES)).min(1).max(4).optional(),
    tools: z.array(z.string().min(1).max(100)).max(100).optional(),
  })
  .strict();
export type TokenScopes = z.infer<typeof TokenScopesSchema>;

function randomPrefix(): string {
  const bytes = randomBytes(8);
  let out = '';
  for (const byte of bytes) {
    out += PREFIX_ALPHABET[byte % PREFIX_ALPHABET.length] ?? 'a';
  }
  return out;
}

export function hashSecret(secret: string, salt: Buffer = randomBytes(16)): string {
  const derived = scryptSync(secret, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifySecret(secret: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? '', 'hex');
  const expected = Buffer.from(parts[5] ?? '', 'hex');
  if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p) || salt.length === 0) {
    return false;
  }
  try {
    const derived = scryptSync(secret, salt, expected.length || SCRYPT_KEYLEN, { N: n, r, p });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

const VERIFIED_SECRET_CACHE = new Set<string>();
const MAX_VERIFIED_SECRET_CACHE = 1024;

/**
 * Caches successful scrypt verifications keyed by a SHA-256 of (secret, stored hash).
 * Revocation/expiry/membership are still checked against the database on every request;
 * only the expensive KDF is skipped for secrets that already matched their stored hash.
 * Wrong secrets are never cached, and a rotated hash produces a different cache key.
 */
export function verifySecretCached(secret: string, stored: string): boolean {
  const key = createHash('sha256').update(`${secret}\u0000${stored}`, 'utf8').digest('hex');
  if (VERIFIED_SECRET_CACHE.has(key)) return true;
  const ok = verifySecret(secret, stored);
  if (ok) {
    if (VERIFIED_SECRET_CACHE.size >= MAX_VERIFIED_SECRET_CACHE) {
      const oldest = VERIFIED_SECRET_CACHE.values().next().value as string | undefined;
      if (oldest !== undefined) VERIFIED_SECRET_CACHE.delete(oldest);
    }
    VERIFIED_SECRET_CACHE.add(key);
  }
  return ok;
}

export function generateApiToken(): { token: string; prefix: string; secret: string; secretHash: string } {
  const prefix = randomPrefix();
  const secret = randomBytes(24).toString('base64url');
  return {
    token: `${API_TOKEN_PREFIX}_${prefix}_${secret}`,
    prefix,
    secret,
    secretHash: hashSecret(secret),
  };
}

export function parseApiToken(token: string): { prefix: string; secret: string } | null {
  const match = /^mrm_([a-z0-9]{8})_([A-Za-z0-9_-]{16,})$/.exec(token.trim());
  if (!match?.[1] || !match[2]) return null;
  return { prefix: match[1], secret: match[2] };
}

export function generateBootstrapToken(): { token: string; prefix: string; secret: string; tokenHash: string } {
  const prefix = randomPrefix();
  const secret = randomBytes(24).toString('base64url');
  return {
    token: `${BOOTSTRAP_TOKEN_PREFIX}_${prefix}_${secret}`,
    prefix,
    secret,
    tokenHash: hashSecret(secret),
  };
}

export function parseBootstrapToken(token: string): { prefix: string; secret: string } | null {
  const match = /^mboot_([a-z0-9]{8})_([A-Za-z0-9_-]{16,})$/.exec(token.trim());
  if (!match?.[1] || !match[2]) return null;
  return { prefix: match[1], secret: match[2] };
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Comparación en tiempo constante para tokens/CSRF de igual longitud esperada. */
export function timingSafeEqualString(actual: string, expected: string): boolean {
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    // Compara contra sí mismo para mantener un coste constante representativo.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function parseTokenScopes(raw: string | TokenScopes | null | undefined): TokenScopes {
  if (!raw) return {};
  if (typeof raw !== 'string') return TokenScopesSchema.parse(raw);
  try {
    const value = JSON.parse(raw) as unknown;
    return TokenScopesSchema.parse(value);
  } catch {
    return {};
  }
}

export function parseRawTokenScopes(raw: unknown): TokenScopes {
  return TokenScopesSchema.parse(raw ?? {});
}

/** Orden de privilegio: owner > approver > member > reader; metrics es un rol aislado. */
export function roleRank(role: string): number {
  switch (role) {
    case 'owner':
      return 5;
    case 'approver':
      return 4;
    case 'member':
      return 3;
    case 'reader':
      return 2;
    case 'metrics':
      return 1;
    default:
      return 0;
  }
}

export function isRole(value: string): value is (typeof ROLES)[number] {
  return (ROLES as readonly string[]).includes(value);
}
