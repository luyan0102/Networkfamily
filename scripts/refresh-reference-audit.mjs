#!/usr/bin/env node
/* Keep research/reference-audit/current-roce-112.json in step with the engine.
 *
 * The fixture used older totals (44,628 and then 40,980); the current block-aware
 * input yields 40,948. Regenerate it with --write, and use --check (the default)
 * as a gate so a stale fixture can never silently pass again.
 *
 * Usage:
 *   node scripts/refresh-reference-audit.mjs --write
 *   node scripts/refresh-reference-audit.mjs --check
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
for (const f of ['materials.js', 'connection-templates.js', 'engine.js', 'architecture.js']) {
  require(path.join(root, 'js', f));
}

const FIXTURE = path.join(root, 'research/reference-audit/current-roce-112.json');
const INPUT = {
  projectName: 'Audit 112',
  racks: 112,
  hpsServers: 64,
  hpsPortForm: '400Gx2',
  appServers: 64,
  appPortForm: '200Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  planeMode: 'auto',
  tierMode: 'auto',
  switchModel: 'SN5610',
  shuffleMode: 'direct',
  includeOptics: true,
  includeCabling: true,
  includeSoftware: false
};

function snapshot() {
  const r = globalThis.BOMEngine.calculate({ ...INPUT });
  r.networkType = 'roce';
  return {
    valid: r.valid,
    errors: r.errors,
    warnings: r.warnings,
    input: r.input,
    arch: r.arch,
    compute: r.compute,
    converged: r.converged,
    oob: r.oob,
    architectureAuto: r.architectureAuto,
    architectureOverrides: r.architectureOverrides,
    capacityChecks: r.capacityChecks,
    stats: r.stats,
    bom: r.bom
  };
}

/* Only the numbers that a reviewer would quote; the full BOM changes shape. */
const FIELDS = [
  ['valid', (s) => s.valid],
  ['stats.totalOptics', (s) => s.stats && s.stats.totalOptics],
  ['compute.optics', (s) => s.compute && s.compute.optics],
  ['converged.ciOptics', (s) => s.converged && s.converged.ciOptics],
  ['converged.hpsOptics', (s) => s.converged && s.converged.hpsOptics],
  ['converged.cpOptics', (s) => s.converged && s.converged.cpOptics],
  ['bom.items.length', (s) => s.bom && s.bom.items && s.bom.items.length]
];

const fresh = snapshot();
const generatedAt = new Date().toISOString();

if (process.argv.includes('--write')) {
  fs.writeFileSync(FIXTURE, JSON.stringify({ ...fresh, generatedAt }, null, 2), 'utf8');
  console.log(`wrote ${path.relative(root, FIXTURE)} (${fresh.stats ? fresh.stats.totalOptics : 'n/a'} optics, generatedAt ${generatedAt})`);
  process.exit(0);
}

const pinned = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const drift = [];
for (const [label, pick] of FIELDS) {
  const before = pick({ ...pinned, stats: pinned.stats || {} });
  const after = pick(fresh);
  if (Number(before) !== Number(after)) drift.push(`${label}: fixture ${before} != engine ${after}`);
}
if (!pinned.generatedAt) drift.push('fixture has no generatedAt stamp (never regenerated since the engine changed)');

if (drift.length) {
  console.error(`reference audit fixture is stale (${path.relative(root, FIXTURE)}):`);
  for (const line of drift) console.error(' - ' + line);
  console.error('run: node scripts/refresh-reference-audit.mjs --write');
  process.exit(1);
}
console.log(`PASS — reference audit fixture matches the engine (${fresh.stats.totalOptics} optics, generatedAt ${pinned.generatedAt})`);
