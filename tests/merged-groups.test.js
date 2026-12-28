'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
for (const engine of [BOMEngine, BOMEngineIB]) {
  const r = engine.calculate({ ...base, racks: 140 });
  const before = r.bom.groups;
  const beforeTotals = before.filter((group) => ['N2', 'N3', 'N4'].includes(group.id)).reduce((sum, group) => sum + group.items.length, 0);
  const groups = Materials.mergeConvergedGroups(before);
  assert.equal(groups.filter((group) => ['N3', 'N4'].includes(group.id)).length, 0);
  const group = groups.find((item) => item.id === 'N2');
  assert.match(group.name, /融合与服务器接入/);
  assert.equal(group.items.length, beforeTotals, 'must retain all CI/HPS/Control items');
  assert.equal(new Set(group.items.map((item) => item.itemUid)).size, beforeTotals);
  assert.ok(group.items.every((item) => /^N2-\d{3}$/.test(item.itemUid)));
  assert.deepEqual(new Set(group.items.map((item) => item.sourceCategory)), new Set(['N2', 'N3', 'N4']));
  assert.ok(before.some((item) => item.id === 'N3') && before.some((item) => item.id === 'N4'), 'source groups must remain untouched');
}
console.log('PASS presentation-only N2/N3/N4 consolidation preserves source and quantities');

const r182 = BOMEngine.calculate({ ...base, racks: 182 });
const leafUp = r182.bom.items.find((item) => item.lineSpec && item.lineSpec.endpoint === 'leaf-uplink');
assert.equal(leafUp.qty, 13312);
assert.match(leafUp.basis, /416 台 Leaf × ceil\(每台 63 条400G链路 ÷ 2条\/800G双端口模块\) = 416 × 32 = 13,312 个/);
assert.match(leafUp.basis, /仅计.*Leaf端.*不是 Leaf-Spine 两端合计/);
console.log('PASS 182-rack explanation: 416 leaves × ceil(63 lanes / 2) = 13,312 modules, leaf side only');
