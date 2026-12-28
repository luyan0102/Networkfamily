'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js','engine.js','architecture.js','spares.js','pricing-data.js','pricing-engine.js']) require(`../js/${file}`);

const panel = {
  model: 'Single-mode LC/LC patch panel（24端口组）', qty: 24, unit: '个', category: 'N5',
  lineSpec: { kind: 'patch-panel', domain: 'oob', segment: 'oob-fanout-100to400' }
};
const klass = Materials.classify(panel);
assert.equal(klass.id, 'M13');
assert.match(klass.cn, /配线面板/);
assert.match(klass.en, /Patch Panels/);
const chain = Materials.organizeLinkRows([{ id: 'N5', domain: 'network', items: [
  { ...panel, itemUid: 'N5-003' },
  { model: 'LC/UPC-LC/UPC patch cord', qty: 70, unit: '条', itemUid: 'N5-004', lineSpec: { kind: 'cable', domain: 'oob', segment: 'oob-fanout-100to400' } },
  { model: 'MPO-12/APC → 4×Duplex LC/APC 分支光缆', qty: 18, unit: '条', itemUid: 'N5-002', lineSpec: { kind: 'cable', domain: 'oob', segment: 'oob-fanout-100to400' } }
] }]);
const fanout = chain.find(group => group.linkGroupKey === 'oob|oob-fanout-100to400');
assert.ok(fanout, 'Patch panel is retained in its real OOB fanout branch group');
assert.deepEqual(fanout.items.map(item => item.itemUid), ['N5-002', 'N5-003', 'N5-004']);
assert.equal(fanout.items[1].lineSpec.kind, 'patch-panel');
const grouped = Materials.groupByMaterial([{ id: 'N5', domain: 'network', items: [panel] }]);
assert.equal(grouped[0].typeKey, 'patchPanel');
assert.equal(BOMSpares.classify(panel), null, 'Passive patch panel is neither Shuffle nor a transceiver and does not invoke the module/cable spare percentage');

const r = BOMEngine.calculate({ racks: 112 });
const fanoutRaw = r.bom.items.filter(item => item.itemUid === 'N5-002' || item.itemUid === 'N5-004');
for (const item of fanoutRaw) {
  assert.equal(item.lineSpec.kind, 'cable');
  assert.equal(Materials.classify(item).id, 'M4', `${item.model} must remain a physical cable, not a breakout switch or transceiver`);
}
const spareGroup = BOMSpares.makeGroup(r, Materials.organizeLinkRows(r.bom.groups));
const ns = spareGroup.items.find(item => item.canonicalKey === 'NS400-family');
assert.ok(ns);
assert.equal(spareGroup.items.filter(item => item.canonicalKey === 'NS400-family').length, 1, 'Exactly one consolidated NS400 spare row');
assert.equal(ns.sourceQty, 4288);
assert.equal(ns.qty, 129);
assert.equal(ns.spareParts.length, 2);
assert.match(ns.model, /QSFP112\/OSFP/);
assert.match(ns.model, /MMS1X00-NS400/);
assert.match(ns.model, /MMS4X00-NS400/);
for (const [opn, iface, sourceQty, spares] of [
  ['980-9I068-00NM00', 'QSFP112', 4160, 125],
  ['980-9I31N-00NM00', 'OSFP', 128, 4]
]) {
  const part = ns.spareParts.find(item => item.lineSpec.opn === opn);
  assert.ok(part, `Preserve exact ${opn} within family row`);
  assert.match(part.model, new RegExp(iface));
  assert.match(ns.model, new RegExp(opn));
  assert.equal(part.sourceQty, sourceQty);
  assert.equal(part.qty, spares);
}
const price = BOMPricing.quoteItem(ns, BOMPricing.prepare(BOM_PRICE_DATA));
assert.equal(price.subtotal, 117300);
assert.equal(price.status, 'family-split');
console.log('PASS: patch panel is a passive cabling attachment within its physical fanout group, not Shuffle or an optical module.');
console.log('PASS: one NS400 family spare row of 129 units retains both exact OPNs and preserves $117,300 across the two independently priced variants.');
