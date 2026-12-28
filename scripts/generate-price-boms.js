/* Generate ordinary and customer-reference-priced, single-sheet workbook variants. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
globalThis.fflate = require(path.join(root, 'js/fflate.js'));
for (const file of [
  'xlsx-writer.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js',
  'dynamic-bom-inputs.js', 'pricing-data.js', 'pricing-engine.js', 'spares.js', 'bom-document.js',
  'engine.js', 'architecture.js', 'engine-ib.js'
]) require(path.join(root, 'js', file));

const input = {
  projectName: 'GB300 NVL72 112 racks reference estimate',
  racks: 112, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true, includeSoftware: false
};
const results = {
  roce: BOMEngine.calculate(input),
  ib: BOMEngineIB.calculate(input)
};
const out = path.join(root, 'assets');
const report = [];
for (const [profile, result] of Object.entries(results)) {
  if (!result.valid) throw new Error(result.errors.join('; '));
  const groups = Materials.organizeLinkRows(result.bom.groups);
  const spareGroup = BOMSpares.makeGroup(result, groups);
  if (spareGroup) groups.push(spareGroup);
  for (const pricing of ['none', 'reference']) {
    for (const lang of ['zh', 'en']) {
      const priced = pricing === 'reference';
      const base = `BOM-GB300-${profile}-112racks`;
      const filename = `${base}${priced ? '-reference-price' : ''}${lang === 'en' ? '-en' : ''}.xlsx`;
      const bytes = BomDocument.build(result, groups, lang,
        priced ? (lang === 'en' ? 'Reference estimate' : '参考报价') : '全部 BOM', { pricing });
      fs.writeFileSync(path.join(out, filename), Buffer.from(bytes));
      if (priced) {
        const estimate = BOMPricing.summarize(groups, BOM_PRICE_DATA);
        report.push({
          filename, profile, pricing, sheets: ['BOM'], roots: estimate.byCurrency,
          pricedRows: estimate.pricedCount, statuses: estimate.countStatus,
          source: BOM_PRICE_DATA.sourceDocument, sourceSha256: BOM_PRICE_DATA.sourceSha256
        });
      }
    }
  }
}
fs.writeFileSync(path.join(root, 'artifacts/pricing-manifest.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
