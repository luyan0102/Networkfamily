'use strict';
const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'engine-ib.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js', 'data-hall.js']) require('../js/' + file);
const XLSX = require('../js/xlsx.full.min.js');
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }
const baseInput = { platform: 'gb300', networkType: 'roce', projectName: 'integrity', racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], switchModel: 'SN5610' };
const result = BOMEngine.calculate(baseInput);
result.networkType = 'roce'; result.revision = 1;
function findSlot(state, rackId) {
  for (const group of state.aislePlan.groups) {
    for (let rowIndex = 0; rowIndex < group.rows.length; rowIndex += 1) {
      const row = group.rows[rowIndex];
      for (let slotIndex = 0; slotIndex < row.slots.length; slotIndex += 1) {
        const slot = row.slots[slotIndex];
        if (slot.rack && slot.rack.id === rackId) return { group, rowIndex, row, slotIndex, slot };
      }
    }
  }
  return null;
}


test('negative/zero/non-finite PDU values are rejected without mutating the draft', () => {
  const state = LayoutRecommendation.buildRecommended(result);
  const before = JSON.stringify(state.racks.find((rack) => rack.id === 'gpu-001').pduCapacityKw);
  const wb = XLSX.read(LayoutRecommendation.exportWorkbook(state, result), { type: 'buffer' });
  const sheetName = LayoutRecommendation.LAYOUT_SHEET;
  const baseGrid = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, raw: true, blankrows: true, defval: '' });
  let codeRow = -1; let codeCol = -1;
  for (let r = 0; r < baseGrid.length && codeRow < 0; r += 1) {
    const col = (baseGrid[r] || []).indexOf('A03');
    if (col >= 0) { codeRow = r; codeCol = col; }
  }
  assert(codeRow > 0 && codeCol >= 0);
  for (const bad of [-5, '-0.1', 0, NaN, Infinity, 'abc']) {
    const grid = JSON.parse(JSON.stringify(baseGrid));
    grid[codeRow][codeCol + 3] = bad;
    const parsed = LayoutRecommendation.parseWorkbookRows({ [sheetName]: grid }, state, result);
    assert.equal(parsed.valid, false, `PDU ${String(bad)} must be rejected`);
    assert(parsed.errors.some((error) => /PDU 功率/.test(error)), JSON.stringify(parsed.errors));
  }
  assert.equal(JSON.stringify(state.racks.find((rack) => rack.id === 'gpu-001').pduCapacityKw), before);
});

test('rowLetter boundaries Z→AA, AZ→BA, EZ→FA', () => {
  assert.equal(LayoutRecommendation.rowLetter(25), 'Z');
  assert.equal(LayoutRecommendation.rowLetter(26), 'AA');
  assert.equal(LayoutRecommendation.rowLetter(51), 'AZ');
  assert.equal(LayoutRecommendation.rowLetter(52), 'BA');
  assert.equal(LayoutRecommendation.rowLetter(155), 'EZ');
  assert.equal(LayoutRecommendation.rowLetter(156), 'FA');
});

test('20 rows × 11 capacity uses aisle slots; CDU does not consume row capacity', () => {
  const state = LayoutRecommendation.buildRecommended(result);
  const real = JSON.parse(JSON.stringify(state));
  real.rowLedger = Array.from({ length: 20 }, (_, i) => ({ id: String(i + 1), maxRacks: 11 }));
  real.settings.rows = real.rowLedger.map((row) => ({ id: row.id, label: 'Row ' + row.id, maxRacks: 11 }));
  real.settings.maxRacksPerRow = 11;
  const validation = LayoutModel.validate(real);
  assert.equal(validation.errors.filter((e) => e.key === 'row-capacity').length, 0, JSON.stringify(validation.errors));
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
  assert.equal(LayoutModel.geometry(state).length, state.racks.filter((r) => r.type !== 'cdu').length);
  assert.equal(LayoutModel.geometry(state).every((place) => place.groupId && place.slotIndex >= 0), true);
});

test('moveRack updates canonical aisle placement and preserves rack payload', () => {
  const state = LayoutRecommendation.buildRecommended(result);
  const original = state.racks.find((rack) => rack.id === 'gpu-001');
  const payloadBefore = JSON.stringify({ comp: original.components, power: original.power, pdu: original.pduCapacityKw, type: original.type });
  const moved = LayoutModel.moveRack(state, 'gpu-001', 'DH-01', '3', 1);
  const composed = HotAisleLayout.compose(moved, result);
  const loc = findSlot(composed, 'gpu-001');
  assert.equal(loc.group.id, 'HAC-02');
  assert.equal(loc.slot.code, 'C01');
  assert.equal(loc.slot.rack.rowId, '3');
  assert.equal(loc.slot.rack.position, 1);
  assert.equal(JSON.stringify({ comp: loc.slot.rack.components, power: loc.slot.rack.power, pdu: loc.slot.rack.pduCapacityKw, type: loc.slot.rack.type }), payloadBefore);
  assert.equal(composed.status.valid, true, JSON.stringify(composed.status.errors));
  const book = XLSX.read(LayoutRecommendation.exportWorkbook(composed, result), { type: 'buffer' });
  const grid = XLSX.utils.sheet_to_json(book.Sheets[LayoutRecommendation.LAYOUT_SHEET], { header: 1, raw: true, blankrows: true, defval: '' });
  let foundC01 = false;
  for (const row of grid) {
    const c01 = (row || []).indexOf('C01');
    if (c01 > 0 && String(row[c01 + 1] || '').includes('GB300 NVL72')) foundC01 = true;
  }
  assert(foundC01);
});

test('moveRack crosses HAC and Data Hall with consistent site fields', () => {
  const site = {
    buildings: [
      { name: 'DC1', rooms: [{ name: '101', columns: 10, racksPerColumn: 11, rackUHeight: 48 }] },
      { name: 'DC2', rooms: [{ name: '201', columns: 10, racksPerColumn: 11, rackUHeight: 48 }] }
    ]
  };
  const state = LayoutRecommendation.buildRecommended(result, site);
  const source = findSlot(state, 'gpu-001');
  const target = (() => {
    for (const group of state.aislePlan.groups) {
      if (group.siteHallCode === source.group.siteHallCode) continue;
      for (let rowIndex = 0; rowIndex < group.rows.length; rowIndex += 1) {
        const row = group.rows[rowIndex];
        for (let slotIndex = 0; slotIndex < row.slots.length; slotIndex += 1) {
          const slot = row.slots[slotIndex];
          if (slot.rack && slot.rack.type === 'gpu') return { group, rowIndex, slotIndex, slot };
        }
      }
    }
    return null;
  })();
  assert.ok(target, 'second Data Hall has a GPU rack');
  const targetRackId = target.slot.rack.id;
  const moved = LayoutModel.moveRack(state, 'gpu-001', target.slot.rack.roomId, target.slot.rack.rowId, target.slot.rack.position, {
    groupId: target.group.id, rowIndex: target.rowIndex, slotIndex: target.slotIndex
  });
  const composed = HotAisleLayout.compose(moved, result);
  const placed = findSlot(composed, 'gpu-001');
  const swapped = findSlot(composed, targetRackId);
  assert.equal(placed.group.id, target.group.id);
  assert.equal(placed.group.siteHallCode, target.group.siteHallCode);
  assert.equal(placed.slot.rack.siteHallCode, target.group.siteHallCode);
  assert.equal(placed.slot.rack.rackCode, placed.slot.code);
  assert.equal(placed.slot.rack.rowId, placed.row.ledgerRowId);
  assert.equal(placed.slot.rack.position, placed.slotIndex + 1);
  assert.equal(swapped.group.id, source.group.id);
  assert.equal(swapped.slot.rack.siteHallCode, source.group.siteHallCode);
  assert.equal(composed.status.valid, true, JSON.stringify(composed.status.errors));
});

test('power and PDU are unified across recommendation and default/manual paths', () => {
  for (const racks of [21, 896]) {
    const r = BOMEngine.calculate({ ...baseInput, racks });
    r.networkType = 'roce'; r.revision = 1;
    const rec = LayoutRecommendation.buildRecommended(r, { dataHallCount: 8, columnsPerHall: 40, racksPerColumn: 20, rackUHeight: 48 });
    const manual = HotAisleLayout.compose(LayoutModel.defaultState(r, LayoutRecommendation.baselineSettings(r)), r);
    const recTotal = rec.racks.reduce((sum, rack) => sum + Number(rack.power || 0), 0);
    const manualTotal = manual.racks.reduce((sum, rack) => sum + Number(rack.power || 0), 0);
    assert.equal(Math.round(recTotal * 100), Math.round(manualTotal * 100), `rack ${racks}`);
    for (const rack of rec.racks) {
      const other = manual.racks.find((item) => item.id === rack.id);
      assert.ok(other, rack.id);
      assert.equal(rack.power, other.power, `${racks}/${rack.id} power`);
      assert.equal(rack.pduCapacityKw, other.pduCapacityKw, `${racks}/${rack.id} pdu`);
    }
  }
});

test('large scale numbering has no illegal rack codes', () => {
  for (const racks of [896, 1792]) {
    const r = BOMEngine.calculate({ ...baseInput, racks });
    r.networkType = 'roce'; r.revision = 1;
    const state = LayoutRecommendation.buildRecommended(r, { dataHallCount: 8, columnsPerHall: 48, racksPerColumn: 16, rackUHeight: 48 });
    const entries = state.aislePlan.groups.flatMap((group) => group.rows.flatMap((row) => row.slots.filter((slot) => slot.rack).map((slot) => ({ hall: group.siteHallCode || '', code: slot.rack.rackCode }))));
    const illegal = entries.filter((entry) => !/^[A-Z]{1,2}\d{2}$/.test(entry.code));
    assert.equal(illegal.length, 0, `${racks}: ${illegal.slice(0, 5)}`);
    const keys = entries.map((entry) => `${entry.hall}|${entry.code}`);
    assert.equal(new Set(keys).size, keys.length, `${racks} codes unique within each hall`);
  }
});

test('custom rack IDs survive HTML/SVG rendering without sanitized collisions', () => {
  const state = LayoutRecommendation.buildRecommended(result);
  state.racks[0].id = '机柜 A/01';
  state.racks[1].id = '机柜-A-01';
  state.aislePlan.groups[0].rows[0].slots[0].rack.id = '机柜 A/01';
  state.aislePlan.groups[0].rows[0].slots[1].rack.id = '机柜-A-01';
  const html = HotAisleRenderer.html(state, null, false);
  assert(html.includes('data-rack-id="机柜 A/01"'));
  assert(html.includes('data-rack-id="机柜-A-01"'));
  assert(!html.includes('data-rack-id="-------01"'));
  const svg = HotAisleRenderer.svg(state, null, false);
  assert(svg.includes('data-rack-id="机柜 A/01"'));
  assert(svg.includes('data-rack-id="机柜-A-01"'));
  state.racks[2].id = '" onfocus="globalThis.x=1';
  state.aislePlan.groups[0].rows[0].slots[2].rack.id = '" onfocus="globalThis.x=1';
  const safe = HotAisleRenderer.html(state, null, false);
  assert(!/ onfocus="globalThis/.test(safe));
  assert(safe.includes('&quot; onfocus=&quot;globalThis.x=1'));
});

test('real Data Hall depth is a hard bound; row ledger rebuilds and undeclared rows fail', () => {
  const hall = DataHall.template();
  hall.metadata = { version: 1, surveyBy: 'tester', surveyDate: '2026-12-21' };
  hall.evidence = { source: 'site-survey', confirmedBy: 'tester', note: 'real' };
  hall.space.depthMm = 14000;
  hall.utilities.itPowerMw = 100; hall.utilities.coolingMw = 100;
  hall.rows = Array.from({ length: 34 }, (_, i) => ({ id: `R${i + 1}`, label: `Row ${i + 1}`, maxRacks: 16 }));
  const tooShallow = LayoutModel.defaultState(result, DataHall.toRackSettings(hall));
  assert.ok(tooShallow.status.errors.some((e) => e.key === 'room-depth-short'), JSON.stringify(tooShallow.status.errors));
  hall.space.depthMm = 50000;
  const valid = LayoutModel.defaultState(result, DataHall.toRackSettings(hall));
  assert.equal(valid.status.valid, true, JSON.stringify(valid.status.errors));
  assert.equal(valid.rowLedger.length, 34);
  const restored = JSON.parse(JSON.stringify(valid));
  restored.rowLedger = [];
  restored.settings.dataHall = hall;
  LayoutModel.normalize(restored);
  assert.equal(restored.rowLedger.length, 34);
  assert.equal(restored.status.valid, true, JSON.stringify(restored.status.errors));
  const ghost = JSON.parse(JSON.stringify(valid));
  ghost.aislePlan.groups[0].rows[0].ledgerRowId = 'GHOST';
  ghost.aislePlan.groups[0].rows[0].slots[0].rack.rowId = 'GHOST';
  const ghostCheck = LayoutModel.validate(ghost);
  assert.ok(ghostCheck.errors.some((e) => e.key === 'row-undeclared'), JSON.stringify(ghostCheck.errors));
});


test('P2 scale matrix validates device conservation, row capacity and hall-local codes', () => {
  const cases = [
    ['roce', BOMEngine, 'roce', 21], ['roce', BOMEngine, 'roce', 33], ['roce', BOMEngine, 'roce', 112],
    ['roce', BOMEngine, 'roce', 145], ['roce', BOMEngine, 'roce', 147], ['roce', BOMEngine, 'roce', 231],
    ['roce', BOMEngine, 'roce', 896], ['ib', BOMEngineIB, 'ib', 112]
  ];
  for (const [name, engine, networkType, racks] of cases) {
    const input = Object.assign({}, baseInput, { racks, platform: 'gb300', networkType });
    delete input.appServerGroups;
    const r = engine.calculate({ hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], switchModel: 'SN5610', racks });
    r.networkType = networkType; r.revision = 1;
    const state = LayoutRecommendation.buildRecommended(r);
    state.settings.sitePowerMw = 1000;
    state.settings.coolingMw = 1000;
    state.status = LayoutModel.validate(state);
    assert.equal(state.status.valid, true, `${name}${racks}: ${JSON.stringify(state.status.errors.map((e) => e.key))}`);
    const entries = state.aislePlan.groups.flatMap((group) => group.rows.flatMap((row) => row.slots.filter((slot) => slot.rack).map((slot) => ({ hall: group.siteHallCode || '', code: slot.rack.rackCode, id: slot.rack.id }))));
    assert.equal(entries.length, state.racks.filter((rack) => rack.type !== 'cdu').length, `${name}${racks} placed all non-CDU racks`);
    assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length, `${name}${racks} unique rack ids`);
    assert(entries.every((entry) => /^[A-Z]{1,2}\d{2}$/.test(entry.code)), `${name}${racks} legal rack codes`);
    assert.equal(new Set(entries.map((entry) => `${entry.hall}|${entry.code}`)).size, entries.length, `${name}${racks} hall-local unique codes`);
    assert.equal(state.racks.filter((rack) => rack.type === 'gpu').length, r.arch.racks, `${name}${racks} GPU racks conserved`);
    assert.equal(state.racks.filter((rack) => rack.type === 'gpu').length * 72, state.backbone.gpus, `${name}${racks} GPU count conserved`);
    assert(state.racks.every((rack) => Number.isFinite(Number(rack.power)) && (rack.pduCapacityKw === null || rack.pduCapacityKw === undefined || Number.isFinite(Number(rack.pduCapacityKw)))), `${name}${racks} finite power/PDUs`);
  }
});

console.log(`${done} layout integrity tests passed`);
