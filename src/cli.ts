#!/usr/bin/env node

/**
 * @oxog/env-lock - CLI entry point (bin/cli.js imports the build of this file).
 *
 * @author Ersin Koc
 * @license MIT
 */

import { runCli } from './cli-run';

process.exitCode = runCli(process.argv.slice(2));
