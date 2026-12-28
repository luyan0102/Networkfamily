'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, process.argv[2] || 'artifacts/review');
fs.mkdirSync(out, { recursive: true });
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of ['xlsx-writer.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js', 'dynamic-bom-inputs.js', 'pricing-data.js', 'pricing-engine.js', 'spares.js', 'bom-document.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', file));
const base = {
  projectName: 'RA Review Cluster', racks: 112,
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true
};
const cases = [
  ['roce', globalThis.BOMEngine.calculate(base)],
  ['ib', globalThis.BOMEngineIB.calculate(base)],
  ['manual-ib', globalThis.BOMEngineIB.calculate({ ...base, architectureOverrides: { computeLeaf: 128 } })]
];
const manifest = [];
for (const [name, result] of cases) {
  if (!result.valid) throw new Error(result.errors.join('; '));
  result.revision = 1;
  for (const lang of ['zh', 'en']) {
    const bytes = globalThis.BomDocument.build(result, result.bom.groups, lang, lang === 'en' ? 'All BOM' : '全部 BOM');
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Not a native OOXML ZIP');
    const file = path.join(out, `${name}-${lang}.xlsx`);
    fs.writeFileSync(file, Buffer.from(bytes));
    manifest.push({ file: path.relative(root, file), language: lang, profile: name, revision: result.revision, lines: result.bom.items.length, manualLines: result.manualBomLines || 0 });
  }
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
