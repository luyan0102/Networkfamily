'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js','engine.js','architecture.js','engine-ib.js','spares.js','pricing-data.js','pricing-engine.js']) require(`../js/${file}`);

const prepared = BOMPricing.prepare(BOM_PRICE_DATA);
for (const engine of [BOMEngine, BOMEngineIB]) {
  const r = engine.calculate({ racks: 112 });
  const before = JSON.stringify(r.bom.items);
  const snapshotStats = JSON.stringify(r.stats);
  const group = BOMSpares.makeGroup(r, r.bom.groups);
  assert.ok(group && group.isSpareGroup);
  assert.equal(JSON.stringify(r.bom.items), before, 'Base physical rows are unchanged');
  assert.equal(JSON.stringify(r.stats), snapshotStats, 'Base physical statistics are unchanged');
  assert.ok(group.items.every(item => Number.isInteger(item.qty) && item.qty >= 1));
  for (const item of group.items) {
    assert.equal(item.qty, Math.max(1, Math.ceil(item.sourceQty * item.rate)), `${item.model}: rounding must match the requested rate`);
    assert.equal(item.tag, 'spare');
    assert.ok(!r.bom.items.some(source => source.itemUid === item.lineSpec.spareForItemUid && source.tag === 'included'), 'Included hardware must not become a spare purchase');
    if (item.canonicalKey === 'NS400-family') {
      assert.equal(item.sourceQty, 4288);
      assert.equal(item.qty, 129);
      assert.equal(item.spareParts.length, 2);
      for (const part of item.spareParts) {
        const partSourceQty = r.bom.items.filter(source => source.lineSpec?.opn === part.lineSpec.opn).reduce((sum, source) => sum + source.qty, 0);
        assert.equal(part.sourceQty, partSourceQty);
        assert.equal(part.qty, Math.ceil(partSourceQty * 0.03));
      }
    } else if (item.lineSpec?.opn) {
      const sourceQuantity = r.bom.items.filter(source => {
        if (item.rootKind === 'equipment') {
          return /^Firewall/i.test(item.model) ? /^Firewall/i.test(source.model) : BOMSpares.classify(source) === 'equipment' && source.model.includes(item.canonicalKey);
        }
        if (/^(?:CUSTOMER|OEM|AVL)/i.test(item.lineSpec.opn || '')) return source.model.includes(item.lineSpec.mfgModel);
        return source.lineSpec?.opn === item.lineSpec.opn;
      }).reduce((total, source) => total + source.qty, 0);
      assert.equal(item.sourceQty, sourceQuantity, `${item.model}: same device/OPN purchases aggregate before percentage`);
    }
    const price = BOMPricing.quoteItem(item, prepared);
    if (Number.isFinite(price.subtotal)) assert.ok(Math.abs(price.subtotal - item.qty * price.unitPrice) <= 0.01, 'Weighted average allows floating-point rounding only');
    if (price.status === 'tbd') assert.equal(price.subtotal, null, 'Unknown price never means free spares');
  }
  const keys = group.items.map(item => `${item.model}|${item.lineSpec?.opn || item.unit}`);
  assert.equal(new Set(keys).size, keys.length, 'No duplicate model/OPN spare rows');
  const presented = BOMSpares.makeGroup(r, Materials.organizeLinkRows(r.bom.groups));
  const summarize = value => value.items.map(item => [item.canonicalKey, item.rootKind, item.sourceQty, item.qty])
    .sort((a,b) => String(a[0]).localeCompare(String(b[0])) + (a[1].localeCompare(b[1])));
  assert.deepEqual(summarize(presented), summarize(group), 'Raw BOM and presented grouping yield identical spare quantities');
  const labels = group.items.map(item => Materials.organizeLinkRows([group])[0].name);
  assert.ok(labels.every(label => label.includes('备件')), 'Spare units must stay in their own group');
}

const roce = BOMEngine.calculate({ racks: 112 });
const equipment = BOMSpares.makeGroup(roce, roce.bom.groups);
const device = model => equipment.items.find(item => item.canonicalKey === model);
assert.equal(device('SN5610').sourceQty, 472);
assert.equal(device('SN5610').qty, 5);
for (const key of ['SN2201', 'SN4700', 'Firewall · attached HA']) assert.equal(device(key).qty, 1, `${key} receives the device-specific minimum one`);
assert.equal(BOMPricing.quoteItem(device('SN5610'), prepared).unitPrice, 56500, 'Spare mapping retains actual switch price');
assert.equal(BOMPricing.quoteItem(device('SN4700'), prepared).unitPrice, 34500, 'Spare mapping retains actual SN4700 price');
console.table(equipment.items.filter(item => item.rootKind === 'equipment').map(item => ({ model:item.model, base:item.sourceQty, rate:item.rate, spares:item.qty })));
// Generic-family aggregation is independent of each link's presentation name.
const originalCICables = roce.bom.items.filter(item => item.model.includes('CI子链路')).reduce((sum, item) => sum + item.qty, 0);
assert.equal(originalCICables, 5056, 'Original CI child-link quantities are conserved before generic-family spare aggregation');
const genericSingleMode = equipment.items.find(item => item.model === 'MPO-12 单模光纤');
assert.ok(genericSingleMode, 'Same generic MPO-12 single-mode family must be one line, rather than 主干/跳线/光纤 rows');
assert.equal(genericSingleMode.sourceQty, 21740);
assert.equal(genericSingleMode.qty, 653);
assert.equal(equipment.items.filter(item => item.model === 'MPO-12 单模光纤').length, 1);
assert.ok(!equipment.items.some(item => item.model === 'MPO-12 单模主干/跳线'));
const copper = equipment.items.find(item => item.model === 'Cat6/6A 1G铜缆/跳线');
assert.equal(copper.sourceQty, 8134);
assert.equal(copper.qty, 245, 'Copper management downlinks and general 1G copper jumpers share the same generic material family');
assert.ok(equipment.items.some(item => item.model.includes('4×Duplex LC')), 'Different fanout/connector cable types remain separate');

const twin = equipment.items.find(item => item.lineSpec.opn === '980-9I30G-F4NM00');
const expectedTwinBase = roce.bom.items.filter(item => item.lineSpec?.opn === '980-9I30G-F4NM00').reduce((n, item) => n + item.qty, 0);
assert.equal(twin.sourceQty, expectedTwinBase);
assert.equal(twin.qty, Math.ceil(expectedTwinBase * .03));
assert.ok(!equipment.items.some(item => /^Border Leaf[-\s]+Spine 400G (?:链路|Links?)/i.test(item.model)), 'A bandwidth summary is not sold as a spare cable');
const dr1 = equipment.items.find(item => item.lineSpec.opn === '980-9I042-00C000');
assert.match(dr1.model, /MMS1V70-CM/);
assert.match(dr1.model, /QSFP28/);
assert.match(dr1.description, /100G/);
const twinReadable = equipment.items.find(item => item.lineSpec.opn === '980-9I30G-F4NM00');
assert.match(twinReadable.model, /MMS4X00-NM-T/);
assert.match(twinReadable.description, /800G/);
console.log('PASS: model/OPN aggregation, per-type minimum, 1%/3% rounding, no mutation of base stats, preserved PN-pricing and missing-price guards');
const nsFamily = equipment.items.find(item => item.canonicalKey === 'NS400-family');
assert.ok(nsFamily, 'Unified NS400 family spare row');
assert.equal(equipment.items.filter(item => item.canonicalKey === 'NS400-family').length, 1);
const nsPrice = BOMPricing.quoteItem(nsFamily, prepared);
assert.equal(nsPrice.subtotal, 117300);
assert.equal(nsPrice.status, 'family-split');
for (const opn of ['980-9I068-00NM00', '980-9I31N-00NM00']) {
  const part = nsFamily.spareParts.find(item => item.lineSpec.opn === opn);
  const base = roce.bom.items.filter(item => item.lineSpec?.opn === opn).reduce((sum, item) => sum + item.qty, 0);
  assert.equal(part.sourceQty, base);
  assert.equal(part.qty, Math.ceil(base * 0.03));
}
const allSpares = BOMSpares.makeGroup(BOMEngine.calculate({ racks: 112 }), BOMEngine.calculate({ racks: 112 }).bom.groups);
const three = BOMSpares.groupSections([allSpares]);
assert.deepEqual(three.map(g => g.spareSection), ['equipment', 'module', 'cable']);
assert.equal(three.reduce((n, g) => n + g.items.length, 0), allSpares.items.length);
assert.equal(three.reduce((n, g) => n + g.spareSummary.quantity, 0), allSpares.items.reduce((n, item) => n + item.qty, 0));
assert.ok(three[0].items.every(item => item.rootKind === 'equipment'));
assert.ok(three[1].items.every(item => item.rootKind === 'module'));
assert.ok(three[2].items.every(item => item.rootKind === 'cable'));
assert.deepEqual(BOMPricing.summarize(three, BOM_PRICE_DATA).byCurrency, BOMPricing.summarize([allSpares], BOM_PRICE_DATA).byCurrency, 'Three-section presentation must not duplicate quantities or dollar totals');
const eolo = equipment.items.find(item => item.canonicalKey === 'EOLO-8HG-PCT-A');
assert.equal(eolo.sourceQty, 8, 'Leased-line and OOB-core/Internet-border adapter uses share one exact model and are not double-hidden');
assert.equal(eolo.qty, 1);
console.log('PASS: exactly three spare-unit presentation sections; quantities and prices are conserved');
console.log('PASS: readable manufacturer/interface specifications, and no bandwidth pseudo-link represented as a purchasable cable');
