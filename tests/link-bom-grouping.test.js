'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'engine-ib.js', 'csv-bom-export.js']) require(`../js/${file}`);

for (const engine of [BOMEngine, BOMEngineIB]) {
  const r = engine.calculate({ racks: 112 });
  const original = r.bom.groups.flatMap((group) => group.items);
  const groups = Materials.organizeLinkRows(r.bom.groups);
  const sorted = groups.flatMap((group) => group.items);
  const activeAdditionalRows = original.filter((item) => Array.isArray(item.cableParts)).reduce((sum, item) => sum + item.cableParts.filter((part) => Number(part.qty) > 0).length - 1, 0);
  assert.equal(sorted.length, original.length + activeAdditionalRows, 'Only explicit nonzero aggregate cable allocations may change row count');
  const materialQuantities = (items) => items.reduce((map, item) => {
    const key = `${item.model}|${item.unit}`;
    map[key] = (map[key] || 0) + (Number(item.qty) || 0);
    return map;
  }, {});
  assert.deepEqual(materialQuantities(sorted), materialQuantities(original), 'Material/model/unit quantity totals must be unchanged');
  original.filter((item) => item.cableParts).forEach((item) => {
    assert.equal(item.cableParts.reduce((sum, part) => sum + part.qty, 0), item.qty, 'A segmented cable may not be counted twice');
  });
  const compute = groups.find((group) => group.linkGroupKey === 'compute|leaf-spine');
  assert.ok(compute, 'Compute Leaf–Spine must have one physical-link bundle');
  assert.equal(compute.items[0].lineSpec.endpoint, 'leaf-uplink');
  assert.equal(compute.items[1].lineSpec.endpoint, 'spine-downlink');
  assert.match(compute.items[2].model, /MPO-12/);
  const oob = groups.find((group) => group.linkGroupKey === 'oob|oob-fanout-100to400');
  assert.ok(oob, 'OOB management Leaf–Spine must have one physical-link bundle');
  assert.match(oob.items[0].model, /MMS1V70-CM.*Leaf/);
  assert.match(oob.items[1].model, /MMS1V00-WM/);
  assert.match(oob.items[2].model, /MPO-12/);
  assert.match(oob.items[3].model, /patch panel/i);
  assert.match(oob.items[4].model, /patch cord/i);
  if (engine === BOMEngine) {
    const gpuLeaf = groups.find((group) => group.linkGroupKey === 'compute|node-leaf');
    const shuffle = gpuLeaf.items.filter((item) => /Shuffle/i.test(item.model));
    assert.equal(shuffle.length, 2, 'GPU↔Leaf shuffle assembly and cable both belong to access links');
    assert.match(gpuLeaf.name, /计算节点\/GPU.*Shuffle/);
    assert.equal(compute.items.some((item) => /Shuffle/i.test(item.model)), false, 'GPU↔Leaf shuffle must not be left in the Leaf–Spine uplink group');
    const variant = Materials.organizeLinkRows([{ id: 'N1', items: [{ category: 'N1', model: 'Leaf–Spine Shuffle Cable', qty: 1, unit: '条' }] }]);
    assert.equal(variant[0].linkGroupKey, 'compute|leaf-spine', 'A specifically named Leaf–Spine Shuffle stays on that link');
  }
  assert.equal(r.bom.items.filter((item) => /100G LC-LC 单模光纤（机柜内/.test(item.model)).length, 0, 'Do not resell the same LC jumper under the legacy generic title');
  assert.equal(r.bom.groups.flatMap((group) => group.items).reduce((sum, item) => sum + item.qty, 0), sorted.reduce((sum, item) => sum + item.qty, 0));
}
const r = BOMEngine.calculate({ racks: 112 });
const rows = CsvBomExport.buildRows(r, r.bom.groups, { lang: 'zh' });
const leaf = rows.findIndex((row) => /Leaf↔Spine，Leaf端/.test(String(row[4])));
const spine = rows.findIndex((row) => /Leaf↔Spine，Spine端/.test(String(row[4])));
const cable = rows.findIndex((row) => /MPO-12 单模主干\/跳线（计算网）/.test(String(row[4])));
assert.ok(leaf > 0);
assert.equal(leaf + 1, spine, 'CSV must put the Spine optic directly beside its Leaf optic');
assert.equal(spine + 1, cable, 'CSV must keep the matching cable directly beside both optics');
console.log('PASS: Link modules and cable adjacency in BOM groups and CSV; identity and quantity preserved');
