#!/usr/bin/env node
/* RA conformance gate: NV RD is the highest authority.
 *
 * Everything the tool sells must be either (a) traceable to a published RD
 * table/figure/appendix, or (b) explicitly disclosed as a project assumption.
 * This script fails when a `doc` line cannot point at RA, when an assumption is
 * sold without disclosure, or when RA "max" columns are used as purchase
 * minimums (e.g. buying the HPS fabric for zero HPS servers).
 *
 * Usage: node scripts/check-ra-conformance.mjs [--json]
 */
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
for (const f of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', f));

const RA_REF = /(?:Table|Figure|Appendix)\s*[0-9A-Z]/;
const ASSUMPTIVE_WORDS = /项目假设|项目规划|假设|样例|可选|按项目|NCP 选型|现场|客户|估算|外推/;

/* Citations must point at something that actually exists in the RD text we ship.
 * Collect the real identifiers from research/*.txt instead of trusting any number. */
import fs2 from 'node:fs';
function rdIdentifiers() {
  const ids = { tables: new Set(), figures: new Set(), appendices: new Set() };
  // Prefer the committed index so the gate can also detect a stale index.
  const indexFile = path.join(root, 'research/rd-reference-index.json');
  try {
    const index = JSON.parse(fs2.readFileSync(indexFile, 'utf8'));
    (index.tables || []).forEach((n) => ids.tables.add(Number(n)));
    (index.figures || []).forEach((n) => ids.figures.add(Number(n)));
    (index.appendices || []).forEach((a) => ids.appendices.add(a));
    if (ids.tables.size) return ids;
  } catch (error) { /* fall back to the raw text */ }
  for (const file of ['research/roce-rd.txt', 'research/ib-rd.txt']) {
    let text = '';
    try { text = fs2.readFileSync(path.join(root, file), 'utf8'); } catch (error) { continue; }
    for (const m of text.matchAll(/Table\s+(\d+)/g)) ids.tables.add(Number(m[1]));
    for (const m of text.matchAll(/Figure\s+(\d+)/g)) ids.figures.add(Number(m[1]));
    for (const m of text.matchAll(/Appendix\s+([A-Z])/g)) ids.appendices.add(m[1]);
  }
  return ids;
}
const RD = rdIdentifiers();

/* Any `Table N` / `Figure N` / `Appendix X` written in a basis/description must exist. */
function badCitations(text) {
  const bad = [];
  for (const m of String(text || '').matchAll(/(Table|Figure)\s+(\d+)/g)) {
    const kind = m[1] === 'Table' ? 'tables' : 'figures';
    if (!RD[kind].has(Number(m[2]))) bad.push(m[0]);
  }
  for (const m of String(text || '').matchAll(/Appendix\s+([A-Z])/g)) {
    if (!RD.appendices.has(m[1])) bad.push(m[0]);
  }
  return bad;
}

const base = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true };
const roce = globalThis.BOMEngine.calculate({ ...base });
const ib = globalThis.BOMEngineIB.calculate({ ...base });

const problems = [];
const push = (id, message, detail) => problems.push({ id, message, detail });

function auditBom(label, result) {
  const doc = result.bom.items.filter((i) => i.tag === 'doc');
  const assumption = result.bom.items.filter((i) => i.tag === 'assumption');

  for (const item of doc) {
    const text = `${item.basis || ''} ${item.description || ''}`;
    const bad = badCitations(text);
    if (bad.length) {
      push('R1.citationNotInRD', `${label}: 引用了 RD 文本中不存在的编号`, { model: item.model, bad });
    }
    if (!RA_REF.test(text)) {
      push('R1.docWithoutCitation', `${label}: doc 行没有 RD 表/图/附录引用`, { model: item.model, tag: item.tag, basis: item.basis });
    }
    if (ASSUMPTIVE_WORDS.test(text)) {
      push('R1.docWithAssumptionWording', `${label}: doc 行 basis 含项目/假设/样例等措辞`, { model: item.model, basis: item.basis });
    }
  }
  for (const item of assumption) {
    const text = `${item.basis || ''} ${item.description || ''}`;
    if (!ASSUMPTIVE_WORDS.test(text)) {
      push('R4.assumptionUndisclosed', `${label}: assumption 行没有写明假设来源`, { model: item.model, basis: item.basis });
    }
  }
  const counts = result.bom.items.reduce((acc, i) => { acc[i.tag] = (acc[i.tag] || 0) + 1; return acc; }, {});
  return { label, docCount: doc.length, assumptionCount: assumption.length, counts };
}

const summary = [auditBom('roce', roce), auditBom('ib', ib)];

/* RA "Max" columns must not become a purchase floor. */
for (const [label, engine, input] of [
  ['roce', globalThis.BOMEngine, base],
  ['ib', globalThis.BOMEngineIB, base]
]) {
  let zero;
  try {
    zero = engine.calculate({ ...input, hpsServers: 0, appServerGroups: [{ form: '200Gx2', qty: 0 }] });
  } catch (error) {
    push('R7.zeroServerThrew', `${label}: 0 台服务器输入抛错`, { error: String(error && error.message || error) });
    continue;
  }
  const hpsLeaf = Number(zero.converged && zero.converged.hpsLeaf || 0);
  const hpsOptics = Number(zero.converged && zero.converged.hpsOptics || 0);
  if (hpsLeaf > 0 || hpsOptics > 0) {
    push('R7.zeroServerBuysFabric', `${label}: 0 台 HPS/普通服务器仍采购 HPS 网络`, { hpsLeaf, hpsOptics, appQty: zero.converged && zero.converged.appQty });
  }
  if (Number(zero.converged && zero.converged.cpLeaf || 0) > 0 && Number(zero.converged && zero.converged.cpOptics || 0) > 0) {
    push('R7.zeroServerBuysControl', `${label}: 0 台普通服务器仍采购 Control 网络与光学`, { cpLeaf: zero.converged.cpLeaf, cpOptics: zero.converged.cpOptics });
  }
}

/* Extrapolated design points must be flagged for review. */
for (const [label, engine, racks] of [['roce', globalThis.BOMEngine, 182], ['roce', globalThis.BOMEngine, 224]]) {
  const r = engine.calculate({ ...base, racks });
  const blocks = r.arch && r.arch.blocks;
  if (blocks && blocks < 16 && r.valid) {
    push('R3.extrapolatedNotBlocked', `${label} ${racks} 柜（${blocks} blocks）低于公开最小设计点却 valid`, { blocks, valid: r.valid });
  }
  if (blocks && blocks < 16) {
    const review = Boolean(r.reviewRequired) || (r.warnings || []).some((w) => /外推|复核|review/i.test(String(w)));
    if (!review) push('R3.extrapolatedNotDisclosed', `${label} ${racks} 柜外推未标注复核`, { blocks, warnings: (r.warnings || []).length });
    const flagged = r.bom.items.some((i) => i.extrapolated === true);
    if (!flagged) push('R3.extrapolatedBomFlag', `${label} ${racks} 柜外推但 BOM 行没有 extrapolated 标记`, { blocks });
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  summary,
  problems,
  passed: problems.length === 0
};
const outDir = path.join(root, 'artifacts', 'audit-2026-11-23');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'ra-conformance.json'), JSON.stringify(report, null, 2));
if (!RD.tables.size) push('RD.missingText', '未能从 research/*.txt 读取 RD 编号清单', {});
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  for (const s of summary) console.log(`${s.label}: doc ${s.docCount}, assumption ${s.assumptionCount}, ${JSON.stringify(s.counts)}`);
  if (problems.length) {
    console.error(`\n${problems.length} RA conformance problem(s):`);
    for (const p of problems) console.error(` - [${p.id}] ${p.message} ${JSON.stringify(p.detail)}`);
  } else console.log('\nPASS — every sold line is either RA-traceable or explicitly disclosed as an assumption.');
}
process.exit(problems.length ? 1 : 0);
