#!/usr/bin/env node
/* Write the current engine/project handoff atomically for local sessions. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const requireModule = (name) => require(path.join(root, 'js', name));

globalThis.fflate = requireModule('fflate.js');
requireModule('xlsx-writer.js');
requireModule('materials.js');
requireModule('architecture-sync.js');
requireModule('architecture.js');
requireModule('engine.js');
requireModule('engine-ib.js');

const input = {
  racks: 112,
  hpsServers: 64,
  hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true,
  includeCabling: true
};

function validate(packet) {
  if (packet.schema !== 'aolani.network-architecture/handoff') throw new Error('Invalid handoff schema');
  if (packet.schemaVersion !== 1) throw new Error('Unsupported schema version');
  if (packet.revisionKey !== `${packet.networkType}:${packet.revision}`) throw new Error('revisionKey does not match the engine result');
  if (!packet.validation.valid) throw new Error('The engine result is invalid; no packet will be written');
}

function atomicWrite(file, body) {
  const absolute = path.join(root, 'exchange', file);
  const tmp = `${absolute}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, absolute);
  console.log(`${absolute} (${fs.statSync(absolute).size.toLocaleString('en-US')} bytes)`);
}

for (const [index, [networkType, config]] of [
  ['roce', globalThis.BOMEngine.calculate(input)],
  ['ib', globalThis.BOMEngineIB.calculate(input)]
].entries()) {
  console.log('config before handoff', config.valid, networkType, config.arch && Object.keys(config.arch));
  const result = globalThis.BOMArchitecture.annotate(globalThis.BOMArchitecture.apply(config, input));
  result.networkType = networkType;
  result.revision = index + 1;
  const architecture = globalThis.ArchitectureSync.build(result, result.bom.groups, '网络 BOM');
  const bom = globalThis.ArchitectureSync.buildBomPackage(result, globalThis.Materials.groupByMaterial(result.bom.groups), '网络 BOM');
  validate(architecture);
  if (bom.itemCount !== result.bom.items.length) throw new Error(`${result.networkType}: material item count mismatch`);
  if (bom.revisionSummary.networkLines !== result.stats.networkLines) throw new Error(`${result.networkType}: network line count mismatch`);
  if (bom.revisionSummary.serverLines !== result.stats.serverLines) throw new Error(`${result.networkType}: server line count mismatch`);
  atomicWrite(`latest-architecture-${result.networkType}.json`, JSON.stringify(architecture, null, 2));
  atomicWrite(`latest-bom-package-${result.networkType}.json`, JSON.stringify(bom, null, 2));
  if (index === 0) {
    atomicWrite('latest-architecture.json', JSON.stringify(architecture, null, 2));
    atomicWrite('latest-bom-package.json', JSON.stringify(bom, null, 2));
  }
}
