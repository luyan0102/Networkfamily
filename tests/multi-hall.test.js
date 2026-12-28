const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js']) require('../js/' + file);
const XLSX = require('../js/xlsx.full.min.js');
const result = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
const site = { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11 };
const state = LayoutRecommendation.buildRecommended(result, site);
const bytes = LayoutRecommendation.exportWorkbook(state, result);
const wb = XLSX.read(bytes, { type: 'buffer' });
const grids = {};
for (const name of wb.SheetNames) grids[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' });
function copy(value) { return JSON.parse(JSON.stringify(value)); }
function findCode(grid, code) {
  for (let r = 0; r < grid.length; r += 1) {
    for (let c = 0; c < (grid[r] || []).length; c += 1) if (grid[r][c] === code) return { r, c };
  }
  throw new Error(`code cell not found: ${code}`);
}
const getFields = (grid, p) => ({ code: grid[p.r][p.c], equip: grid[p.r][p.c + 1], rated: grid[p.r][p.c + 2], pdu: grid[p.r][p.c + 3] });
function setFields(grid, p, f) { grid[p.r][p.c] = f.code; grid[p.r][p.c + 1] = f.equip; grid[p.r][p.c + 2] = f.rated; grid[p.r][p.c + 3] = f.pdu; }
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }

test('two Data Halls reset row letters and rack codes to A on each Hall', () => {
  const group = id => state.aislePlan.groups.find(g => g.id === id);
  assert.deepEqual(group('HAC-01').rows.map(r => [r.code, r.label, r.slots[0].code]), [['A', 'A 排', 'A01'], ['B', 'B 排', 'B01']]);
  assert.deepEqual(group('HAC-02').rows.map(r => [r.code, r.label, r.slots[0].code]), [['C', 'C 排', 'C01'], ['D', 'D 排', 'D01']]);
  assert.deepEqual(group('HAC-05').rows.map(r => r.code), ['I', 'J']);
  assert.equal(group('HAC-05').siteHallCode, 'DH-01');
  assert.deepEqual(group('HAC-06').rows.map(r => [r.code, r.label, r.slots[0].code]), [['A', 'A 排', 'A01'], ['B', 'B 排', 'B01']]);
  assert.equal(group('HAC-06').siteHallCode, 'DH-02');
  assert.equal(group('HAC-06').siteBlockIndex, 1);
  assert.deepEqual(group('SERVICE-COMPUTE-01').rows.map(r => [r.code, r.slots[0].code]), [['I', 'I01'], ['J', 'J01']]);
  // Same local cabinet code is allowed in different Data Halls.
  assert.equal(group('HAC-01').rows[0].slots[2].rack.rackCode, 'A03');
  assert.equal(group('HAC-06').rows[0].slots[2].rack.rackCode, 'A03');
  assert.equal(group('HAC-01').rows[0].slots[2].rack.siteHallCode, 'DH-01');
  assert.equal(group('HAC-06').rows[0].slots[2].rack.siteHallCode, 'DH-02');
  assert.equal(LayoutRecommendation.rowLetter(25), 'Z');
  assert.equal(LayoutRecommendation.rowLetter(26), 'AA');
});

test('web HTML groups blocks by Data Hall and explains A-row restart', () => {
  const html = HotAisleRenderer.html(state, null, false);
  assert(html.includes('data-ha-hall="DH-01"') && html.includes('data-ha-hall="DH-02"'));
  assert(html.includes('Data Hall DH-01') && html.includes('Data Hall DH-02'));
  assert(html.includes('本机房从 A 排重新开始'));
  assert(html.includes('多 Data Hall 时每个机房排号从 A 排重新开始'));
  const dh1 = html.indexOf('data-ha-hall="DH-01"');
  const dh2 = html.indexOf('data-ha-hall="DH-02"');
  assert(dh1 >= 0 && dh2 > dh1);
});

test('multi-Hall Excel has one rack-layout sheet per Hall without the overview sheet', () => {
  assert.deepEqual(wb.SheetNames, ['DH-01', 'DH-02']);
  const grid1 = grids['DH-01'];
  const grid2 = grids['DH-02'];
  assert.equal(grid1[0].filter(value => value === '机柜编号').length, 5 * 2);
  assert.equal(grid2[0].filter(value => value === '机柜编号').length, 5 * 2);
  assert(!grid1.flat().some(value => String(value).includes('柜位/排')));
  assert(!grid2.flat().some(value => String(value).includes('柜位/排')));
  assert.deepEqual([grid1[1][0], grid1[1][5], grid1[1][10], grid1[1][15]], ['A01', 'B01', 'C01', 'D01']);
  assert.deepEqual([grid2[1][0], grid2[1][5], grid2[1][10], grid2[1][15]], ['A01', 'B01', 'C01', 'D01']);
  assert(grid2.flat().some(value => String(value).includes('dataHall DH-02') && String(value).includes('排号 A–J')));
  assert.equal(grid1.flat().filter(v => typeof v === 'string' && /^[A-Z]\d{2}$/.test(v)).length, 110);
  assert.equal(grid2.flat().filter(v => typeof v === 'string' && /^[A-Z]\d{2}$/.test(v)).length, 110);
  // Duplicate local codes across halls are expected: A01 appears in both sheets.
  assert(grid1.flat().includes('A01') && grid2.flat().includes('A01'));
});

test('unmodified multi-Hall workbook round-trips through the parser', () => {
  const parsed = LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 0);
  assert.equal(parsed.positioned, 208);
  assert.equal(parsed.blockCount, 10);
  assert.equal(parsed.hacCount, 8);
});

test('swapping fields inside a Data Hall sheet keeps per-Hall numbering and placement', () => {
  const g = copy(grids);
  const sheet = g['DH-01'];
  const a = findCode(sheet, 'A03');
  const b = findCode(sheet, 'B03');
  const fa = getFields(sheet, a);
  const fb = getFields(sheet, b);
  setFields(sheet, a, fb);
  setFields(sheet, b, fa);
  const parsed = LayoutRecommendation.parseWorkbookRows(g, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 2);
  assert.equal(parsed.groups['HAC-01'].rows.A[2], 'gpu-008');
  assert.equal(parsed.groups['HAC-01'].rows.B[2], 'gpu-001');
  const next = copy(state);
  next.freePlacement = parsed.freePlacement;
  let composed = HotAisleLayout.compose(next, result);
  const hac1 = composed.aislePlan.groups.find(gr => gr.id === 'HAC-01');
  const hac6 = composed.aislePlan.groups.find(gr => gr.id === 'HAC-06');
  assert.equal(hac1.rows[0].slots[2].rack.id, 'gpu-008');
  assert.equal(hac1.rows[0].slots[2].code, 'A03');
  assert.equal(hac1.rows[1].slots[2].rack.id, 'gpu-001');
  assert.equal(hac6.rows[0].slots[0].code, 'A01');
  assert.equal(LayoutModel.validate(composed).valid, true);
});

test('free placement tolerates duplicate display codes and keeps BOM closure', () => {
  const dup = copy(grids);
  const sheet = dup['DH-01'];
  setFields(sheet, findCode(sheet, 'B03'), getFields(sheet, findCode(sheet, 'A03')));
  const parsed = LayoutRecommendation.parseWorkbookRows(dup, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.freePlacement.active, true);
});

test('missing Hall sheets or mismatched side-by-side block counts are rejected', () => {
  const wrong = copy(grids);
  const g2 = wrong['DH-02'];
  const headerRow = g2[0];
  const secondHeaderCols = headerRow.findIndex((value, index) => index > 0 && value === '机柜编号');
  assert(secondHeaderCols > 0);
  for (let i = 0; i < 9; i += 1) headerRow[secondHeaderCols + i] = '';
  const p1 = LayoutRecommendation.parseWorkbookRows(wrong, state, result);
  assert.equal(p1.valid, false);
  assert(p1.errors.some(err => err.includes('横向排列的机柜块数量')), JSON.stringify(p1.errors));

  const missing = copy(grids);
  delete missing['DH-02'];
  const p2 = LayoutRecommendation.parseWorkbookRows(missing, state, result);
  assert.equal(p2.valid, false);
  assert(p2.errors.some(err => err.includes('缺少 Data Hall DH-02')), JSON.stringify(p2.errors));
});

console.log(`${done} multi-Data-Hall layout and Excel checks passed`);
