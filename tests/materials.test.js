'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const inputs = {
  racks: 112, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true
};
const expected = [
  [/Spectrum.*计算 Leaf$/, 'M1'], [/Q3400-RA Leaf$/, 'M1'], [/HPS Leaf$/, 'M1'],
  [/SN2201（.*行末/, 'M1'], [/OOB Core$/, 'M1'],
  [/ConnectX-8 \/ RHS|MMS4A20-XM800/, 'M2'], [/Q3400 \/ IHS/, 'M2'], [/MMS4X00-NM FNM/, 'M2'],
  [/10GBASE-T 模块|10G SFP\+/, 'M2'], [/400G DR4 OSFP（CI|400G DR4（OOB/, 'M2'],
  [/1:2 MPO 分支/, 'M3'], [/1:4 MPO 分支/, 'M3'],
  [/^MPO-12 APC/, 'M4'], [/Cat6A（UFM/, 'M4'], [/QSFP28 DAC/, 'M4'], [/Border Leaf-Spine 400G 链路/, 'M4'],
  [/Shuffle Cable/, 'M5'], [/UFM 4.5 Cyber-AI|Slurm Login|K8s 控制面|NMX-M 节点/, 'M6'], [/计算整机柜/, 'M6'],
  [/电源线/, 'M7'], [/HPS 存储节点\/阵列/, 'M10']
];
let checked = 0;
for (const result of [BOMEngine.calculate(inputs), BOMEngineIB.calculate(inputs)]) {
  for (const [pattern, id] of expected) {
    const matches = result.bom.items.filter((item) => pattern.test(item.model));
    if (!matches.length) continue;
    for (const item of matches) {
      assert.equal(Materials.classify(item).id, id, `${item.model}: ${Materials.classify(item).cn}, expected ${id}`);
      checked++;
    }
  }
  const groups = Materials.groupByMaterial(result.bom.groups);
  const flattened = groups.flatMap((group) => group.items);
  assert.equal(flattened.length, result.bom.items.length);
  assert.equal(new Set(flattened.map((item) => item.itemUid)).size, result.bom.items.length);
  const leaf = flattened.find((item) => /计算 Leaf$|Q3400-RA Leaf$/.test(item.model));
  assert.equal(leaf.typeKey, 'switch');
}
console.log(`PASS ${checked} material-classification assertions, including switches with OSFP cages`);
