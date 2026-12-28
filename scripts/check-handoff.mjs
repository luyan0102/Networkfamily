#!/usr/bin/env node
/* Structural + numeric-semantic validation of the exchange handoff.
 * The old validator only checked schema/labels, so a stale snapshot that no
 * longer matched the engine could still pass. This version recomputes the
 * packet input with the current engine and compares authoritative numbers. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
for (const f of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', f));

const packet = JSON.parse(fs.readFileSync(path.join(root, 'exchange/latest-architecture.json'), 'utf8'));
const bom = JSON.parse(fs.readFileSync(path.join(root, 'exchange/latest-bom-package.json'), 'utf8'));

const errors = [];
const check = (condition, message) => { if (!condition) errors.push(message); };
check(packet.schema === 'aolani.network-architecture/handoff', 'Schema mismatch');
check(packet.schemaVersion === 1 && bom.schemaVersion === 1, 'Version mismatch');
check(packet.revisionKey === `${packet.networkType}:${packet.revision}`, 'revisionKey mismatch');
check(packet.revisionKey === bom.revisionKey, 'Handoff/BOM revision mismatch');
check(packet.networkType === bom.networkType, 'Network technology mismatch');
check(packet.validation.valid === true, 'Architecture packet is invalid');
check(bom.validation && bom.validation.valid === true, 'BOM packet is invalid');
check(bom.itemCount === bom.groups.reduce((n, g) => n + g.items.length, 0), 'BOM item count mismatch');
for (const group of bom.groups) {
  for (const item of group.items) {
    check(item.itemUid, `Missing stable item UID in ${item.model}`);
    check(item.materialType && item.materialType.id, `Missing material type for ${item.model}`);
  }
}
for (const required of ['input', 'architecture', 'computeNetwork', 'convergedNetwork', 'oobNetwork']) {
  check(packet[required] && typeof packet[required] === 'object', `Missing ${required}`);
}
check(typeof packet.overrides === 'object', 'Missing explicit manual overrides map');
check(packet.control && packet.control.sourceIsAuthoritative === true, 'The handoff must not replace the authoritative architecture');

/* --- Numeric semantics: recompute from the snapshot input and compare. --- */
if (packet.input && packet.networkType) {
  const engine = packet.networkType === 'ib' ? globalThis.BOMEngineIB : globalThis.BOMEngine;
  const recomputeInput = Object.assign({}, packet.input, { networkType: packet.networkType });
  if (!engine) errors.push(`No engine for networkType ${packet.networkType}`);
  else {
    let current;
    try { current = engine.calculate(recomputeInput); } catch (e) { errors.push('Engine threw on handoff input: ' + (e && e.message || e)); }
    if (current) {
      check(current.valid === true, 'Current engine rejects handoff input');
      const pairs = [
        ['arch.racks', packet.architecture && packet.architecture.racks, current.arch.racks],
        ['arch.gpus', packet.architecture && packet.architecture.gpus, current.arch.gpus],
        ['compute.leaves', packet.computeNetwork && packet.computeNetwork.leaves, current.compute.leaves],
        ['compute.spines', packet.computeNetwork && packet.computeNetwork.spines, current.compute.spines],
        ['compute.optics', packet.computeNetwork && packet.computeNetwork.optics, current.compute.optics],
        ['compute.hostOptics', packet.computeNetwork && packet.computeNetwork.hostOptics, current.compute.hostOptics],
        ['compute.switchOptics', packet.computeNetwork && packet.computeNetwork.switchOptics, current.compute.switchOptics],
        ['oob.optics100', packet.oobNetwork && packet.oobNetwork.optics100, current.oob.optics100],
        ['oob.switchCount', packet.oobNetwork && packet.oobNetwork.switchCount, current.oob.switchCount],
        ['converged.hpsLeaf', packet.convergedNetwork && packet.convergedNetwork.hpsLeaf, current.converged.hpsLeaf],
        ['converged.cpLeaf', packet.convergedNetwork && packet.convergedNetwork.cpLeaf, current.converged.cpLeaf],
        ['stats.totalOptics', packet.stats && packet.stats.totalOptics, current.stats.totalOptics]
      ];
      for (const [label, snapshot, fresh] of pairs) {
        if (snapshot === undefined) continue;
        check(Number(snapshot) === Number(fresh), `Stale numeric snapshot: ${label} ${snapshot} != engine ${fresh}`);
      }
      if (bom.itemCount !== undefined) {
        check(Number(bom.itemCount) === current.bom.items.length, `Stale BOM item count: ${bom.itemCount} != engine ${current.bom.items.length}`);
      }
    }
  }
} else {
  errors.push('Handoff packet has no input.networkType; cannot verify numeric semantics');
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`PASS — ${packet.revisionKey} handoff, numeric semantics match current engine, ${bom.groups.length} material groups, ${bom.itemCount} BOM items`);
