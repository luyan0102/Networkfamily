'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
function models(result) { return result.bom.items.map((item) => `${item.model} ${item.description}`).join('\n'); }

const roceTwo = BOMEngine.calculate({ ...base, racks: 140, convergedTierMode: 'two' });
const twoText = models(roceTwo);
assert.match(twoText, /TAN Leaf/);
assert.match(twoText, /TAN\/HPS\/OBJ&CP 共用 Spine/);
assert.match(twoText, /OBJ&CP Leaf/);
assert.doesNotMatch(twoText, /CI Leaf|CI\/Shared Spine|Control Leaf/);
assert.doesNotMatch(twoText, /融合网 Core/);
assert.equal(roceTwo.converged.hpsSpine, 0);
assert.equal(roceTwo.converged.cpSpine, 0);
for (const row of Object.values(roceTwo.converged.opticalModel.segments).flat()) {
  if (row.segment === 'leaf-fabric' && row.endpoint === 'fabric-downlink') assert.match(row.deviceLabel, /Shared Spine|TAN\/HPS\/OBJ&CP/, row.deviceLabel);
}
console.log('PASS RoCE two-tier uses TAN/HPS/OBJ&CP leaves and one shared spine, no HPS/Control Spine');

const roceThree = BOMEngine.calculate({ ...base, racks: 224 });
const threeText = models(roceThree);
assert.match(threeText, /专属 HPS Spine|专属 Control Spine/);
assert.ok(roceThree.converged.hpsSpine > 0);
assert.ok(roceThree.converged.cpSpine > 0);
console.log('PASS RoCE three-tier keeps dedicated HPS Spine and Control Spine');

const ibTwo = BOMEngineIB.calculate({ ...base, racks: 112 });
const ibTwoText = models(ibTwo);
assert.match(ibTwoText, /TAN Leaf|TAN\/HPS\/OBJ&CP 共用 Spine|OBJ&CP Leaf/);
assert.equal(ibTwo.converged.hpsSpine, 0);
assert.equal(ibTwo.converged.cpSpine, 0);
const ibThree = BOMEngineIB.calculate({ ...base, racks: 288 });
assert.ok(ibThree.converged.hpsSpine > 0);
assert.ok(ibThree.converged.cpSpine > 0);
console.log('PASS IB keeps two-tier shared spine and three-tier dedicated HPS/Control Spine');
