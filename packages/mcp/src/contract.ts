import { z } from 'zod';
import { MEMORIUM_VERSION } from '@memorium/core';
import {
  PROFILE_NAMES,
  PROFILE_TOOLS,
  TOOL_NAMES,
  type ProfileName,
  type ToolName,
} from './profiles.js';
import { getTool } from './tools.js';

export const CONTRACT_NAME = 'memorium.mcp';
export const CONTRACT_VERSION = 'mcp-v0';
export const CONTRACT_PATH = 'docs/protocol/mcp-v0.json';
export const CONTRACT_VERSION_V1 = 'mcp-v1';
export const CONTRACT_PATH_V1 = 'docs/protocol/mcp-v1.json';

export interface ContractTool {
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ContractSnapshot {
  contract: string;
  contract_version: string;
  memory_version: string;
  profiles: Record<ProfileName, { tool_count: number; tools: ToolName[] }>;
  envelope: {
    success: string[];
    error: string[];
    error_codes: string[];
  };
  tools: Record<ToolName, ContractTool>;
}

const ERROR_CODES = [
  'invalid_argument',
  'not_found',
  'project_ambiguous',
  'project_required',
  'owner_mismatch',
  'revision_conflict',
  'lease_conflict',
  'session_already_ended',
  'approval_required',
  'gate_failed',
  'privacy_blocked',
  'secret_detected',
  'scope_forbidden',
  'token_revoked',
  'unauthorized',
  'forbidden',
  'budget_exceeded',
  'sync_conflict',
  'unavailable',
  'migration_failed',
  'integrity_failed',
  'import_failed',
  'export_failed',
  'unsupported_version',
  'ambiguous_id',
  'database_error',
  'project_not_empty',
] as const;

export function toolJsonSchema(tool: ToolName): Record<string, unknown> {
  const definition = getTool(tool);
  if (!definition) throw new Error(`Unknown tool: ${tool}`);
  return z.toJSONSchema(definition.inputSchema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
}

export function buildContractSnapshot(): ContractSnapshot {
  const profiles = {} as ContractSnapshot['profiles'];
  for (const profile of PROFILE_NAMES) {
    profiles[profile] = {
      tool_count: PROFILE_TOOLS[profile].length,
      tools: [...PROFILE_TOOLS[profile]],
    };
  }
  const tools = {} as ContractSnapshot['tools'];
  for (const name of TOOL_NAMES) {
    const definition = getTool(name);
    if (!definition) throw new Error(`Unknown tool: ${name}`);
    tools[name] = {
      description: definition.description,
      inputSchema: toolJsonSchema(name),
    };
  }
  return {
    contract: CONTRACT_NAME,
    contract_version: CONTRACT_VERSION,
    memory_version: MEMORIUM_VERSION,
    profiles,
    envelope: {
      success: ['ok', 'data', 'meta'],
      error: ['ok', 'error.code', 'error.message', 'error.remediation', 'error.details?'],
      error_codes: [...ERROR_CODES],
    },
    tools,
  };
}

export function serializeContractSnapshot(): string {
  return `${JSON.stringify(buildContractSnapshot(), null, 2)}\n`;
}

export function buildContractSnapshotV1(): ContractSnapshot {
  return { ...buildContractSnapshot(), contract_version: CONTRACT_VERSION_V1 };
}

export function serializeContractSnapshotV1(): string {
  return `${JSON.stringify(buildContractSnapshotV1(), null, 2)}\n`;
}
