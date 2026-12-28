#!/usr/bin/env node
/* Documentation consistency gate (lead-owned).
 *
 * The docs quote concrete numbers (BOM lines, optics totals, switch totals,
 * cabinet/row/power figures). After the optics model change those numbers drift
 * silently. This script recomputes them from the live engine/layout model and
 * fails when a documented figure no longer matches, so a doc update becomes a
 * verifiable change instead of a hand edit.
 *
 * Usage: node scripts/check-doc-consistency.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
for (const f of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'layout-model.js', 'data-hall.js']) {
  require(path.join(root, 'js', f));
}

const input = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true };
const roce = globalThis.BOMEngine.calculate(input);
roce.networkType = 'roce';
const ib = globalThis.BOMEngineIB.calculate(input);
ib.networkType = 'ib';
const hall = globalThis.DataHall.template();
const settings = globalThis.DataHall.toRackSettings(hall);
const layout = globalThis.LayoutModel.defaultState(roce, settings);
const rows = globalThis.LayoutModel.sortedRows(layout);

const live = {
  roceLines: roce.bom.items.length,
  roceNetworkLines: roce.bom.items.filter((i) => String(i.category).startsWith('N')).length,
  roceServerLines: roce.bom.items.filter((i) => String(i.category).startsWith('S')).length,
  ibLines: ib.bom.items.length,
  ibNetworkLines: ib.bom.items.filter((i) => String(i.category).startsWith('N')).length,
  computeOptics: roce.compute.optics,
  totalOptics: roce.stats.totalOptics,
  switchCount: roce.stats.totalSwitchCount,
  ibComputeOptics: ib.compute.optics,
  ibComputeLinks: ib.compute.totalLinks,
  cabinets: layout.racks.length,
  rows: rows.length,
  powerMw: Math.round(layout.racks.reduce((n, r) => n + Number(r.power || 0), 0) / 10) / 100
};

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const num = (s) => Number(String(s).replace(/[,\s]/g, ''));

const errors = [];
const report = [];
const expect = (label, actual, documented, file) => {
  const ok = Number(actual) === Number(documented);
  report.push(`${ok ? 'PASS' : 'FAIL'} ${label}: doc=${documented} live=${actual}${file ? ` (${file})` : ''}`);
  if (!ok) errors.push(`${label}: documented ${documented} != live ${actual} in ${file}`);
};
const firstMatch = (text, re) => { const m = text.match(re); return m ? m[1] : null; };

/* ---- README ---- */
const readme = read('README.md');
const readmeRoceLines = firstMatch(readme, /默认 RoCE (\d+) 行/);
if (readmeRoceLines !== null) expect('README RoCE BOM lines', live.roceLines, num(readmeRoceLines), 'README.md');
const readmeIbLines = firstMatch(readme, /IB (\d+) 行/);
if (readmeIbLines !== null) expect('README IB BOM lines', live.ibLines, num(readmeIbLines), 'README.md');
const readmeCompute = firstMatch(readme, /RoCE 计算网模块为 \*\*([\d,]+) 个\*\*/);
if (readmeCompute !== null) expect('README RoCE compute optics', live.computeOptics, num(readmeCompute), 'README.md');
const readmeTotal = firstMatch(readme, /RoCE 光模块汇总为 \*\*([\d,]+) 个\*\*/);
if (readmeTotal !== null) expect('README RoCE total optics', live.totalOptics, num(readmeTotal), 'README.md');
const readmeIbLinks = firstMatch(readme, /IB 的计算网 \*\*([\d,]+) 条/);
if (readmeIbLinks !== null) expect('README IB compute links', live.ibComputeLinks, num(readmeIbLinks), 'README.md');
const readmeIbOptics = firstMatch(readme, /物理光模块合计 \*\*([\d,]+)\*\*/);
if (readmeIbOptics !== null) expect('README IB compute optics', live.ibComputeOptics, num(readmeIbOptics), 'README.md');

/* ---- docs/physical-topology-v1.md ---- */
const phys = read('docs/physical-topology-v1.md');
const physMatch = phys.match(/合计 ([\d,]+) 台交换机、([\d,]+) 个光模块/);
if (physMatch) {
  expect('physical-topology switch count', live.switchCount, num(physMatch[1]), 'docs/physical-topology-v1.md');
  expect('physical-topology total optics', live.totalOptics, num(physMatch[2]), 'docs/physical-topology-v1.md');
}

/* ---- docs/collaboration/part2-rack-layout.md ---- */
const part2 = read('docs/collaboration/part2-rack-layout.md');
// Allow an optional parenthetical between the row count and the MW figure;
// the earlier strict pattern silently skipped the check after a wording change.
const part2Match = part2.match(/(\d+)个机柜（[^）]*）[、，]\s*(\d+)行(?:（[^）]*）)?[、，]\s*([\d.]+)MW/);
if (part2Match) {
  expect('part2 cabinets', live.cabinets, num(part2Match[1]), 'docs/collaboration/part2-rack-layout.md');
  expect('part2 rows', live.rows, num(part2Match[2]), 'docs/collaboration/part2-rack-layout.md');
  const docMw = Number(part2Match[3]);
  const okMw = Math.abs(docMw - live.powerMw) <= 0.01;
  report.push(`${okMw ? 'PASS' : 'FAIL'} part2 power MW: doc=${docMw} live=${live.powerMw} (docs/collaboration/part2-rack-layout.md)`);
  if (!okMw) errors.push(`part2 power: documented ${docMw} != live ${live.powerMw} in docs/collaboration/part2-rack-layout.md`);
}


/* ---- retired views must not be described as available ---- */
const retired = [
  { name: 'README.md', text: readme },
  { name: 'docs/physical-topology-v1.md', text: phys }
];
const RETIRED_AVAILABLE = /(?:仍可切换|可切换|保留)\s*(?:\*\*)?经典(?:分层视图|\s*RA\s*总览)/;
for (const doc of retired) {
  const hit = doc.text.match(RETIRED_AVAILABLE);
  const ok = !hit;
  report.push(`${ok ? 'PASS' : 'FAIL'} ${doc.name} retired views not offered: ${hit ? hit[0] : 'none'}`);
  if (!ok) errors.push(`${doc.name} still offers a retired view: ${hit[0]}`);
}

console.log(report.join('\n'));
if (errors.length) {
  console.error(`\n${errors.length} documented figure(s) drift from the live model.`);
  process.exit(1);
}
console.log('\nPASS — documented figures match the live engine and layout model.');
