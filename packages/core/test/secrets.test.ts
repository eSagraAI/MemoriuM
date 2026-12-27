import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  utf8ByteLength,
} from '@memorium/core';
import { createTempDb, readDatabaseFiles } from './helpers.js';
import {
  secretBearingObservation,
  syntheticSecrets,
} from './fixtures/synthetic-secrets.js';

function assertNoSecrets(haystack: string, context: string): void {
  for (const secret of syntheticSecrets()) {
    expect(haystack.includes(secret.value), `${context} leaked ${secret.name}`).toBe(false);
  }
}

describe('secret leak prevention', () => {
  it('keeps synthetic secrets out of the database, exports, prompts, history, ledger and search logs', () => {
    const t = createTempDb();
    try {
      const secrets = syntheticSecrets();
      const githubToken = secrets.find((s) => s.name === 'github_token')?.value ?? '';
      const passwordValue = secrets.find((s) => s.name === 'password_value')?.value ?? '';
      const input = secretBearingObservation();

      const saved = t.service.save({
        project: 'demo',
        title: input.title,
        content: input.content,
        type: 'bugfix',
        tags: ['seguridad'],
      });
      expect(saved.capture.redaction.secrets_redacted).toBeGreaterThanOrEqual(7);
      expect(saved.capture.redaction.private_tags_removed).toBe(1);
      assertNoSecrets(saved.observation.title, 'saved title');
      assertNoSecrets(saved.observation.content, 'saved content');
      expect(saved.observation.content).toContain('[REDACTED:private]');

      const updated = t.service.updateObservation(saved.observation.id, {
        content: `${saved.observation.content}\nMotivo con secreto: ${githubToken}`,
        reason: `motivo sensible password = "${passwordValue}"`,
      });
      assertNoSecrets(updated.observation.content, 'updated content');

      const history = t.service.getObservation(saved.observation.id, { history: true });
      assertNoSecrets(JSON.stringify(history), 'history');
      expect(history.history?.versions[0]?.change_reason ?? '').not.toContain(passwordValue);
      expect(history.history?.versions[0]?.change_reason).toContain('[REDACTED:credential]');

      const prompt = t.service.savePrompt({
        project: 'demo',
        content: `Prompt local con ${githubToken} y password = "${passwordValue}"`,
        inboxKey: 'inbox-1',
        optIn: true,
      });
      expect(prompt.prompt.content).not.toContain(githubToken);
      expect(prompt.prompt.content).not.toContain(passwordValue);
      assertNoSecrets(prompt.prompt.content, 'prompt content');

      const queryResult = t.service.search({
        project: 'demo',
        query: `secreto ${githubToken}`,
      });
      expect(queryResult.count).toBeGreaterThanOrEqual(0);

      const exportDefault = t.service.exportData({ project: 'demo' });
      assertNoSecrets(JSON.stringify(exportDefault), 'default export');
      expect(exportDefault.prompts).toHaveLength(0);
      expect(JSON.stringify(exportDefault)).not.toContain(prompt.prompt.content);

      const exportWithPrompts = t.service.exportData({
        project: 'demo',
        includePrompts: true,
      });
      assertNoSecrets(JSON.stringify(exportWithPrompts), 'export with prompts');
      expect(exportWithPrompts.prompts).toHaveLength(1);

      const ledger = t.repo.listLedgerEvents(t.service.workspaceId, 1_000);
      expect(ledger.length).toBeGreaterThan(0);
      assertNoSecrets(JSON.stringify(ledger), 'ledger events');
      const searchEvents = ledger.filter((event) => event.event_type === 'search');
      expect(searchEvents.length).toBeGreaterThan(0);
      for (const event of searchEvents) {
        expect(event.query_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(event.metadata_json).not.toContain(githubToken);
      }

      const dbFiles = readDatabaseFiles(t.dbPath);
      expect(dbFiles.length).toBeGreaterThan(0);
      const snapshotDir = t.dir;
      // Close before reading raw SQLite files to flush WAL state.
      t.db.close();
      for (const file of dbFiles.filter((candidate) => fs.existsSync(candidate))) {
        const bytes = fs.readFileSync(file);
        for (const secret of secrets) {
          expect(
            bytes.includes(Buffer.from(secret.value, 'utf8')),
            `${path.basename(file)} leaked ${secret.name}`,
          ).toBe(false);
        }
      }
      fs.rmSync(snapshotDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } finally {
      // The test closes/removes the temp DB itself; guard close errors.
      try {
        t.db.close();
      } catch {
        // Already closed.
      }
    }
  });

  it('redacts before truncating and stores safe UTF-8 metadata through the service', () => {
    const t = createTempDb({
      settings: { max_title_bytes: 24, max_observation_bytes: 48 },
    });
    try {
      const secrets = syntheticSecrets();
      const githubToken = secrets.find((s) => s.name === 'github_token')?.value ?? '';
      const saved = t.service.save({
        project: 'demo',
        title: `T ${githubToken} final`,
        content: `Inicio válido 🔥 ${githubToken} ${'texto '.repeat(20)}`,
        type: 'discovery',
      });
      assertNoSecrets(saved.observation.title, 'truncated title');
      assertNoSecrets(saved.observation.content, 'truncated content');
      const truncation = saved.observation.truncation as {
        title?: { truncated?: boolean; original_bytes?: number; limit_bytes?: number };
        content?: { truncated?: boolean; original_bytes?: number; limit_bytes?: number };
      };
      expect(truncation.title?.truncated).toBe(true);
      expect(truncation.title?.limit_bytes).toBe(24);
      expect(truncation.title?.original_bytes).toBeGreaterThan(24);
      expect(truncation.content?.truncated).toBe(true);
      expect(truncation.content?.limit_bytes).toBe(48);
      expect(truncation.content?.original_bytes).toBeGreaterThan(48);
      expect(utf8ByteLength(saved.observation.title)).toBeLessThanOrEqual(24);
      expect(utf8ByteLength(saved.observation.content)).toBeLessThanOrEqual(48);
      expect(Buffer.from(saved.observation.content, 'utf8').toString('utf8')).toBe(
        saved.observation.content,
      );

      const reloaded = t.service.getObservation(saved.observation.id);
      assertNoSecrets(JSON.stringify(reloaded), 'reloaded observation');
      const exported = t.service.exportData({ project: 'demo' });
      assertNoSecrets(JSON.stringify(exported), 'export');
    } finally {
      t.close();
    }
  });
});
