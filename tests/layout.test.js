'use strict';
const assert = require('node:assert/strict');
for (const file of ['fflate.js', 'xlsx-writer.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-renderer.js', 'project-store.js', 'data-hall.js', 'data-hall-excel.js', 'bom-versions.js']) require(`../js/${file}`);
const tests = [];
const test = (name, fn) => { fn(); tests.push(name); console.log('PASS', name); };
const input = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
const result = BOMEngine.calculate({ ...input });
result.networkType = 'roce'; result.revision = 1;
const ib = BOMEngineIB.calculate({ ...input }); ib.networkType = 'ib'; ib.revision = 2;

function validHall(overrides = {}) {
  const hall = DataHall.template();
  hall.metadata = { version: 1, surveyBy: '现场工程组', surveyDate: '2026-11-20' };
  hall.evidence = { source: 'site-survey', confirmedBy: '项目经理', note: '现场实测' };
  hall.rows = [{ id: 'A', label: 'A排', maxRacks: 16, zone: 'Compute' }];
  return Object.assign(hall, overrides);
}
function counts(layout) {
  const all = layout.racks.flatMap((r) => r.components || []);
  const qty = (pattern) => all.filter((c) => pattern.test(String(c.label || ''))).reduce((n, c) => n + (Number(c.qty) || 0), 0);
  return {
    gpu: layout.racks.filter((r) => r.type === 'gpu').length,
    computeSwitch: qty(/Compute Leaf|Two-Tier Spine|Compute Spine/),
    coreSwitch: qty(/^(?:Border Leaf.*|SuperSpine.*|Shared CI \/ HPS Common Core)$/),
    convergedSwitch: qty(/^(?:融合 CI (?:Leaf|Spine)|HPS (?:Leaf|Spine)|Control (?:Leaf|Spine)) \(SN5610\)$/),
    oobExternal: qty(/^OOB (?:Leaf|Spine|Core|Border|for OOB)/),
    hps: qty(/^HPS 服务器/),
    app: qty(/^普通服务器/),
    cdu: layout.racks.filter((r) => r.type === 'cdu').length
  };
}

test('RA HAC preservation and GPU accounting for RoCE and IB', () => {
  for (const r of [result, ib]) {
    const layout = LayoutModel.defaultState(r);
    assert.equal(layout.valid, true, layout.errors.map((e) => e.text).join('; '));
    assert.equal(layout.racks.filter((x) => x.type === 'gpu').length, 112);
    assert.equal(layout.backbone.gpus, 8064);
    assert.equal(layout.racks.filter((x) => x.type === 'cdu').length, 4 * r.arch.hacs);
    assert.equal(LayoutModel.geometry(layout).length, layout.racks.filter((rack) => rack.type !== 'cdu').length);
  }
});

test('Device set closes against source BOM (112 RoCE)', () => {
  const layout = LayoutModel.defaultState(result);
  const inventory = LayoutModel.sourceInventory(result);
  const roles = ['gpu', 'computeSwitch', 'coreSwitch', 'convergedSwitch', 'oobExternal', 'hps', 'app', 'cdu'];
  assert.deepEqual(counts(layout), Object.fromEntries(roles.map((role) => [role, inventory[role]])));
  const cv = result.converged;
  assert.equal(inventory.convergedSwitch, cv.ciLeaf + cv.ciSpine + cv.hpsLeaf + cv.hpsSpine + cv.cpLeaf + cv.cpSpine);
  assert.equal(inventory.convergedSwitch - cv.ciSpine, cv.ciLeaf + cv.hpsLeaf + cv.cpLeaf);
  assert.equal(inventory.oobExternal, result.oob.suMgmtLeaf + result.oob.oobSpine + result.oob.oobCore + result.oob.oobForOob);
  assert.equal(inventory.coreSwitch, 4); // border only; no shared core in two-tier
});

test('896 RoCE shares one common core and adds every converged spine', () => {
  const r = BOMEngine.calculate({ ...input, racks: 896 }); r.networkType = 'roce'; r.revision = 7;
  const inventory = LayoutModel.sourceInventory(r);
  assert.equal(inventory.coreSwitch, 1024 + Math.max(r.converged.ciCore || 0, r.converged.hpsCore || 0) + 4);
  assert.equal(inventory.convergedSwitch, r.converged.ciLeaf + r.converged.ciSpine + r.converged.hpsLeaf + r.converged.hpsSpine + r.converged.cpLeaf + r.converged.cpSpine);
  const layout = LayoutModel.defaultState(r, { sitePowerMw: 1000, coolingMw: 1000 });
  assert.equal(layout.status.errors.some((e) => e.key === 'inventory-mismatch'), false, layout.status.errors.map(e=>e.text).join('; '));
  const actual = counts(layout);
  Object.keys(inventory).forEach((role) => {
    if (role === 'oobInRack' || role === 'border') return;
    assert.equal(actual[role], inventory[role], `${role} closure`);
  });
  assert.equal(actual.coreSwitch, inventory.coreSwitch);
  assert.equal(actual.convergedSwitch, inventory.convergedSwitch);
});

test('112 RoCE lays out every HAC block locally and moves two-tier spines to Core Pod', () => {
  const layout = LayoutModel.defaultState(result);
  assert.equal(layout.valid, true, layout.errors.map((e) => e.text).join('; '));
  assert.equal(layout.racks.length, 240);
  assert.equal(layout.rows.length, 20);
  for (const [hac, counts] of Object.entries(layout.supportPerHac)) {
    assert.ok(counts.gpu > 0 && counts.spx > 0 && counts.eth > 0 && counts.oob > 0 && counts.cdu > 0, hac);
    assert.equal(counts.localSupport, counts.spx + counts.eth + counts.oob + counts.cdu, hac);
  }
  const corePodSpines = layout.racks.filter((rack) => rack.type === 'spx' && rack.groupId === 'CORE-POD');
  assert.equal(corePodSpines.length, 16);
  const hacRows = new Set(layout.racks.filter((rack) => rack.type === 'gpu').map((rack) => String(rack.rowId)));
  assert.equal(corePodSpines.some((rack) => hacRows.has(String(rack.rowId))), false);
});

test('Duplicate slots are rejected, not silently renumbered; rack IDs are global', () => {
  const base = LayoutModel.defaultState(result);
  const dupSlot = JSON.parse(JSON.stringify(base));
  const firstRow = dupSlot.aislePlan.groups[0].rows[0];
  const rowRacks = firstRow.slots.filter((slot) => slot.rack).slice(0, 2).map((slot) => slot.rack);
  rowRacks[1].position = rowRacks[0].position;
  const slotErrors = LayoutModel.validate(dupSlot).errors.map((e) => e.key);
  assert.ok(slotErrors.includes('slot-collision'));
  assert.equal(rowRacks[1].position, rowRacks[0].position);
  const dupId = JSON.parse(JSON.stringify(base));
  const second = dupId.racks.find((r) => r.rowId !== dupId.racks[0].rowId);
  second.id = dupId.racks[0].id;
  assert.ok(LayoutModel.validate(dupId).errors.some((e) => e.key === 'rack-unique'));
});

test('Declared Row ledger constrains generated rows', () => {
  const short = LayoutModel.defaultState(result, { rows: [{ id: 'A', maxRacks: 16 }] });
  assert.ok(short.rowOverflow > 0);
  assert.ok(short.errors.some((e) => e.key === 'row-ledger-short'));
  const rows = Array.from({ length: short.rows.length + short.rowOverflow }, (_, i) => ({ id: `R${i + 1}`, maxRacks: 16 }));
  const fitted = LayoutModel.defaultState(result, { rows });
  assert.equal(fitted.rowOverflow, 0);
  assert.equal(fitted.valid, true, fitted.errors.map((e) => e.text).join('; '));
  assert.ok(fitted.rails === undefined);
  assert.ok(fitted.rows.every((row) => row.racks.length <= 16));
});

test('Power must be finite and non-negative; cooling gates validity', () => {
  const base = LayoutModel.defaultState(result);
  const negative = JSON.parse(JSON.stringify(base));
  negative.racks[0].power = -1000000;
  assert.ok(LayoutModel.validate(negative).errors.some((e) => e.key === 'rack-power-negative'));
  const nan = JSON.parse(JSON.stringify(base));
  nan.racks[1].power = 'oops';
  assert.ok(LayoutModel.validate(nan).errors.some((e) => e.key === 'rack-power-invalid'));
  assert.ok(LayoutModel.panelStats(nan).powerMw >= 0, 'NaN must not poison the total');
  const cold = JSON.parse(JSON.stringify(base));
  cold.settings.coolingMw = 0.001;
  assert.ok(LayoutModel.validate(cold).errors.some((e) => e.key === 'cooling-short'));
  const missing = JSON.parse(JSON.stringify(base));
  delete missing.settings.coolingMw;
  assert.ok(LayoutModel.validate(missing).errors.some((e) => e.key === 'cooling-missing'));
});

test('Moving a rack updates location only, not the shared architecture', () => {
  const before = JSON.stringify(result);
  const source = LayoutModel.defaultState(result);
  const moved = LayoutModel.moveRack(source, source.racks[0].id, 'DH-A', 3, 1);
  assert.equal(String(moved.racks.find((r) => r.id === source.racks[0].id).rowId), '3');
  assert.equal(moved.racks.find((r) => r.id === source.racks[0].id).position, 1);
  assert.equal(moved.backbone.racks, 112);
  assert.equal(JSON.stringify(result), before, 'Engine result must not be mutated by moves');
});

test('Row capacity, collision and duplicated coordinates are rejected', () => {
  const source = LayoutModel.defaultState(result);
  const state = JSON.parse(JSON.stringify(source));
  state.settings.maxRacksPerRow = 10;
  state.rowLedger = state.rowLedger.map((row) => Object.assign({}, row, { maxRacks: 10 }));
  assert.equal(LayoutModel.validate(state).valid, false);
  const duplicate = JSON.parse(JSON.stringify(source));
  duplicate.racks[0].id = duplicate.racks[1].id;
  assert.equal(LayoutModel.validate(duplicate).valid, false);
});

test('Power limit and RU overflow are rejected with useful codes', () => {
  const source = JSON.parse(JSON.stringify(LayoutModel.defaultState(result)));
  source.settings.sitePowerMw = 1;
  const errors = LayoutModel.validate(source).errors;
  assert.ok(errors.some((e) => e.key === 'site-power'));
  const over = LayoutModel.updateLayout(source, { id: source.racks[0].id, ru: source.settings.ruin + 1 });
  assert.ok(over.errors.some((e) => e.key === 'ru-over'));
});

test('Declared hall depth is preserved and any expansion is explicit', () => {
  // The input depth is a contract: it must not be silently overwritten.
  const source = LayoutModel.defaultState(result, { depthMm: 500 });
  assert.equal(source.settings.depthMm, 500);
  assert.ok(source.expandedDepthMm > 500, 'expansion must be recorded explicitly');
  assert.ok(LayoutModel.validate(source).warnings.some((w) => w.key === 'room-depth-expanded'));
  // If the drawn room itself is shrunk below the plan, geometry must fail.
  source.room.depthMm = 500;
  assert.ok(LayoutModel.validate(source).errors.some((e) => e.key === 'room-bounds'));
});

test('Project store persists a project and blocks invalid layouts', () => {
  const memory = new Map();
  global.localStorage = { getItem: (k) => memory.get(k) || null, setItem: (k, v) => memory.set(k, v) };
  const layout = LayoutModel.defaultState(result);
  const version = BomVersions.create(result, 'test-source');
  const created = ProjectStore.create({ result, layout, name: 'Test layout', rootMetadata: { sourceBomId: version.id, hall: validHall() } });
  assert.equal(created.source.revision, 1);
  assert.equal(ProjectStore.load(created.id).layout.racks.length, layout.racks.length);
  assert.equal(ProjectStore.list().records.length, 1);
  layout.settings.sitePowerMw = 0;
  assert.throws(() => ProjectStore.create({ result, layout, name: 'invalid', rootMetadata: { hall: validHall() } }), /校验/);
  assert.equal(ProjectStore.list().records.length, 1);
});

test('Project store rejects network-type and source-fingerprint mismatches', () => {
  const memory = new Map();
  global.localStorage = { getItem: (k) => memory.get(k) || null, setItem: (k, v) => memory.set(k, v) };
  const ibLayout = LayoutModel.defaultState(ib);
  assert.throws(() => ProjectStore.create({ result, layout: ibLayout, name: 'mixed', rootMetadata: { hall: validHall() } }), /不能混用/);
  const stale = JSON.parse(JSON.stringify(LayoutModel.defaultState(result)));
  stale.inputKey = 'stale-fingerprint';
  assert.throws(() => ProjectStore.create({ result, layout: stale, name: 'stale', rootMetadata: { hall: validHall() } }), /指纹/);
  assert.throws(() => ProjectStore.create({ result, layout: LayoutModel.defaultState(result), name: 'template-hall', rootMetadata: { hall: DataHall.template() } }), /Data Hall/);
});

test('Template Data Hall no longer passes evidence gate; completed hall does', () => {
  const templateCheck = DataHall.normalize(DataHall.template());
  assert.equal(templateCheck.valid, false);
  assert.ok(templateCheck.errors.some((e) => /模板来源/.test(e)));
  const hall = validHall();
  const normalized = DataHall.normalize(hall);
  assert.equal(normalized.valid, true, normalized.errors.join('；'));
  assert.equal(normalized.hall.space.widthMm, 18000);
  assert.equal(normalized.hall.utilities.itPowerMw, 25);
  hall.rows.push({ id: hall.rows[0].id, maxRacks: 16 });
  assert.equal(DataHall.normalize(hall).valid, false);
  assert.equal(DataHall.toRackSettings(normalized.hall).widthMm, 18000);
  assert.equal(DataHall.toRackSettings(normalized.hall).coolingMw, 25);
  assert.equal(DataHall.toRackSettings(normalized.hall).rows.length, 1);
});

test('Data Hall Excel roundtrip preserves maxRacksPerRow and evidence', () => {
  const hall = validHall();
  const sheets = DataHallExcel.build(hall);
  const parsed = DataHallExcel.importRows(sheets);
  assert.equal(parsed.hall.space.maxRacksPerRow, 16);
  assert.equal(parsed.hall.rows.length, 1);
  assert.equal(parsed.hall.metadata.surveyBy, '现场工程组');
  assert.equal(parsed.hall.evidence.confirmedBy, '项目经理');
  assert.equal(parsed.valid, true, parsed.errors.join('；'));
});

test('Imported cabinets reconcile to source and separate demand from PDU capacity', () => {
  const base = LayoutModel.defaultState(result);
  const hall = validHall({
    cabinetTemplates: [{ id: 'GPU-CAB', label: 'GB300 柜', components: [{ kind: 'gpu', model: 'GB300 NVL72', qty: 1, ru: 42, powerKw: 136 }] }],
    rackAssignments: [{ rackId: 'C-01', rowId: 'A', position: 1, cabinetTemplateId: 'GPU-CAB', pduPowerKw: 150 }]
  });
  const applied = LayoutModel.applyCabinetTemplates(base, hall);
  assert.ok(applied.importErrors.some((text) => /GB300 数量/.test(text)));
  assert.equal(applied.racks[0].type, 'gpu');
  assert.equal(applied.racks[0].power, 136);
  assert.equal(applied.racks[0].pduCapacityKw, 150);
  const small = LayoutModel.applyCabinetTemplates(base, validHall({
    cabinetTemplates: [{ id: 'GPU-CAB', label: 'GB300 柜', components: [{ kind: 'gpu', model: 'GB300 NVL72', qty: 1, ru: 42, powerKw: 200 }] }],
    rackAssignments: [{ rackId: 'C-01', rowId: 'A', position: 1, cabinetTemplateId: 'GPU-CAB', pduPowerKw: 150 }]
  }));
  assert.ok(small.warnings.some((e) => e.key === 'pdu-over'), 'component demand above PDU capacity must warn');
});

test('JSON-derived rack IDs cannot break out of SVG attributes', () => {
  const state = LayoutModel.defaultState(result);
  state.racks[0].id = '" autofocus onfocus="globalThis.__pwned=1';
  const svg = LayoutRenderer.svg(state, state.racks[0], false);
  assert.ok(!/ onfocus="/i.test(svg), 'no raw onfocus attribute');
  assert.ok(!/ autofocus onfocus="/i.test(svg), 'no raw autofocus/onfocus attribute pair');
  const id = svg.match(/data-rack-id="([^"]*)"/)[1];
  assert.ok(/^[A-Za-z0-9._:-]+$/.test(id), `sanitized id expected, got ${id}`);
  assert.ok(svg.includes('&quot; autofocus onfocus=&quot;'), 'original text stays escaped inside attributes');
  const thumb = LayoutRenderer.overview(state, state.racks[0]);
  assert.ok(!/ onfocus="/i.test(thumb));
});

test('Frozen BOM snapshot is independent from later source edits', () => {
  const store = new Map();
  global.localStorage = { getItem: (key) => store.get(key) || null, setItem: (key, value) => store.set(key, value) };
  const before = JSON.stringify(result);
  const frozen = BomVersions.create(result, 'frozen-source');
  result.input.racks = 896;
  assert.deepEqual(frozen.result.input, JSON.parse(before).input);
  assert.equal(BomVersions.get(frozen.id).result.input.racks, 112);
  result.input.racks = 112;
});


test('BOM versions tag origin, reuse identical duplicates, suffix duplicate names and support delete', () => {
  const store = new Map();
  global.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const studio = BomVersions.create(result, '同名 BOM', null, { origin: 'studio' });
  const reused = BomVersions.create(result, '同名 BOM', null, { origin: 'studio' });
  assert.equal(reused.id, studio.id);
  assert.equal(studio.originLabel, 'BOM 计算冻结');
  const upload = BomVersions.create(result, '同名 BOM', null, { origin: 'upload-adjust', originDetail: 'adjust.xlsx' });
  assert.notEqual(upload.id, studio.id);
  assert.equal(upload.name, '同名 BOM（2）');
  assert.equal(upload.originLabel, '上传版本 · BOM调整');
  const changed = JSON.parse(JSON.stringify(result));
  changed.input.racks = 113;
  changed.arch.racks = 113;
  const third = BomVersions.create(changed, '同名 BOM', null, { origin: 'studio' });
  assert.equal(third.name, '同名 BOM（3）');
  assert.equal(BomVersions.list().versions.length, 3);
  assert.equal(BomVersions.originLabel({ origin: 'upload-bomlist' }), '上传版本 · BOMList');
  assert.equal(BomVersions.inferOrigin('X · 物料调整（2）'), 'upload-adjust');
  assert.equal(BomVersions.remove(upload.id), true);
  assert.equal(BomVersions.list().versions.length, 2);
  assert.throws(() => BomVersions.get(upload.id), /无效/);
});


test('Project store saves immutable version snapshots and loads historical versions', () => {
  const store = new Map();
  global.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
    key: index => [...store.keys()][index] || null,
    get length() { return store.size; }
  };
  const layoutV1 = LayoutModel.defaultState(result);
  layoutV1.settings.roomName = '版本一机房';
  const version = BomVersions.create(result, 'version-test-source');
  const v1 = ProjectStore.create({ result, layout: layoutV1, name: '版本项目', rootMetadata: { sourceBomId: version.id, hall: validHall(), hallId: 'REC-GB300' } });
  assert.equal(v1.versionNo, 1);
  assert.equal(ProjectStore.versionHistory(v1.id).length, 1);
  const layoutV2 = JSON.parse(JSON.stringify(layoutV1));
  layoutV2.settings.roomName = '版本二机房';
  const v2 = ProjectStore.create({ result, layout: layoutV2, name: '版本项目', id: v1.id, rootMetadata: { sourceBomId: version.id, hall: validHall(), hallId: 'REC-GB300' } });
  assert.equal(v2.versionNo, 2);
  assert.equal(v2.versionHistory.length, 2);
  assert.equal(ProjectStore.load(v1.id).layout.settings.roomName, '版本二机房');
  const loadedV1 = ProjectStore.loadVersion(v1.id, v1.versionId);
  assert.equal(loadedV1.versionNo, 1);
  assert.equal(loadedV1.layout.settings.roomName, '版本一机房');
  assert.equal(ProjectStore.loadVersion(v1.id, 2).layout.settings.roomName, '版本二机房');
  assert.equal(ProjectStore.list().records.length, 1);
});

console.log(`${tests.length}/${tests.length} layout validation tests passed`);
