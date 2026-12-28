'use strict';
/* Real native XLSX / CSV / JSON export verification for independent B300 profiles. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of ['xlsx-writer.js', 'reference-profiles.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js', 'bom-document.js', 'engine.js', 'engine-b300.js', 'architecture-sync.js', 'topology-catalog.js', 'topology-engine.js']) require(path.join(root, 'js', file));
const XLSX = require(path.join(root, 'js/xlsx.full.min.js'));

let checks = 0;
function pass(name, value) { assert.ok(value, name); checks += 1; console.log('PASS', name); }
const base = {
  platform: 'b300', projectName: 'HGX B300 reference export',
  hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }],
  switchModel: 'SN5610', planeMode: 'auto', tierMode: 'auto', railGrouping: 'grouped', coolingMode: 'liquid', shuffleMode: 'direct',
  includeOptics: true, includeCabling: true, includeSoftware: false
};
pass('Legacy GB300 profile keys remain roce/ib', globalThis.ReferenceProfiles.resultKey({ networkType:'roce', input:{} }) === 'roce' && globalThis.ReferenceProfiles.draftKey({ networkType:'ib', input:{} }) === 'ib');
pass('Custom drafts never collapse into a RoCE profile', globalThis.ReferenceProfiles.resultKey({ networkType:'custom', input:{} }) === 'custom' && globalThis.ReferenceProfiles.draftKey({ networkType:'custom', input:{} }) === 'custom');

const cases = [
  { profile: 'roce', file: 'BOM-B300-roce-128nodes', input: { ...base, servers: 128 }, result: globalThis.BOMEngineB300.calculate({ ...base, servers: 128 }) },
  { profile: 'ib', file: 'BOM-B300-ib-144nodes', input: { ...base, servers: 144, switchModel: 'Q3400-RA' }, result: globalThis.BOMEngineB300IB.calculate({ ...base, servers: 144, switchModel: 'Q3400-RA' }) }
];
const out = path.join(root, 'artifacts', 'b300', 'export');
fs.mkdirSync(out, { recursive: true });
for (const item of cases) {
  const r = item.result;
  pass(`${item.profile} engine valid`, r.valid && r.arch.servers === item.input.servers);
  pass(`${item.profile} M2 optics equals engine optics, never a Q3400 leaf`, r.stats.totalOptics === r.bom.items.filter((line) => globalThis.Materials.classify(line).id === 'M2').reduce((sum, line) => sum + line.qty, 0));
  pass(`${item.profile} canonical switch count excludes accessories`, r.stats.totalSwitchCount === r.compute.switchCount + r.converged.switchCount + r.oob.switchCount + r.converged.border.lease + r.converged.border.internet);
  if (item.profile === 'ib') pass('IB power cords are M7 accessory, never duplicate switches', r.bom.items.find((line) => line.model.includes('电源线')).typeKey === 'power');
  r.revision = 1;
  for (const language of ['zh', 'en']) {
    const bytes = globalThis.BomDocument.build(r, r.bom.groups, language, 'All BOM');
    pass(`${item.profile}/${language} native XLSX signature`, bytes[0] === 0x50 && bytes[1] === 0x4b);
    const file = path.join(out, `${item.file}${language === 'en' ? '-en' : ''}.xlsx`);
    fs.writeFileSync(file, Buffer.from(bytes));
    const wb = XLSX.read(Buffer.from(bytes), { type: 'buffer', cellFormula: false });
    const linkXml = globalThis.fflate.strFromU8(globalThis.fflate.unzipSync(bytes)['xl/worksheets/sheet3.xml']);
    pass(`${item.profile}/${language} workbook has five sheets`, wb.SheetNames.length === 5);
    const inputLabel = wb.Sheets.Inputs.A5 && wb.Sheets.Inputs.A5.v;
    const nodeCount = wb.Sheets.Inputs.B5 && wb.Sheets.Inputs.B5.v;
    pass(`${item.profile}/${language} Inputs retain labels and numeric nodes (${inputLabel}/${nodeCount})`, inputLabel === 'Compute nodes' && nodeCount === item.input.servers);
    pass(`${item.profile}/${language} correct B300 source document`, XLSX.utils.sheet_to_csv(wb.Sheets.Summary).includes(item.profile === 'ib' ? 'RD-12520-001-V4.1' : 'NVIS138-NCPRA-B300'));
    pass(`${item.profile}/${language} no stale GB300 RD identifier`, !XLSX.utils.sheet_to_csv(wb.Sheets.Summary).includes('RD-12505-001-V5.1'));
    pass(`${item.profile}/${language} Link Calc has no GB300 v5.1/rack formula`, !/v5\.1|YCO144|racks × 18 trays|每 GB300 柜/.test(linkXml));
    if (item.profile === 'roce') {
      pass('RoCE direct Shuffle Formula uses 8×nodes', linkXml.includes('128 HGX 节点 × 8 CX-8'));
    } else {
      pass('IB link node-Leaf stays distinctly 800G', linkXml.includes('800G IB'));
      pass('IB UNRESOLVED rack density is disclosed', XLSX.utils.sheet_to_csv(wb.Sheets.Calc).includes('Facility/OEM input'));
    }
  }
  const csv = globalThis.CsvBomExport.buildCsv(r, r.bom.groups, { lang: 'zh', viewZh: '全部', viewEn: 'All' });
  pass(`${item.profile} CSV carries HGX server and no GB300 NVL72 row`, csv.includes('HGX B300 NVL8') && !csv.includes('NVIDIA GB300 NVL72'));
  const project = globalThis.ArchitectureSync.build(r, r.bom.groups, '全部');
  pass(`${item.profile} handoff isolates platform+revision`, project.project.platform === 'HGX B300 NVL8' && project.project.source === (item.profile === 'ib' ? 'RD-12520-001-V4.1' : 'NVIS138-NCPRA-B300') && project.revisionKey.startsWith(`b300:${item.profile}:`));
  const graph = globalThis.TopologyEngine.fromResult(r);
  const gpu = graph.nodes.find((node) => node.id === 'gpu-racks');
  const spine = graph.links.find((link) => link.id === 'leaf-spine');
  pass(`${item.profile} physical graph uses nodes, platform key and real uplinks`, gpu.qty === item.input.servers && gpu.model === 'HGXB300NVL8' && graph.profile === `b300:${item.profile}` && spine.count === r.compute.leafSpineLinks / r.compute.leaves && spine.editable === false);
}

// Regression: GB300 still gets the established NVL72 source formula and independent export title.
const gb = globalThis.BOMEngine.calculate({ ...base, racks: 112, platform: 'gb300', projectName: 'GB300 regression' });
const gbBytes = globalThis.BomDocument.build(gb, gb.bom.groups, 'zh', '全部');
const gbWb = XLSX.read(Buffer.from(gbBytes), { type: 'buffer' });
const gbText = XLSX.utils.sheet_to_csv(gbWb.Sheets[gbWb.SheetNames[0]]);
pass('GB300 baseline remains 112 racks / 8064 GPUs', gb.arch.racks === 112 && gb.arch.gpus === 8064);
pass('GB300 default export stays a single BOM sheet', gbWb.SheetNames.length === 1 && gbWb.SheetNames[0] === 'BOM');
pass('GB300 BOM retains its explicit tray/rack computation', gbText.includes('racks × 18 trays'));

console.log(`\n${checks} B300 export checks passed`);
