import { describe, expect, it } from 'vitest';
import {
  applyCaptureLimits,
  DEFAULT_REVIEW_WINDOWS_DAYS,
  mergeSettingsJson,
  newId,
  redactText,
  resolveSettings,
  truncateUtf8,
  ulid,
  ULID_REGEX,
} from '@memorium/core';
import { syntheticSecrets, secretBearingObservation } from './fixtures/synthetic-secrets.js';
import { utf8ByteLength } from '@memorium/core';

describe('ULID ids', () => {
  it('generates prefixed ULIDs that are unique and monotonically ordered', () => {
    const ids = Array.from({ length: 200 }, () => newId('observation', 1_800_000_000_000));
    for (const id of ids) {
      expect(id.startsWith('obs_')).toBe(true);
      expect(ULID_REGEX.test(id.slice(4))).toBe(true);
    }
    const sorted = [...ids].sort();
    expect(sorted).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ulid(0)).toMatch(ULID_REGEX);
  });

  it('supports all id kinds with their documented prefixes', () => {
    expect(newId('workspace')).toMatch(/^ws_/);
    expect(newId('actor')).toMatch(/^act_/);
    expect(newId('project')).toMatch(/^prj_/);
    expect(newId('session')).toMatch(/^ses_/);
    expect(newId('relation')).toMatch(/^rel_/);
    expect(newId('prompt')).toMatch(/^prm_/);
    expect(newId('ledger')).toMatch(/^evt_/);
  });
});

describe('redaction', () => {
  it('removes <private> blocks, bracket variants and unclosed blocks', () => {
    const paired = redactText('antes <private>secreto</private> después');
    expect(paired.value).toBe('antes [REDACTED:private] después');
    expect(paired.report.private_tags_removed).toBe(1);

    const brackets = redactText('[private]oculto[/private] visible');
    expect(brackets.value).toBe('[REDACTED:private] visible');
    expect(brackets.report.private_tags_removed).toBe(1);

    const unclosed = redactText('inicio <private>todo lo siguiente');
    expect(unclosed.value).toBe('inicio [REDACTED:private]');
    expect(unclosed.value).not.toContain('todo lo siguiente');
    expect(unclosed.report.private_tags_removed).toBe(1);
  });

  it('redacts high-confidence synthetic secrets without leaving their values', () => {
    const samples = secretBearingObservation();
    const result = redactText(`${samples.title}\n${samples.content}`);
    expect(result.report.secrets_redacted).toBeGreaterThanOrEqual(7);
    expect(result.report.private_tags_removed).toBe(1);
    for (const secret of syntheticSecrets()) {
      expect(result.value).not.toContain(secret.value);
    }
    expect(result.value).toContain('[REDACTED:github_token]');
    expect(result.value).toContain('[REDACTED:aws_access_key]');
    expect(result.value).toContain('[REDACTED:api_key]');
    expect(result.value).toContain('[REDACTED:jwt]');
    expect(result.value).toContain('[REDACTED:bearer_token]');
    expect(result.value).toContain('[REDACTED:connection_string]');
    expect(result.value).toContain('[REDACTED:credential]');
    expect(result.value).toContain('[REDACTED:private]');
    expect(result.value).toContain('[REDACTED:private_key]');
    expect(result.value).toContain('[REDACTED:slack_token]');
  });

  it('does not mangle ordinary text such as passwords policy or tokens guidance', () => {
    const ordinary = 'La política de passwords exige revisar tokens y secretos en revisión.';
    const result = redactText(ordinary);
    expect(result.value).toBe(ordinary);
    expect(result.report.secrets_redacted).toBe(0);
  });
});

describe('UTF-8 truncation', () => {
  it('never splits multibyte sequences and respects the byte budget', () => {
    for (let limit = 1; limit <= 24; limit += 1) {
      const text = 'áéíóú 🔥🚀 ñandú 漢字';
      const result = truncateUtf8(text, limit);
      expect(utf8ByteLength(result.value)).toBeLessThanOrEqual(limit);
      expect(result.value.normalize('NFC')).toBe(result.value);
      expect(Buffer.from(result.value, 'utf8').toString('utf8')).toBe(result.value);
      expect(result.value).not.toContain('\uFFFD');
    }
  });

  it('reports truncation metadata and supports small budgets without a broken marker', () => {
    const exact = truncateUtf8('abc', 3);
    expect(exact.truncated).toBe(false);
    expect(exact.value).toBe('abc');

    const tiny = truncateUtf8('abcdef', 2, '…');
    expect(tiny.truncated).toBe(true);
    expect(tiny.limit_bytes).toBe(2);
    expect(tiny.original_bytes).toBe(6);
    expect(utf8ByteLength(tiny.value)).toBeLessThanOrEqual(2);

    const withMarker = truncateUtf8('ééééé', 5);
    expect(withMarker.value).toBe('é…');
    expect(withMarker.truncated).toBe(true);
  });

  it('redacts before truncating and preserves valid UTF-8 metadata', () => {
    const secrets = syntheticSecrets();
    const github = secrets.find((item) => item.name === 'github_token')?.value ?? '';
    const result = applyCaptureLimits({
      title: `Título con ${github} y más texto`,
      content: `Prefijo válido ${'🔥'.repeat(20)} token ${github}`,
      limits: { maxTitleBytes: 20, maxContentBytes: 25 },
    });
    expect(result.title).not.toContain(github);
    expect(result.content).not.toContain(github);
    expect(result.redaction.secrets_redacted).toBe(2);
    expect(result.truncation.title.truncated).toBe(true);
    expect(result.truncation.content.truncated).toBe(true);
    expect(result.truncation.title.limit_bytes).toBe(20);
    expect(result.truncation.content.limit_bytes).toBe(25);
    expect(utf8ByteLength(result.title)).toBeLessThanOrEqual(20);
    expect(utf8ByteLength(result.content)).toBeLessThanOrEqual(25);
    expect(Buffer.from(result.content, 'utf8').toString('utf8')).toBe(result.content);
  });
});

describe('settings', () => {
  it('has the documented review windows by observation type', () => {
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.config).toBe(90);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.preference).toBe(90);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.discovery).toBe(180);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.pattern).toBe(180);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.decision).toBe(180);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.architecture).toBe(360);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.bugfix).toBe(360);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.policy).toBe(360);
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.learning).toBeNull();
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.session_summary).toBeNull();
    expect(DEFAULT_REVIEW_WINDOWS_DAYS.handoff).toBeNull();
  });

  it('merges partial overrides and rejects unknown types or inconsistent limits', () => {
    const merged = mergeSettingsJson(null, {
      review_windows_days: { config: 30, learning: 45 },
      dedupe_window_hours: 12,
    });
    expect(merged.settings.review_windows_days.config).toBe(30);
    expect(merged.settings.review_windows_days.learning).toBe(45);
    expect(merged.settings.review_windows_days.decision).toBe(180);
    expect(merged.settings.dedupe_window_hours).toBe(12);

    expect(() => resolveSettings({ review_windows_days: { bogus: 10 } })).toThrow(/Unknown observation type/);
    expect(() =>
      resolveSettings({
        context_default_budget_bytes: 100_000,
        context_max_budget_bytes: 10_000,
      }),
    ).toThrow(/must not exceed/);
    expect(() => resolveSettings('not json')).toThrow(/not valid JSON/);
  });
});
