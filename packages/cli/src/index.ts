#!/usr/bin/env node
import { installSqliteExperimentalWarningFilter } from './warnings.js';

installSqliteExperimentalWarningFilter();

async function bootstrap(): Promise<void> {
  const { main } = await import('./cli.js');
  process.exitCode = await main(process.argv.slice(2));
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
