'use strict';
/* Generate engineering BOMs for a requested positive rack count.
 * Usage: node scripts/generate-scale-bom.js 140 [output-directory]
 * Standard RD and capacity-expanded/non-published cases remain distinguishable. */
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const requestedRacks = Number(process.argv[2] || 140);
const convergedTierMode = process.argv[4] || 'auto';
if (!['auto', 'two', 'three'].includes(convergedTierMode)) throw new Error('Converged tier mode must be auto, two or three');
if (!Number.isInteger(requestedRacks) || requestedRacks < 1) throw new Error('Racks must be a positive integer');
const out = path.resolve(root, process.argv[3] || 'assets');
fs.mkdirSync(out, { recursive: true });
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of ['xlsx-writer.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js', 'dynamic-bom-inputs.js', 'pricing-data.js', 'pricing-engine.js', 'spares.js', 'bom-document.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', file));
const input = {
  projectName: `GB300 NVL72 ${requestedRacks} racks engineering review`,
  racks: requestedRacks, convergedTierMode, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true
};
const results = {
  roce: globalThis.BOMEngine.calculate(input),
  ib: globalThis.BOMEngineIB.calculate(input)
};
const manifest = [];
for (const [profile, result] of Object.entries(results)) {
  if (!result.valid) throw new Error(`${profile}: ${result.errors.join('; ')}`);
  result.revision = 1;
  const exportGroups = globalThis.Materials.mergeConvergedGroups(result.bom.groups);
  for (const lang of ['zh', 'en']) {
    const bytes = globalThis.BomDocument.build(result, exportGroups, lang, lang === 'en' ? 'All BOM' : '全部 BOM');
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('Not a native XLSX');
    const suffix = lang === 'en' ? '-en' : '';
    const convergedSuffix = profile === 'roce' && convergedTierMode !== 'auto' ? `-${convergedTierMode}-tier-converged` : '';
    const filename = profile === 'roce'
      ? `BOM-GB300-roce-${requestedRacks}racks${convergedSuffix}${suffix}.xlsx`
      : `BOM-GB300-ib-${requestedRacks}-input-${result.arch.racks}racks${suffix}.xlsx`;
    const file = path.join(out, filename);
    fs.writeFileSync(file, Buffer.from(bytes));
    manifest.push({
      file: path.relative(root, file), language: lang, profile,
      requestedRacks, convergedTierMode, designRacks: result.arch.racks,
      plane: result.arch.plane, computeTier: result.arch.computeTier,
      valid: result.valid, reviewRequired: !!result.reviewRequired,
      compute: { leaf: result.compute.leaves, spine: result.compute.spines, core: result.compute.cores || result.compute.superspines || 0 },
      converged: { ciLeaf: result.converged.ciLeaf, ciSpine: result.converged.ciSpine, ciCore: result.converged.ciCore },
      coreExpansion: result.converged.coreExpansion || result.converged.capacityExpansion || null,
      warnings: result.warnings,
      lineCount: result.bom.items.length
    });
  }
}
const manifestPath = path.join(root, 'artifacts', `${requestedRacks}-rack-bom-manifest.json`);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ requestedRacks, manifest: path.relative(root, manifestPath), files: manifest }, null, 2));
