#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSimulation, simulatePayload } from '../lib/judge-policy.mjs';

async function main() {
  const path = process.argv[2];
  if (!path) {
    throw new Error('usage: node bench/longmemeval/simulate.mjs <judged-results.json>');
  }
  const payload = JSON.parse(await readFile(path, 'utf8'));
  process.stdout.write(renderSimulation(simulatePayload(payload)));
}

const isMain =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`simulate failed: ${err.message}\n`);
    process.exit(1);
  });
}
