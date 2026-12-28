'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);

const base = {
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true
};
const modes = [
  ['auto', (racks) => BOMEngine.calculate({ ...base, racks })],
  ['dual-auto-recovery', (racks) => BOMEngine.calculate({ ...base, racks, planeMode: 'dual' })],
  ['ib-auto', (racks) => BOMEngineIB.calculate({ ...base, racks })]
];
let generated = 0;
for (const [name, calculate] of modes) {
  for (let racks = 1; racks <= 2000; racks++) {
    const r = calculate(racks);
    assert.equal(r.valid, true, `${name} ${racks}: ${(r.errors || []).join('; ')}`);
    assert.ok(r.bom.items.length > 0, `${name} ${racks}: empty BOM`);
    assert.equal(r.errors.length, 0, `${name} ${racks}: unexpected errors`);
    assert.ok(r.arch.racks >= racks, `${name} ${racks}: smaller design than input`);
    for (const check of (r.converged.opticalCageChecks || [])) {
      if (check.devices > 0) assert.equal(check.valid, true, `${name} ${racks}: ${check.deviceKey} over ${check.capacity}`);
    }
    generated++;
  }
  console.log(`PASS ${name}: every integer rack count from 1 to 2000 generates a non-empty engineering BOM`);
}

const roce140 = BOMEngine.calculate({ ...base, racks: 140 });
assert.equal(roce140.arch.racks, 140);
assert.equal(roce140.arch.computeTier, 'two');
assert.equal(roce140.compute.leaves, 320);
assert.equal(roce140.compute.spines, 252);
assert.equal(roce140.converged.ciCore, 12);
assert.equal(roce140.converged.coreExpansion.requiredCages, 59);
assert.equal(roce140.reviewRequired, true);
assert.equal(roce140.bom.items.length > 0, true);
assert.match(roce140.warnings.join(' '), /工程容量/);
console.log('PASS RoCE 140: exact 140 racks, 320 Leaf / 252 Spine / 12 expanded Common Core');

const ib140 = BOMEngineIB.calculate({ ...base, racks: 140 });
assert.equal(ib140.valid, true);
assert.equal(ib140.arch.racks, 144);
assert.equal(ib140.compute.leaves, 144);
assert.equal(ib140.compute.spines, 72);
assert.ok(ib140.warnings.some((warning) => warning.includes('输入 140 柜') && warning.includes('144 柜')));
console.log('PASS IB 140: explicitly provisioned as 9 SU Groups / 144 racks with visible snapping disclosure');
assert.equal(roce140.converged.hpsQty, 64);
assert.equal(roce140.converged.hpsLeaf, 2);
assert.equal(roce140.converged.hpsLeafPorts, 128);
assert.equal(ib140.converged.hpsQty, 64);
assert.equal(ib140.converged.hpsLeaf, 2);
assert.equal(ib140.converged.hpsLeafPorts, 128);
console.log('PASS both profiles preserve actual HPS inventory while exposing the RD target capacity gap');

const forcedTwo = BOMEngine.calculate({ ...base, racks: 449, tierMode: 'two' });
assert.equal(forcedTwo.valid, true);
assert.equal(forcedTwo.arch.computeTier, 'three');
assert.ok(forcedTwo.warnings.some((warning) => warning.includes('自动切换 Three-Tier')));
const dual140 = BOMEngine.calculate({ ...base, racks: 140, planeMode: 'dual' });
assert.equal(dual140.valid, true);
assert.equal(dual140.arch.plane, 'quad');
assert.ok(dual140.warnings.some((warning) => warning.includes('改用 Quad-Plane')));
console.log('PASS unsupported tier requests recover with explicit engineering warnings');

for (const racks of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
  assert.equal(BOMEngine.calculate({ ...base, racks }).valid, false);
  assert.equal(BOMEngineIB.calculate({ ...base, racks }).valid, false);
}
console.log('PASS invalid non-positive/non-integer inputs remain rejected');
console.log(`${generated} valid positive scale cases passed`);
