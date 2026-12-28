'use strict';
/* B300 topology presentation regressions. Hardware truth always comes from the
 * committed B300 result/graph; these tests never duplicate its BOM formulas. */
const assert = require('node:assert/strict');
for (const file of [
  'materials.js', 'engine.js', 'engine-b300.js', 'topology-catalog.js',
  'reference-profiles.js', 'topology-engine.js', 'topology-detail.js', 'x6-fabric.js'
]) require(`../js/${file}`);

const base = {
  platform: 'b300', servers: 128,
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  planeMode: 'quad', tierMode: 'auto', railGrouping: 'grouped',
  switchModel: 'SN5610', shuffleMode: 'direct', includeOptics: true, includeCabling: true
};
const resultFor = (network, changes = {}) => (network === 'ib' ? BOMEngineB300IB : BOMEngineB300).calculate({
  ...base, ...changes, networkType: network,
  servers: network === 'ib' ? 144 : 128,
  switchModel: network === 'ib' ? 'Q3400-RA' : 'SN5610'
});
const graphFor = (network, changes) => TopologyEngine.fromResult(resultFor(network, changes));
const count = (html, expression) => (html.match(expression) || []).length;
const surface = (plan) => plan.nodes.map((node) => [node.label, node.note, ...(node.details || [])].filter(Boolean).join(' ')).join('\n');
const legacy = /GB300|NVL72|Tray|HAC|GB300-R|四\s*Rail|4\s*Rail/i;
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('PASS', name); }

test('RoCE128 detail uses 128 nodes / 1024 GPU and the real 32 Leaf / 16 Spine pools', () => {
  const result = resultFor('roce');
  assert.equal(result.arch.servers, 128);
  assert.equal(result.arch.gpus, 1024);
  assert.equal(result.compute.leaves, 32);
  assert.equal(result.compute.spines, 16);
  const html = DetailTopology.renderEastwest(TopologyEngine.fromResult(result), { su: 1 });
  assert.equal(count(html, /class="pt-detail-switch" data-node-id="compute-leaf"/g), 32);
  assert.equal(count(html, /class="pt-detail-switch" data-node-id="compute-spine"/g), 16);
  assert.match(html, /128 Nodes \/ 1024 GPU/);
  assert.match(html, /SN5610/);
  assert.match(html, /64 个 HGX B300 NVL8 Server/);
  assert.match(html, /8×CX-8/);
  assert.match(html, /BF3240 双 400G CI/);
  assert.match(html, /Dual Grouped 32 \/ Rail-isolated 64；Quad Grouped 64 \/ Rail-isolated 128/);
  assert.match(html, /NVIS138-NCPRA-B300 v2/);
  assert.match(html, /只读/);
  assert.doesNotMatch(html, legacy);
});

test('RoCE dual/grouped SU sizes are read from arch.nodesPerSU, never recalculated in the view', () => {
  for (const [planeMode, railGrouping, nodesPerSU] of [
    ['dual', 'grouped', 32], ['dual', 'isolated', 64],
    ['quad', 'grouped', 64], ['quad', 'isolated', 128]
  ]) {
    const graph = graphFor('roce', { planeMode, railGrouping });
    assert.equal(graph.baseResult.arch.nodesPerSU, nodesPerSU);
    graph.baseResult.arch.racks = 9999; // stale planning metadata must not enter this view
    graph.baseResult.arch.racksPerSU = 777;
    const html = DetailTopology.renderEastwest(graph, { su: 1 });
    assert.match(html, new RegExp(`当前 ${nodesPerSU} 节点/SU`));
    assert.doesNotMatch(html, /9999|777/);
    assert.doesNotMatch(html, legacy);
  }
});

test('RoCE128 X6 plan keeps SN5610 source cards, native links and RD read-only scope', () => {
  const graph = graphFor('roce');
  const before = JSON.stringify(graph);
  const plan = X6Fabric._buildPlan(graph, { section: 'eastwest', selectedSu: 1 });
  assert.equal(JSON.stringify(graph), before, 'presentation must not mutate the RD graph');
  assert.match(surface(plan), /128 Nodes \/ 1024 GPU/);
  assert.match(surface(plan), /32 Leaf \/ 16 Spine/);
  assert.match(surface(plan), /SN5610/);
  assert.match(surface(plan), /8×CX-8/);
  assert.match(surface(plan), /NVIS138-NCPRA-B300 v2/);
  assert.match(surface(plan), /全组 4096×200G · Compute Leaf → Spine/);
  const devices = plan.nodes.filter((node) => node.kind === 'device');
  assert.ok(devices.length > 0);
  assert.ok(devices.every((node) => node.movable === false), 'all B300 RD device cards are read-only');
  assert.doesNotMatch(surface(plan), legacy);
});

test('B300 two-tier drawings expose four RoCE rail groups without replacing eight actual GPU rails', () => {
  const grouped = X6Fabric._buildPlan(graphFor('roce'), { section: 'eastwest', selectedSu: 1 });
  assert.equal(grouped.nodes.filter((node) => node.id.includes('frame/b300-rl-group-')).length, 4);
  assert.match(surface(grouped), /QUAD-PLANE/);
  assert.match(surface(grouped), /4 个 Rail Group/);
  assert.match(surface(grouped), /本图展开 PLANE 1 · 4 Spine \/ Plane/);
  assert.match(surface(grouped), /GROUPED：1 Leaf 连接每节点 2 GPU；每 Rail Group 合并相邻 2 Rails/);
  const groupedLeafs = grouped.nodes.filter((node) => node.kind === 'device' && node.sourceId === 'compute-leaf' && /P1 · RG [1-4] · SU-1 · Leaf/.test(node.label));
  assert.equal(groupedLeafs.length, 4, 'one Leaf per rail group per SU / selected Plane');
  assert.ok(groupedLeafs.every((node) => node.originalQty === 32 && node.displayQty === 1));
  const isolated = X6Fabric._buildPlan(graphFor('roce', { railGrouping: 'isolated' }), { section: 'eastwest', selectedSu: 1 });
  assert.match(surface(isolated), /RAIL-ISOLATED：1 Leaf 连接每节点 1 GPU/);
  assert.equal(isolated.nodes.filter((node) => node.id.includes('frame/b300-rl-group-')).length, 4);
  assert.doesNotMatch(surface(isolated), /GROUPED：/);
});

test('B300 RoCE three-tier presents SLGs inside each rail group, not one global Leaf/Spine pool', () => {
  const result = BOMEngineB300.calculate({ ...base, planeMode: 'quad', servers: 8192, tierMode: 'three' });
  assert.equal(result.arch.computeTier, 'three');
  assert.equal(result.arch.su, 128);
  assert.equal(result.compute.superspines, 1024);
  const plan = X6Fabric._buildPlan(TopologyEngine.fromResult(result), { section: 'eastwest', selectedSu: 1 });
  assert.match(surface(plan), /第 1\/16 SU Group · SU1–8 · 512 Nodes/);
  assert.match(surface(plan), /8 Leaf \+ 8 Spine \/ Rail Group/);
  assert.equal(plan.nodes.filter((node) => node.id.includes('frame/b300-rl-group-')).length, 4);
  assert.ok(plan.nodes.some((node) => node.originalQty === 1024 && node.kind === 'device'));
});

test('B300 two-tier quad only shows Leaf–Spine Shuffle at the RD large-scale threshold', () => {
  for (const servers of [1024, 2048]) {
    const result = BOMEngineB300.calculate({ ...base, planeMode: 'quad', tierMode: 'two', servers });
    const plan = X6Fabric._buildPlan(TopologyEngine.fromResult(result), { section: 'eastwest' });
    const present = plan.nodes.some((node) => node.id.includes('b300-leaf-spine-shuffle'));
    assert.equal(present, servers >= 2048, String(servers));
    assert.equal(result.compute.leafSpineShuffleRequired, servers >= 2048);
  }
});

test('B300 IB remains eight rail groups and four-member SLGs at three tier', () => {
  const twoTier = X6Fabric._buildPlan(graphFor('ib'), { section: 'eastwest', selectedSu: 1 });
  assert.equal(twoTier.nodes.filter((node) => node.id.includes('frame/b300-rl-group-')).length, 8);
  assert.match(surface(twoTier), /QUANTUM-3 \/ 8 个 Rail/);
  assert.match(surface(twoTier), /没有 RoCE Shuffle/);
  const result = BOMEngineB300IB.calculate({ ...base, networkType: 'ib', servers: 2592, switchModel: 'Q3400-RA', tierMode: 'three' });
  const plan = X6Fabric._buildPlan(TopologyEngine.fromResult(result), { section: 'eastwest', selectedSu: 1 });
  assert.match(surface(plan), /第 1\/9 SU Group · SU1–4 · 288 Nodes/);
  assert.equal(plan.nodes.filter((node) => node.id.includes('frame/b300-rl-group-')).length, 8);
  assert.equal(result.compute.cores, 144);
});

test('IB144 detail and X6 plan use 144 nodes / 1152 GPU, 16 Q3400 Leaf and 8 Spine', () => {
  const graph = graphFor('ib');
  assert.equal(graph.baseResult.arch.nodesPerSU, 72);
  assert.equal(graph.baseResult.arch.gpus, 1152);
  assert.equal(graph.baseResult.compute.leaves, 16);
  assert.equal(graph.baseResult.compute.spines, 8);
  const html = DetailTopology.renderEastwest(graph, { su: 2 });
  assert.equal(count(html, /class="pt-detail-switch" data-node-id="compute-leaf"/g), 16);
  assert.equal(count(html, /class="pt-detail-switch" data-node-id="compute-spine"/g), 8);
  assert.match(html, /144 Nodes \/ 1152 GPU/);
  assert.match(html, /Q3400/);
  assert.match(html, /当前 72 节点\/SU/);
  assert.match(html, /8×800G HCA/);
  assert.match(html, /RD-12520-001-V4\.1/);
  assert.doesNotMatch(html, legacy);
  const plan = X6Fabric._buildPlan(graph, { section: 'eastwest', selectedSu: 2 });
  assert.match(surface(plan), /Compute Leaf · 16 台 · Q3400/);
  assert.match(surface(plan), /Compute Spine · 8 台 · Q3400/);
  assert.match(surface(plan), /SU-2 \/ 2/);
  assert.match(surface(plan), /全组 1152×800G · Compute Leaf → Spine/);
  assert.ok(plan.nodes.filter((node) => node.kind === 'device').every((node) => node.movable === false));
  assert.doesNotMatch(surface(plan), legacy);
});

test('Converged B300 CI is one BF3240 with two 400G links per actual HGX node', () => {
  for (const network of ['roce', 'ib']) {
    const graph = graphFor(network);
    const html = DetailTopology.renderConverged(graph);
    assert.match(html, /HGX B300 BF3240 · 双 400G CI/);
    assert.match(html, /每 Node BF3240 2×400G/);
    assert.match(html, new RegExp(`双 400G CI <span>×${graph.baseResult.arch.servers}<\/span>`));
    assert.match(html, /只读/);
    assert.doesNotMatch(html, legacy);
    const plan = X6Fabric._buildPlan(graph, { section: 'converged' });
    assert.match(surface(plan), /HGX B300 BF3240 · 双 400G CI/);
    assert.match(surface(plan), /每 Node 1×BF3240，2×400G CI/);
    assert.doesNotMatch(surface(plan), legacy);
  }
});

test('partial B300 graphs fail soft in both presentation adapters', () => {
  const graph = {
    profile: 'b300:roce', baseResult: { input: { platform: 'b300' }, networkType: 'roce', arch: {}, compute: {}, converged: {}, oob: {} },
    nodes: [], links: []
  };
  assert.match(DetailTopology.renderEastwest(graph, {}), /HGX B300 NVL8 Server/);
  assert.match(DetailTopology.renderConverged(graph), /B300 RD 图谱/);
  for (const section of ['eastwest', 'converged', 'oob', 'all']) {
    const plan = X6Fabric._buildPlan(graph, { section });
    assert.ok(Array.isArray(plan.nodes) && Array.isArray(plan.edges));
  }
  const partialLegacy = { profile: 'roce', baseResult: { arch: {}, compute: {} }, nodes: [], links: [] };
  assert.match(DetailTopology.renderEastwest(partialLegacy, {}), /拓扑字段不完整/);
});

test('GB300 presentation keeps its independent legacy rack/Tray behavior', () => {
  const result = BOMEngine.calculate({
    racks: 14, hpsServers: 64, hpsPortForm: '400Gx2',
    appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true
  });
  const graph = TopologyEngine.fromResult(result);
  assert.notEqual(graph.baseResult.input.platform, 'b300');
  assert.match(DetailTopology.renderEastwest(graph, { su: 1 }), /GB300 NVL72|GB300-R/);
  assert.match(DetailTopology.renderConverged(graph), /GB300 BF3|每 Tray 4×400G/);
  const plan = X6Fabric._buildPlan(graph, { section: 'eastwest', selectedSu: 1 });
  assert.match(surface(plan), /GB300|NVL72|Tray/);
  assert.ok(plan.nodes.filter((node) => node.kind === 'device').some((node) => node.movable === true));
});

test('CustomFabric remains editable even with a B300-shaped metadata object', () => {
  const graph = {
    mode: 'custom', profile: 'b300:roce', baseResult: { input: { platform: 'b300' } },
    nodes: [{ id: 'custom-leaf', label: 'Custom Leaf', model: 'SN5610', qty: 1, x: 20, y: 30 }], links: []
  };
  const before = JSON.stringify(graph);
  const plan = X6Fabric._buildPlan(graph, { section: 'custom' });
  assert.equal(plan.section, 'custom');
  assert.equal(JSON.stringify(graph), before);
  const device = plan.nodes.find((node) => node.kind === 'device');
  assert.equal(device.label, 'Custom Leaf');
  assert.equal(device.movable, true);
  assert.doesNotMatch(device.note, /B300 RD scope/);
});

console.log(`${passed} B300 topology checks passed`);
