const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
const XLSX = require('../js/xlsx.full.min.js');
for (const file of [
  'xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js',
  'hot-aisle-renderer.js', 'rack-u-layout.js', 'asset-register.js'
]) require('../js/' + file);

let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }

const result = global.BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
const state = global.LayoutRecommendation.buildRecommended(result);
const rackById = id => state.racks.find(rack => rack.id === id);

test('network role coding covers east-west, south-north, border, OOB and server management trees', () => {
  const cases = [
    ['东西向 Leaf', '', 'GS0'], ['Spectrum SN5610 · Compute Leaf', '', 'GS0'],
    ['东西向 Spine', '', 'GS1'], ['Spectrum SN5610 · Compute Spine', '', 'GS1'],
    ['东西向 SuperSpine / Core', '', 'GS2'], ['SuperSpine / Core', '', 'GS2'],
    ['南北向 TAN Leaf', '融合 CI Leaf (SN5610)', 'S0'], ['HPS Leaf (SN5610)', '', 'S0'],
    ['Control Leaf (SN5610)', '', 'S0'], ['南北向 Spine', '', 'S1'], ['HPS Spine (SN5610)', '', 'S1'],
    ['Control Spine (SN5610)', '', 'S1'], ['共享核心', 'Shared CI / HPS Common Core', 'S2'],
    ['南北向 Border Leaf', '', 'border'], ['Border Leaf · 互联网（SN4700）', '', 'border'],
    ['OOB管理 Leaf', 'OOB Leaf (SN2201)', 'MS0'], ['OOB管理 Core Pod Leaf', '', 'MS0'],
    ['OOB管理扩展', 'OOB for OOB', 'MS0'], ['OOB管理 Spine', 'OOB Spine (SN4700)', 'MS1'],
    ['OOB管理 Core', 'OOB Core (SN5610)', 'MS2'],
    ['SN2201 机架内 TOR（随柜附带）', 'SN2201 随柜附带管理口', 'BS0'],
    ['服务器 / OBJ&CP 管理 Leaf', '', 'BS0'], ['GPU', 'GB300 NVL72', '']
  ];
  for (const [role, label, expected] of cases) {
    assert.equal(global.HotAisleLayout.roleCodeFor(label, role), expected, `${role} / ${label}`);
  }
  assert.equal(global.HotAisleLayout.roleDisplayLabel('东西向 Spine', 'GS1'), 'GS1 东西向 Spine');
  assert.equal(global.HotAisleLayout.roleDisplayLabel('Border Leaf · 专线', 'border'), 'border Border Leaf · 专线');
});

test('layout planning components and equipment summaries contain network role codes', () => {
  assert(rackById('spx-113').components.some(c => c.label.includes('Compute Leaf') && c.roleCode === 'GS0' && c.role === '东西向 Leaf'));
  assert(rackById('spx-113').equipmentSummary === 'GS0 · SN5610 ×8');
  assert(rackById('eth-161').components[0].roleCode === 'S0');
  assert(rackById('eth-161').equipmentSummary === 'S0 · SN5610 ×4');
  assert(rackById('oob-172').components.some(c => c.roleCode === 'MS0'));
  assert(rackById('oob-172').components.some(c => c.roleCode === 'MS1'));
  assert(rackById('oob-172').equipmentSummary === 'MS0 · SN2201 ×4 / MS1 · SN4700 ×1');
  assert(rackById('core-182').components.some(c => c.roleCode === 'border'));
  assert(rackById('core-182').equipmentSummary === 'border · SN5610 ×1 / SN4700 ×1 / 防火墙 ×1');
  assert(rackById('hps-183').equipmentSummary === 'S0 · SN5610 ×1 / HPS 服务器（2×400G） ×16');
  assert(rackById('app-187').equipmentSummary === 'S0 · SN5610 ×1 / 普通服务器（200G×2） ×16');
  assert(rackById('gpu-001').components.some(c => /随柜附带管理口/.test(c.label) && c.roleCode === 'BS0'));
  const eastSpine = state.racks.find(r => r.type === 'spx' && r.corePod);
  assert(eastSpine?.components[0].roleCode === 'GS1' && eastSpine.equipmentSummary === 'GS1 · SN5610 ×8');
  const allCodes = new Set(state.racks.flatMap(r => r.components || []).map(c => c.roleCode).filter(Boolean));
  for (const code of ['GS0', 'GS1', 'S0', 'MS0', 'MS1', 'MS2', 'border', 'BS0']) assert(allCodes.has(code), `layout contains ${code}`);
  const html = global.HotAisleRenderer.html(state, rackById('eth-161'));
  assert(html.includes('S0 · SN5610'));
});

test('recommendation Excel and parser round-trip role-coded equipment text', () => {
  const bytes = global.LayoutRecommendation.exportWorkbook(state, result);
  const wb = XLSX.read(bytes, { type: 'array' });
  const grids = {};
  wb.SheetNames.forEach(name => { grids[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' }); });
  const flat = grids[global.LayoutRecommendation.LAYOUT_SHEET].flat().join('\n');
  for (const code of ['GS0', 'GS1', 'S0', 'MS0', 'MS1', 'border']) assert(flat.includes(code), `planning Excel contains ${code}`);
  const parsed = global.LayoutRecommendation.parseWorkbookRows(grids, state, result);
  assert.equal(parsed.valid, true, parsed.errors.join('; '));
  assert.equal(parsed.changed, 0);
  assert.equal(parsed.positioned, 208);
});

test('asset register and RackLayout expose device type + network role codes', () => {
  const reg = global.RackAssetRegister.build(state, { result });
  const byCode = code => reg.assets.find(asset => asset.roleCode === code);
  assert.equal(byCode('GS0').role, 'GS0 东西向 Leaf');
  assert.equal(byCode('S0').role, 'S0 南北向 TAN Leaf');
  assert.equal(byCode('MS0').role, 'MS0 OOB管理 Leaf');
  assert.equal(byCode('MS1').role, 'MS1 OOB管理 Spine');
  assert.equal(byCode('MS2').role, 'MS2 OOB管理 Core');
  assert.equal(byCode('border').role.startsWith('border '), true);
  assert.equal(byCode('BS0').role.startsWith('BS0 '), true);
  assert.equal(reg.assets.filter(asset => asset.role === 'HPS 服务器').length > 0, true);
  assert.equal(reg.assets.filter(asset => asset.role === '普通服务器').length > 0, true);

  const reference = global.RackAssetRegister.referenceData(state, { projectName: 'Role Test' });
  const netSpace = reference.rackSpaces.find(space => space.roleCode === 'S0');
  assert(netSpace && netSpace.deviceType === 'SN5610' && /S0 南北向 TAN Leaf/.test(netSpace.roleLabel));
  const wb = XLSX.read(Buffer.from(global.RackAssetRegister.workbook(state, { projectName: 'Role Test' })), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets.RackSpace, { header: 1 });
  assert(rows.some(row => /S0 · SN5610/.test(String(row[10]))), 'RackSpace includes role code + device type');
  assert.equal(rows[0][13], '网络角色');
  assert(rows.some(row => row[13] === 'S0'), 'RackSpace 网络角色 column');

  const rackHtml = global.RackULayout.html(state, { selectedId: 'eth-161' });
  assert(rackHtml.includes('网络角色：'));
  assert(rackHtml.includes('data-u-role-code="S0"'));
  assert(rackHtml.includes('GS0') && rackHtml.includes('MS0') && rackHtml.includes('BS0'));
  const oobHtml = global.RackULayout.html(state, { selectedId: 'oob-172' });
  assert(oobHtml.includes('data-u-role-code="MS0"') && oobHtml.includes('data-u-role-code="MS1"'));
});

console.log(`${done} network role tests passed`);
