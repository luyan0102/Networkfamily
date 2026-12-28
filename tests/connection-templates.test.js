'use strict';
/* Reuse of the supplied sample-BOM allocation rules: a matched quantity must name
 * the sample and its original formula; an unmatched one must say it was derived
 * by the engine. No silent "looks like a sample" claims. */
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'connection-templates.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('PASS', name); };
const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true };

test('the sample templates are loaded and pickable by shape', () => {
  const spx = ConnectionTemplates.find({ fabric: 'spectrum-x', racks: 182 });
  assert.equal(spx.id, 'gb300-spx-182');
  const ib = ConnectionTemplates.find({ fabric: 'infiniBand', racks: 150 });
  assert.equal(ib.id, 'gb300-ib-144');
});

test('a sample-scale BOM names the sample, formula and per-rack coefficient', () => {
  const r = BOMEngine.calculate({ ...base, racks: 182 });
  assert.equal(r.templateRef.id, 'gb300-spx-182');
  const hit = r.bom.items.find((i) => /命中样例 gb300-spx-182/.test(String(i.basis)));
  assert.ok(hit, 'expected a row citing the sample');
  assert.ok(/公式 =E12\*18\*4/.test(String(hit.basis)), hit.basis);
  assert.ok(/每柜 72/.test(String(hit.basis)), hit.basis);
});

test('a non-sample scale says the quantity was derived, not matched', () => {
  const r = BOMEngine.calculate({ ...base, racks: 224 });
  const rows = r.bom.items.filter((i) => i.category === 'N1' && i.lineSpec && i.lineSpec.kind === 'transceiver');
  assert.ok(rows.length > 0);
  assert.ok(rows.some((i) => /无同构样例命中，按引擎规则推导/.test(String(i.basis))), 'unmatched rows must disclose derivation');
  assert.ok(rows.every((i) => /命中样例|无同构样例命中/.test(String(i.basis))), 'every transceiver row must state its provenance');
});

test('IB reuses its own sample and never borrows the Spectrum-X one', () => {
  const r = BOMEngineIB.calculate({ ...base, racks: 144 });
  assert.equal(r.templateRef.id, 'gb300-ib-144');
  assert.ok(r.bom.items.every((i) => !/gb300-spx/.test(String(i.basis))), 'IB must not cite the Spectrum-X sample');
});

console.log(`${passed} connection-template checks passed`);
