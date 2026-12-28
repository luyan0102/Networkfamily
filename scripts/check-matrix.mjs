#!/usr/bin/env node
/* Full-matrix verification: every design point we support, every invariant we rely on.
 *
 * lead-verify runs this as one gate. It is intentionally scale-independent: instead
 * of freezing numbers that move with the optics model, it asserts the accounting
 * identities at each point AND the anchors that are traceable to the RD/sample BOMs.
 *
 * Usage: node scripts/check-matrix.mjs [--json]
 */
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
for (const f of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js']) {
  require(path.join(root, 'js', f));
}

const failures = [];
const rows = [];
const fail = (id, point, detail) => failures.push({ id, point, detail });
const isInt = (n) => Number.isFinite(Number(n)) && Math.abs(Number(n) - Math.round(Number(n))) < 1e-9;

const isOptic = (item) => {
  if (item.lineSpec && item.lineSpec.kind === 'transceiver') return true;
  const m = String(item.model || '');
  return /光模块|OSFP|QSFP|SFP|MMS\d|DR[148]|SR4|LR4|CWDM|FR4/.test(m) && String(item.unit) === '个' && !/DAC|铜缆|线缆|跳线|主干/.test(m);
};
const opticSum = (r) => r.bom.items.filter(isOptic).reduce((n, i) => n + Number(i.qty || 0), 0);

const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true, includeSoftware: false };

function point(engine, fabric, racks, opts = {}) {
  const label = `${fabric}:${racks}${opts.tierMode ? '/' + opts.tierMode : ''}`;
  let r;
  try {
    r = engine.calculate({ ...base, racks, ...opts });
  } catch (error) {
    fail('calculate', label, String(error && error.message || error));
    return null;
  }
  r.networkType = fabric;

  // 1. compute optics decomposition identity
  const c = r.compute || {};
  const parts = ['hostOptics', 'leafDownOptics', 'leafUpOptics', 'spineOptics', 'spineUpOptics', 'superSpineOptics', 'coreOptics'];
  const sum = parts.reduce((n, k) => n + Number(c[k] || 0), 0);
  if (sum !== Number(c.optics || 0)) fail('computeDecomposition', label, { parts: sum, optics: c.optics });

  // 2. stats must equal the BOM optics line sum
  const lines = opticSum(r);
  if (Number(r.stats.totalOptics) !== lines) fail('statsEqualsLines', label, { stats: r.stats.totalOptics, lines });

  // 3. converged totals must equal the model totals
  const model = r.converged && r.converged.opticalModel;
  if (model && model.totals) {
    const t = model.totals;
    const cv = r.converged;
    if (Number(t.ci) !== Number(cv.ciOptics)) fail('convergedCi', label, { model: t.ci, engine: cv.ciOptics });
    if (Number(t.hps) !== Number(cv.hpsOptics)) fail('convergedHps', label, { model: t.hps, engine: cv.hpsOptics });
    if (Number(t.control) !== Number(cv.cpOptics)) fail('convergedControl', label, { model: t.control, engine: cv.cpOptics });
    const cages = (cv.opticalCageChecks || []).filter((x) => !/^(ci-node|hps-server|app-server|control-node)/.test(String(x.deviceKey)));
    for (const cage of cages) {
      if (Number(cage.used) > Number(cage.capacity) && r.valid) {
        fail('cageBudget', label, { device: cage.deviceKey, used: cage.used, capacity: cage.capacity, valid: r.valid });
      }
    }
  } else if (fabric === 'ib') {
    fail('ibCageModelMissing', label, 'IB result has no opticalModel/cage checks');
  }

  // 4. invalid results must say why
  if (r.valid === false && (!Array.isArray(r.errors) || !r.errors.length)) fail('invalidWithoutErrors', label, {});

  // 5. integer-only quantities
  for (const item of r.bom.items) {
    if (!isInt(item.qty)) fail('nonIntegerQty', label, { model: item.model, qty: item.qty });
  }

  // 6. topology save must not change optics or line count
  try {
    const graph = globalThis.TopologyEngine.fromResult(r);
    const built = globalThis.TopologyEngine.buildResult(graph);
    if (built.valid) {
      const after = built.result;
      if (opticSum(after) !== opticSum(r)) fail('saveChangedOptics', label, { before: opticSum(r), after: opticSum(after) });
      if (after.bom.items.length !== r.bom.items.length) fail('saveChangedLines', label, { before: r.bom.items.length, after: after.bom.items.length });
      if (Number(after.stats.totalOptics) !== opticSum(after)) fail('saveStatsMismatch', label, { stats: after.stats.totalOptics, lines: opticSum(after) });
    }
  } catch (error) {
    fail('saveThrew', label, String(error && error.message || error));
  }

  rows.push({ label, valid: r.valid, optics: r.stats.totalOptics, compute: c.optics, lines: r.bom.items.length, switches: r.stats.totalSwitchCount });
  return r;
}

/* ---- All supported design points ---- */
for (const racks of [14, 112, 224, 896]) point(globalThis.BOMEngine, 'roce', racks);
for (const racks of [16, 112, 144, 288, 576]) point(globalThis.BOMEngineIB, 'ib', racks);

/* ---- RD/sample anchors (documented in README + source parity checks) ---- */
const anchors = [
  ['RoCE 112 compute optics', () => globalThis.BOMEngine.calculate({ ...base, racks: 112 }).compute.optics, 32640],
  ['RoCE 896 compute optics', () => globalThis.BOMEngine.calculate({ ...base, racks: 896 }).compute.optics, 392192],
  ['RoCE 14 compute optics', () => globalThis.BOMEngine.calculate({ ...base, racks: 14 }).compute.optics, 4080],
  ['IB 112 compute optics', () => globalThis.BOMEngineIB.calculate({ ...base, racks: 112 }).compute.optics, 20160],
  ['IB 288 compute optics', () => globalThis.BOMEngineIB.calculate({ ...base, racks: 288 }).compute.optics, 72576],
  ['IB 576 compute optics', () => globalThis.BOMEngineIB.calculate({ ...base, racks: 576 }).compute.optics, 145152],
  ['Source 98 compute optics', () => globalThis.BOMEngine.calculate({ ...base, racks: 98 }).compute.optics, 28560],
  ['Source 182 compute optics', () => globalThis.BOMEngine.calculate({ ...base, racks: 182 }).compute.optics, 52832],
  ['Source 144 IB compute optics', () => globalThis.BOMEngineIB.calculate({ ...base, racks: 144 }).compute.optics, 25920]
];
for (const [name, fn, expected] of anchors) {
  let actual;
  try { actual = fn(); } catch (error) { fail('anchorThrew', name, String(error && error.message || error)); continue; }
  if (Number(actual) !== Number(expected)) fail('anchorMismatch', name, { actual, expected });
}

/* ---- Edge inputs must stay structured ---- */
const edges = [
  ['racks 0', () => globalThis.BOMEngine.calculate({ ...base, racks: 0 })],
  ['appServerGroups []', () => globalThis.BOMEngineIB.calculate({ ...base, appServerGroups: [] })],
  ['hpsLeaf -9', () => globalThis.BOMEngine.calculate({ ...base, architectureOverrides: { hpsLeaf: -9 } })],
  ['computeSpine 0', () => globalThis.BOMEngine.calculate({ ...base, architectureOverrides: { computeSpine: 0 } })]
];
for (const [name, fn] of edges) {
  try {
    const r = fn();
    if (name === 'appServerGroups []') {
      if (Number(r.converged.appQty) !== 0) fail('ibEmptyGroups', name, { appQty: r.converged.appQty });
    } else if (r.valid === true) {
      fail('invalidInputAccepted', name, { valid: r.valid, errors: r.errors });
    }
  } catch (error) {
    fail('edgeThrew', name, String(error && error.message || error));
  }
}

const report = { generatedAt: new Date().toISOString(), points: rows, anchors: anchors.length, failures, passed: failures.length === 0 };
if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
else {
  for (const row of rows) console.log(`${row.label.padEnd(18)} valid=${String(row.valid).padEnd(5)} optics=${String(row.optics).padStart(7)} compute=${String(row.compute).padStart(7)} lines=${String(row.lines).padStart(3)} switches=${row.switches}`);
  if (failures.length) {
    console.error(`\n${failures.length} matrix failure(s):`);
    for (const f of failures) console.error(` - [${f.id}] ${f.point} ${JSON.stringify(f.detail)}`);
  } else {
    console.log(`\nPASS — ${rows.length} design points, ${anchors.length} RD/sample anchors, ${edges.length} edge inputs.`);
  }
}
process.exit(failures.length ? 1 : 0);
