'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const base = { racks: 140, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
const automatic = BOMEngine.calculate(base);
assert.equal(automatic.converged.ciCore, 12, 'default auto keeps the RD-derived three-tier behavior');
const r = BOMEngine.calculate({ ...base, convergedTierMode: 'two' });
assert.equal(r.valid, true, r.errors.join('; '));
assert.equal(r.arch.convergedTier, 'two');
assert.equal(r.arch.projectTwoTier, true);
assert.equal(r.converged.ciLeaf, 80);
assert.equal(r.converged.ciSpine, 16);
assert.equal(r.converged.ciCore, 0);
assert.equal(r.converged.ciLeafSpine, 80 * 16);
assert.equal(r.converged.hpsLeaf, 2);
assert.equal(r.converged.hpsUplinks, 128);
assert.equal(r.converged.cpLeaf, 2);
assert.equal(r.converged.cpUplinks, 32);
assert.equal(r.bom.items.some((item) => /融合网 Core$/.test(item.model)), false);
const spine = r.converged.opticalCageChecks.find((check) => check.deviceKey === 'ciSpine');
assert.equal(spine.used, 46);
assert.equal(spine.valid, true);
assert.equal(r.capacityChecks.find((check) => check.id === 'convergedSpine').used, 90);
assert.equal(r.reviewRequired, true);
assert.ok(r.warnings.some((warning) => warning.includes('超过 RD 两层上限')));
assert.ok(r.warnings.some((warning) => warning.includes('8.5 Gbps/GPU')), 'project wiring must not be mislabeled as RD bandwidth compliance');
console.log('PASS 140-rack project two-tier: 80 Leaf / 16 Spine / 2 HPS Leaf / 2 Control Leaf / 0 Core');

for (const racks of [154, 168, 196, 224, 448]) {
  const candidate = BOMEngine.calculate({ ...base, racks, convergedTierMode: 'two' });
  assert.equal(candidate.valid, true, `${racks}: ${candidate.errors.join('; ')}`);
  if (candidate.arch.convergedTier === 'two') {
    assert.equal(candidate.converged.ciCore, 0);
    assert.ok(candidate.converged.ciSpine <= 56);
  } else {
    assert.ok(candidate.warnings.some((warning) => warning.includes('自动回退到三层')));
  }
}
console.log('PASS two-tier option remains physically bounded and recovers larger inputs');
