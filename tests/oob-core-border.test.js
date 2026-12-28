'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'pricing-data.js', 'pricing-engine.js']) require(`../js/${file}`);

const prepared = BOMPricing.prepare(BOM_PRICE_DATA);
for (const [name, engine, expectedOptics] of [['RoCE', BOMEngine, 41054], ['IB', BOMEngineIB, 28010]]) {
  const result = engine.calculate({ racks: 112 });
  assert.equal(result.stats.totalOptics, expectedOptics, `${name}: only replace cross-domain optic identities, not aggregate a new extra optic set`);
  const group = Materials.organizeLinkRows(result.bom.groups).find((group) => group.linkGroupKey === 'oob|core-border-400g');
  assert.ok(group, `${name}: OOB Core to Border Leaf physical module group with OSFP conversion kept separate`);
  const optics = group.items.filter(item => item.lineSpec?.kind === 'transceiver');
  assert.equal(optics.length, 2);
  for (const item of optics) {
    assert.match(item.model, /MMS4X00-NM-T/);
    assert.equal(item.qty, 4);
    assert.equal(item.lineSpec.opn, '980-9I30G-F4NM00');
    assert.equal(item.lineSpec.moduleRateGbps, 800);
    assert.equal(item.lineSpec.logicalRateGbps, 400);
    assert.equal(BOMPricing.quoteItem(item, prepared).unitPrice, 1320);
  }
  const borderOptic = optics.find(item => item.lineSpec.endpoint === 'border-leaf');
  assert.match(borderOptic.lineSpec.interface, /QSFP-DD/);
  const adapter = group.items.find(item => item.lineSpec?.kind === 'adapter');
  assert.equal(adapter.qty, 4);
  assert.equal(adapter.lineSpec.mfgModel, 'EOLO-8HG-PCT-A');
  assert.equal(BOMPricing.quoteItem(adapter, prepared).subtotal, 680);
  const cable = group.items.find(item => item.lineSpec?.kind === 'cable');
  assert.equal(cable.qty, 4);
  assert.match(cable.model, /MPO-12|APC/);
  assert.doesNotMatch(group.items.map(item => item.model).join(' '), /4×Duplex|配线面板|配线架|4×100G/);
  assert.ok(group.items.indexOf(adapter) < group.items.indexOf(cable), 'Adapter must remain adjacent to the cross-domain cable, not arbitrary shuffling');
  assert.equal(BOMPricing.summarize([group], BOM_PRICE_DATA).byCurrency[0].amount, 11240, '8×1320 USD for optics plus 4×170 USD adapters; unpriced optical cables are not guessed');
  console.log(`PASS ${name}: OOB-Core→Border has 4 OSFP optics per side, 4 EOLO converters and 4 MPO-12 single-mode cables; price and total optics stay conserved`);
}
