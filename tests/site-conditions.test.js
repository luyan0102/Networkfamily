const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'rack-u-layout.js', 'asset-register.js']) require('../js/' + file);
const XLSX = require('../js/xlsx.full.min.js');
const result = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }

test('default recommendation uses minimal RD baseline site conditions', () => {
  const state = LayoutRecommendation.buildRecommended(result);
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert.deepEqual(state.siteConditions, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 48 });
  assert.equal(state.settings.ruin, 48);
  assert.equal(state.siteCheck.requirements.standardRackU, 48);
  assert.equal(state.siteCheck.requirements.blocks, 10);
  assert.equal(state.siteCheck.requirements.columns, 20);
  assert.equal(state.siteCheck.requirements.racksPerColumn, 11);
  assert.equal(state.siteCheck.distribution.length, 1);
  assert.equal(state.siteCheck.distribution[0].blocks, 10);
  assert.equal(state.siteCheck.distribution[0].columns, 20);
  assert(state.aislePlan.groups.every(g => g.siteHallCode === 'DH-01'));
});

test('two Data Halls with 10 columns each satisfy 20-column RD layout and distribute 5+5', () => {
  const site = { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11, rackUHeight: 48 };
  const state = LayoutRecommendation.buildRecommended(result, site);
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert.deepEqual(state.siteCheck.distribution.map(h => [h.hallCode, h.blocks, h.columns]), [['DH-01', 5, 10], ['DH-02', 5, 10]]);
  const assigned = state.aislePlan.groups.filter(g => g.hasAisle).map(g => g.siteHallCode);
  assert.equal(assigned.filter(code => code === 'DH-01').length, 5);
  assert.equal(assigned.filter(code => code === 'DH-02').length, 5);
});

test('insufficient total columns fails and names the missing blocks/columns', () => {
  const check = LayoutRecommendation.checkSite(result, { dataHallCount: 2, columnsPerHall: 8, racksPerColumn: 11 });
  assert.equal(check.ok, false);
  assert(check.errors.some(e => e.field === 'capacity' && e.text.includes('Data Hall 总列数不满足') && e.text.includes('缺少 2 个热通道块（4 列）')), JSON.stringify(check.errors));
});

test('racks per column below RD 11 slots fails with specific condition', () => {
  const check = LayoutRecommendation.checkSite(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 10 });
  assert.equal(check.ok, false);
  assert(check.errors.some(e => e.field === 'racksPerColumn' && e.text.includes('每列机柜数量不满足') && e.text.includes('至少需要 11 个柜位')), JSON.stringify(check.errors));
});

test('columns per hall below a paired hot aisle fails', () => {
  const check = LayoutRecommendation.checkSite(result, { dataHallCount: 1, columnsPerHall: 1, racksPerColumn: 11 });
  assert.equal(check.ok, false);
  assert(check.errors.some(e => e.field === 'columnsPerHall' && e.text.includes('至少需要 2 列')), JSON.stringify(check.errors));
});

test('zero Data Halls fails', () => {
  const check = LayoutRecommendation.checkSite(result, { dataHallCount: 0, columnsPerHall: 20, racksPerColumn: 11 });
  assert.equal(check.ok, false);
  assert(check.errors.some(e => e.field === 'dataHallCount' && e.text.includes('≥ 1 的整数')), JSON.stringify(check.errors));
});

test('odd columns per hall is allowed with warning when paired capacity is enough', () => {
  const state = LayoutRecommendation.buildRecommended(result, { dataHallCount: 1, columnsPerHall: 21, racksPerColumn: 11 });
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert(state.siteCheck.warnings.some(w => w.field === 'columnsPerHall' && w.text.includes('奇数') && w.text.includes('实际可用 20 列')), JSON.stringify(state.siteCheck.warnings));
});

test('extra rack slots per column pass with unused-slot warning', () => {
  const state = LayoutRecommendation.buildRecommended(result, { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 14 });
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert(state.siteCheck.warnings.some(w => w.field === 'racksPerColumn' && w.text.includes('3 个柜位不参与本 RD 落位')), JSON.stringify(state.siteCheck.warnings));
});

test('extra Data Halls are balanced and reported as overprovisioned', () => {
  const check = LayoutRecommendation.checkSite(result, { dataHallCount: 12, columnsPerHall: 2, racksPerColumn: 11 });
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.equal(check.distribution.filter(h => h.blocks === 1).length, 10);
  assert.equal(check.distribution.filter(h => h.blocks === 0).length, 2);
  assert(check.warnings.some(w => w.field === 'dataHallCount' && w.text.includes('多于当前 BOM 的热通道块数')));
});

test('adjusted BOM requiring 11 blocks invalidates an old 20-column saved site and autosizes default to 22', () => {
  const adjusted = BOMEngine.calculate({ racks: 112, hpsServers: 256, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 128 }] });
  const saved = { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11 };
  const state = LayoutRecommendation.buildRecommended(adjusted, saved);
  assert.equal(state.siteCheck.ok, false);
  assert.equal(state.siteCheck.requirements.blocks, 11);
  assert(state.siteCheck.errors.some(e => e.text.includes('需要 11 个热通道块（22 列）') && e.text.includes('缺少 1 个热通道块（2 列）')), JSON.stringify(state.siteCheck.errors));
  const auto = LayoutRecommendation.buildRecommended(adjusted);
  assert.equal(auto.siteCheck.ok, true, JSON.stringify(auto.siteCheck.errors));
  assert.equal(auto.siteConditions.columnsPerHall, 22);
});

test('32-rack small Dual-Plane BOM derives 12 slots per column and explains Dual-Plane requirement', () => {
  const dual = BOMEngine.calculate({ platform: 'gb300', networkType: 'roce', racks: 32, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
  const auto = LayoutRecommendation.buildRecommended(dual);
  assert.equal(dual.arch.plane, 'dual');
  assert.equal(auto.siteCheck.ok, true, JSON.stringify(auto.siteCheck.errors));
  assert.equal(auto.siteCheck.requirements.racksPerColumn, 12);
  assert.equal(auto.siteCheck.requirements.blocks, 4);
  assert.equal(auto.siteCheck.requirements.columns, 8);
  assert.deepEqual(auto.siteConditions, { dataHallCount: 1, columnsPerHall: 8, racksPerColumn: 12, rackUHeight: 48 });
  const check = LayoutRecommendation.checkSite(dual, { dataHallCount: 2, columnsPerHall: 6, racksPerColumn: 11 });
  assert.equal(check.ok, false);
  assert(check.errors.some(e => e.field === 'racksPerColumn' && e.text.includes('至少需要 12 个柜位') && e.text.includes('Dual-Plane 标准柜序')), JSON.stringify(check.errors));
  const ok = LayoutRecommendation.checkSite(dual, { dataHallCount: 2, columnsPerHall: 6, racksPerColumn: 12 });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.deepEqual(ok.distribution.map(h => [h.hallCode, h.blocks, h.columns]), [['DH-01', 2, 4], ['DH-02', 2, 4]]);
});

test('default 48U: below 48U fails RD; 52/56/60U adjustable for non-GPU cabinets while GB300 stays fixed 48U', () => {
  const low = LayoutRecommendation.checkSite(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 42 });
  assert.equal(low.ok, false);
  assert(low.errors.some(e => e.field === 'rackUHeight' && e.text.includes('机柜 U 高不满足') && e.text.includes('固定 48U') && e.text.includes('最低也需 48U')), JSON.stringify(low.errors));
  const blank = LayoutRecommendation.checkSite(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: '' });
  assert.equal(blank.ok, false);
  assert(blank.errors.some(e => e.field === 'rackUHeight' && e.text.includes('必须为正整数')), JSON.stringify(blank.errors));
  for (const rackUHeight of [48, 52, 56, 60]) {
    const state = LayoutRecommendation.buildRecommended(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight });
    assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
    assert(!state.siteCheck.warnings.some(w => w.field === 'rackUHeight'), JSON.stringify(state.siteCheck.warnings));
    assert.equal(state.siteConditions.rackUHeight, rackUHeight);
    assert.equal(state.settings.ruin, rackUHeight);
    assert.equal(state.room.ruin, rackUHeight);
    const generated = RackULayout.generate(state);
    assert.equal(generated.rackU, rackUHeight);
    assert.equal(generated.gpuRackU, 48);
    const gpu = generated.cards.find(c => c.rack.type === 'gpu');
    assert.equal(gpu.plan.rackU, 48);
    assert.deepEqual([gpu.plan.placements[0].uStart, gpu.plan.placements[0].uEnd], [1, 48]);
    const other = generated.cards.find(c => c.rack.type === 'oob');
    assert.equal(other.plan.rackU, rackUHeight);
  }
});

test('site condition storage round-trips and export header records site summary', () => {
  const store = new Map();
  global.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const site = { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11, rackUHeight: 48 };
  assert.equal(LayoutRecommendation.saveSite(site), true);
  assert.deepEqual(LayoutRecommendation.loadSite(), site);
  assert.equal(LayoutRecommendation.SITE_KEY, 'aolani.rack-recommendation.site.v1');
  const state = LayoutRecommendation.buildRecommended(result, site);
  const bytes = LayoutRecommendation.exportWorkbook(state, result);
  const wb = XLSX.read(bytes, { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['DH-01', 'DH-02']);
  const grid = XLSX.utils.sheet_to_json(wb.Sheets['DH-01'], { header: 1, raw: true, blankrows: true, defval: '' });
  const metaRow = grid.flat().find(value => String(value).includes('schema aolani.rack-layout-sheet/v3'));
  assert(metaRow && String(metaRow).includes('dataHall DH-01') && String(metaRow).includes('机房条件 2 Data Hall × 10 列 × 11 柜/列'));
  assert(String(metaRow).includes('数据源') === false);
  store.set(LayoutRecommendation.SITE_KEY, JSON.stringify({ dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11 }));
  assert.deepEqual(LayoutRecommendation.loadSite(), { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 48 });
  store.set(LayoutRecommendation.SITE_KEY, JSON.stringify({ dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11, rackUHeight: 42 }));
  assert.deepEqual(LayoutRecommendation.loadSite(), { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11, rackUHeight: 48 });
  LayoutRecommendation.clearSite();
  assert.equal(LayoutRecommendation.loadSite(), null);
});


test('structured DC/Room config allocates blocks sequentially per Room with per-Room columns, rack slots and U height', () => {
  const site = {
    buildings: [
      { name: 'DC1', rooms: [
        { name: '101', columns: 6, racksPerColumn: 30, rackUHeight: 60 },
        { name: '102', columns: 4, racksPerColumn: 20, rackUHeight: 52 }
      ] },
      { name: 'DC2', rooms: [
        { name: '201', columns: 10, racksPerColumn: 30, rackUHeight: 60 }
      ] }
    ]
  };
  const state = LayoutRecommendation.buildRecommended(result, site);
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert.deepEqual(state.siteCheck.distribution.map(hall => [hall.buildingName, hall.roomName, hall.blocks, hall.columns, hall.racksPerColumn, hall.rackUHeight]), [
    ['DC1', '101', 3, 6, 30, 60],
    ['DC1', '102', 2, 4, 20, 52],
    ['DC2', '201', 5, 10, 30, 60]
  ]);
  assert.deepEqual(state.siteCheck.distribution.map(hall => hall.rowRange), ['A–F', 'A–D', 'A–J']);
  assert.equal(state.status.valid, true, JSON.stringify(state.status.errors));
  const groups = state.aislePlan.groups.filter(group => group.hasAisle);
  assert.equal(groups.filter(group => group.siteHallCode === 'DC1_101').length, 3);
  assert.equal(groups.filter(group => group.siteHallCode === 'DC1_102').length, 2);
  assert.equal(groups.filter(group => group.siteHallCode === 'DC2_201').length, 5);
  const room102 = groups.filter(group => group.siteHallCode === 'DC1_102');
  assert.deepEqual(room102.flatMap(group => group.rows.map(row => row.code)), ['A', 'B', 'C', 'D']);
  assert(room102.every(group => group.rows.every(row => row.slots.length === 20)));
  const room201 = groups.filter(group => group.siteHallCode === 'DC2_201');
  assert.deepEqual(room201.slice(0, 1).flatMap(group => group.rows.map(row => row.code)), ['A', 'B']);
  assert(room201.every(group => group.rows.every(row => row.slots.length === 30)));
  const gpu102 = room102[0].rows[0].slots.find(slot => slot.rack && slot.rack.type === 'gpu').rack;
  assert.equal(gpu102.rackUHeight, 48);
  const nonGpu102 = room102.flatMap(group => group.rows).flatMap(row => row.slots).find(slot => slot.rack && slot.rack.type !== 'gpu').rack;
  assert.equal(nonGpu102.rackUHeight, 52);
  const nonGpu201 = room201.flatMap(group => group.rows).flatMap(row => row.slots).find(slot => slot.rack && slot.rack.type !== 'gpu').rack;
  assert.equal(nonGpu201.rackUHeight, 60);
  const bytes = LayoutRecommendation.exportWorkbook(state, result);
  const wb = XLSX.read(bytes, { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['DC1_101', 'DC1_102', 'DC2_201']);
  const grids = {};
  wb.SheetNames.forEach(name => { grids[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' }); });
  const parsed = LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.freePlacement.groups['HAC-04'].columns, 20);
  assert.equal(parsed.freePlacement.groups['HAC-06'].columns, 30);
  const asset = RackAssetRegister.referenceData(state, { projectName: '测试项目' });
  assert.equal(asset.counts.buildings, 2);
  assert.equal(asset.counts.rooms, 3);
  assert.equal(asset.counts.rows, 20);
  assert.equal(asset.counts.racks, 208);
  assert.deepEqual(asset.rooms.map(room => room.roomLabel), ['测试项目_DC1_101', '测试项目_DC1_102', '测试项目_DC2_201']);
  assert(asset.rows.slice(0, 6).every(row => row.roomLabel.endsWith('_DC1_101')));
  assert(asset.rows.slice(6, 10).every(row => row.roomLabel.endsWith('_DC1_102')));
  assert(asset.rows.slice(10, 20).every(row => row.roomLabel.endsWith('_DC2_201')));
  const room102Racks = asset.racks.filter(rack => rack.roomName === '102');
  assert(room102Racks.length > 0 && room102Racks.every(rack => rack.height === 48 || rack.height === 52) && room102Racks.some(rack => rack.height === 52));
  const room201Racks = asset.racks.filter(rack => rack.roomName === '201');
  assert(room201Racks.length > 0 && room201Racks.every(rack => rack.height === 48 || rack.height === 60) && room201Racks.some(rack => rack.height === 60));
});

test('structured DC/Room config validates per-Room capacity/racks/U height and saves structured site', () => {
  const missing = LayoutRecommendation.checkSite(result, { buildings: [{ name: 'DC1', rooms: [{ name: '101', columns: 4, racksPerColumn: 11, rackUHeight: 48 }] }] });
  assert.equal(missing.ok, false);
  assert(missing.errors.some(error => error.field === 'capacity' && error.text.includes('缺少 8 个热通道块')), JSON.stringify(missing.errors));
  const invalid = LayoutRecommendation.checkSite(result, { buildings: [
    { name: 'DC1', rooms: [{ name: '101', columns: 5, racksPerColumn: 10, rackUHeight: 42 }] },
    { name: 'DC2', rooms: [] }
  ] });
  assert.equal(invalid.ok, false);
  assert(invalid.errors.some(error => error.field === 'racksPerColumn' && error.text.includes('DC1 / 101')));
  assert(invalid.errors.some(error => error.field === 'rackUHeight' && error.text.includes('DC1 / 101')));
  assert(invalid.warnings.some(warning => warning.field === 'columns' && warning.text.includes('奇数')));
  const empty = LayoutRecommendation.checkSite(result, { buildings: [{ name: 'DC1', rooms: [] }, { name: 'DC2', rooms: [] }] });
  assert.equal(empty.ok, false);
  assert(empty.errors.some(error => error.field === 'rooms'));
  const store = new Map();
  global.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key)
  };
  const site = { buildings: [{ name: 'DC1', rooms: [{ name: '101', columns: 22, racksPerColumn: 30, rackUHeight: 60 }] }, { name: 'DC2', rooms: [] }] };
  assert.equal(LayoutRecommendation.saveSite(site), true);
  const loaded = LayoutRecommendation.loadSite();
  assert.deepEqual(loaded.buildings, site.buildings);
  assert.equal(loaded.dataHallCount, 1);
  LayoutRecommendation.clearSite();
});


test('structured site supports more than two DC buildings with arbitrary count and independent Rooms', () => {
  const site = { buildings: [
    { name: 'DC1', rooms: [{ name: '101', columns: 4, racksPerColumn: 12, rackUHeight: 48 }] },
    { name: 'DC2', rooms: [{ name: '201', columns: 4, racksPerColumn: 12, rackUHeight: 48 }] },
    { name: 'DC3', rooms: [{ name: '301', columns: 2, racksPerColumn: 12, rackUHeight: 52 }] },
    { name: 'DC4', rooms: [{ name: '401', columns: 10, racksPerColumn: 12, rackUHeight: 60 }] }
  ] };
  const state = LayoutRecommendation.buildRecommended(result, site);
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert.deepEqual(state.siteCheck.distribution.map(item => [item.buildingName, item.roomName, item.blocks, item.columns, item.rackUHeight]), [
    ['DC1', '101', 2, 4, 48], ['DC2', '201', 2, 4, 48], ['DC3', '301', 1, 2, 52], ['DC4', '401', 5, 10, 60]
  ]);
  assert.equal(state.aislePlan.groups.filter(group => group.hasAisle).length, 10);
  assert.deepEqual([...new Set(state.siteCheck.distribution.map(item => item.hallCode))], ['DC1_101', 'DC2_201', 'DC3_301', 'DC4_401']);
  const asset = RackAssetRegister.referenceData(state, { projectName: '多DC项目' });
  assert.equal(asset.counts.buildings, 4);
  assert.equal(asset.counts.rooms, 4);
  assert.deepEqual(asset.buildings.map(building => building.name), ['DC1', 'DC2', 'DC3', 'DC4']);
  assert.deepEqual(asset.buildings.map(building => building.label), ['多DC项目_DC1', '多DC项目_DC2', '多DC项目_DC3', '多DC项目_DC4']);
  assert.deepEqual(asset.rooms.map(room => room.roomLabel), ['多DC项目_DC1_101', '多DC项目_DC2_201', '多DC项目_DC3_301', '多DC项目_DC4_401']);
  const bytes = LayoutRecommendation.exportWorkbook(state, result);
  const wb = XLSX.read(bytes, { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['DC1_101', 'DC2_201', 'DC3_301', 'DC4_401']);
  const grids = {};
  wb.SheetNames.forEach(name => { grids[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' }); });
  const parsed = LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
});

console.log(`${done} site condition tests passed`);
