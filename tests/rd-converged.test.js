'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
const base = { hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] };
for (const [name, engine] of [['roce', BOMEngine], ['ib', BOMEngineIB]]) {
  const r = engine.calculate(base);
  assert.equal(r.converged.hpsQty, 64, 'actual 64 HPS servers must not be inflated to match an RD-sized fabric');
  assert.equal(r.converged.hpsLeaf, 2, 'two HPS Leafs at 64 downlinks each cover the 128 actual server links');
  assert.equal(r.converged.cpLeaf, 2, 'one redundant OBJ&CP pair is enough at the current port demand');
  assert.equal(r.converged.hpsLeafPorts, 128);
  assert.equal(r.converged.hpsUplinks, 128);
  assert.equal(r.converged.hpsOptics, 320);
  assert.ok(r.warnings.some((warning) => warning.includes('还缺 384×400G')), 'RD capacity gap must stay separate from actual procurement');
  console.log(`PASS ${name} 112: user inventory stays 64, HPS/OBJ&CP leaves each one redundant pair, target gap disclosed separately`);
}

const r224 = BOMEngine.calculate({ ...base, racks: 224 });
assert.equal(r224.converged.hpsQty, 64);
assert.equal(r224.converged.hpsLeaf, 2, 'actual 2×400G HPS ports per server must not imply 10 minimum leaf switches');
assert.equal(r224.converged.hpsLeafPorts, 128);
assert.equal(r224.converged.hpsUplinks, 96, 'three-tier 48 ports per HPS leaf ×2');
assert.equal(r224.converged.hpsLinks, 800);
assert.equal(r224.converged.hpsOptics, 876);
assert.equal(r224.converged.autoCiCore, 12, 'RD base core count remains traceable');
assert.equal(r224.converged.ciCore, 20, 'capacity expansion must be marked, not hidden as the RD minimum');
assert.ok(r224.converged.coreExpansion);
console.log('PASS RoCE 224: real inventory optics matches actual HPS ports; capacity expansion stays explicitly labelled');
