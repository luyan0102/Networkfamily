'use strict';
const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
global.XLSX = require('../js/xlsx.full.min.js');
for (const file of [
  'xlsx-writer.js', 'architecture.js', 'architecture-sync.js', 'engine.js', 'engine-ib.js',
  'materials.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js',
  'bomlist-format.js', 'link-calc-document.js', 'csv-bom-export.js', 'bom-document.js', 'rack-u-layout.js', 'asset-register.js', 'spares.js',
  'pricing-data.js', 'pricing-engine.js', 'topology-catalog.js', 'topology-engine.js'
]) require(`../js/${file}`);

let done = 0;
function test(name, fn) { fn(); done += 1; console.log('PASS', name); }

function componentCounts(state) {
  const all = state.racks.flatMap((rack) => rack.components || []);
  const qty = (pattern) => all.filter((part) => pattern.test(String(part.label || ''))).reduce((sum, part) => sum + (Number(part.qty) || 0), 0);
  return {
    computeSwitch: qty(/Compute Leaf|Two-Tier Spine|Compute Spine/),
    coreSwitch: qty(/^(?:Border Leaf.*|SuperSpine.*|Shared CI \/ HPS Common Core)$/),
    convergedSwitch: qty(/^(?:融合 CI (?:Leaf|Spine)|HPS (?:Leaf|Spine)|Control (?:Leaf|Spine)) \(SN5610\)$/),
    oobExternal: qty(/^(?:OOB (?:Leaf|Spine|Core|Border|for OOB))/),
    hps: qty(/^HPS 服务器/),
    app: qty(/^普通服务器/)
  };
}

test('P0 recommended layout closes inventory for IB, three-tier RoCE and non-default scale', () => {
  const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
  const cases = [
    ['roce112', BOMEngine, { ...base, racks: 112, networkType: 'roce' }],
    ['ib112', BOMEngineIB, { ...base, racks: 112, networkType: 'ib' }],
    ['roce140', BOMEngine, { racks: 140, networkType: 'roce' }],
    ['roce896', BOMEngine, { racks: 896, networkType: 'roce' }],
    ['ib288', BOMEngineIB, { racks: 288, networkType: 'ib' }]
  ];
  for (const [name, engine, input] of cases) {
    const result = engine.calculate(input);
    result.networkType = input.networkType;
    result.revision = 3;
    const state = LayoutModel.defaultState(result, { sitePowerMw: 1000, coolingMw: 1000 });
    assert.equal(state.status.errors.some((error) => error.key === 'inventory-mismatch'), false, `${name}: ${state.status.errors.map((e) => e.text).join('; ')}`);
    assert.equal(state.status.valid, true, `${name}: ${state.status.errors.map((e) => e.text).join('; ')}`);
    const actual = componentCounts(state);
    for (const key of Object.keys(actual)) {
      assert.equal(actual[key], state.inventory[key], `${name} ${key}`);
    }
    assert.equal(state.racks.filter((rack) => rack.type === 'spx').reduce((sum, rack) => sum + rack.member, 0), state.inventory.computeSwitch, `${name} spx members`);
  }
});

test('P0 rated power counts SuperSpine, shared core, Firewall, Q3400 and OOB extras', () => {
  const roce896 = BOMEngine.calculate({ racks: 896, networkType: 'roce' });
  roce896.networkType = 'roce';
  const rec = LayoutRecommendation.buildRecommended(roce896, { dataHallCount: 8, columnsPerHall: 72, racksPerColumn: 20, rackUHeight: 48 });
  const core = rec.racks.find((rack) => (rack.components || []).some((part) => /SuperSpine \/ Core/.test(part.label)) && (rack.components || []).some((part) => /Shared CI \/ HPS Common Core/.test(part.label)));
  assert.ok(core, 'core rack with SuperSpine + shared core exists');
  const expected = core.components.reduce((sum, part) => {
    const label = String(part.label || '');
    if (/^SuperSpine \/ Core/.test(label)) return sum + part.qty * 2.2;
    if (/Shared CI \/ HPS Common Core/.test(label)) return sum + part.qty * 2.75;
    if (/^Firewall/.test(label)) return sum + part.qty * 1;
    if (/^Border Leaf.*SN5610/.test(label)) return sum + part.qty * 2.2;
    if (/^Border Leaf.*SN4700/.test(label)) return sum + part.qty * 1.5;
    return sum;
  }, 0);
  assert.ok(expected > (core.components.find((part) => /SuperSpine/.test(part.label))?.qty || 0) * 2.2, 'power includes shared core and firewall');
  assert.equal(core.power, Math.round(expected * 100) / 100);
  const ib288 = BOMEngineIB.calculate({ racks: 288, networkType: 'ib' });
  ib288.networkType = 'ib';
  const ibRec = LayoutRecommendation.buildRecommended(ib288, { dataHallCount: 4, columnsPerHall: 36, racksPerColumn: 20, rackUHeight: 48 });
  const superRack = ibRec.racks.find((rack) => (rack.components || []).some((part) => /SuperSpine \/ Core（Q3400）/.test(part.label)));
  assert.ok(superRack && superRack.power > 0, 'Q3400 SuperSpine rack carries rated power');
  assert.ok(superRack.components.some((part) => /Q3400/.test(part.label)));
});

test('P0 BOMList overrides rebuild BOM rows, stats, layout and handoff consistently', () => {
  const baseInput = {
    platform: 'gb300', networkType: 'roce', projectName: '32 rack override test', racks: 32,
    hpsServers: 76, hpsPortForm: '400Gx2', appServerGroups: [{ form: '100Gx2', qty: 112 }], switchModel: 'SN5610'
  };
  const overrides = {
    compute: { leaves: 128, spines: 36, superspines: 0 },
    converged: { ciLeaf: 24, ciSpine: 4, hpsLeaf: 4, hpsSpine: 0, cpLeaf: 2, cpSpine: 0, border: { lease: 0, internet: 2, firewall: 0 } },
    oob: { suMgmtLeaf: 64, oobSpine: 9, oobCore: 2, oobForOob: 0 }
  };
  const base = BOMEngine.calculate(baseInput); base.networkType = 'roce'; base.revision = 11;
  const patched = BOMListFormat.applyOverrides(base, overrides);
  assert.equal(patched.valid, true, JSON.stringify(patched.errors));
  assert.equal(patched.revision, 11);
  assert.equal(patched.bomOverrides, overrides);
  const rowQty = (pattern) => patched.bom.items.filter((item) => pattern.test(String(item.model || ''))).reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  assert.equal(rowQty(/TAN Leaf$/), 24);
  assert.equal(rowQty(/HPS Leaf$/), 4);
  assert.equal(rowQty(/OBJ&CP Leaf$/), 2);
  assert.equal(patched.bom.items.find((item) => /TAN Leaf$/.test(item.model)).tag, 'manual');
  assert.equal(patched.bom.items.find((item) => /HPS Leaf$/.test(item.model)).tag, 'manual');
  assert.equal(patched.bom.items.find((item) => /TAN Leaf$/.test(item.model)).manualKey, 'ciLeaf');
  assert.equal(patched.converged.ciLeaf, 24);
  assert.equal(patched.converged.hpsLeaf, 4);
  assert.equal(patched.converged.border.lease, 0);
  assert.equal(patched.converged.border.firewall, 0);
  const baseStats = BOMEngine.calculate(baseInput).stats;
  assert.notEqual(patched.stats.totalSwitchCount, baseStats.totalSwitchCount);
  assert.equal(patched.stats.totalSwitchCount, patched.compute.switchCount + patched.converged.switchCount + patched.oob.switchCount + patched.converged.border.lease + patched.converged.border.internet);

  const layout = LayoutRecommendation.buildRecommended(patched, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  assert.equal(layout.status.valid, true, layout.status.errors.map((e) => e.text).join('; '));
  assert.equal(layout.aislePlan.groups.length, 4);
  const comp = {};
  for (const rack of layout.racks) for (const part of rack.components || []) comp[part.label] = (comp[part.label] || 0) + part.qty;
  assert.equal(comp['融合 CI Leaf (SN5610)'], 24);
  assert.equal(comp['HPS Leaf (SN5610)'], 4);
  assert.equal(comp['融合 CI Spine (SN5610)'], 4);
  assert.equal(comp['OOB Leaf (SN2201)'], 64);
  assert.equal(comp['OOB Spine (SN4700)'], 9);
  assert.equal(comp['OOB Core (SN5610)'], 2);

  const handoff = ArchitectureSync.build(patched, patched.bom.groups, '全部');
  assert.equal(handoff.revision, 11);
  assert.equal(handoff.overrides.ciLeaf, 24);
  assert.equal(handoff.overrides.hpsLeaf, 4);
  assert.equal(handoff.overrides.borderLease, 0);
  assert.equal(handoff.overrides.oobMgmtLeaf, 64);

  const fresh = BOMEngine.calculate({ ...baseInput, projectName: 'edited input' }); fresh.networkType = 'roce'; fresh.revision = 12;
  const patchedAgain = BOMListFormat.applyOverrides(fresh, overrides);
  assert.equal(patchedAgain.bom.items.find((item) => /TAN Leaf$/.test(item.model)).qty, 24);
  assert.equal(patchedAgain.bom.items.find((item) => /HPS Leaf$/.test(item.model)).qty, 4);
  assert.equal(patchedAgain.revision, 12);
  assert.equal(ArchitectureSync.build(patchedAgain, patchedAgain.bom.groups, '全部').overrides.ciLeaf, 24);
});

test('P1 asset register uses dynamic BOM targets and includes Q3400/core switch families', () => {
  const ibResult = BOMEngineIB.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], networkType: 'ib' });
  ibResult.networkType = 'ib';
  const ibLayout = LayoutModel.defaultState(ibResult, { sitePowerMw: 1000, coolingMw: 1000 });
  const ibReg = RackAssetRegister.build(ibLayout, { result: ibResult });
  assert.equal(ibReg.expected.gpu, 112);
  assert.equal(ibReg.expected.computeLeaf, 112);
  assert.equal(ibReg.expected.computeSpine, 72);
  assert.equal(ibReg.expected.oobLeaf, 53);
  assert.equal(ibReg.expected.oobSpine, 16);
  for (const key of Object.keys(ibReg.counts)) assert.equal(ibReg.counts[key], ibReg.expected[key], `IB asset count ${key}`);
  assert.ok(ibReg.assets.some((asset) => asset.model === 'Q3400' && /东西向 Leaf|东西向 Spine/.test(asset.role)));

  const baseInput = { platform: 'gb300', networkType: 'roce', racks: 32, hpsServers: 76, hpsPortForm: '400Gx2', appServerGroups: [{ form: '100Gx2', qty: 112 }], switchModel: 'SN5610' };
  const overrides = {
    compute: { leaves: 128, spines: 36, superspines: 0 },
    converged: { ciLeaf: 24, ciSpine: 4, hpsLeaf: 4, hpsSpine: 0, cpLeaf: 2, cpSpine: 0, border: { lease: 0, internet: 2, firewall: 0 } },
    oob: { suMgmtLeaf: 64, oobSpine: 9, oobCore: 2, oobForOob: 0 }
  };
  const base = BOMEngine.calculate(baseInput); base.networkType = 'roce'; base.revision = 2;
  const patched = BOMListFormat.applyOverrides(base, overrides);
  const layout = LayoutRecommendation.buildRecommended(patched, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  const reg = RackAssetRegister.build(layout, { result: patched });
  assert.equal(reg.expected.gpu, 32);
  assert.equal(reg.expected.computeLeaf, 128);
  assert.equal(reg.expected.computeSpine, 36);
  assert.equal(reg.expected.tanLeaf, 24);
  assert.equal(reg.expected.hpsLeaf, 4);
  assert.equal(reg.expected.oobLeaf, 64);
  assert.equal(reg.expected.oobSpine, 9);
  for (const key of Object.keys(reg.counts)) assert.equal(reg.counts[key], reg.expected[key], `32-rack asset count ${key}`);
});

test('P1 full Inputs B16 formula uses design racks B7 and agrees with cached OOB group', () => {
  const r = BOMEngineIB.calculate({ racks: 145, hpsServers: 0, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 0 }], networkType: 'ib' });
  r.networkType = 'ib'; r.revision = 4;
  assert.notEqual(r.arch.racks, r.input.racks, 'design racks snap away from raw rack input');
  const bytes = BomDocument.build(r, r.bom.groups, 'zh', '全部', { format: 'full' });
  const wb = XLSX.read(Buffer.from(bytes), { type: 'buffer', cellFormula: true });
  const sheet = wb.Sheets.Inputs;
  assert.equal(sheet.B16.f, `ROUNDUP(B7/${r.arch.oobRacksPerSU || 14},0)`);
  assert.equal(sheet.B18.f, '7*B16');
  assert.ok(sheet.B19.f.startsWith('2*B16+'));
  assert.equal(sheet.B16.v, r.oob.oobSU);
  assert.equal(sheet.B18.v, r.oob.suMgmtLeaf);
  assert.equal(sheet.B19.v, r.oob.oobSpine);
});

test('P1 spare OPNs are not merged except for the explicit NS400 family', () => {
  const groups = [{
    id: 'N2', domain: 'network', items: [
      { model: 'MPO-12 单模主干（按CI子链路拆分）', qty: 10, unit: '条', category: 'N2', tag: 'doc', lineSpec: { kind: 'cable', opn: 'PN-A' } },
      { model: 'MPO-12 单模主干（按CI子链路拆分）', qty: 20, unit: '条', category: 'N2', tag: 'doc', lineSpec: { kind: 'cable', opn: 'PN-B' } },
      { model: 'MPO-12 单模主干（按CI子链路拆分）', qty: 5, unit: '条', category: 'N2', tag: 'doc', lineSpec: { kind: 'cable', opn: 'PN-A' } }
    ]
  }];
  const spare = BOMSpares.makeGroup({ valid: true }, groups);
  const rows = spare.items.filter((item) => item.rootKind === 'cable' && item.canonicalKey === 'MPO-12 单模光纤');
  assert.equal(rows.length, 2, 'two distinct real OPNs stay separate, same OPN aggregates');
  assert.deepEqual(rows.map((item) => item.sourceQty).sort((a, b) => a - b), [15, 20]);
  assert.deepEqual(rows.map((item) => item.lineSpec.opn).sort(), ['PN-A', 'PN-B']);
  assert.equal(rows.reduce((sum, item) => sum + item.sourceQty, 0), 35);
});

test('P1 pricing totals exclude incomplete tbd family-split subtotals', () => {
  const data = {
    currency: 'USD',
    entries: [{ model: 'KNOWN', opn: 'OPN1', unitPrice: 100, currency: 'USD', type: 'Transceiver', category: 'quoted', source: 'fixture' }]
  };
  const item = {
    model: 'Mixed spare family', qty: 2, unit: '个', tag: 'spare', lineSpec: { kind: 'transceiver' },
    spareParts: [
      { model: 'KNOWN', qty: 2, unit: '个', lineSpec: { kind: 'transceiver', opn: 'OPN1' } },
      { model: 'UNKNOWN', qty: 2, unit: '个', lineSpec: { kind: 'transceiver', opn: 'OPN2' } }
    ]
  };
  const summary = BOMPricing.summarize([{ items: [item] }], data);
  assert.equal(summary.quotes[0].price.status, 'tbd');
  assert.equal(summary.quotes[0].price.subtotal, 200);
  assert.equal(summary.countStatus.tbd, 1);
  assert.equal(summary.pricedCount, 0);
  assert.deepEqual(summary.byCurrency, []);
});

test('P1 IB three-tier compute trunk cableParts includes spine-core and conserves quantity', () => {
  const r = BOMEngineIB.calculate({ racks: 288, networkType: 'ib' });
  const trunk = r.bom.items.find((item) => item.model === 'MPO-12 APC 单模主干');
  assert.ok(trunk && Array.isArray(trunk.cableParts));
  assert.deepEqual(trunk.cableParts.map((part) => part.segment), ['node-leaf', 'leaf-spine', 'spine-core']);
  assert.equal(trunk.cableParts.find((part) => part.segment === 'spine-core').qty, r.compute.spineSuperLinks);
  assert.equal(trunk.cableParts.reduce((sum, part) => sum + part.qty, 0), trunk.qty);
});

test('P1 oobCore=0 is rejected instead of keeping orphan core-border links or NaN', () => {
  const r = BOMEngine.calculate({ racks: 112, architectureOverrides: { oobCore: 0 } });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((message) => /OOB Core 数量为 0/.test(message)), JSON.stringify(r.errors));
  assert.equal(r.bom.items.length, 0);
  assert.equal(r.oob.links400, 0);
  assert.equal(r.oob.coreBorderLinks, 0);
  assert.equal(Number.isFinite(r.oob.coreTwinPortOptics), true, `coreTwinPortOptics=${r.oob.coreTwinPortOptics}`);
  assert.equal(Number.isFinite(r.oob.optics400), true, `optics400=${r.oob.optics400}`);
  assert.equal(JSON.stringify(r).includes('NaN'), false);
});

test('P1 topology validation handles missing/zero nodes without throwing or blaming the peer', () => {
  const r = BOMEngine.calculate({ racks: 112 });
  const missing = TopologyEngine.fromResult(r);
  missing.nodes = missing.nodes.filter((node) => node.id !== 'compute-leaf');
  assert.doesNotThrow(() => TopologyEngine.validation(missing));
  const missingCheck = TopologyEngine.validation(missing);
  assert.equal(missingCheck.valid, false);
  assert.ok(missingCheck.errors.some((message) => message.includes('compute-leaf')), JSON.stringify(missingCheck.errors));
  const zero = TopologyEngine.fromResult(r);
  zero.nodes.find((node) => node.id === 'compute-leaf').qty = 0;
  const zeroCheck = TopologyEngine.validation(zero);
  assert.equal(zeroCheck.valid, false);
  assert.ok(zeroCheck.errors.some((message) => message.includes('计算 Leaf')), JSON.stringify(zeroCheck.errors));
  assert.equal(zeroCheck.errors.some((message) => message.includes('计算 Spine')), false);
});

test('P1 manual override audit marks current TAN Leaf / shared Spine / OBJ&CP Leaf rows', () => {
  const r = BOMEngine.calculate({ racks: 112, architectureOverrides: { ciLeaf: 70, ciSpine: 20, controlLeaf: 6 } });
  const byKey = (key) => r.bom.items.find((item) => item.manualKey === key);
  assert.ok(byKey('ciLeaf') && /TAN Leaf$/.test(byKey('ciLeaf').model));
  assert.ok(byKey('ciSpine') && /共用 Spine$/.test(byKey('ciSpine').model));
  assert.ok(byKey('controlLeaf') && /OBJ&CP Leaf$/.test(byKey('controlLeaf').model));
  for (const key of ['ciLeaf', 'ciSpine', 'controlLeaf']) assert.equal(byKey(key).tag, 'manual');
});



test('Round2 large layouts preserve every rack and respect per-rack switch capacity', () => {
  const r145 = BOMEngine.calculate({ racks: 145, networkType: 'roce' }); r145.networkType = 'roce'; r145.revision = 5;
  const s145 = LayoutModel.defaultState(r145, { sitePowerMw: 5000, coolingMw: 5000 });
  assert.equal(s145.status.valid, true, s145.status.errors.map((e) => e.text).join('; '));
  const nonCdu145 = s145.racks.filter((rack) => rack.type !== 'cdu').map((rack) => rack.id);
  const visible145 = s145.aislePlan.groups.flatMap((group) => group.rows)
    .flatMap((row) => row.slots.filter((slot) => !slot.placeholder && slot.rack).map((slot) => slot.rack.id));
  assert.deepEqual([...visible145].sort(), [...nonCdu145].sort(), 'RoCE145 aislePlan must show every non-CDU rack exactly once');
  const sharedAll = s145.racks.flatMap((rack) => rack.components || []).filter((part) => /Shared CI \/ HPS Common Core/.test(part.label)).reduce((sum, part) => sum + part.qty, 0);
  const visibleRacks = s145.racks.filter((rack) => visible145.includes(rack.id));
  const sharedVisible = visibleRacks.flatMap((rack) => rack.components || []).filter((part) => /Shared CI \/ HPS Common Core/.test(part.label)).reduce((sum, part) => sum + part.qty, 0);
  assert.equal(sharedAll, 16);
  assert.equal(sharedVisible, 16);

  for (const [name, engine, input] of [
    ['ib112', BOMEngineIB, { racks: 112, networkType: 'ib' }],
    ['roce896', BOMEngine, { racks: 896, networkType: 'roce' }]
  ]) {
    const result = engine.calculate(input); result.networkType = input.networkType; result.revision = 1;
    const state = LayoutModel.defaultState(result, { sitePowerMw: 5000, coolingMw: 5000 });
    assert.equal(state.status.valid, true, `${name}: ${state.status.errors.map((e) => e.text).join('; ')}`);
    const spx = state.racks.filter((rack) => rack.type === 'spx');
    assert.equal(spx.every((rack) => rack.member <= (Number(rack.density) || 8)), true, `${name} compute density`);
    const core = state.racks.filter((rack) => rack.type === 'core');
    assert.equal(core.every((rack) => rack.member <= 8), true, `${name} core/agg capacity <= 8`);
  }
});

test('Round2 extra spare racks are never dropped by service row reordering', () => {
  const r = BOMEngine.calculate({ racks: 112, networkType: 'roce' }); r.networkType = 'roce'; r.revision = 2;
  const base = LayoutModel.defaultState(r, { sitePowerMw: 100, coolingMw: 100 });
  const extra = JSON.parse(JSON.stringify(base));
  for (let i = 1; i <= 2; i += 1) {
    extra.racks.push({
      id: `spare-extra-${i}`, type: 'spare', label: `扩容预留 ${i}`, qty: 1, member: 1, power: 0, ru: 0,
      groupId: 'EXPANSION', components: [], roomId: 'DH-A', rowId: 'Z', position: i
    });
  }
  const composed = HotAisleLayout.compose(extra, r);
  const visible = composed.aislePlan.groups.flatMap((group) => group.rows)
    .flatMap((row) => row.slots.filter((slot) => !slot.placeholder && slot.rack).map((slot) => slot.rack.id));
  assert.ok(visible.includes('spare-extra-1') && visible.includes('spare-extra-2'));
  assert.equal(visible.length, extra.racks.filter((rack) => rack.type !== 'cdu').length);
});

test('Round2 SN5600 keeps model, rated power and asset model consistently', () => {
  const r = BOMEngine.calculate({ racks: 112, switchModel: 'SN5600', networkType: 'roce' }); r.networkType = 'roce'; r.revision = 1;
  const st = LayoutRecommendation.buildRecommended(r, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 48 });
  assert.equal(st.status.valid, true, st.status.errors.map((e) => e.text).join('; '));
  const spx = st.racks.filter((rack) => rack.type === 'spx');
  assert.ok(spx.length > 0);
  assert.equal(spx.every((rack) => rack.power === 17.6), true, '8 x SN5600 @ 2.2 kW');
  assert.equal(spx.every((rack) => /SN5600/.test(rack.equipmentSummary) && !/SN5610/.test(rack.equipmentSummary)), true);
  const reg = RackAssetRegister.build(st, { result: r });
  const computeAssets = reg.assets.filter((asset) => /东西向/.test(asset.role));
  assert.equal(computeAssets.length, r.compute.leaves + r.compute.spines);
  assert.equal(computeAssets.every((asset) => asset.model === 'SN5600'), true);
});

test('Round2 special-material racks are included in asset register and totals close', () => {
  const r = BOMEngine.calculate({ racks: 112, networkType: 'roce' }); r.networkType = 'roce'; r.revision = 1;
  r.specialMaterials = [{ name: 'TestAppliance', model: 'X100', qty: 2, perRack: 1, powerKw: 1, uHeight: 2, role: '特殊设备' }];
  const st = LayoutRecommendation.buildRecommended(r, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 48 });
  assert.equal(st.status.valid, true, st.status.errors.map((e) => e.text).join('; '));
  assert.equal(st.racks.filter((rack) => rack.type === 'custom').length, 2);
  const reg = RackAssetRegister.build(st, { result: r });
  assert.equal(reg.expected.special, 2);
  assert.equal(reg.counts.special, 2);
  assert.equal(reg.assets.filter((asset) => asset.model === 'X100' && asset.role === '特殊设备').length, 2);
  for (const key of Object.keys(reg.counts)) assert.equal(reg.counts[key], reg.expected[key], `special layout asset closure ${key}`);
});

test('Round2 NS400 spare main quantity equals the sum of OPN sub-quantities', () => {
  const r = BOMEngine.calculate({ racks: 140 });
  const group = BOMSpares.makeGroup(r, Materials.organizeLinkRows(r.bom.groups));
  const ns = group.items.find((item) => item.canonicalKey === 'NS400-family');
  assert.ok(ns);
  const partsSum = ns.spareParts.reduce((sum, part) => sum + part.qty, 0);
  assert.equal(ns.qty, partsSum);
  assert.equal(ns.qty, 160);
});

test('Round2 IB server group quantities are rejected instead of silently rounded', () => {
  const r = BOMEngineIB.calculate({ racks: 112, hpsServers: 0, appServerGroups: [{ form: '200Gx2', qty: 1.5 }], networkType: 'ib' });
  assert.equal(r.valid, false, JSON.stringify(r.errors));
  assert.ok(r.errors.some((message) => /整数/.test(message)), JSON.stringify(r.errors));
});

test('Round2 non-divisible OOB fanout allocates exact source totals without inflation', () => {
  const r = BOMEngine.calculate({ racks: 231 });
  assert.equal(r.oob.inRackTor, 462);
  const groups = r.oob.fanoutPlan.groups;
  assert.equal(groups.reduce((sum, group) => sum + group.torQty, 0), r.oob.inRackTor);
  assert.equal(groups.reduce((sum, group) => sum + group.leafQty, 0), r.oob.suMgmtLeaf);
  assert.equal(groups.reduce((sum, group) => sum + group.links, 0), (r.oob.inRackTor + r.oob.suMgmtLeaf) * 2);
  assert.deepEqual([r.oob.fanoutPlan.totals.torQty, r.oob.fanoutPlan.totals.links, r.oob.fanoutPlan.totals.lcPatchCords], [462, 1162, 1162]);
  assert.equal(r.oob.fanoutPlan.totals.splitters, groups.reduce((sum, group) => sum + group.splitters, 0));
});

test('Round2 three-tier TAN Spine and control spine overrides are tagged MANUAL', () => {
  for (const [name, engine, input] of [
    ['roce896', BOMEngine, { racks: 896, convergedTierMode: 'three', networkType: 'roce' }],
    ['ib288', BOMEngineIB, { racks: 288, networkType: 'ib' }]
  ]) {
    const base = engine.calculate(input); base.networkType = input.networkType;
    const r = engine.calculate({ ...input, architectureOverrides: { ciSpine: Number(base.converged.ciSpine), controlSpine: Number(base.converged.cpSpine) } });
    const rows = r.bom.items.filter((item) => item.tag === 'manual');
    assert.ok(rows.some((item) => item.manualKey === 'ciSpine' && /Spine$/.test(item.model)), `${name} ciSpine manual`);
    assert.ok(rows.some((item) => item.manualKey === 'controlSpine' && /Spine$/.test(item.model)), `${name} controlSpine manual`);
  }
});



test('Rack asset workbook follows the GDS six-sheet rack-position reference structure', () => {
  const r = BOMEngine.calculate({ racks: 112, networkType: 'roce' }); r.networkType = 'roce'; r.revision = 1;
  const st = LayoutRecommendation.buildRecommended(r);
  const data = RackAssetRegister.referenceData(st, { projectName: 'GB300 NVL72 集群' });
  assert.equal(data.counts.rooms, 1);
  assert.equal(data.counts.rows, 20);
  assert.equal(data.counts.racks, 208);
  assert.ok(data.counts.rackSpaces > 4000);
  assert.equal(data.rooms[0].roomName, 'DH-01');
  assert.equal(data.idc.label, 'GB300_NVL72_集群');
  assert.equal(data.building.label, 'GB300_NVL72_集群_DC1');
  const gpuSpaces = data.rackSpaces.filter(space => ['CTRAY', 'STRAY', 'PWRS', 'NVMS'].includes(space.deviceType));
  assert.equal(gpuSpaces.filter(space => space.deviceType === 'CTRAY').length, 112 * 18);
  assert.equal(gpuSpaces.filter(space => space.deviceType === 'STRAY').length, 112 * 9);
  assert.equal(gpuSpaces.filter(space => space.deviceType === 'PWRS').length, 112 * 8);
  assert.equal(gpuSpaces.filter(space => space.deviceType === 'NVMS').length, 112 * 2);
  const bytes = RackAssetRegister.workbook(st, { projectName: 'GB300 NVL72 集群' });
  const wb = XLSX.read(Buffer.from(bytes), { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['IDC', 'Building', 'Room', 'Row', 'Rack', 'RackSpace']);
  const idc = XLSX.utils.sheet_to_json(wb.Sheets.IDC, { header: 1 });
  assert.deepEqual(idc[0], ['Name', 'Label', 'Category', 'Room Address']);
  const racks = XLSX.utils.sheet_to_json(wb.Sheets.Rack, { header: 1 });
  assert.deepEqual(racks[0], ['IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Rack Label', 'Rack Name', 'State', 'Use State', 'Category', 'Height', 'Electricity', 'Elasticity Rack', 'Elasticity Capacity']);
  assert.equal(racks.length - 1, 208);
  const spaces = XLSX.utils.sheet_to_json(wb.Sheets.RackSpace, { header: 1 });
  assert.equal(spaces[0].length, 14);
  assert.equal(spaces[0][13], '网络角色');
  assert.equal(spaces[0][0], 'IDC Label');
  assert.equal(spaces[0][6], 'Unit No');
  assert.equal(spaces[0][12], 'DeviceType');
  assert.equal(spaces.length - 1, data.counts.rackSpaces);
});


console.log(`${done} audit regression tests passed`);
