'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
function controlEndpoints(r) {
  return Object.fromEntries(r.converged.opticalModel.segments.control.map((row) => [row.endpoint, row]));
}
const roce = BOMEngine.calculate({ ...base, racks: 140, convergedTierMode: 'two' });
assert.equal(roce.converged.cpLeaf, 2);
assert.equal(roce.converged.cpUplinks, 2 * 16);
let cp = controlEndpoints(roce);
assert.equal(cp['leaf-uplink'].links, 32);
assert.equal(cp['leaf-uplink'].modules, 16, 'two OBJ&CP leaves each use 16/2=8 modules');
assert.equal(cp['fabric-downlink'].modules, 16);
console.log('PASS RoCE OBJ&CP: each Leaf uplinks 16x400G = 6.4T; optical and MPO counts match');

const ib = BOMEngineIB.calculate({ ...base, racks: 112 });
assert.equal(ib.converged.cpUplinks, 2 * 4);
cp = controlEndpoints(ib);
assert.equal(cp['leaf-uplink'].modules, 4);
assert.equal(cp['fabric-downlink'].modules, 8);
assert.equal(ib.converged.ciSpine, 8, 'RD two-tier shared-spine baseline after removing the project-only 16x400G uplift');
assert.ok(ib.converged.opticalCageChecks.every((check) => check.valid));
console.log('PASS IB OBJ&CP: RD 4x400G per OBJ&CP Leaf, both optical and shared-spine budgets preserved');

const published = BOMEngineIB.calculate({ ...base, racks: 288 });
assert.equal(published.converged.cpSpineCore, 48, 'published three-tier full-mesh uses its original link count');
assert.equal(published.converged.capacityExpansion, null, 'must not force sparse links on a feasible published point');
const boundary = BOMEngineIB.calculate({ ...base, racks: 1793 });
assert.equal(boundary.converged.capacityExpansion, null);
assert.ok(boundary.converged.opticalCageChecks.every((check) => check.valid));
const sparse = BOMEngineIB.calculate({ ...base, racks: 1825 });
assert.equal(sparse.converged.capacityExpansion, null);
assert.equal(sparse.valid, true);
console.log('PASS full-mesh preserves published points; sparse fallback is explicit only when required');
