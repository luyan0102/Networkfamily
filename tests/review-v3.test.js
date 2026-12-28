const assert = require('node:assert/strict');

global.fflate = require('../js/fflate.js');
const XLSX = require('../js/xlsx.full.min.js');
global.XLSX = XLSX;
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js', 'rack-u-layout.js', 'data-hall.js']) {
  require('../js/' + file);
}

function buildInput() {
  return { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
}

function buildBase() {
  const result = global.BOMEngine.calculate(buildInput());
  return { result, layout: global.LayoutRecommendation.buildRecommended(result) };
}

function test(name, fn) {
  fn();
  console.log('PASS ' + name);
}

test('free placement rejects merged rack with stale power and missing HAC support', () => {
  const { result, layout } = buildBase();
  const bytes = global.LayoutRecommendation.exportWorkbook(layout, result);
  const workbook = XLSX.read(bytes, { type: 'array' });
  const grids = {};
  workbook.SheetNames.forEach((name) => {
    grids[name] = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' });
  });
  const sheet = grids[global.LayoutRecommendation.LAYOUT_SHEET];
  const find = (code) => {
    for (let row = 0; row < sheet.length; row += 1) {
      for (let col = 0; col < (sheet[row] || []).length; col += 1) if (sheet[row][col] === code) return { row, col };
    }
    throw new Error('missing code ' + code);
  };
  const a01 = find('A01');
  const c01 = find('C01');
  sheet[a01.row][a01.col + 1] = String(sheet[a01.row][a01.col + 1]).replace('×4', '×8');
  for (let offset = 0; offset < 4; offset += 1) sheet[c01.row][c01.col + offset] = '';
  const parsed = global.LayoutRecommendation.parseWorkbookRows(grids, layout, result);
  assert.equal(parsed.valid, true, parsed.errors.join('; '));
  const next = JSON.parse(JSON.stringify(layout));
  next.racks = next.racks.filter((rack) => !(parsed.removedRackIds || []).includes(rack.id) || rack.type === 'cdu');
  if (parsed.rackUpdates) next.racks = next.racks.map((rack) => parsed.rackUpdates[rack.id] ? Object.assign({}, rack, parsed.rackUpdates[rack.id]) : rack);
  if (parsed.newRacks?.length) next.racks = next.racks.concat(parsed.newRacks);
  next.freePlacement = Object.assign({ active: true }, parsed.freePlacement);
  delete next.placement;
  if (parsed.columnRackCounts) next.columnRackCounts = parsed.columnRackCounts;
  const candidate = global.HotAisleLayout.compose(next, result);
  const validation = global.LayoutModel.validate(candidate);
  assert.equal(validation.valid, false);
  const keys = validation.errors.map((error) => error.key);
  assert.ok(keys.includes('rack-power-mismatch'), JSON.stringify(validation.errors));
  assert.ok(keys.includes('support-not-per-hac'), JSON.stringify(validation.errors));
});

test('free placement rejects abnormal GPU quantity per rack even without a real Data Hall', () => {
  const { layout } = buildBase();
  const state = JSON.parse(JSON.stringify(layout));
  state.freePlacement = { active: true };
  delete state.placement;
  const gpuRack = state.racks.find((rack) => rack.type === 'gpu');
  gpuRack.components[0].qty = 71;
  const validation = global.LayoutModel.validate(state);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((error) => error.key === 'gpu-rack-count'), JSON.stringify(validation.errors));
});

test('free placement rejects moving a support rack to another HAC', () => {
  const { result, layout } = buildBase();
  const state = JSON.parse(JSON.stringify(layout));
  const ethRack = state.racks.find((rack) => rack.type === 'eth' && rack.groupId === 'HAC-01');
  const snapshot = {};
  state.aislePlan.groups.forEach((group) => {
    const lists = [0, 1].map((rowIndex) => (group.rows[rowIndex].slots || []).map((slot) => slot && !slot.placeholder && slot.rack ? slot.rack.id : null));
    snapshot[group.id] = { columns: Math.max(1, lists[0].length, lists[1].length), rows: { A: lists[0], B: lists[1] } };
  });
  Object.values(snapshot).forEach((group) => {
    ['A', 'B'].forEach((side) => group.rows[side].forEach((id, index) => { if (id === ethRack.id) group.rows[side][index] = null; }));
  });
  const target = snapshot['HAC-02'];
  target.columns += 1;
  target.rows.A.push(ethRack.id);
  target.rows.B.push(null);
  state.freePlacement = { active: true, capacity: target.columns, groups: snapshot };
  delete state.placement;
  const candidate = global.HotAisleLayout.compose(state, result);
  const validation = global.LayoutModel.validate(candidate);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((error) => error.key === 'support-not-per-hac'), JSON.stringify(validation.errors));
});

test('black-filled slot rows are preserved as blocked positions with sequential codes and black export', () => {
  const input = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
  const result = global.BOMEngine.calculate(input);
  const state = global.LayoutRecommendation.buildRecommended(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 30, rackUHeight: 48 });
  const originalBytes = global.LayoutRecommendation.exportWorkbook(state, result);
  const workbook = XLSX.read(originalBytes, { type: 'array' });
  const grids = {};
  workbook.SheetNames.forEach((name) => {
    grids[name] = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' });
  });
  const fakeSheet = {};
  for (const row of [26, 27]) for (const col of [10, 11, 12, 13]) {
    fakeSheet[XLSX.utils.encode_cell({ r: row, c: col })] = { s: { patternType: 'solid', fgColor: { rgb: '000000' } } };
  }
  const parsed = global.LayoutRecommendation.parseWorkbookRows(grids, state, result, { sheets: { 竖放布局: fakeSheet } });
  assert.equal(parsed.valid, true, parsed.errors.join('; '));
  assert.deepEqual(parsed.freePlacement.groups['HAC-02'].blocked, { A: [25, 26], B: [] });
  const next = JSON.parse(JSON.stringify(state));
  next.freePlacement = Object.assign({ active: true }, parsed.freePlacement);
  delete next.placement;
  const composed = global.HotAisleLayout.compose(next, result);
  const group = composed.aislePlan.groups.find((item) => item.id === 'HAC-02');
  assert.deepEqual(group.rows[0].slots.slice(24, 29).map((slot) => slot.code), ['C25', '', '', 'C26', 'C27']);
  assert.deepEqual(group.rows[0].slots.map((slot, index) => slot.blocked ? index : null).filter((index) => index !== null), [25, 26]);
  const roundtripBytes = global.LayoutRecommendation.exportWorkbook(composed, result);
  const roundtrip = XLSX.read(roundtripBytes, { type: 'array', cellStyles: true });
  const cell1 = roundtrip.Sheets['竖放布局']['K27'];
  const cell2 = roundtrip.Sheets['竖放布局']['K28'];
  assert(cell1 && cell1.s && cell1.s.patternType === 'solid' && /000000/.test(String(cell1.s.fgColor?.rgb || '')));
  assert(cell2 && cell2.s && cell2.s.patternType === 'solid' && /000000/.test(String(cell2.s.fgColor?.rgb || '')));
});

test('mixed OOB/leaf racks retain S0 components in simplified equipment summaries', () => {
  const rack = {
    id: 'oob-mixed', type: 'oob', label: '混合柜',
    components: [
      { label: '融合 CI Leaf (SN5610)', model: 'SN5610', qty: 1, unit: '台', role: '南北向 TAN Leaf', roleCode: 'S0' },
      { label: 'OOB Leaf (SN2201)', model: 'SN2201', qty: 1, unit: '台', role: 'OOB管理 Leaf', roleCode: 'MS0' }
    ]
  };
  global.HotAisleLayout.annotateNetworkRoles({ racks: [rack] });
  assert.equal(global.HotAisleLayout.equipmentTextFor(rack), 'S0 · SN5610 ×1 / MS0 · SN2201 ×1');
});

console.log('5 review-v3 checks passed');
