/* Generate current application workbooks for off-design-point recalculation checks. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'artifacts', 'rd-review', 'export-before-recalc');
fs.mkdirSync(out, { recursive: true });
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of ['xlsx-writer.js','materials.js','link-calc-document.js','csv-bom-export.js','dynamic-bom-inputs.js','pricing-data.js','pricing-engine.js','spares.js','bom-document.js','engine.js','architecture.js','engine-ib.js']) require(path.join(root, 'js', file));
const base = { projectName: 'Off design point audit', hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64}], planeMode: 'auto', tierMode: 'auto', switchModel: 'SN5610', shuffleMode: 'direct', includeOptics: true, includeCabling: true, includeSoftware: false };
const cases = [
  ['ib-48', globalThis.BOMEngineIB.calculate({...base, racks: 48})],
  ['ib-145', globalThis.BOMEngineIB.calculate({...base, racks: 145})],
  ['roce-449', globalThis.BOMEngine.calculate({...base, racks: 449})]
];
const manifest = [];
for (const [name, result] of cases) {
  if (!result.valid) throw new Error(result.errors.join('; '));
  result.revision = 1;
  const file = path.join(out, `${name}.xlsx`);
  fs.writeFileSync(file, Buffer.from(globalThis.BomDocument.build(result, result.bom.groups, 'zh', '全部 BOM')));
  manifest.push({ name, file: path.relative(root, file), requestedRacks: result.arch.requestedRacks, su: result.arch.su, designRacks: result.arch.racks, gpus: result.arch.gpus, leaves: result.compute.leaves, trayLeafLinks: result.compute.trayLeafLinks, leafSpineLinks: result.compute.leafSpineLinks });
}
fs.writeFileSync(path.join(root, 'artifacts', 'rd-review', 'export-scenarios.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
