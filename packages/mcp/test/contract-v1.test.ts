import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MEMORIUM_VERSION } from '@memorium/core';
import {
  buildContractSnapshotV1,
  CONTRACT_VERSION_V1,
  PROFILE_TOOLS,
  serializeContractSnapshotV1,
} from '@memorium/mcp';

const v0Path = fileURLToPath(new URL('../../../docs/protocol/mcp-v0.json', import.meta.url));
const v1Path = fileURLToPath(new URL('../../../docs/protocol/mcp-v1.json', import.meta.url));

interface SnapshotLike {
  contract: string;
  contract_version: string;
  memory_version: string;
  profiles: Record<string, { tool_count: number; tools: string[] }>;
  envelope: { success: string[]; error: string[]; error_codes: string[] };
  tools: Record<string, { description: string; inputSchema: Record<string, unknown> }>;
}

describe('Contrato MCP v1 congelado (Fase 7)', () => {
  it('el snapshot mcp-v1.json coincide exactamente con el contrato generado', () => {
    const onDisk = fs.readFileSync(v1Path, 'utf8');
    expect(onDisk).toBe(serializeContractSnapshotV1());
    const snapshot = JSON.parse(onDisk) as SnapshotLike;
    expect(snapshot.contract).toBe('memorium.mcp');
    expect(snapshot.contract_version).toBe(CONTRACT_VERSION_V1);
    expect(snapshot.memory_version).toBe(MEMORIUM_VERSION);
    expect(snapshot.memory_version).toBe('1.0.1');
  });

  it('mcp-v1 es retrocompatible con mcp-v0: tools, esquemas, descripciones y perfiles se conservan', () => {
    const v0 = JSON.parse(fs.readFileSync(v0Path, 'utf8')) as SnapshotLike;
    const v1 = JSON.parse(fs.readFileSync(v1Path, 'utf8')) as SnapshotLike;
    for (const [name, tool] of Object.entries(v0.tools)) {
      expect(v1.tools[name], `missing tool ${name}`).toBeDefined();
      expect(v1.tools[name]?.inputSchema).toEqual(tool.inputSchema);
      expect(v1.tools[name]?.description).toBe(tool.description);
    }
    for (const [profile, meta] of Object.entries(v0.profiles)) {
      const v1Profile = v1.profiles[profile];
      expect(v1Profile, `missing profile ${profile}`).toBeDefined();
      for (const tool of meta.tools) {
        expect(v1Profile?.tools).toContain(tool);
      }
    }
    for (const code of v0.envelope.error_codes) {
      expect(v1.envelope.error_codes).toContain(code);
    }
    expect(v1.envelope.success).toEqual(v0.envelope.success);
    expect(v1.envelope.error).toEqual(v0.envelope.error);
  });

  it('perfiles congelados: core 8 (<=8), agent 44, admin 69 y envelope estable', () => {
    const v1 = buildContractSnapshotV1();
    expect(v1.profiles.core.tool_count).toBe(8);
    expect(v1.profiles.core.tool_count).toBeLessThanOrEqual(8);
    expect(v1.profiles.agent.tool_count).toBe(44);
    expect(v1.profiles.admin.tool_count).toBe(69);
    expect(Object.keys(v1.tools).length).toBe(69);
    expect(PROFILE_TOOLS.core.length).toBe(8);
    expect(v1.profiles.core.tools).toEqual([...PROFILE_TOOLS.core]);
    expect(v1.envelope.error_codes).toContain('gate_failed');
    expect(v1.envelope.error_codes).toContain('unauthorized');
    expect(v1.envelope.error_codes).toContain('sync_conflict');
    for (const profile of ['core', 'agent', 'admin'] as const) {
      for (const tool of PROFILE_TOOLS[profile]) {
        expect(v1.tools[tool]).toBeDefined();
      }
    }
  });
});
