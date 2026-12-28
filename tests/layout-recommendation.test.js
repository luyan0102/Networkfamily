const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js']) require('../js/' + file);
const XLSX = require('../js/xlsx.full.min.js');
const result = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
const state = LayoutRecommendation.buildRecommended(result);
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }
function readGrids(bytes) {
  const wb = XLSX.read(bytes, { type: 'buffer' });
  const grids = {};
  for (const name of wb.SheetNames) grids[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' });
  return { wb, grids };
}
function copy(grids) { return JSON.parse(JSON.stringify(grids)); }
function findCode(grid, code) {
  for (let r = 0; r < grid.length; r += 1) {
    for (let c = 0; c < (grid[r] || []).length; c += 1) if (grid[r][c] === code) return { r, c };
  }
  throw new Error(`code cell not found: ${code}`);
}
const getFields = (grid, p) => ({ code: grid[p.r][p.c], equip: grid[p.r][p.c + 1], rated: grid[p.r][p.c + 2], pdu: grid[p.r][p.c + 3] });
function setFields(grid, p, f) { grid[p.r][p.c] = f.code; grid[p.r][p.c + 1] = f.equip; grid[p.r][p.c + 2] = f.rated; grid[p.r][p.c + 3] = f.pdu; }
const { wb, grids } = readGrids(LayoutRecommendation.exportWorkbook(state, result));
const grid = grids[LayoutRecommendation.LAYOUT_SHEET];

test('recommendation has cabinet codes, models, rated power and PDU fields', () => {
  assert.equal(state.status.valid, true, JSON.stringify(state.status.errors));
  assert.equal(state.racks.length, 240);
  assert.equal(state.aislePlan.groups.filter(g => g.hasAisle).length, 10);
  assert.equal(state.aislePlan.rowLength, 11);
  assert(state.aislePlan.groups.every(g => g.rows.every(row => row.slots.length === 11)));
  assert.equal(state.aislePlan.groups[0].rows[0].slots[0].code, 'A01');
  assert.equal(state.aislePlan.groups[0].rows[0].slots[2].rack.rackCode, 'A03');
  assert.equal(state.aislePlan.groups[0].rows[1].slots[0].code, 'B01');
  assert.equal(state.aislePlan.groups[1].rows[0].slots[0].code, 'C01');
  assert.equal(state.aislePlan.groups[9].rows[1].slots[10].code, 'T11');
  assert.equal(state.aislePlan.groups.every(g => g.rows.every(row => row.slots.every(slot => slot.type !== 'cdu'))), true);
  assert.equal(state.racks.find(r => r.id === 'gpu-001').modelSummary, 'GB300 NVL72');
  assert.equal(state.racks.find(r => r.id === 'spx-113').modelSummary, 'SN5610');
  assert.equal(state.racks.find(r => r.id === 'hps-183').modelSummary, 'HPS 服务器（2×400G）');
  assert.equal(state.racks.find(r => r.id === 'app-187').modelSummary, '普通服务器（200G×2）');
  assert.equal(state.racks.find(r => r.id === 'gpu-001').equipmentSummary, 'GB300 NVL72 ×1');
  assert.equal(state.racks.find(r => r.id === 'eth-161').equipmentSummary, 'S0 · SN5610 ×4');
  assert.equal(state.racks.find(r => r.id === 'spx-113').equipmentSummary, 'GS0 · SN5610 ×8');
  assert.equal(state.racks.find(r => r.id === 'oob-172').equipmentSummary, 'MS0 · SN2201 ×4 / MS1 · SN4700 ×1');
  assert.equal(state.racks.find(r => r.id === 'gpu-001').pduCapacityKw, 135);
  assert.equal(state.racks.find(r => r.id === 'spx-113').pduCapacityKw, 22);
  assert.equal(state.racks.find(r => r.id === 'eth-161').pduCapacityKw, 24);
  assert.equal(state.racks.find(r => r.id === 'oob-172').pduCapacityKw, 21);
  assert.equal(state.racks.find(r => r.id === 'hps-183').pduCapacityKw, 22);
  assert.equal(state.racks.find(r => r.id === 'app-187').pduCapacityKw, 22);
  assert.equal(state.racks.find(r => r.id === 'core-182').pduCapacityKw, 21);
  assert.equal(state.racks.find(r => r.id === 'eth-161').power, 8.8);
  assert.equal(state.racks.find(r => r.id === 'oob-172').power, 3.5);
  assert.equal(state.racks.find(r => r.id === 'core-182').power, 4.7);
  assert.equal(state.racks.find(r => r.id === 'hps-183').power, 22.2);
  assert.equal(state.racks.find(r => r.id === 'app-187').power, 20.2);
  assert.equal(state.racks.find(r => r.id === 'spx-145').power, 17.6);
  assert.equal(state.status.valid, true);
  assert(state.status.warnings.some(error => error.key === 'pdu-over'));
});

test('single vertical-block sheet places each rack row vertically and lays hot-aisle blocks horizontally', () => {
  assert.deepEqual(wb.SheetNames, ['竖放布局']);
  assert.deepEqual(grid[0].slice(0, 9), ['机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)', '热通道', '机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)']);
  assert.deepEqual(grid[0].slice(10, 19), ['机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)', '热通道', '机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)']);
  assert.equal(grid[0].filter(value => value === '机柜编号').length, 20);
  assert(!grid.flat().some(value => String(value).includes('柜位/排')));
  assert(!grid.flat().some(value => String(value).startsWith('左列实际机柜数')));
  assert(grid.flat().some(value => String(value).includes('schema aolani.rack-layout-sheet/v3')));
  assert(grid.flat().some(value => String(value).includes(`fingerprint ${LayoutRecommendation.sourceFingerprint(result)}`)));
  assert.deepEqual([grid[1][0], grid[1][5], grid[1][10], grid[1][15]], ['A01', 'B01', 'C01', 'D01']);
  assert.deepEqual([grid[2][0], grid[2][5], grid[2][10], grid[2][15]], ['A02', 'B02', 'C02', 'D02']);
  assert.equal(grid[1][1], 'S0 · SN5610 ×4');
  assert(String(grid[1][4]).includes('1500'));
  assert(!grid.some(row => String(row[0] || '').startsWith('图例：')));
  const a03 = getFields(grid, findCode(grid, 'A03'));
  assert.deepEqual(a03, { code: 'A03', equip: 'GB300 NVL72 ×1', rated: 135, pdu: 135 });
  const a01 = getFields(grid, findCode(grid, 'A01'));
  assert.deepEqual(a01, { code: 'A01', equip: 'S0 · SN5610 ×4', rated: 8.8, pdu: 24 });
  const a02 = getFields(grid, findCode(grid, 'A02'));
  assert.equal(a02.equip, 'MS0 · SN2201 ×4 / MS1 · SN4700 ×1');
  assert.equal(a02.pdu, 21);
  assert.equal(getFields(grid, findCode(grid, 'Q01')).equip, 'GS1 · SN5610 ×8');
  assert.equal(getFields(grid, findCode(grid, 'S01')).equip, 'S0 · SN5610 ×1 / HPS 服务器（2×400G） ×16');
  assert.equal(getFields(grid, findCode(grid, 'A10')).equip, 'GS0 · SN5610 ×8');
  assert.equal(grid.flat().filter(v => typeof v === 'string' && /^[A-Z]\d{2}$/.test(v)).length, 220);
  assert(grid[0].length > grid.length, 'blocks are tiled horizontally on one row band');
});

test('unmodified single-sheet workbook round-trips with no changes', () => {
  const parsed = LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 0);
  assert.equal(parsed.positioned, 208);
  assert.equal(parsed.hacCount, 8);
  assert.equal(parsed.blockCount, 10);
});

test('swapping the four fields moves racks', () => {
  const g = copy(grids);
  const sheet = g[LayoutRecommendation.LAYOUT_SHEET];
  const a = findCode(sheet, 'A03'); const b = findCode(sheet, 'B03');
  const fB = getFields(sheet, b);
  const fA = getFields(sheet, a);
  setFields(sheet, a, fB); setFields(sheet, b, fA);
  const parsed = LayoutRecommendation.parseWorkbookRows(g, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 2);
  assert.equal(parsed.groups['HAC-01'].rows.B[2], 'gpu-001');
  assert.equal(parsed.groups['HAC-01'].rows.A[2], 'gpu-008');
  const next = copy(state);
  next.freePlacement = parsed.freePlacement;
  const composed = HotAisleLayout.compose(next, result);
  const hac = composed.aislePlan.groups.find(group => group.id === 'HAC-01');
  assert.equal(hac.rows[0].slots[2].rack.id, 'gpu-008');
  assert.equal(hac.rows[1].slots[2].rack.id, 'gpu-001');
  assert.equal(hac.rows[1].slots[2].code, 'B03');
  assert.equal(LayoutModel.validate(composed).valid, true);
});

test('PDU power follows the RD labels and cannot be manually overridden', () => {
  const html = HotAisleRenderer.html(state, null, false);
  assert(html.includes('135 kW') && html.includes('24 kW') && html.includes('22 kW'));
  assert(!html.includes('RD未标注'));
  assert(!html.includes('PDU功率</span><span class="ha-rack-pdu">待确认'));
  const changed = copy(grids);
  const sheet = changed[LayoutRecommendation.LAYOUT_SHEET];
  setFields(sheet, findCode(sheet, 'A03'), { ...getFields(sheet, findCode(sheet, 'A03')), pdu: 160 });
  const r = LayoutRecommendation.parseWorkbookRows(changed, state, result);
  assert.equal(r.valid, true, JSON.stringify(r.errors));
  assert.equal(r.rackUpdates['gpu-001'].pduCapacityKw, 160);
  const cleared = copy(grids);
  const s2 = cleared[LayoutRecommendation.LAYOUT_SHEET];
  setFields(s2, findCode(s2, 'A02'), { ...getFields(s2, findCode(s2, 'A02')), pdu: 50 });
  const r2 = LayoutRecommendation.parseWorkbookRows(cleared, state, result);
  assert.equal(r2.valid, true, JSON.stringify(r2.errors));
  assert.equal(r2.rackUpdates['oob-161'] ? r2.rackUpdates['oob-161'].pduCapacityKw : Object.values(r2.rackUpdates)[0].pduCapacityKw, 50);
});

test('duplicate cell code is tolerated, but a missing rack is rejected as BOM mismatch', () => {
  const dup = copy(grids);
  const dg = dup[LayoutRecommendation.LAYOUT_SHEET];
  setFields(dg, findCode(dg, 'B03'), getFields(dg, findCode(dg, 'A03')));
  const d = LayoutRecommendation.parseWorkbookRows(dup, state, result);
  assert.equal(d.valid, true, JSON.stringify(d.errors));

  const miss = copy(grids);
  const mg = miss[LayoutRecommendation.LAYOUT_SHEET];
  setFields(mg, findCode(mg, 'B03'), { code: '', equip: '', rated: '', pdu: '' });
  const m = LayoutRecommendation.parseWorkbookRows(miss, state, result);
  assert.equal(m.valid, false);
  assert(m.errors.some(error => error.includes('落位设备清单与 BOM 不一致')));

  const movedService = copy(grids);
  const sg = movedService[LayoutRecommendation.LAYOUT_SHEET];
  const q1 = findCode(sg, 'Q01'); const q2 = findCode(sg, 'Q02');
  const f1 = getFields(sg, q1); setFields(sg, q1, getFields(sg, q2)); setFields(sg, q2, f1);
  const s = LayoutRecommendation.parseWorkbookRows(movedService, state, result);
  assert.equal(s.valid, true, JSON.stringify(s.errors));
});

test('stale BOM fingerprint, model/rated edits and malformed fields are rejected', () => {
  const stale = copy(result);
  stale.input.projectName = '另一个已经变化的 BOM';
  const old = LayoutRecommendation.parseWorkbookRows(grids, state, stale);
  assert.equal(old.valid, false);
  assert(old.errors.some(error => error.includes('指纹')));
  assert.equal(old.groups, undefined);

  const invalid = copy(grids);
  const bad = invalid[LayoutRecommendation.LAYOUT_SHEET];
  const a = getFields(bad, findCode(bad, 'A03'));
  setFields(bad, findCode(bad, 'A03'), { ...a, equip: 'NVL72 01 · SN9999' });
  const b = getFields(bad, findCode(bad, 'A04'));
  setFields(bad, findCode(bad, 'A04'), { ...b, rated: 999 });
  const c = getFields(bad, findCode(bad, 'A05'));
  setFields(bad, findCode(bad, 'A05'), { ...c, pdu: '很强' });
  const e = getFields(bad, findCode(bad, 'A06'));
  setFields(bad, findCode(bad, 'A06'), { ...e, code: 'A06 没有分隔' });
  const r = LayoutRecommendation.parseWorkbookRows(invalid, state, result);
  assert.equal(r.valid, false);
  assert(r.errors.some(error => error.includes('落位设备清单与 BOM 不一致')));
  assert(r.errors.some(error => error.includes('PDU 功率应为正 kW 数值')));
  assert(r.errors.some(error => error.includes('机柜编号必须是')));
});

test('free placement allows racks in any 30-slot position with blanks and still verifies BOM list', () => {
  const wide = LayoutRecommendation.buildRecommended(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 30, rackUHeight: 48 });
  const book = readGrids(LayoutRecommendation.exportWorkbook(wide, result));
  const sheet = copy(book.grids[LayoutRecommendation.LAYOUT_SHEET]);
  // Clear A04, move A04 GPU to A13, move A11 SpX to A25 (both beyond the 12 planned rows).
  const a04 = findCode(sheet, 'A04');
  const a04Fields = getFields(sheet, a04);
  setFields(sheet, a04, { code: 'A04', equip: '', rated: '', pdu: '' });
  const a13 = findCode(sheet, 'A13');
  setFields(sheet, a13, { ...a04Fields, code: 'A13' });
  const a11 = findCode(sheet, 'A11');
  const a11Fields = getFields(sheet, a11);
  setFields(sheet, a11, { code: 'A11', equip: '', rated: '', pdu: '' });
  const a25 = findCode(sheet, 'A25');
  setFields(sheet, a25, { ...a11Fields, code: 'A25' });
  const grids2 = { [LayoutRecommendation.LAYOUT_SHEET]: sheet };
  const parsed = LayoutRecommendation.parseWorkbookRows(grids2, wide, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.freePlacement.active, true);
  assert.equal(parsed.changed, 2);
  assert.ok(parsed.verified.racks > 0);
  const next = copy(wide);
  next.freePlacement = parsed.freePlacement;
  const composed = HotAisleLayout.compose(next, result);
  const hac = composed.aislePlan.groups.find(group => group.id === 'HAC-01');
  assert.equal(hac.rows[0].slots[12].rack.equipmentSummary.includes('GB300 NVL72'), true);
  assert.equal(hac.rows[0].slots[24].rack.equipmentSummary, 'GS0 · SN5610 ×8');
  assert.equal(LayoutModel.validate(composed).valid, true);
  const allPlaced = composed.aislePlan.groups.flatMap(group => group.rows).flatMap(row => row.slots.filter(slot => slot.rack).map(slot => slot.rack.id));
  assert.equal(allPlaced.length, composed.racks.filter(rack => rack.type !== 'cdu').length);
  assert.equal(new Set(allPlaced).size, allPlaced.length);

  const missing = copy(grids2);
  const ms = missing[LayoutRecommendation.LAYOUT_SHEET];
  setFields(ms, findCode(ms, 'A13'), { code: 'A13', equip: '', rated: '', pdu: '' });
  const bad = LayoutRecommendation.parseWorkbookRows(missing, wide, result);
  assert.equal(bad.valid, false);
  assert(bad.errors.some(error => error.includes('落位设备清单与 BOM 不一致')));
});


test('simplified worksheet omits the top block-header and right/left count rows and round-trips', () => {
  assert(!grid.flat().some(value => String(value).includes('柜位/排')));
  assert(!grid.flat().some(value => String(value).startsWith('左列实际机柜数')));
  const parsed = LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, JSON.stringify(parsed.errors));
  assert.equal(parsed.changed, 0);
  assert.deepEqual(parsed.columnRackCounts || {}, {});
});
