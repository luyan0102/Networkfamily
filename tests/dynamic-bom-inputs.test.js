'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'dynamic-bom-inputs.js']) {
  require(path.join(root, 'js', file));
}

const BASE = {
  projectName: 'Dynamic quantity regression', racks: 112,
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  planeMode: 'auto', tierMode: 'auto', switchModel: 'SN5610', shuffleMode: 'direct',
  includeOptics: true, includeCabling: true, includeSoftware: false
};
const roce = (changes = {}) => BOMEngine.calculate({ ...BASE, ...changes });
const ib = (changes = {}) => BOMEngineIB.calculate({ ...BASE, ...changes });
const displayed = (r) => Materials.organizeLinkRows(r.bom.groups).flatMap((group) => group.items);
const formulas = new Set();
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks += 1; };
const formulaValues = { cells: 0, quantities: 0, literalQuantities: 0 };

function assertValidFormula(formula, anchors, expected, message) {
  formulas.add(formula);
  check(!/!/.test(formula), `${message}: same-sheet references only`);
  const actual = DynamicBOM.evaluateExpression(formula, anchors);
  assert.equal(actual, expected, `${message}: ${formula}`);
}

function checkModelShape(model) {
  assert.equal(model.refs.racks, '$O$3');
  assert.equal(model.rows[0].row, 2);
  assert.equal(model.anchors.racks, model.rows[1]);
  assert.equal(model.refs.hpsServers, model.refs.hpsQty);
  const expectedKinds = new Set(['input', 'derived', 'constant']);
  model.rows.forEach((row, index) => {
    assert.equal(row.row, index + 2, 'Rows must be deterministic and contiguous from row 2');
    assert.equal(row.label.zh.length > 0 && row.label.en.length > 0, true);
    if (row.type === 'group') return;
    check(expectedKinds.has(row.kind), `${row.key}: supported kind`);
    assert.equal(typeof row.unit, 'string');
    assert.equal(row.ref, `$O$${row.row}`);
    assert.equal(row.cells.value, `O${row.row}`);
    assert.equal(row.noteZh.length > 0 && row.noteEn.length > 0, true, `${row.key}: visible explanation`);
    if (row.kind === 'input') {
      assert.equal(row.editable, true);
      assert.equal(row.styleMarker, 'editable-input');
      assert.equal(row.xlsxStyle, 'highlight');
    }
    if (row.formula) {
      check(/\$O\$\d+/.test(row.formula) || /^=\d/.test(row.formula), `${row.key}: formula uses actual addresses or an explicit zero`);
      assertValidFormula(row.formula, model.anchors, row.value, `${row.key} cached root value`);
      formulaValues.cells += 1;
    }
  });
}

function checkEveryQuantity(result, model) {
  let linkedModulesAndCables = 0;
  for (const item of displayed(result)) {
    const formula = DynamicBOM.quantityFormula(item, model.anchors);
    if (item.qty === null || item.qty === undefined) {
      assert.equal(formula, null, `${item.model}: TBD quantities remain empty`);
      continue;
    }
    assert.equal(typeof formula, 'string', `${item.model}: numeric fallback formula`);
    assertValidFormula(formula, model.anchors, item.qty, `${item.model} cached quantity`);
    formulaValues.quantities += 1;
    if (/\$O\$\d+/.test(formula) && ['transceiver', 'cable'].includes(item.lineSpec && item.lineSpec.kind)) linkedModulesAndCables += 1;
    if (/^=\d+$/.test(formula)) formulaValues.literalQuantities += 1;
  }
  check(linkedModulesAndCables >= 20, `${model.networkType}: modules/cables have substantial real cell linkage, not literal-only formulas`);
}

for (const [name, engine] of [['roce', roce], ['ib', ib]]) {
  const result = engine();
  const before = JSON.stringify(result);
  const model = DynamicBOM.build(result);
  assert.equal(JSON.stringify(result), before, 'build must not mutate the engine result, architecture, BOM or included flags');
  checkModelShape(model);
  assert.equal(model.anchors.racks.value, 112);
  assert.equal(model.anchors.hpsQty.value, 64);
  assert.equal(DynamicBOM.OFFICIAL_DEFAULTS.racks, 112);
  assert.equal(DynamicBOM.OFFICIAL_DEFAULTS.hpsQty, 64);
  assert.equal(model.anchors.computeLeaf.value, result.compute.leaves);
  assert.equal(model.anchors.computeSpine.value, result.compute.spines);
  assert.equal(model.anchors.ciSpine.value, result.converged.ciSpine);
  assert.equal(model.anchors.hpsLeaf.value, 2);
  assert.equal(model.anchors.hpsLeafPorts.value, 128);
  assert.equal(model.anchors.hpsUplinks.value, 128);
  assert.equal(model.anchors.oobManagementLeaf.value, 6);
  assert.equal(model.anchors.oobManagementUplinks.value, 12);
  assert.equal(model.anchors.oobManagementDownlinks.value, name === 'roce' ? 192 : 202);
  assert.equal(model.anchors.dualHomeFirewallLinks.value, 4);
  assert.equal(model.anchors.racks.kind, 'input');
  assert.equal(model.anchors.hpsQty.kind, 'input');
  assert.equal(model.anchors.appQty.kind, 'input');
  assert.equal(model.anchors.controlNodes.kind, 'input');
  assert.equal(model.anchors.computeSpine.kind, 'constant', 'RD-stepped Spine must remain a direct source quantity');
  for (const key of ['computeLeaf', 'hpsLeafPorts', 'hpsLeaf', 'hpsUplinks', 'oobManagementDownlinks', 'oobManagementLeaf', 'oobManagementUplinks']) {
    check(/\$O\$\d+/.test(model.anchors[key].formula || ''), `${name}/${key}: not another numeric literal masquerading as a live formula`);
  }
  if (name === 'roce') {
    assert.equal(result.compute.leaves, 256);
    assert.equal(result.compute.spines, 128);
    assert.equal(result.converged.ciSpine, 16);
    assert.equal(result.oob.managementPlan.serverLeafQty, 6);
    assert.equal(result.oob.managementPlan.downlinkPorts, 192);
  }
  checkEveryQuantity(result, model);

  const computeModule = displayed(result).find((item) => item.lineSpec?.kind === 'transceiver' && item.lineSpec.domain === 'compute' && item.lineSpec.endpoint === 'leaf-uplink');
  const computeCable = displayed(result).find((item) => item.lineSpec?.kind === 'cable' && item.lineSpec.domain === 'compute' && item.lineSpec.segment === 'leaf-spine');
  check(/\$O\$\d+/.test(DynamicBOM.quantityFormula(computeModule, model.anchors)), `${name}: compute optic uses device and segment cells`);
  assert.equal(DynamicBOM.quantityFormula(computeCable, model.anchors), `=${model.refs.computeLeafSpineLinks}`, 'One link means one cable, never two optical ends');

  const fwCable = displayed(result).find((item) => item.lineSpec?.kind === 'cable' && item.lineSpec.segment === 'firewall-border');
  assert.equal(fwCable.qty, 4);
  assert.equal(DynamicBOM.quantityFormula(fwCable, model.anchors), `=${model.refs.dualHomeFirewallLinks}`);
  check(!/\*\s*2\s*$/.test(DynamicBOM.quantityFormula(fwCable, model.anchors)), 'Approved four dual-home cables must not be doubled');

  const included = result.bom.items.find((item) => /SN2201_M/.test(item.model));
  assert.equal(included.tag, 'included');
  assertValidFormula(DynamicBOM.quantityFormula(included, model.anchors), model.anchors, result.oob.inRackTor, 'Rack-included hardware quantity');
  assert.equal(result.stats.purchaseSwitchCount, result.stats.totalSwitchCount - result.stats.rackIncludedSwitchQty);

  const changed = DynamicBOM.recalculate(model, { hpsQty: 128 });
  const changedExpected = engine({ hpsServers: 128 });
  assert.equal(model.anchors.hpsQty.value, 64, 'recalculate is pure and preserves the original model');
  assert.equal(changed.anchors.hpsQty.value, 128);
  assert.equal(changed.anchors.hpsLeaf.value, changedExpected.converged.hpsLeaf);
  assert.equal(changed.anchors.hpsLeafPorts.value, changedExpected.converged.hpsLeafPorts);
  assert.equal(changed.anchors.hpsUplinks.value, changedExpected.converged.hpsUplinks);
  assert.equal(changed.anchors.oobManagementDownlinks.value, changedExpected.oob.managementPlan.downlinkPorts);
  assert.equal(changed.anchors.oobManagementLeaf.value, changedExpected.oob.managementPlan.serverLeafQty);
  assert.equal(changed.anchors.oobManagementUplinks.value, changedExpected.oob.managementPlan.uplinkLinks);
  const valueMap = DynamicBOM.evaluateModel(model, { hpsServers: 128 });
  assert.equal(valueMap.hpsLeaf, changed.anchors.hpsLeaf.value);
  assert.equal(valueMap.oobManagementDownlinks, changed.anchors.oobManagementDownlinks.value);
  assert.throws(() => DynamicBOM.recalculate(model, { computeSpine: 99 }), /not an editable/);
  assert.throws(() => DynamicBOM.recalculate(model, { hpsQty: -1 }), /non-negative/);
  console.log(`PASS ${name}: 112/64 baseline, formulas/caches, included TOR, HPS edit propagation and FW cables`);
}

// Explicit block metadata must use its block anchor and never a global average.
const blockModel = DynamicBOM.build(roce());
const blockItem = displayed(roce()).find((item) => /^8 blocks/.test(item.lineSpec?.calculation || ''));
assert.ok(blockItem);
assert.equal(blockItem.qty, 2016);
const blockFormula = DynamicBOM.quantityFormula(blockItem, blockModel.anchors);
assert.equal(blockFormula, `=${blockModel.refs.computeBlocks}*(6*CEILING(72/2,1)+2*CEILING(36/2,1))`);
assertValidFormula(blockFormula, blockModel.anchors, 2016, 'Explicit CI block quantity');
const mismatchedBlock = { ...blockItem, qty: blockItem.qty + 1 };
assert.equal(DynamicBOM.quantityFormula(mismatchedBlock, blockModel.anchors), '=2017');
const leafModule = displayed(roce()).find((item) => item.lineSpec?.endpoint === 'leaf-uplink' && item.lineSpec.domain === 'compute');
const mismatchedModule = { ...leafModule, qty: leafModule.qty + 1 };
assert.equal(DynamicBOM.quantityFormula(mismatchedModule, blockModel.anchors), `=${leafModule.qty + 1}`, 'A supplied mismatch must not reuse a plausible but wrong linked formula');
assert.equal(DynamicBOM.quantityFormula({ model: 'Unknown', qty: 42 }, blockModel.anchors), '=42');
assert.throws(() => DynamicBOM.evaluateExpression('=Other!$O$3', blockModel.anchors), /Cross-sheet/);
assert.throws(() => DynamicBOM.evaluateExpression('=1+UNKNOWN(2)', blockModel.anchors), /Unsupported function/);
assert.throws(() => DynamicBOM.evaluateExpression('=1;globalThis.hacked=true', blockModel.anchors), /Unexpected|Expected/);
console.log('PASS safe expression parser and exact fallback for block/device mismatches');

// <64 automatic Dual grouping and architecture quantities must stay untouched.
for (const racks of [8, 16, 32, 63]) {
  const result = roce({ racks });
  const original = { plane: result.arch.plane, racks: result.arch.racks, su: result.arch.su, racksPerSU: result.arch.racksPerSU, leaves: result.compute.leaves, spines: result.compute.spines };
  const model = DynamicBOM.build(result);
  assert.equal(result.arch.plane, 'dual');
  assert.deepEqual({ plane: result.arch.plane, racks: result.arch.racks, su: result.arch.su, racksPerSU: result.arch.racksPerSU, leaves: result.compute.leaves, spines: result.compute.spines }, original);
  for (const [key, cached] of [['designRacks', original.racks], ['su', original.su], ['computeLeaf', original.leaves], ['computeSpine', original.spines]]) {
    assert.equal(model.anchors[key].value, cached);
    if (model.anchors[key].formula) assertValidFormula(model.anchors[key].formula, model.anchors, cached, `small Dual ${racks}/${key}`);
  }
  assert.equal(model.warnings.some((warning) => warning.code.startsWith('formula-rejected:su')), false);
  checkEveryQuantity(result, model);
}
console.log('PASS small auto Dual 8/16/32/63 keeps exact current racks, SU grouping and hardware');

// Server physical lanes are distinct from Leaf-side 400G links for 4x200G.
for (const engine of [roce, ib]) {
  const result = engine({ hpsPortForm: '200Gx4' });
  const model = DynamicBOM.build(result);
  assert.equal(model.anchors.hpsServerPorts.value, 256);
  assert.equal(model.anchors.hpsLeafPorts.value, 128);
  const serverOptic = displayed(result).find((item) => item.lineSpec?.deviceKey === 'hps-server');
  assert.ok(serverOptic);
  assertValidFormula(DynamicBOM.quantityFormula(serverOptic, model.anchors), model.anchors, serverOptic.qty, '4x200G HPS server optic');
  check(DynamicBOM.quantityFormula(serverOptic, model.anchors).includes(model.refs.hpsServerPorts), 'Use HPS physical lanes, not the smaller Leaf anchor');
}
console.log('PASS 4x200G HPS lane/Leaf-anchor distinction in both engines');

// Overrides and more complex tiers remain source snapshots where necessary.
for (const result of [
  ib({ architectureOverrides: { computeLeaf: 128 } }),
  roce({ architectureOverrides: { hpsLeaf: 4, controlLeaf: 8, oobInRackTor: 240 } }),
  roce({ racks: 224 }),
  ib({ racks: 288 })
]) {
  const model = DynamicBOM.build(result);
  checkModelShape(model);
  checkEveryQuantity(result, model);
}
console.log('PASS manual overrides and three-tier snapshots never use mismatched formulas');

const mixed = roce({ appServerGroups: [{ form: '100Gx4', qty: 10 }, { form: '200Gx2', qty: 20 }] });
const mixedModel = DynamicBOM.build(mixed);
assert.equal(mixedModel.anchors.appQty.kind, 'input');
assert.equal(mixedModel.anchors.appLeaf400Ports.kind, 'constant');
check(mixedModel.warnings.some((warning) => warning.code === 'mixed-app-groups'), 'Mixed groups disclose their non-derived port totals');
const changedMixed = DynamicBOM.recalculate(mixedModel, { appQty: 40 });
assert.equal(changedMixed.anchors.oobManagementDownlinks.value, 40 + 128);
checkEveryQuantity(mixed, mixedModel);

const empty = roce({ hpsServers: 0, appServerGroups: [] });
const emptyModel = DynamicBOM.build(empty);
assert.equal(emptyModel.anchors.hpsLeaf.value, 0);
assert.equal(emptyModel.anchors.controlLeaf.value, 0);
assert.equal(emptyModel.anchors.oobManagementLeaf.value, 0);
assert.equal(DynamicBOM.recalculate(emptyModel, { hpsQty: 64 }).anchors.oobManagementDownlinks.value, 128);
console.log('PASS mixed/zero server inputs retain honest constants and zero-demand behavior');

// Syntax-check every distinct generated formula with the available openpyxl.
const python = spawnSync('python3', ['-c', [
  'import json, sys',
  'from openpyxl.formula import Tokenizer',
  'formulas = json.load(sys.stdin)',
  'for formula in formulas: Tokenizer(formula)',
  'print("openpyxl Tokenizer accepted", len(formulas), "distinct formulas")'
].join('\n')], { input: JSON.stringify([...formulas]), encoding: 'utf8' });
assert.equal(python.status, 0, python.stderr || python.stdout);
console.log(`PASS ${python.stdout.trim()}`);
console.log(`\n${checks} assertions passed; ${formulaValues.cells} derived formulas and ${formulaValues.quantities} item quantities checked (${formulaValues.literalQuantities} disclosed literal fallbacks).`);
