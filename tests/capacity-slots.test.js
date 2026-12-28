const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js', 'rack-u-layout.js']) require('../js/' + file);
const XLSX = require('../js/xlsx.full.min.js');
const result = BOMEngine.calculate({ platform: 'gb300', networkType: 'roce', racks: 32, hpsServers: 76, hpsPortForm: '400Gx2', appServerGroups: [{ form: '100Gx2', qty: 112 }] });
const site = { dataHallCount: 1, columnsPerHall: 30, racksPerColumn: 30, rackUHeight: 60 };
const state = LayoutRecommendation.buildRecommended(result, site);
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }
function gridOf(wb, name) { return XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' }); }

test('capacity 30 with RD plan 12 marks 18 free cabinet positions per row with codes', () => {
  assert.equal(state.siteCheck.ok, true, JSON.stringify(state.siteCheck.errors));
  assert.equal(state.aislePlan.rowLength, 12);
  assert.equal(state.aislePlan.planRowLength, 12);
  assert.equal(state.aislePlan.rowCapacity, 30);
  assert.equal(state.aislePlan.freeSlotsPerRow, 18);
  assert.equal(state.aislePlan.groups.length, 4);
  for (const group of state.aislePlan.groups) {
    assert.equal(group.rows[0].slots.length, 30);
    assert.equal(group.rows[1].slots.length, 30);
    const left = group.rows[0];
    const right = group.rows[1];
    assert.equal(left.slots[0].code, `${left.code}01`);
    assert.equal(left.slots[11].code, `${left.code}12`);
    assert.equal(left.slots[12].code, `${left.code}13`);
    assert.equal(left.slots[29].code, `${left.code}30`);
    assert.equal(right.slots[29].code, `${right.code}30`);
    assert(left.slots.slice(0, 12).every(slot => !slot.available));
    assert(left.slots.slice(12).every(slot => slot.placeholder === true && slot.available === true && slot.label === '空闲柜位' && !slot.rack));
    assert(right.slots.slice(12).every(slot => slot.available === true && !slot.rack));
  }
  assert.equal(LayoutModel.validate(state).valid, true);
  // Real racks and total inventory unchanged by visual capacity slots.
  assert.equal(state.racks.length, 79);
  assert.equal(state.racks.filter(r => r.type === 'gpu').length, 32);
});

test('web hot-aisle HTML renders all 30 positions and marks 18 free slots with a distinct style', () => {
  const html = HotAisleRenderer.html(state, null, true);
  assert(html.includes('ha-rack--free'));
  assert(html.includes('data-free-slot="true"'));
  assert(html.includes('机房每列 <b>30</b> 个柜位'));
  assert(html.includes('空闲柜位（机房预留）'));
  assert.equal((html.match(/data-free-slot="true"/g) || []).length, 4 * 2 * 18);
  assert(html.includes('A13') && html.includes('A30') && html.includes('B13') && html.includes('B30'));
  assert.equal((html.match(/data-rack-id="/g) || []).length, 71); // real placed racks only
  const svg = HotAisleRenderer.svg(state, null, false);
  assert(svg.includes('rl-placeholder--free'));
  assert(svg.includes('空闲柜位'));
  assert(svg.includes('机房每列 30 个柜位'));
});

test('U-position overview skips free capacity positions but shows capacity/free summary', () => {
  const html = RackULayout.html(state, { selectedId: 'gpu-001' });
  assert(html.includes('空闲 18 个'));
  assert(html.includes('机房每列 30 柜位'));
  const realCards = (html.match(/data-rack-id="/g) || []).length;
  assert.equal(realCards, 71);
  const base = LayoutRecommendation.buildRecommended(result);
  const baseHtml = RackULayout.html(base, { selectedId: 'gpu-001' });
  assert.equal((baseHtml.match(/rl-u-card--reserved/g) || []).length, (html.match(/rl-u-card--reserved/g) || []).length);
});

test('editable Excel keeps all 30 positions vertically per rack row and lays blocks horizontally', () => {
  const bytes = LayoutRecommendation.exportWorkbook(state, result);
  const wb = XLSX.read(bytes, { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['竖放布局']);
  const grid = gridOf(wb, '竖放布局');
  const fieldHeaders = grid[0].filter(value => value === '机柜编号');
  assert.equal(fieldHeaders.length, 4 * 2);
  assert(!grid.flat().some(value => String(value).includes('柜位/排')));
  assert(!grid.flat().some(value => String(value).startsWith('左列实际机柜数')));
  assert(grid.flat().some(value => String(value).includes('capacity 30') && String(value).includes('rowLength 12')));
  assert(!grid.some(row => String(row[0]).includes('机房空闲柜位编排')));
  const findCode = code => {
    for (let r = 0; r < grid.length; r += 1) {
      for (let c = 0; c < (grid[r] || []).length; c += 1) if (grid[r][c] === code) return { r, c };
    }
    throw new Error(`missing ${code}`);
  };
  const a13 = findCode('A13');
  const b13 = findCode('B13');
  assert(a13.c === 0 && b13.c === 5 && a13.r === b13.r);
  assert.deepEqual(grid[a13.r].slice(a13.c, a13.c + 4), ['A13', '空闲柜位（机房预留，非采购）', '', '']);
  assert.deepEqual(grid[b13.r].slice(b13.c, b13.c + 3), ['B13', '空闲柜位（机房预留，非采购）', '']);
  const a30 = findCode('A30');
  const b30 = findCode('B30');
  assert(a30.r > a13.r && b30.r > b13.r && a30.r === a13.r + 17);
  assert.equal(grid.flat().filter(v => typeof v === 'string' && /^[A-Z]{1,2}\d{2}$/.test(v)).length, 4 * 2 * 30);
  const parsed = LayoutRecommendation.parseWorkbookRows({ 竖放布局: grid }, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 0);
  assert.equal(parsed.positioned, 71);

  // Any position may hold a real rack, but a non-BOM device list must still be rejected.
  const tampered = JSON.parse(JSON.stringify(grid));
  tampered[a13.r][a13.c + 1] = 'Fake GPU Server ×1 台';
  tampered[a13.r][a13.c + 2] = 135;
  tampered[a13.r][a13.c + 3] = 135;
  const bad = LayoutRecommendation.parseWorkbookRows({ 竖放布局: tampered }, state, result);
  assert.equal(bad.valid, false);
  assert(bad.errors.some(error => error.includes('落位设备清单与 BOM 不一致')), JSON.stringify(bad.errors));

  const compact = LayoutRecommendation.buildRecommended(result);
  const compactGrid = gridOf(XLSX.read(LayoutRecommendation.exportWorkbook(compact, result), { type: 'buffer' }), '竖放布局');
  const legacy = LayoutRecommendation.parseWorkbookRows({ 竖放布局: compactGrid }, state, result);
  assert.equal(legacy.valid, true, JSON.stringify(legacy.errors));
  assert.equal(legacy.changed, 0);
});

test('capacity equal to RD plan does not add free slots or free rows', () => {
  const compact = LayoutRecommendation.buildRecommended(result);
  assert.equal(compact.aislePlan.freeSlotsPerRow, 0);
  assert(compact.aislePlan.groups.every(group => group.rows.every(row => row.slots.length === 12)));
  assert(!HotAisleRenderer.html(compact, null, true).includes('data-free-slot'));
  const wb = XLSX.read(LayoutRecommendation.exportWorkbook(compact, result), { type: 'buffer' });
  assert(!gridOf(wb, '竖放布局').some(row => String(row[0]).includes('机房每列')));
});

test('multi Data Hall keeps 30-position capacity per hall without an overview sheet', () => {
  const two = LayoutRecommendation.buildRecommended(result, { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 30, rackUHeight: 48 });
  assert.equal(two.aislePlan.rowLength, 12);
  assert.equal(two.aislePlan.rowCapacity, 30);
  assert(two.aislePlan.groups.every(group => group.rows.every(row => row.slots.length === 30)));
  const wb = XLSX.read(LayoutRecommendation.exportWorkbook(two, result), { type: 'buffer' });
  assert.deepEqual(wb.SheetNames, ['DH-01', 'DH-02']);
  for (const name of ['DH-01', 'DH-02']) {
    const grid = gridOf(wb, name);
    assert(grid[0].filter(value => value === '机柜编号').length > 0);
    assert(!grid.flat().some(value => String(value).includes('柜位/排')));
    assert(grid.flat().some(value => String(value).includes('capacity 30') && String(value).includes('rowLength 12')));
    let free = false;
    for (const row of grid) {
      const idx = (row || []).indexOf('A30');
      if (idx >= 0 && row[idx + 1] === '空闲柜位（机房预留，非采购）') free = true;
    }
    assert(free);
  }
});

console.log(`${done} capacity/free-slot tests passed`);
