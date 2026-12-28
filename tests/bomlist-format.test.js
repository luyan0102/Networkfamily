const assert = require('node:assert/strict');
const fs = require('fs');
global.fflate = require('../js/fflate.js');
global.XLSX = require('../js/xlsx.full.min.js');
require('../js/bomlist-format.js');
for (const file of ['engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js']) require('../js/' + file);
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }
function workbookFromSheets(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return wb;
}

test('32Gb300.xlsx is recognized as GB300/RoCE/32 racks with actual TAN/HPS Leaf quantities honoured in layout', () => {
  const path = '/Users/luyan/Downloads/32Gb300.xlsx';
  if (!fs.existsSync(path)) return;
  const wb = XLSX.read(fs.readFileSync(path), { type: 'buffer' });
  const parsed = BOMListFormat.analyzeWorkbook(wb);
  assert.equal(parsed.kind, 'bomlist');
  assert.equal(parsed.rows.length, 89);
  assert.equal(parsed.format.platform, 'gb300');
  assert.equal(parsed.format.platform_supported, true);
  assert.equal(parsed.format.network_type, 'roce'); // Compute Fabric MSN5610/Spectrum-X wins over stale "IB XDR" cell
  assert.equal(parsed.format.racks, 32);
  assert.equal(parsed.format.hps_servers, 76);
  assert.equal(parsed.format.hps_port_form, '400Gx2');
  assert.equal(parsed.format.app_servers, 112);
  assert.equal(parsed.format.app_port_form, '100Gx2');
  assert.equal(parsed.format.switch_model, 'SN5610');
  assert.deepEqual(parsed.format.missing, []);
  assert.equal(parsed.questions.length, 0);
  assert.equal(BOMListFormat.looksLikeAdjustmentTemplate(wb), false);
  assert.deepEqual(parsed.format.overrides, {
    compute: { leaves: 128, spines: 36, superspines: 0 },
    converged: { ciLeaf: 24, ciSpine: 4, hpsLeaf: 4, hpsSpine: 0, cpLeaf: 2, cpSpine: 0, border: { lease: 0, internet: 2, firewall: 0 } },
    oob: { suMgmtLeaf: 64, oobSpine: 9, oobCore: 2, oobForOob: 0 }
  });
  // Engine defaults differ, but layout must use the uploaded BOMList switch quantities.
  const base = BOMEngine.calculate({ platform: 'gb300', networkType: 'roce', racks: 32, hpsServers: 76, hpsPortForm: '400Gx2', appServerGroups: [{ form: '100Gx2', qty: 112 }] });
  assert.equal(base.converged.ciLeaf, 16);
  assert.equal(base.converged.hpsLeaf, 3);
  const patched = BOMListFormat.applyOverrides(base, parsed.format.overrides);
  assert.equal(patched.bomOverrides, parsed.format.overrides);
  const rec = LayoutRecommendation.buildRecommended(patched);
  assert.equal(rec.status.valid, true, JSON.stringify(rec.status.errors));
  const comp = {};
  for (const rack of rec.racks) for (const part of rack.components || []) comp[part.label] = (comp[part.label] || 0) + part.qty;
  assert.equal(comp['融合 CI Leaf (SN5610)'], 24);
  assert.equal(comp['融合 CI Spine (SN5610)'], 4);
  assert.equal(comp['HPS Leaf (SN5610)'], 4);
  assert.equal(comp['Control Leaf (SN5610)'], 2);
  assert.equal(comp['Spectrum SN5610 · Compute Leaf'], 128);
  assert.equal(comp['Spectrum SN5610 · Two-Tier Spine'], 36);
  assert.equal(comp['OOB Leaf (SN2201)'], 64);
  assert.equal(comp['OOB Spine (SN4700)'], 9);
  assert.equal(comp['OOB Core (SN5610)'], 2);
  assert.equal(rec.aislePlan.rowLength, 12);
  assert.equal(rec.aislePlan.groups.length, 4);
  assert.equal(rec.aislePlan.groups.filter(g => g.tier === 'hac').every(g => g.rows.every(row => row.slots.length === 12)), true);
});

test('common NCP BOMList with blank Qty header, auxiliary Sheets and Spare/Subtotal parses correctly', () => {
  const wb = workbookFromSheets({
    'GB300 BOM - IB XDR': [
      ['Customer', 'Aolani'],
      ['Compute Node', 'HGX GB300 CX8'],
      ['', '', '', '', 'IB XDR'],
      ['Cat1', 'Cat2', 'OPN', 'MLNX OPN', 'Qty', 'Spare', 'Subtotal Qty', 'Description', 'Type', 'Comment'],
      ['Compute', 'Node', 'OEM-SUPPLIED', 'GB300NVL72', 2, '', 2, 'MGX GB300 NVL72', 'Server', ''],
      ['HPS', 'Leaf', 'CUSTOMER-SUPPLIED', 'STORAGE APPLIANCE', 40, 1, 41, 'Storage Appliance (2x 400GbE OSFP)', 'Server', ''],
      ['Control Plane & Obj Strg', 'Leaf', 'CUSTOMER-SUPPLIED', '', 34, '', 34, 'Control Plane Servers', 'Server', '']
    ],
    Servers: [
      ['Server Name', '', 'Configuration', 'Quantity', 'Remark'],
      ['Rafay', 'Rafay Server', 'CPU: 6530P', 4, 'Controller 3 / Agent 1'],
      ['Weka', 'HPS', 'CPU: AMD EPYC', 8, 'HPS nodes']
    ],
    Firewall: [['序号', '型号', '描述', '数量'], [1, 'FG-401G', '4 x 25G SFP28', 2]],
    'SW-TO-Firewall': [['类别', '型号', '使用数量', '', '数量小计'], ['交换机', 'RG-S6510', 2, 1, 3], ['光模块', '100G-SR4', 4, 2, 6]],
    ISP: [[1, '2条不同路由']]
  });
  const parsed = BOMListFormat.analyzeWorkbook(wb);
  const counts = {};
  parsed.rows.forEach((row) => { counts[row.extra_json.sheet] = (counts[row.extra_json.sheet] || 0) + 1; });
  assert.equal(counts['GB300 BOM - IB XDR'], 3);
  assert.equal(counts.Servers, 2);
  assert.equal(counts.Firewall, 1);
  assert.equal(counts['SW-TO-Firewall'], 2);
  assert.equal(parsed.format.platform, 'gb300');
  assert.equal(parsed.format.network_type, 'ib');
  assert.equal(parsed.format.racks, 2);
  assert.equal(parsed.format.hps_servers, 48); // 40 main + 8 Servers(HPS)
  assert.equal(parsed.format.app_servers, 38); // 34 main + 4 Servers(Rafay)
  const main = parsed.rows.find((row) => row.model === 'GB300NVL72');
  assert.equal(main.extra_json.subtotal_qty, 2);
  const hps = parsed.rows.find((row) => row.model === 'STORAGE APPLIANCE');
  assert.equal(hps.extra_json.spare_qty, 1);
  assert.equal(hps.extra_json.subtotal_qty, 41);
  const sw = parsed.rows.find((row) => row.model === 'RG-S6510');
  assert.equal(sw.qty, 2);
  assert.equal(sw.extra_json.subtotal_qty, 3);
  assert.deepEqual(parsed.format.missing, []);
});

test('multiple scenario sheets are not merged and can switch with preferredSheet', () => {
  const wb = workbookFromSheets({
    '144 Racks GB300 BOM - IB XDR': [
      ['', '', '', '', 'IB XDR'],
      ['Cat1', 'Cat2', 'OPN', 'MLNX OPN', 'Qty', 'Description', 'Type', 'Comment'],
      ['Compute', 'Node', 'OEM-SUPPLIED', 'GB300NVL72', 144, 'MGX GB300 NVL72 Integrated Rack', 'Server', ''],
      ['Control Plane', 'Leaf', 'CUSTOMER-SUPPLIED', '', 150, 'Control Plane Servers', 'Server', '']
    ],
    '16 Rack GB300': [
      ['', '', '', '', 'IB XDR'],
      ['Cat1', 'Cat2', 'OPN', 'MLNX OPN', 'Qty', 'Description', 'Type', 'Comment'],
      ['Compute', 'Node', 'OEM-SUPPLIED', 'GB300NVL72', 16, 'MGX GB300 NVL72 Integrated Rack', 'Server', '']
    ]
  });
  const auto = BOMListFormat.analyzeWorkbook(wb);
  assert.equal(auto.rows.filter((row) => row.model === 'GB300NVL72').length, 1);
  assert.equal(auto.rows.find((row) => row.model === 'GB300NVL72').qty, 144);
  assert.equal(auto.format.racks, 144);
  assert.deepEqual(auto.meta.scenario_sheets, ['144 Racks GB300 BOM - IB XDR', '16 Rack GB300']);
  assert.deepEqual(auto.meta.ignored_sheets, ['16 Rack GB300']);
  assert.equal(auto.questions[0].field_key, 'file:sheet');
  const small = BOMListFormat.analyzeWorkbook(wb, { preferredSheet: '16 Rack GB300' });
  assert.equal(small.rows.length, 1);
  assert.equal(small.rows[0].qty, 16);
  assert.equal(small.format.racks, 16);
  assert.deepEqual(small.questions, []);
  assert.deepEqual(small.format.missing.map((item) => item.field), ['hpsServers', 'appServers']);
});

test('blank Qty header inference works for NVIDIA NCP tabular format', () => {
  const wb = workbookFromSheets({
    Sheet1: [
      ['', '', '', '', 'IB XDR'],
      ['Cat1', 'Cat2', 'OPN', 'MLNX OPN', '', 'Description', 'Type', 'Comment1'],
      ['Compute', 'Node', 'OEM-SUPPLIED', 'GB300NVL72', 32, 'MGX GB300 NVL72 Integrated Rack', 'Server', ''],
      ['Converged Eth', 'Minerva', 'CUSTOMER-SUPPLIED', '', 10, '100G Minerva Server', 'Server', '']
    ]
  });
  const parsed = BOMListFormat.analyzeWorkbook(wb);
  assert.equal(parsed.rows[0].qty, 32);
  assert.equal(parsed.rows[1].qty, 10);
  assert.equal(parsed.format.platform, 'gb300');
  assert.equal(parsed.format.racks, 32);
  assert.equal(parsed.format.network_type, 'ib');
  assert.equal(parsed.format.app_servers, 10);
});

test('unrecognized style produces sheet prompt and missing required BOM Studio fields', () => {
  const wb = workbookFromSheets({ MyBom: [['Custom export'], ['Item', 'Spec'], ['Widget A', 'Model X'], ['Widget B', 'Model Y']] });
  const parsed = BOMListFormat.analyzeWorkbook(wb);
  assert(parsed.questions.some((q) => q.field_key === 'sheet:MyBom:format'));
  assert.deepEqual(parsed.format.missing.map((item) => item.field), ['platform', 'racks', 'networkType', 'hpsServers', 'appServers']);
  const draft = { platform: '', networkType: '', racks: '', hpsServers: '', appServers: '', hpsPortForm: '400Gx2', appPortForm: '200Gx2', switchModel: 'SN5610' };
  assert(BOMListFormat.validateDraft(draft).length >= 5);
  const filled = { ...draft, platform: 'gb300', networkType: 'roce', racks: '16', hpsServers: '0', appServers: '0' };
  assert.deepEqual(BOMListFormat.validateDraft(filled), []);
  assert.deepEqual(BOMListFormat.inputPatch(filled, 'Test'), {
    platform: 'gb300', networkType: 'roce', projectName: 'Test', racks: 16, hpsServers: 0,
    hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 0 }], switchModel: 'SN5610'
  });
  const gb200 = workbookFromSheets({ Sheet1: [['Cat1', 'Cat2', 'OPN', 'MLNX OPN', 'Qty', 'Description', 'Type'], ['Compute', 'Node', 'OEM', 'GB200NVL72', 56, 'MGX GB200 NVL72', 'Server']] });
  const parsed200 = BOMListFormat.analyzeWorkbook(gb200);
  assert.equal(parsed200.format.platform, 'gb200');
  assert.equal(parsed200.format.platform_supported, false);
  assert(parsed200.format.missing.some((item) => item.field === 'platform'));
});

test('adjustment template remains detectable so existing Rack BOM adjustment flow is preserved', () => {
  const wb = workbookSheetsAdjust();
  assert.equal(BOMListFormat.looksLikeAdjustmentTemplate(wb), true);
});
function workbookSheetsAdjust() {
  return workbookFromSheets({ 'BOM调整': [['category', 'name', 'model', 'qty'], ['gpu_rack', 'GPU', 'GB300 NVL72', 112]] });
}

console.log(`${done} BOMList format tests passed`);
