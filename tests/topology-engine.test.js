'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js']) require(`../js/${file}`);
const input = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true };
const modified = (fn, profile = 'roce') => {
  const base = profile === 'ib' ? BOMEngineIB.calculate(input) : BOMEngine.calculate(input);
  const graph = TopologyEngine.fromResult(base);
  fn(graph);
  return TopologyEngine.buildResult(graph);
};
const model = (r, text) => r.result.bom.items.find((item) => item.model.includes(text));
const part = (r, key) => r.result.bom.items.find((item) => item.manualKey === key);
const test = (name, fn) => { fn(); console.log('PASS', name); };

test('RA Leaf-Spine preserves source/target optics and MPO', () => {
  const built = modified(() => {});
  assert.equal(built.valid, true, built.errors && built.errors.join(';'));
  assert.equal(built.validation.source.links, 16384);
  assert.equal(built.validation.source.modules, 8192);
  assert.equal(built.validation.target.modules, 8192);
  const primaryRows = built.result.bom.items.filter((item) => item.category === 'N1' && item.lineSpec && item.lineSpec.segment === 'leaf-spine');
  assert.deepEqual(primaryRows.map((item) => item.qty), [8192, 8192]);
  assert.equal(primaryRows.reduce((sum, item) => sum + item.qty, 0), 16384);
  assert.equal(model(built, 'MPO-12').qty, 16384);
  assert.equal(built.result.compute.leafSpineLinks, 16384);
  // 40,988 base; the split Leaf/Spine ends (8,192 + 8,192) are replaced by
  // the single 16,384 transaction line, so the total is unchanged.
  assert.equal(built.result.stats.totalOptics, 41054);
  const transceivers = built.result.bom.items.filter((item) => item.unit === '个' && (!item.lineSpec || item.lineSpec.kind === 'transceiver') && !/分支|Breakout/.test(item.model) && !/patch panel/i.test(item.model));
  assert.equal(transceivers.reduce((sum, item) => sum + item.qty, 0), built.result.stats.totalOptics);
  assert.equal(built.result.topology.graph.schema, 'physical-topology-v1');
});

test('Node model change and link count update switch, ports, modules and MPO', () => {
  const built = modified((graph) => {
    graph.nodes.find((node) => node.id === 'compute-leaf').model = 'SN5600';
    graph.nodes.find((node) => node.id === 'compute-leaf').qty = 272;
    graph.links.find((edge) => edge.id === 'leaf-spine').count = 50;
    graph.links.find((edge) => edge.id === 'leaf-spine').cable = 'MPO-8/APC SMF';
  });
  assert.equal(built.valid, true, built.errors && built.errors.join(';'));
  assert.equal(model(built, 'Spectrum SN5600').qty, 272);
  assert.equal(built.validation.source.modules, 6800);
  assert.equal(built.validation.target.modules, 6912);
  assert.equal(built.validation.source.links, 13600);
  const rows = built.result.bom.items.filter((item) => item.manualKey === 'leaf-spine-media');
  assert.deepEqual(rows.map((item) => item.qty), [6800, 6912]);
  assert.equal(model(built, 'MPO-8').qty, 13600);
  assert.equal(built.result.compute.leafSpineLinks, 13600);
  // 272 leaves: leaf-down 8,160 (272×ceil(16128/272/2)) replaces 8,192;
  // old primary 16,384 is replaced by 13,712. 41,054 − 32 − 2,672 = 38,350.
  assert.equal(built.result.compute.optics, 29936);
  assert.equal(built.result.stats.totalOptics, 38350);
  const transceivers = built.result.bom.items.filter((item) => item.unit === '个' && (!item.lineSpec || item.lineSpec.kind === 'transceiver') && !/分支|Breakout/.test(item.model) && !/patch panel/i.test(item.model));
  assert.equal(transceivers.reduce((sum, item) => sum + item.qty, 0), built.result.stats.totalOptics);
});

test('SN5610 64 cage limit blocks invalid Leaf-Spine overbooking', () => {
  const built = modified((graph) => { graph.links.find((edge) => edge.id === 'leaf-spine').count = 129; });
  assert.equal(built.valid, false);
  assert.ok(built.errors.some((message) => message.includes('64')));
  assert.ok(built.errors.some((message) => message.includes('Leaf–Spine')));
  assert.equal(built.result, undefined);
});

test('Mismatched device and module family is rejected', () => {
  const built = modified((graph) => { graph.nodes.find((node) => node.id === 'compute-leaf').model = 'Q3400'; });
  assert.equal(built.valid, false);
  assert.ok(built.errors.some((message) => message.includes('不支持')));
});

test('Each switch has a separately accounted management port', () => {
  const base = BOMEngine.calculate(input), graph = TopologyEngine.fromResult(base);
  const leaf = graph.nodes.find((node) => node.id === 'compute-leaf');
  const management = graph.links.find((edge) => edge.id === 'mgmt-compute-leaf');
  assert.equal(leaf.model, 'SN5610');
  assert.equal(management.mediaId, 'cat6_mgmt');
  assert.equal(management.kind, 'management');
  assert.equal(management.count, 1);
  const physical = TopologyCatalog.device(leaf.model);
  assert.equal(physical.management.count, 1);
  assert.equal(physical.data.count, 64);
  assert.equal(TopologyCatalog.media('cat6_mgmt').cagesPerLink, 0);
});

test('InfiniBand XDR uses 1.6T twin-port modules correctly', () => {
  const built = modified(() => {}, 'ib');
  assert.equal(built.valid, true, built.errors && built.errors.join(';'));
  assert.equal(built.validation.source.links, 8064);
  assert.equal(built.validation.source.modules, 4032);
  assert.equal(built.validation.target.modules, 4032);
  const ibPrimary = built.result.bom.items.filter((item) => item.manualKey === 'leaf-spine-media');
  assert.deepEqual(ibPrimary.map((item) => item.qty), [4032, 4032]);
  assert.equal(ibPrimary.reduce((sum, item) => sum + item.qty, 0), 8064);
  assert.equal(built.result.compute.optics, 20160);
  assert.equal(built.result.compute.hostOptics, 8064);
  assert.equal(built.result.compute.switchOptics, 12096);
  assert.equal(built.result.oob.optics100, 554);
  assert.equal(built.result.oob.switchCount, 301);
  // Immediate no-change re-save must not add physical modules or buy the layer twice.
  const graph = built.graph;
  graph.baseResult = JSON.parse(JSON.stringify(built.result));
  delete graph.baseResult.topology;
  const savedAgain = TopologyEngine.buildResult(graph);
  assert.equal(savedAgain.valid, true);
  assert.equal(savedAgain.result.compute.optics, built.result.compute.optics);
  assert.equal(savedAgain.result.stats.totalOptics, built.result.stats.totalOptics);
  assert.equal(savedAgain.result.oob.switchCount, built.result.oob.switchCount);
});

test('RoCE SU is seven racks across the relevant Quad design points', () => {
  for (const requested of [96, 98, 112, 182, 224, 231, 448]) {
    const result = BOMEngine.calculate({ ...input, racks: requested, appServerGroups: [] });
    const graph = TopologyEngine.fromResult(result);
    assert.equal(result.arch.racksPerSU, 7);
    assert.equal(result.arch.su, Math.ceil(requested / 7));
    assert.equal(result.arch.racks, result.arch.su * 7);
    assert.equal(graph.nodes.find((node) => node.id === 'gpu-racks').qty, result.arch.racks);
  }
});

test('Leaf-Spine Shuffle activates above 252 spines without doubling material lines', () => {
  for (const racks of [112, 182, 224]) {
    const result = BOMEngine.calculate({ ...input, racks, appServerGroups: [] });
    assert.equal(result.compute.leafSpineShuffleRequired, false, String(racks));
    assert.equal(TopologyEngine.fromResult(result).links.find((edge) => edge.id === 'leaf-spine').special, null);
  }
  for (const racks of [231, 448]) {
    const result = BOMEngine.calculate({ ...input, racks, appServerGroups: [] });
    assert.equal(result.compute.leafSpineShuffleRequired, true, String(racks));
    assert.ok(result.compute.warnings.some((warning) => warning.includes('Table 4 footnote a')));
    const mpoRows = result.bom.items.filter((item) => item.category === 'N1' && item.model.includes('Leaf–Spine Shuffle 配线/组件'));
    assert.equal(mpoRows.length, 1);
    assert.equal(mpoRows[0].qty, result.compute.leafSpineLinks);
    assert.match(mpoRows[0].description, /Leaf[–-]Spine Shuffle/);
    const link = TopologyEngine.fromResult(result).links.find((edge) => edge.id === 'leaf-spine');
    assert.equal(link.special, 'leaf-spine-shuffle');
    assert.match(link.label, /Table 4 footnote a/);
  }
});

