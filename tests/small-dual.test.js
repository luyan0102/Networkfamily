'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js']) require(`../js/${file}`);

const cases = [
  { racks: 8, su: 4, leaves: 32, spines: 12, links: 1152 },
  { racks: 16, su: 8, leaves: 64, spines: 18, links: 2304 },
  { racks: 32, su: 16, leaves: 128, spines: 36, links: 4608 },
  { racks: 63, su: 32, leaves: 256, spines: 72, links: 9216 }
];
for (const expected of cases) {
  const r = BOMEngine.calculate({ racks: expected.racks });
  assert.equal(r.arch.plane, 'dual', `racks=${expected.racks}: automatic small-scale must use Dual-Plane`);
  assert.equal(r.arch.computeTier, 'two');
  assert.equal(r.arch.automaticSmallDual, true);
  assert.equal(r.arch.racksPerSU, 2);
  assert.equal(r.arch.su, expected.su);
  assert.equal(r.compute.leaves, expected.leaves);
  assert.equal(r.compute.spines, expected.spines);
  assert.equal(r.compute.leafSpineLinks, expected.links);
  assert.equal(r.converged.cores || 0, 0);
  assert.ok(r.stats.totalOptics > 0);
  assert.ok(r.bom.items.length > 0);
  assert.ok(r.warnings.some((warning) => warning.includes('<64') && warning.includes('Dual-Plane')));
  if (expected.racks === 63) {
    assert.equal(r.arch.racks, 64);
    assert.equal(r.arch.designPointAdjusted, true);
    assert.ok(r.warnings.some((warning) => warning.includes('63') && warning.includes('64')));
  }
}
for (const racks of [64, 65, 112]) {
  const r = BOMEngine.calculate({ racks });
  assert.equal(r.arch.plane, 'quad', `racks=${racks}: existing Quad-Plane selection must be retained`);
  assert.equal(r.arch.automaticSmallDual, false);
}
const manualQuad = BOMEngine.calculate({ racks: 56, planeMode: 'quad' });
assert.equal(manualQuad.arch.plane, 'quad');
assert.equal(manualQuad.arch.automaticSmallDual, false);
const manualDual = BOMEngine.calculate({ racks: 16, planeMode: 'dual' });
assert.equal(manualDual.arch.plane, 'dual');
assert.equal(manualDual.arch.automaticSmallDual, false);
console.log('PASS: auto Dual-Plane below 64 racks, exact component counts, 64+ Quad behavior and explicit selections');
