'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.fflate = require('../js/fflate.js');
global.XLSX = require('../js/xlsx.full.min.js');
for (const file of [
  'xlsx-writer.js', 'architecture.js', 'architecture-sync.js', 'engine.js', 'engine-ib.js', 'engine-b300.js',
  'materials.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js',
  'bomlist-format.js', 'link-calc-document.js', 'csv-bom-export.js', 'bom-document.js',
  'rack-u-layout.js', 'asset-register.js', 'spares.js', 'pricing-data.js', 'pricing-engine.js',
  'topology-catalog.js', 'topology-engine.js', 'data-hall.js'
]) require(`../js/${file}`);

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

function viewGroups(r, groupBy = 'type') {
  const scoped = r.bom.groups.filter((group) => !/^N8(?:$|[-\s·])/.test(String(group.id)));
  const sparePlan = BOMSpares.makeGroup(r, scoped);
  const groups = Materials.organizeLinkRows(sparePlan ? scoped.concat([sparePlan]) : scoped);
  const grouped = groupBy === 'type' ? Materials.groupByMaterial(groups) : groups;
  const ordinary = grouped.filter((group) => !group.isSpareGroup);
  const spares = grouped.filter((group) => group.isSpareGroup);
  return spares.length ? ordinary.concat(BOMSpares.groupSections(spares)) : ordinary;
}

function buildRealHallFreeState(r, site) {
  const state = LayoutRecommendation.buildRecommended(r, site);
  const placement = { active: true, capacity: 12, groups: {} };
  for (const group of state.aislePlan.groups) {
    const columns = Math.max(1, ...group.rows.map((row) => row.slots.length));
    placement.groups[group.id] = {
      columns,
      rows: {
        A: group.rows[0].slots.map((slot) => slot.rack ? slot.rack.id : null),
        B: group.rows[1].slots.map((slot) => slot.rack ? slot.rack.id : null)
      }
    };
  }
  const base = DataHall.fromSettings(state.settings);
  const hall = Object.assign({}, base, {
    metadata: { version: 1, surveyBy: 'tester', surveyDate: '2026-12-21' },
    evidence: { source: 'site', confirmedBy: 'tester', note: 'test' },
    rows: state.rowLedger.map((entry) => ({
      id: String(entry.id), label: `Row ${entry.id}`,
      maxRacks: Math.max(Number(entry.maxRacks) || 1, placement.capacity),
      zone: 'A', status: 'available'
    })),
    space: Object.assign({}, base.space, { widthMm: 30000, depthMm: 60000, maxRacksPerRow: 12 })
  });
  const checked = DataHall.normalize(hall);
  assert.equal(checked.valid, true, checked.errors.join('; '));
  const next = JSON.parse(JSON.stringify(state));
  next.freePlacement = placement;
  next.settings = Object.assign({}, next.settings, DataHall.toRackSettings(checked.hall));
  next.roomLedgerRows = checked.hall.rows;
  next.rowLedger = checked.hall.rows.map((row) => ({ id: String(row.id), maxRacks: row.maxRacks }));
  return { state: next, result: r };
}

test('B300 topology result is rejected instead of falling back to GB300 engine', () => {
  const b300 = BOMEngineB300.calculate({ servers: 128 });
  const graph = TopologyEngine.fromResult(b300);
  const built = TopologyEngine.buildResult(graph);
  assert.equal(built.valid, false);
  assert.match(built.error, /B300/);
  assert.equal(built.result, undefined);
});

test('spare N9 export has one unique row per spare item in type and domain grouping', () => {
  const r = BOMEngine.calculate({ racks: 112 });
  for (const mode of ['type', 'domain']) {
    const groups = viewGroups(r, mode);
    const spareItems = groups
      .flatMap((group) => group.items || [])
      .filter((item) => item.category === 'N9' || item.tag === 'spare');
    assert.equal(spareItems.length, 24, `${mode}: N9 row count`);
    assert.equal(new Set(spareItems.map((item) => item.itemUid)).size, 24, `${mode}: unique N9 itemUid`);
    let sheets = null;
    const original = XLSXWriter.makeWorkbook;
    XLSXWriter.makeWorkbook = (value) => { sheets = value; return new Uint8Array([1]); };
    try {
      BomDocument.build(r, groups, 'zh', '全部 BOM', {});
    } finally {
      XLSXWriter.makeWorkbook = original;
    }
    assert.ok(sheets && sheets[0] && Array.isArray(sheets[0].rows));
    const spareLines = sheets[0].rows
      .map((row) => row.map((cell) => cell && cell.value).filter((value) => value !== undefined && value !== null).join(' | '))
      .filter((text) => text.includes('备件按原采购量'));
    assert.equal(spareLines.length, 24, `${mode}: exported N9 data rows`);
  }
});

test('real-hall free placement enforces row ledger, room bounds and row identity', () => {
  const r = BOMEngine.calculate({ racks: 14 });
  const built = buildRealHallFreeState(r, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  const composed = HotAisleLayout.compose(built.state, r);
  LayoutModel.refreshRoomBounds(composed);
  const firstRow = composed.aislePlan.groups.find((group) => group.hasAisle).rows[0];
  assert.equal(composed.racks.find((rack) => firstRow.slots.some((slot) => slot.rack && slot.rack.id === rack.id)).rowId, firstRow.ledgerRowId);
  const valid = LayoutModel.validate(composed);
  assert.equal(valid.valid, true, valid.errors.map((error) => error.text).join('; '));

  const tooSmall = JSON.parse(JSON.stringify(built.state));
  tooSmall.settings.dataHall.rows[0].maxRacks = 1;
  tooSmall.rowLedger[0].maxRacks = 1;
  const overCapacity = LayoutModel.validate(HotAisleLayout.compose(tooSmall, r));
  assert.equal(overCapacity.valid, false);
  assert.ok(overCapacity.errors.some((error) => error.key === 'row-capacity'));

  const narrow = JSON.parse(JSON.stringify(built.state));
  narrow.settings.dataHall.space.widthMm = 3000;
  const outOfBounds = LayoutModel.validate(HotAisleLayout.compose(narrow, r));
  assert.equal(outOfBounds.valid, false);
  assert.ok(outOfBounds.errors.some((error) => error.key === 'room-bounds'));

  const unknown = JSON.parse(JSON.stringify(built.state));
  unknown.rowLedger[0].id = 'UNKNOWN-ROW';
  const undeclared = LayoutModel.validate(HotAisleLayout.compose(unknown, r));
  assert.equal(undeclared.valid, false);
  assert.ok(undeclared.errors.some((error) => error.key === 'row-undeclared'));
});

test('empty undeclared layout row does not block free placement, occupied undeclared row still fails', () => {
  const hallData = {
    schema: 'aolani.data-hall/v1',
    metadata: { version: 1, surveyBy: 'tester', surveyDate: '2026-12-21' },
    identity: { name: 'Hall', site: 'Site', hallId: 'H' },
    space: { widthMm: 30000, depthMm: 40000, aisleMm: 1500, maxRacksPerRow: 16 },
    rack: { ru: 48, widthMm: 600, depthMm: 1200 },
    rows: [{ id: '1', label: 'Row 1', maxRacks: 16, zone: 'A', status: 'available' }],
    utilities: { itPowerMw: 100, coolingMw: 25 },
    evidence: { source: 'site', confirmedBy: 'tester' }
  };
  const checked = DataHall.normalize(hallData);
  assert.equal(checked.valid, true);
  const rack = { id: 'gpu-x', type: 'gpu', label: 'GB300 NVL72', power: 135, ru: 48, member: 72, components: [{ label: 'GPU（GB300 NVL72）', qty: 72, unit: 'GPU' }], roomId: 'H', rowId: '1', position: 1 };
  const state = {
    backbone: { racks: 1, gpus: 72, layoutKind: 'gb300', networkType: 'roce', plane: 'quad' },
    settings: Object.assign({}, DataHall.toRackSettings(checked.hall), {
      dataHall: checked.hall, evidenceOk: true, sitePowerMw: 100, coolingMw: 25, rowMarginMm: 1600
    }),
    room: checked.hall,
    racks: [rack],
    freePlacement: { active: true },
    aislePlan: {
      groups: [{
        id: 'HAC-01', hasAisle: true, siteHallCode: 'H',
        rows: [
          { code: 'A', ledgerRowId: '1', slots: [{ code: 'A01', rack }] },
          { code: 'B', ledgerRowId: '9', slots: [{ code: 'B01', placeholder: true, available: true }] }
        ]
      }]
    }
  };
  const valid = LayoutModel.validate(state);
  assert.equal(valid.valid, true, valid.errors.map((error) => error.text).join('; '));
  const moved = JSON.parse(JSON.stringify(state));
  moved.aislePlan.groups[0].rows[0].slots[0] = { code: 'A01', placeholder: true, available: true };
  moved.aislePlan.groups[0].rows[1].slots[0] = { code: 'B01', rack: Object.assign({}, rack, { rowId: '9', position: 1 }) };
  moved.racks[0].rowId = '9';
  const invalid = LayoutModel.validate(moved);
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((error) => error.key === 'row-undeclared'), JSON.stringify(invalid.errors));

  const legacyPlanning = JSON.parse(JSON.stringify(moved));
  legacyPlanning.settings.dataHall.evidence.source = 'planning-data';
  legacyPlanning.settings.dataHall.rows = legacyPlanning.settings.dataHall.rows.filter((row) => row.id !== '9');
  LayoutModel.normalize(legacyPlanning);
  assert.ok(legacyPlanning.settings.dataHall.rows.some((row) => row.id === '9'));
  const repaired = LayoutModel.validate(legacyPlanning);
  assert.equal(repaired.valid, true, repaired.errors.map((error) => error.text).join('; '));
});

test('placement SVG attributes are valid XML attributes', () => {
  for (const file of ['js/hot-aisle-renderer.js', 'js/layout-renderer.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(source.includes('data-placement-svg="true"'), `${file}: explicit boolean attribute`);
    assert.equal(/data-placement-svg(?![=\w-])/.test(source), false, `${file}: no valueless attribute`);
  }
});

test('engines reject fractional/invalid counts and port forms; IB honors converged tier; B300 cage overflow fails', () => {
  for (const [engine, input] of [
    [BOMEngine, { racks: 112, hpsServers: 2.6 }],
    [BOMEngine, { racks: 112, hpsServers: -1 }],
    [BOMEngine, { racks: 112, appServerGroups: [{ form: '200Gx2', qty: 1.5 }] }],
    [BOMEngine, { racks: 112, hpsPortForm: 'BAD' }],
    [BOMEngine, { racks: 112, appPortForm: 'BAD' }],
    [BOMEngineIB, { racks: 112, appServerGroups: [{ form: '200Gx2', qty: 1.5 }] }],
    [BOMEngineB300, { servers: 128, hpsServers: 1.5 }]
  ]) {
    const result = engine.calculate(input);
    assert.equal(result.valid, false, JSON.stringify(input));
    assert.ok(result.errors.length > 0);
  }
  const ibThree = BOMEngineIB.calculate({ racks: 112, convergedTierMode: 'three' });
  assert.equal(ibThree.valid, true, JSON.stringify(ibThree.errors));
  assert.equal(ibThree.arch.convergedTier, 'three');
  const ibBadMode = BOMEngineIB.calculate({ racks: 112, convergedTierMode: 'four' });
  assert.equal(ibBadMode.valid, false);
  for (const racks of [145, 160, 288]) {
    const started = Date.now();
    const explicitTwo = BOMEngineIB.calculate({ racks, convergedTierMode: 'two' });
    assert.ok(Date.now() - started < 2000, `IB explicit two-tier hangs for ${racks} racks`);
    assert.equal(explicitTwo.valid, true, JSON.stringify(explicitTwo.errors));
    assert.equal(explicitTwo.arch.convergedTier, 'three');
    assert.ok(explicitTwo.warnings.some((message) => /Two-Tier|两层/.test(message)));
  }
  const ib144Two = BOMEngineIB.calculate({ racks: 144, convergedTierMode: 'two' });
  assert.equal(ib144Two.valid, true, JSON.stringify(ib144Two.errors));
  assert.equal(ib144Two.arch.convergedTier, 'two');
  const overflow = BOMEngineB300.calculate({ servers: 8192, planeMode: 'quad', tierMode: 'three' });
  assert.equal(overflow.valid, false);
  assert.ok(overflow.errors.some((message) => /cages|笼位/.test(message)));
});

test('architecture overrides enforce compute switch cages and required devices', () => {
  const cases = [
    [{ computeLeaf: 1 }, /计算 Leaf.*光学笼位/],
    [{ computeSpine: 2 }, /计算 Spine.*光学笼位/],
    [{ ciSpine: 0 }, /CI Spine/],
    [{ oobSpine: 0 }, /OOB Spine/]
  ];
  for (const [architectureOverrides, pattern] of cases) {
    const result = BOMEngine.calculate({ racks: 112, tierMode: 'two', architectureOverrides });
    assert.equal(result.valid, false, JSON.stringify(architectureOverrides));
    assert.ok(result.errors.some((message) => pattern.test(message)), result.errors.join('; '));
  }
});

test('asset register uses actual HPS and ordinary-server port-form models', () => {
  const r = BOMEngine.calculate({
    racks: 14, hpsServers: 8, hpsPortForm: '400Gx4',
    appServerGroups: [{ form: '100Gx8', qty: 8 }]
  });
  const state = LayoutRecommendation.buildRecommended(r, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  const reg = RackAssetRegister.build(state, { result: r });
  const hpsModels = [...new Set(reg.assets.filter((asset) => asset.role === 'HPS 服务器').map((asset) => asset.model))];
  const appModels = [...new Set(reg.assets.filter((asset) => asset.role === '普通服务器').map((asset) => asset.model))];
  assert.deepEqual(hpsModels, ['4×400G']);
  assert.deepEqual(appModels, ['100G×8']);
});

test('recommendation draft edits persist without placement/freePlacement', () => {
  const store = new Map();
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
    clear: () => { store.clear(); },
    get length() { return store.size; },
    key: (index) => [...store.keys()][index] || null
  };
  const r = BOMEngine.calculate({ racks: 14 });
  const state = LayoutRecommendation.buildRecommended(r, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  state.detailOverrides = { 'gpu-001': { label: '推荐编辑机柜' } };
  state.racks.find((rack) => rack.id === 'gpu-001').label = '推荐编辑机柜';
  assert.equal(LayoutRecommendation.saveDraft(r, state), true);
  const loaded = LayoutRecommendation.loadDraft(r);
  assert.ok(loaded);
  assert.equal(loaded.detailOverrides['gpu-001'].label, '推荐编辑机柜');
  assert.equal(loaded.labels['gpu-001'], '推荐编辑机柜');
});

test('column capacity shrink trims slots and updates row/group/export capacity', () => {
  const r = BOMEngine.calculate({ racks: 112 });
  const state = LayoutRecommendation.buildRecommended(r, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 30, rackUHeight: 48 });
  state.freePlacement = Object.assign({}, state.freePlacement, { active: true });
  const before = state.aislePlan.groups.find((group) => group.hasAisle);
  assert.equal(before.rows[0].slots.length, 30);
  state.columnRackCounts = {};
  for (const group of state.aislePlan.groups) {
    for (let index = 0; index < (group.rows || []).length; index += 1) {
      state.columnRackCounts[`${group.id}|${index}`] = 15;
    }
  }
  LayoutRecommendation.applyColumnRackCounts(state);
  const after = state.aislePlan.groups.find((group) => group.hasAisle);
  assert.deepEqual(after.rows.map((row) => row.slots.length), [15, 15]);
  assert.equal(after.siteRacksPerColumn, 15);
  assert.equal(after.rows[0].columnRackCount, 15);
  assert.equal(state.aislePlan.rowLength, 15);
  assert.equal(state.aislePlan.rowCapacity, 15);
  const wb = XLSX.read(LayoutRecommendation.exportWorkbook(state, r), { type: 'array' });
  const text = wb.SheetNames
    .flatMap((name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' }).flat())
    .join(' ');
  assert.ok(text.includes('rowLength 15') && text.includes('capacity 15'));
});

test('Data Hall dates are validated as real calendar dates', () => {
  const base = DataHall.fromSettings({
    roomName: 'A', roomId: 'H', widthMm: 18000, depthMm: 14000, aisleMm: 1500,
    maxRacksPerRow: 16, ruin: 48, widthMmPerRack: 600, depthMmPerRack: 1200,
    sitePowerMw: 20, coolingMw: 20
  });
  base.metadata = { version: 1, surveyBy: 'tester', surveyDate: '2026-12-21' };
  base.rows = [{ id: 'A', label: 'A排', maxRacks: 16, zone: 'A', status: 'available' }];
  base.evidence = { source: 'site', confirmedBy: 'tester', note: 'ok' };
  assert.equal(DataHall.normalize(base).valid, true);
  for (const bad of ['2026-99-99', '2026-02-30', '2026-13-01', '2026-02-29']) {
    const hall = JSON.parse(JSON.stringify(base));
    hall.metadata.surveyDate = bad;
    assert.equal(DataHall.normalize(hall).valid, false, bad);
    assert.equal(DataHall.toRackSettings(hall).evidenceOk, false, bad);
  }
  const leap = JSON.parse(JSON.stringify(base));
  leap.metadata.surveyDate = '2024-02-29';
  assert.equal(DataHall.normalize(leap).valid, true);
});

test('power cord is classified as power material and cable spare, not switch/equipment', () => {
  const withType = { category: 'N4', model: 'NVIDIA Spectrum SN5610 电源线', description: '4 根/台', qty: 4, unit: '条', tag: 'derived', typeKey: 'power', lineSpec: { kind: 'switch' } };
  const withoutType = { category: 'N4', model: 'NVIDIA Spectrum SN5610 电源线', description: '4 根/台', qty: 4, unit: '条', tag: 'derived' };
  assert.equal(Materials.classify(withType).id, 'M7');
  assert.equal(Materials.classify(withoutType).id, 'M7');
  assert.equal(BOMSpares.classify(withType), 'cable');
  assert.equal(BOMSpares.classify(withoutType), 'cable');
});

console.log(`\n${passed} review-v2 checks passed`);
