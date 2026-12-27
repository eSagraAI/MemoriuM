import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { MemoriumError, ulid, type GovernanceService, type MemoryService } from '@memorium/core';
import {
  buildMeta,
  compactText,
  errorEnvelope,
  successEnvelope,
  type Envelope,
} from './envelope.js';
import {
  PROFILE_TOOLS,
  profileHasTool,
  type ProfileName,
} from './profiles.js';
import { toolJsonSchema } from './contract.js';
import { getTool, TOOLS, type ToolRuntimeContext } from './tools.js';

export interface CreateMcpServerOptions {
  service: MemoryService;
  profile: ProfileName;
  version: string;
  cwd?: string | undefined;
  governance?: GovernanceService | undefined;
  /** Optional per-call authorization hook (HTTP transport RBAC); throws MemoriumError. */
  authorize?: ((toolName: string, args: unknown) => void) | undefined;
}

function toolCallResult(envelope: Envelope): {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, unknown>;
  isError: boolean;
} {
  return {
    content: [{ type: 'text', text: compactText(envelope) }],
    structuredContent: envelope as unknown as Record<string, unknown>,
    isError: !envelope.ok,
  };
}

export function createMemoriumMcpServer(options: CreateMcpServerOptions): Server {
  const { service, profile, version } = options;
  const runtime: ToolRuntimeContext = {
    service,
    profile,
    version,
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    ...(options.governance !== undefined ? { governance: options.governance } : {}),
  };
  const exposed = TOOLS.filter((tool) => profileHasTool(profile, tool.name));
  const schemaCache = new Map<string, Record<string, unknown>>();
  const schemaFor = (name: Parameters<typeof toolJsonSchema>[0]): Record<string, unknown> => {
    let schema = schemaCache.get(name);
    if (!schema) {
      schema = toolJsonSchema(name);
      schemaCache.set(name, schema);
    }
    return schema;
  };

  const server = new Server(
    { name: 'memorium', version },
    { capabilities: { tools: { listChanged: false } } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: exposed.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: schemaFor(tool.name),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const requestId = `req_${ulid()}`;
    let envelope: Envelope;
    try {
      const definition = getTool(name);
      if (!definition || !profileHasTool(profile, name)) {
        envelope = errorEnvelope(
          new MemoriumError(
            'forbidden',
            `Tool "${name}" is not available in the "${profile}" profile.`,
            `Use a tool listed in profiles.${profile} (see docs/protocol/mcp-v0.json) or start Memorium with another profile.`,
            { tool: name, profile },
          ),
        );
      } else {
        options.authorize?.(name, request.params.arguments ?? {});
        const parsed = definition.inputSchema.safeParse(request.params.arguments ?? {});
        if (!parsed.success) {
          envelope = errorEnvelope(
            new MemoriumError(
              'invalid_argument',
              `Invalid arguments for ${name}.`,
              'Check the tool input schema in docs/protocol/mcp-v0.json and retry.',
              {
                issues: parsed.error.issues.map((issue) => ({
                  path: issue.path.join('.'),
                  message: issue.message,
                })),
              },
            ),
          );
        } else {
          const data = await definition.handler(parsed.data, runtime);
          envelope = successEnvelope(
            data,
            buildMeta({ tool: name, profile, version, data, requestId }),
          );
        }
      }
    } catch (error) {
      envelope = errorEnvelope(error);
    }
    return toolCallResult(envelope);
  });

  return server;
}

export function toolCountForProfile(profile: ProfileName): number {
  return PROFILE_TOOLS[profile].length;
}
