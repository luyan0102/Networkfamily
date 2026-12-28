'use strict';
const assert = require('node:assert/strict');
for (const file of ['pricing-data.js', 'pricing-engine.js', 'dynamic-bom-inputs.js', 'materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);

const prepared = BOMPricing.prepare(BOM_PRICE_DATA);
assert.equal(BOM_PRICE_DATA.entries.length, 31, 'All source rows retained, including unpriced and bundle information');
const constants = ['MMS4X00-NM-T','MMS1V00-WM','MMS1V70-CM','MMA1B00-C100D','EOLO-8HG-PCT-A'];
for (const model of constants) assert.ok(prepared.byModel.has(model), `Quoted model retained: ${model}`);

const root = BOMEngine.calculate({ racks: 112 });
const switchItem = root.bom.items.find((item) => item.itemUid === 'N1-001');
const switchPrice = BOMPricing.quoteItem(switchItem, prepared);
assert.equal(switchPrice.unitPrice, 56500);
assert.equal(switchPrice.currency, 'USD');
assert.equal(switchPrice.subtotal, 56500 * 256);

const adapter = BOMPricing.quoteItem(root.bom.items.find((item) => item.model.includes('EOLO-8HG')), prepared);
assert.equal(adapter.unitPrice, 170, 'Adapter must not inherit the price of SN5610 mentioned in its description');
assert.equal(adapter.subtotal, 680);
assert.equal(adapter.priceType, '实价(第三方)');

const wrongPrefix = BOMPricing.quoteItem({ model: 'MMS4X00-NM-UNKNOWN', qty: 1, unit: '个' }, prepared);
assert.equal(wrongPrefix.unitPrice, null, 'A similar module prefix may not substitute a different SKU');
const wrongRole = BOMPricing.quoteItem({ model: 'NVIDIA Spectrum SN5610 side optic', qty: 1, unit: '个', lineSpec: { kind: 'transceiver' } }, prepared);
assert.equal(wrongRole.status, 'tbd', 'A part mentioning a switch is not priced as a switch');
const genericOPN = BOMPricing.quoteItem({ model: 'MPO-12 unnamed fiber', qty: 12, unit: '条', lineSpec: { kind: 'cable', opn: 'CUSTOMER-SUPPLIED' } }, prepared);
assert.equal(genericOPN.unitPrice, null, 'Generic customer/OEM supplied PN never assigns an unrelated paid SKU');

const included = root.bom.items.find((item) => item.model.includes('SN2201_M'));
const includedPrice = BOMPricing.quoteItem(included, prepared);
assert.equal(includedPrice.status, 'included');
assert.equal(includedPrice.subtotal, 0, 'Rack-supplied hardware is not a new purchase');
const supportSKU = BOM_PRICE_DATA.entries.find((entry) => entry.type === 'Support');
const support = BOMPricing.quoteItem({ model: supportSKU.model, qty: 2, unit: '套', lineSpec: { opn: supportSKU.opn } }, prepared);
assert.equal(support.status, 'tbd');
assert.equal(support.unitPrice, null, 'Support without an actual quote does not inherit historic per-device pricing');

const unknownQuantity = BOMPricing.quoteItem({ model: 'MMS1V00-WM', qty: null, unit: '个', lineSpec: { kind: 'transceiver', opn: '980-9I16Y-00W000' } }, prepared);
assert.equal(unknownQuantity.status, 'quantity-tbd');
assert.equal(unknownQuantity.subtotal, null, 'Unknown quantity cannot be mistaken for zero or added as an amount');

for (const engine of [BOMEngine, BOMEngineIB]) {
  const groups = Materials.organizeLinkRows(engine.calculate({ racks: 112 }).bom.groups);
  const summary = BOMPricing.summarize(groups, BOM_PRICE_DATA);
  assert.equal(summary.quotes.length, groups.reduce((n, g) => n + g.items.length, 0), 'One quote per sold/displayed procurement row');
  for (const total of summary.byCurrency) {
    const sum = summary.quotes.filter(q => q.price.currency === total.currency && q.price.subtotal > 0).reduce((n, q) => n + q.price.subtotal, 0);
    assert.equal(sum, total.amount, `${engine === BOMEngine ? 'RoCE' : 'IB'} total matches source line totals`);
    assert.equal(total.amount, total.quoted + total.estimate);
  }
  for (const quote of summary.quotes) {
    const p = quote.price;
    if (p.status === 'tbd') assert.equal(p.subtotal, null, 'Missing price is not treated as free');
    if (Number.isFinite(p.unitPrice) && p.status !== 'included') {
      assert.equal(p.currency, 'USD', 'Current source prices stay USD and do not get silently converted');
      assert.ok(p.source.includes('Aolani_网络物料_独有单价表_20261127.xlsx'), 'Traceable source workbook/cell required');
      assert.ok(p.quoteDate, 'Every amount traces to a stated quotation date');
    }
  }
}

// Pure normalization unit tests: no invented market prices or FX rates.
const twoCurrencyData = {
  currency: 'USD', entries: [
    { model: 'MSN5610', opn: '920-9N42F-00RI-3C1', unitPrice: 100, currency: 'USD', type: 'Switch', category: 'quoted', source: 'fixture' },
    { model: 'MMS4X00-NM-T', opn: '980-9I30G-F4NM00', unitPrice: 10, currency: 'CNY', type: 'Transceiver', category: 'estimate', source: 'fixture' }
  ]
};
const mixedGroups = [{ items: [
  { model: 'NVIDIA Spectrum SN5610 Leaf', qty: 2, unit: '台', lineSpec: { kind: 'switch', opn: '920-9N42F-00RI-3C1' } },
  { model: 'MMS4X00-NM-T', qty: 3, unit: '个', lineSpec: { kind: 'transceiver', opn: '980-9I30G-F4NM00' } }
] }];
const mixed = BOMPricing.summarize(mixedGroups, twoCurrencyData);
assert.deepEqual(mixed.byCurrency.map(x => [x.currency, x.amount]), [['USD', 200], ['CNY', 30]], 'Different currencies remain separate');
console.log('PASS: exact PN/model prices, correct adapter roles, included hardware, missing-price guards, source traceability, USD totals and currency grouping');
