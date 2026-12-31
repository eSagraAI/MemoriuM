import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoriumError } from '@memorium/core';
import {
  AGENT_PROTOCOL_TEXT,
  buildContractSnapshot,
  compactText,
  errorEnvelope,
  PROFILE_NAMES,
  PROFILE_TOOLS,
  serializeContractSnapshot,
  TOOL_NAMES,
  TOOLS,
} from '@memorium/mcp';

describe('contrato MCP v0 y perfiles', () => {
  it('coincide exactamente con el snapshot versionado docs/protocol/mcp-v0.json', () => {
    const snapshotPath = path.resolve(process.cwd(), 'docs/protocol/mcp-v0.json');
    const committed = fs.readFileSync(snapshotPath, 'utf8');
    expect(serializeContractSnapshot()).toBe(committed);
  });

  it('el protocolo de agente documentado es exactamente el bloque inyectado por los hooks', () => {
    const doc = fs.readFileSync(path.resolve(process.cwd(), 'docs/protocol/agent-protocol.md'), 'utf8');
    expect(doc).toBe(AGENT_PROTOCOL_TEXT);
  });

  it('congela perfiles, pertenencia y límite core <= 8 tools de Fase 2', () => {
    const snapshot = buildContractSnapshot();
    expect(snapshot.contract).toBe('memorium.mcp');
    expect(snapshot.contract_version).toBe('mcp-v0');
    expect(PROFILE_NAMES).toEqual(['core', 'agent', 'admin']);

    expect(PROFILE_TOOLS.core.length).toBeLessThanOrEqual(8);
    expect([...PROFILE_TOOLS.core]).toEqual([
      'memory_assist',
      'memory_search',
      'memory_get',
      'memory_context',
      'memory_save',
      'memory_session_finalize',
      'skill_create',
      'skill_report_outcome',
    ]);
    expect(new Set(PROFILE_TOOLS.core).size).toBe(PROFILE_TOOLS.core.length);
    expect([...PROFILE_TOOLS.admin]).toEqual([...TOOL_NAMES]);

    for (const tool of PROFILE_TOOLS.core) {
      expect(PROFILE_TOOLS.agent).toContain(tool);
    }
    for (const tool of PROFILE_TOOLS.agent) {
      expect(PROFILE_TOOLS.admin).toContain(tool);
    }
    expect(PROFILE_TOOLS.agent).not.toContain('memory_delete');
    expect(PROFILE_TOOLS.agent).toContain('memory_ledger');
    expect(PROFILE_TOOLS.agent).toContain('memory_decision_for');
    expect(PROFILE_TOOLS.agent).not.toContain('memory_export');
    expect(PROFILE_TOOLS.agent).not.toContain('memory_import');
    expect(PROFILE_TOOLS.agent).toContain('memory_save_prompt');
    expect(PROFILE_TOOLS.agent).toEqual(expect.arrayContaining([
      'skill_create',
      'skill_update',
      'skill_get',
      'skill_search',
      'skill_test',
      'skill_report_outcome',
      'skill_candidates',
      'skill_promote',
      'skill_deprecate',
      'skill_tree',
      'skill_refresh',
      'skill_export_md',
      'skill_import_md',
      'project_context_get',
      'project_context_save',
      'decision_evaluate',
      'memory_decision_for',
      'memory_judge',
      'memory_compare',
    ]));
    expect(PROFILE_TOOLS.agent).not.toContain('memory_consolidate');
    expect(PROFILE_TOOLS.agent).not.toContain('obsidian_export');
    expect(PROFILE_TOOLS.agent.length).toBe(48);
    expect(PROFILE_TOOLS.agent).toHaveLength(48);
    expect(PROFILE_TOOLS.admin.length).toBe(74);
    expect(PROFILE_TOOLS.admin).toEqual(expect.arrayContaining([
      'memory_delete',
      'memory_ledger',
      'memory_export',
      'memory_import',
      'memory_consolidate',
      'obsidian_export',
      'obsidian_index',
      'embeddings_status',
      'embeddings_reindex',
    ]));

    expect(TOOLS).toHaveLength(TOOL_NAMES.length);
    expect(Object.keys(snapshot.tools).sort()).toEqual([...TOOL_NAMES].sort());
    for (const name of TOOL_NAMES) {
      const schema = snapshot.tools[name].inputSchema;
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(snapshot.profiles.agent.tool_count).toBe(PROFILE_TOOLS.agent.length);
      expect(snapshot.profiles.admin.tool_count).toBe(PROFILE_TOOLS.admin.length);
      expect(snapshot.profiles.core.tool_count).toBe(PROFILE_TOOLS.core.length);
    }
    expect(snapshot.tools.memory_save.inputSchema).toHaveProperty('properties.client_request_id');
    expect(snapshot.tools.memory_save_prompt.inputSchema).toHaveProperty('properties.opt_in');
    expect(snapshot.tools.memory_save_prompt.inputSchema).toHaveProperty('properties.source_inbox_id');
    expect(snapshot.tools.memory_assist.inputSchema).toHaveProperty('properties.max_bytes');
  });

  it('estructura errores sin stack traces, rutas absolutas ni secretos', () => {
    const windowsSecretPath = ['C:', 'Users', 'alice', '.memorium', 'memorium.db'].join('\\');
    const posixSecretPath = ['', 'home', 'alice', '.memorium', 'memorium.db'].join('/');
    const envelope = errorEnvelope(
      new MemoriumError(
        'unavailable',
        `Cannot open ${windowsSecretPath} or ${posixSecretPath}.`,
        `Check ${windowsSecretPath} and file:///home/alice/x`,
        { path: windowsSecretPath, nested: { file: posixSecretPath }, count: 2 },
      ),
    );
    expect(envelope.ok).toBe(false);
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('alice');
    expect(serialized).not.toContain('.memorium');
    expect(envelope.error.message).toContain('<path>');
    expect(envelope.error.details?.count).toBe(2);
    expect(compactText(envelope)).not.toContain('alice');
    expect(serialized).not.toMatch(/at\s+\w+\s+\(/);

    const generic = errorEnvelope(new Error('boom at C:\\secret\\file.txt\n    at stack'));
    expect(generic.error.code).toBe('database_error');
    expect(JSON.stringify(generic)).not.toContain('secret');
    expect(generic.error.message).not.toContain('\n');
    expect(generic.error.message).not.toContain('    at');
    expect(generic.error.details).toBeUndefined();
  });
});
