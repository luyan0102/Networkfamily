'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('../js/xlsx.full.min.js');
require('../js/engine.js');
require('../js/architecture.js');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'Source/NCP_182_GB300_Aolani_MY v0.9 - Spectrum-X.xlsx');
const workbook = XLSX.read(fs.readFileSync(sourcePath), { type: 'buffer' });
const source = workbook.Sheets['GB300 BOM - SPX'];
const baseInput = {
  projectName: 'Source conformance', racks: 182, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }], planeMode: 'auto', tierMode: 'auto',
  switchModel: 'SN5610', shuffleMode: 'direct',
  includeOptics: true, includeCabling: true, includeSoftware: false
};
const calculate = (changes) => global.BOMEngine.calculate({ ...baseInput, ...changes });
const opticalLines = (r) => r.bom.items.filter((item) => item.category === 'N1' && item.lineSpec);
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('PASS', name); }

test('182 source contains the four expected Transceiver rows and cached quantities', () => {
  for (const row of [13, 17, 19, 23]) {
    assert.equal(source[`G${row}`].v, 'Transceiver');
    assert.equal(typeof source[`E${row}`].v, 'number');
    assert.ok(source[`F${row}`].v.toUpperCase().includes('800GBPS'));
  }
  assert.equal(source.E13.v + source.E17.v + source.E19.v + source.E23.v, source.E25.v);
});

test('Each endpoint quantity and OPN maps to the actual source row', () => {
  const result = calculate();
  const bySourceRow = Object.fromEntries(opticalLines(result).map((item) => [item.lineSpec.reference.row, item]));
  assert.deepEqual(new Set(Object.keys(bySourceRow).map(Number)), new Set([13, 17, 19, 23]));
  for (const row of [13, 17, 19, 23]) {
    const item = bySourceRow[row];
    assert.equal(item.qty, source[`E${row}`].v, `source E${row} must match ${item.model}`);
    assert.equal(item.lineSpec.opn, source[`C${row}`].v);
    assert.equal(item.lineSpec.mfgModel, source[`D${row}`].v);
    assert.equal(item.lineSpec.reference.status, 'Draft');
    assert.equal(item.lineSpec.reference.status, source.B7.v);
    assert.equal(item.lineSpec.reference.sourceFormula, source[`E${row}`].f);
    assert.equal(item.lineSpec.reference.cell, `E${row}`);
  }
});

test('Per-device formulas, rates and sum conserve 182 compute optics', () => {
  const result = calculate();
  const rows = opticalLines(result);
  assert.equal(rows.length, 4);
  assert.equal(result.compute.optics, source.E25.v);
  assert.equal(rows.reduce((sum, item) => sum + item.qty, 0), result.compute.optics);
  for (const item of rows) {
    const spec = item.lineSpec;
    assert.equal(spec.kind, 'transceiver');
    assert.equal(spec.moduleRateGbps, spec.linksPerModule * spec.logicalRateGbps);
    assert.equal(spec.linksPerModule, 2);
    assert.equal(spec.logicalRateGbps, 400);
    assert.equal(spec.linksPerDevice, spec.segmentLinks / spec.deviceCount);
    if (spec.endpoint === 'compute-node') assert.equal(item.qty, 182 * 18 * 4);
    else assert.equal(item.qty, spec.deviceCount * Math.ceil(spec.segmentLinks / spec.deviceCount / 2));
  }
});

test('Source endpoint formula difference stays visible rather than being faked as equality', () => {
  const result = calculate();
  const leafUp = opticalLines(result).find((item) => item.lineSpec.endpoint === 'leaf-uplink');
  assert.equal(leafUp.lineSpec.segmentLinks, 26208);
  assert.equal(leafUp.lineSpec.linksPerDevice, 63);
  assert.notEqual(leafUp.lineSpec.segmentLinks, 416 * 64);
  // 416*64/2 and per-device ceil(63/2) yield the same module count only here.
  assert.equal(leafUp.qty, 416 * Math.ceil(63 / 2));
  assert.equal(leafUp.qty, source.E19.v);
});

test('Default 112 has four roles and preserves total optics', () => {
  const result = calculate({ racks: 112 });
  assert.equal(result.compute.optics, 32640);
  assert.equal(result.stats.networkLines, result.bom.items.filter((item) => /^N[1-8]$/.test(item.category)).length);
  assert.equal(opticalLines(result).reduce((sum, item) => sum + item.qty, 0), 32640);
  // Compute optics remain 32,640. New OOB management-leaf uplink transceivers are also included in totalOptics.
  assert.equal(result.stats.totalOptics, 41054);
});

test('Three-tier has both Spine ends and does not pretend to match 182 two-tier rows', () => {
  const result = calculate({ racks: 896 });
  const rows = opticalLines(result);
  assert.equal(rows.length, 6);
  assert.ok(rows.some((item) => item.lineSpec.endpoint === 'spine-uplink'));
  assert.ok(rows.some((item) => item.lineSpec.endpoint === 'superspine-downlink'));
  assert.ok(rows.every((item) => item.lineSpec.reference === null));
  assert.equal(result.compute.optics, 392192);
  assert.equal(rows.reduce((sum, item) => sum + item.qty, 0), result.compute.optics);
});

test('Uncovered transceiver reserve is reported instead of silently mixed into optics', () => {
  assert.equal(source.E38.v, 66);
  assert.equal(source.E39.v, 199);
  const result = calculate();
  assert.equal(result.compute.optics, source.E25.v);
  assert.equal(result.compute.optics + source.E38.v + source.E39.v, 53097);
  // No automatic reserve policy: the source has a separate 0.5% procurement row.
  assert.equal(result.bom.items.some((item) => /备件|spare/i.test(item.model)), false);
});

console.log(`\n${passed} source/BOM conformance checks passed`);
