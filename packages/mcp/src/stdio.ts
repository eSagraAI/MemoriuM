import fs from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  assertLocalDataDir,
  databasePathForDataDir,
  GovernanceService,
  MEMORIUM_VERSION,
  MemoryService,
  SqliteDatabase,
  SqliteRepository,
  type MemoryServiceOptions,
} from '@memorium/core';
import { resolveProfile, type ProfileName } from './profiles.js';
import { createMemoriumMcpServer } from './server.js';

export const MEMORIUM_MCP_VERSION = MEMORIUM_VERSION;

export interface RunMcpStdioOptions {
  dataDir: string;
  profile?: ProfileName | string | undefined;
  cwd?: string | undefined;
  env?: Record<string, string | undefined>;
  now?: MemoryServiceOptions['now'];
}

export async function runMcpStdio(options: RunMcpStdioOptions): Promise<void> {
  const profile = resolveProfile(options.profile, options.env ?? process.env);
  const dataDir = options.dataDir;
  assertLocalDataDir(dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dataDir, 0o700);
  } catch {
    // Windows and some filesystems ignore POSIX mode bits.
  }
  const dbPath = databasePathForDataDir(dataDir);
  const db = new SqliteDatabase(dbPath);
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // Ignore on platforms without POSIX permissions.
  }
  const repo = new SqliteRepository(db);
  const service = new MemoryService({
    repository: repo,
    cwd: options.cwd ?? process.cwd(),
    env: options.env ?? process.env,
    dataDir,
    ledgerSelfOnly: profile === 'agent',
    ...(options.now ? { now: options.now } : {}),
  });
  const governance = new GovernanceService({
    repository: repo,
    workspaceId: service.workspaceId,
    actorId: service.actorId,
    localAdmin: true,
    dataDir,
    env: options.env ?? process.env,
    ...(options.now ? { now: options.now } : {}),
  });
  const server = createMemoriumMcpServer({
    service,
    governance,
    profile,
    version: MEMORIUM_MCP_VERSION,
    cwd: options.cwd,
    work: {
      localAdmin: true,
      role: 'owner',
      authKind: 'local',
      sharedTransport: false,
      strictPrivacy: false,
      dataDir,
      env: options.env ?? process.env,
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.now !== undefined ? { now: options.now } : {}),
    },
  });
  const transport = new StdioServerTransport();
  let finished = false;
  await new Promise<void>((resolve) => {
    const finish = (): void => {
      if (finished) return;
      finished = true;
      resolve();
    };
    transport.onclose = finish;
    process.stdin.once('end', finish);
    process.stdin.once('close', finish);
    process.once('SIGINT', finish);
    process.once('SIGTERM', finish);
    void server.connect(transport).catch(finish);
  });
  try {
    await server.close();
  } catch {
    // Best effort close; the process is exiting.
  }
  db.close();
}
