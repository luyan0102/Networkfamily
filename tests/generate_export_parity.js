'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'artifacts/export-parity');
fs.mkdirSync(out, { recursive: true });
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of ['xlsx-writer.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js', 'dynamic-bom-inputs.js', 'pricing-data.js', 'pricing-engine.js', 'spares.js', 'bom-document.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', file));
const input = {
  projectName: 'Export parity', racks: 140, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true
};
for (const [profile, result] of [['roce', BOMEngine.calculate(input)], ['ib', BOMEngineIB.calculate(input)]]) {
  if (!result.valid) throw new Error(result.errors.join('; '));
  result.revision = 1;
  const groups = Materials.groupByMaterial(Materials.mergeConvergedGroups(result.bom.groups));
  for (const lang of ['zh', 'en']) {
    const suffix = lang === 'en' ? '-en' : '';
    fs.writeFileSync(path.join(out, `${profile}${suffix}.csv`), CsvBomExport.buildCsv(result, groups, { lang, generatedAt: '2026-11-24 parity' }));
    const bytes = BomDocument.build(result, groups, lang, lang === 'en' ? 'All BOM' : '全部 BOM');
    fs.writeFileSync(path.join(out, `${profile}${suffix}.xlsx`), Buffer.from(bytes));
  }
}
console.log(out);
