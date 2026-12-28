#!/usr/bin/env node
import { installSqliteExperimentalWarningFilter } from './warnings.js';

installSqliteExperimentalWarningFilter();
const { main } = await import('./cli.js');

process.exitCode = await main(process.argv.slice(2));
