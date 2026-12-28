'use strict';

const assert = require('node:assert/strict');
require('../js/topology-catalog.js');
const Fabric = require('../js/custom-fabric.js');

assert.strictEqual(globalThis.CustomFabric, Fabric);

let total = 0;
let passed = 0;
function test(name, fn) {
  total += 1;
  try {
    fn();
    passed += 1;
    console.log('PASS', name);
  } catch (error) {
    process.exitCode = 1;
    console.error('FAIL', name);
    console.error(error && error.stack ? error.stack : error);
  }
}

function expectError(fn, code, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof Error);
    if (code) assert.equal(error.code, code, error.message);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

function switchModel(id = 'acme-switch', extra = {}) {
  return Object.assign({
    id,
    label: `Acme ${id}`,
    kind: 'switch',
    vendor: 'Acme Networks',
    family: 'acme-fabric',
    data: { count: 16, nativeRate: 400, interface: 'OSFP', text: '16×400G OSFP', breakoutLanes: 32 },
    management: { count: 1, text: '1×RJ45 管理口', interface: 'RJ45' },
    powerCords: 2,
    source: 'Customer supplied specification'
  }, extra);
}

function endpointModel(id = 'acme-endpoint', extra = {}) {
  return Object.assign({
    id,
    label: `Acme ${id}`,
    kind: 'endpoint',
    vendor: 'Example Vendor',
    family: 'acme-fabric',
    data: { count: 8, nativeRate: 400, interface: 'OSFP', text: '8×400G OSFP', adapterPortDetails: { lanes: 8 } },
    management: { count: 0, text: '无独立管理口' },
    powerCords: 1,
    description: 'Exact endpoint description supplied by customer'
  }, extra);
}

function twinMedia(id = 'acme-twin', extra = {}) {
  return Object.assign({
    id,
    name: 'Acme 800G twin-port / 2×400G',
    family: 'acme-fabric',
    speed: 400,
    linksPerModule: 2,
    ratio: 0.5,
    moduleLabel: 'Acme 800G twin-port OSFP',
    moduleEn: 'Acme 800G Twin-port OSFP',
    cables: [{ name: 'MPO-8/APC Customer SMF', perLink: 1 }, { name: 'MPO-12/APC Customer SMF', perLink: 1 }]
  }, extra);
}

function singleMedia(id = 'acme-single', extra = {}) {
  return Object.assign({
    id,
    name: 'Acme 400G single-port',
    family: 'acme-fabric',
    speed: 400,
    linksPerModule: 1,
    moduleRatio: 1,
    cagesPerLink: 1,
    module: 'Acme 400G DR4 OSFP',
    cables: ['MPO-12/APC Customer SMF']
  }, extra);
}

function defaultTwinGraph() {
  const graph = Fabric.emptyGraph({ projectName: 'Default twin validation' });
  Fabric.addNode(graph, { id: 'leaf', model: 'SN5610', qty: 3 });
  Fabric.addNode(graph, { id: 'spine', model: 'SN5610', qty: 2 });
  Fabric.addLink(graph, { id: 'fabric-uplink', source: 'leaf', target: 'spine', count: 5, media: 'twin400_mpo', cable: 'MPO-8/APC SMF' });
  return graph;
}

function item(result, typeKey, model) {
  return result.bom.items.find((entry) => entry.typeKey === typeKey && (!model || entry.model === model));
}

test('01 empty graph is valid and builds an empty custom result', () => {
  const graph = Fabric.emptyGraph({ projectName: 'Blank custom fabric', includeOptics: false });
  assert.deepEqual(Object.keys(graph), ['schema', 'mode', 'sourceInput', 'projectName', 'nodes', 'links', 'models', 'media', 'custom']);
  assert.equal(graph.schema, 'physical-topology-v1');
  assert.equal(graph.mode, 'custom');
  assert.equal(graph.custom, true);
  assert.equal(Fabric.validateGraph(graph).valid, true);
  const result = Fabric.buildBom(graph);
  assert.equal(result.valid, true);
  assert.equal(result.input.projectName, 'Blank custom fabric');
  assert.equal(result.input.includeOptics, false);
  assert.equal(result.input.includeCabling, true);
  assert.equal(result.arch.planeLabel, 'Custom topology');
  assert.equal(result.arch.racks, 0);
  assert.equal(result.compute.switchCount, 0);
  assert.equal(result.converged.switchCount, 0);
  assert.equal(result.oob.switchCount, 0);
  assert.deepEqual(result.bom, { items: [], groups: [] });
  assert.equal(result.stats.networkLines, 0);
  assert.deepEqual(result.errors, []);
});

test('02 custom switch preserves full model, vendor family and exact description', () => {
  const graph = Fabric.emptyGraph();
  const node = Fabric.addNode(graph, {
    id: 'edge-a', role: 'warehouse-edge', qty: 3,
    model: switchModel('acme-a900', { label: 'Acme A900 Exact SKU', description: 'Exact customer switch description' })
  });
  assert.equal(node.id, 'edge-a');
  assert.equal(graph.models['acme-a900'].data.breakoutLanes, 32);
  assert.equal(graph.models['acme-a900'].vendor, 'Acme Networks');
  assert.equal(graph.models['acme-a900'].family, 'acme-fabric');
  assert.equal(node.kind, 'switch');
  const result = Fabric.buildBom(graph);
  const device = item(result, 'switch');
  assert.equal(device.model, 'Acme A900 Exact SKU');
  assert.equal(device.description, 'Exact customer switch description');
  assert.equal(device.qty, 3);
  assert.equal(device.unit, '台');
  assert.equal(device.vendor, 'Acme Networks');
  assert.equal(device.family, 'acme-fabric');
  assert.equal(result.stats.totalSwitchCount, 3);
  assert.equal(item(result, 'power').qty, 6);
  assert.equal(result.compute.leaves, 0);
  assert.equal(result.compute.spines, 0);
});

test('03 mixed multi-hop full path counts every independent connection', () => {
  const graph = Fabric.emptyGraph({ projectName: 'Mixed path' });
  const fiber = singleMedia('path-400');
  Fabric.addNode(graph, { id: 'devices', model: endpointModel('path-devices'), qty: 4, role: 'compute' });
  Fabric.addNode(graph, { id: 'aggregation', model: switchModel('path-agg'), qty: 2 });
  Fabric.addNode(graph, { id: 'core', model: switchModel('path-core'), qty: 2 });
  Fabric.addNode(graph, { id: 'storage', model: endpointModel('path-storage', { kind: 'server' }), qty: 2 });
  Fabric.addLink(graph, { id: 'device-agg', source: 'devices', target: 'aggregation', count: 1, media: fiber });
  Fabric.addLink(graph, { id: 'agg-core', source: 'aggregation', target: 'core', count: 1, media: 'path-400' });
  Fabric.addLink(graph, { id: 'core-storage', source: 'core', target: 'storage', count: 1, media: 'path-400' });
  const result = Fabric.buildBom(graph);
  assert.equal(result.compute.totalLinks, 4 + 2 + 2);
  assert.equal(result.stats.totalOptics, 8 + 4 + 4);
  assert.equal(result.stats.totalSwitchCount, 4);
  assert.equal(result.converged.appQty, 2);
  assert.equal(result.converged.hpsQty, 4);
  assert.equal(result.stats.serverCount, 6);
  assert.equal(result.bom.items.filter((entry) => entry.typeKey === 'cable').reduce((sum, entry) => sum + entry.qty, 0), 8);
});

test('04 default 2x400G twin module and MPO-8 selection use independent per-unit ceil', () => {
  const graph = defaultTwinGraph();
  const result = Fabric.buildBom(graph);
  const optics = result.bom.items.filter((entry) => entry.typeKey === 'optic');
  assert.equal(optics.length, 1);
  // The catalog now carries the reference OPN in the display name; assert the
  // stable media identity and physical family instead of freezing the label.
  assert.equal(optics[0].mediaId, 'twin400_mpo');
  assert.match(optics[0].model, /^MMS4X00-NM-T · 800G 双端口 OSFP/);
  assert.equal(optics[0].linksPerModule, 2);
  assert.equal(optics[0].qty, 17, '3×ceil(5/2) + 2×ceil(7.5/2) = 9 + 8');
  assert.equal(optics[0].linksPerModule, 2);
  assert.equal(optics[0].moduleRatio, 0.5);
  assert.match(optics[0].basis, /ceil\(5\/2\)/);
  assert.match(optics[0].basis, /ceil\(7\.5\/2\)/);
  const cable = item(result, 'cable');
  assert.equal(cable.model, 'MPO-8/APC SMF');
  assert.equal(cable.qty, 15);
  assert.equal(result.compute.totalLinks, 15);
  assert.equal(result.stats.totalOptics, 17);
  const detail = result.topology.validation.links[0];
  assert.equal(detail.source.modules, 9);
  assert.equal(detail.target.modules, 8);
  assert.equal(detail.source.cagesPerUnit, 3);
  assert.equal(detail.target.cagesPerUnit, 4);
});

test('05 custom endpoint media differences do not merge source and target optics', () => {
  const graph = Fabric.emptyGraph();
  const source = switchModel('asymmetric-source', { family: 'mixed-400' });
  const target = endpointModel('asymmetric-target', {
    family: 'mixed-400',
    data: { count: 8, nativeRate: 400, interface: 'QSFP-DD', text: '8×400G QSFP-DD' }
  });
  Fabric.addNode(graph, { id: 'source', model: source, qty: 2 });
  Fabric.addNode(graph, { id: 'target', model: target, qty: 3 });
  Fabric.addLink(graph, {
    id: 'asymmetric-link', source: 'source', target: 'target', count: 3,
    media: {
      id: 'asymmetric-media', name: '400G asymmetric endpoint media', family: 'mixed-400', speed: 400,
      linksPerModule: 1, moduleRatio: 1, module: 'Fallback module',
      endpoints: {
        source: { interface: 'OSFP', linksPerModule: 2, moduleRatio: 0.5, module: 'Source 800G OSFP 2×400G', moduleEn: 'Source Twin OSFP' },
        target: { interface: 'QSFP-DD', linksPerModule: 1, moduleRatio: 1, module: 'Target 400G QSFP-DD DR4', moduleEn: 'Target QSFP-DD' }
      },
      cables: [{ name: 'MPO-12 APC custom polarity B', perLink: 2 }]
    }
  });
  const result = Fabric.buildBom(graph);
  const optics = result.bom.items.filter((entry) => entry.typeKey === 'optic');
  assert.equal(optics.length, 2);
  assert.equal(item(result, 'optic', 'Source 800G OSFP 2×400G').qty, 4);
  assert.equal(item(result, 'optic', 'Target 400G QSFP-DD DR4').qty, 6);
  assert.equal(result.stats.totalOptics, 10);
  assert.equal(item(result, 'cable').qty, 12, 'two declared MPO cables per logical link');
  assert.equal(result.compute.totalLinks, 6);
});

test('06 total countMode uses source qty and target qty without early global rounding', () => {
  const graph = Fabric.emptyGraph();
  const model = switchModel('round-switch');
  Fabric.addNode(graph, { id: 'sources', model, qty: 2 });
  Fabric.addNode(graph, { id: 'targets', model: 'round-switch', qty: 4 });
  Fabric.addLink(graph, { id: 'total-five', source: 'sources', target: 'targets', count: 5, countMode: 'total', media: twinMedia('round-twin') });
  const result = Fabric.buildBom(graph);
  const optic = item(result, 'optic');
  assert.equal(optic.qty, 8, '2×ceil(2.5/2) + 4×ceil(1.25/2) = 4 + 4');
  assert.equal(item(result, 'cable').qty, 5);
  assert.equal(result.topology.validation.links[0].source.perUnitLinks, 2.5);
  assert.equal(result.topology.validation.links[0].target.perUnitLinks, 1.25);
});

test('07 per-source source qty is honored before destination per-unit rounding', () => {
  const graph = Fabric.emptyGraph();
  Fabric.addNode(graph, { id: 'source', model: switchModel('quantity-source'), qty: 4 });
  Fabric.addNode(graph, { id: 'target', model: endpointModel('quantity-target'), qty: 3 });
  Fabric.addLink(graph, { id: 'quantity-link', source: 'source', target: 'target', count: 3, media: twinMedia('quantity-media') });
  const result = Fabric.buildBom(graph);
  assert.equal(result.compute.totalLinks, 12);
  assert.equal(result.topology.validation.links[0].source.modules, 8, '4×ceil(3/2)');
  assert.equal(result.topology.validation.links[0].target.modules, 6, '3×ceil(4/2)');
  assert.equal(result.stats.totalOptics, 14);
});

test('08 cage overflow reports exact model, capacity and excess; build refuses invalid graph', () => {
  const graph = Fabric.emptyGraph();
  const limited = switchModel('two-cage-switch', { data: { count: 2, nativeRate: 400, interface: 'OSFP', text: '2×400G OSFP' } });
  Fabric.addNode(graph, { id: 'limited-a', model: limited, qty: 1 });
  Fabric.addNode(graph, { id: 'limited-b', model: 'two-cage-switch', qty: 1 });
  Fabric.addLink(graph, { id: 'overbooked', source: 'limited-a', target: 'limited-b', count: 1, media: singleMedia('limited-media') });
  graph.links[0].count = 3;
  const validation = Fabric.validateGraph(graph);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some((message) => message.includes('two-cage-switch') && message.includes('上限 2') && message.includes('超出 1 个笼位')), validation.errors.join('\n'));
  expectError(() => Fabric.buildBom(graph), 'INVALID_GRAPH', /超出 1 个笼位/);
  expectError(() => Fabric.addLink(Fabric.emptyGraph(), { source: 'none', target: 'other', count: 1, media: 'x' }), 'MISSING_ENDPOINT');
});

test('09 addLink rejects capacity overflow atomically', () => {
  const graph = Fabric.emptyGraph();
  const limited = switchModel('atomic-two-port', { data: { count: 2, nativeRate: 400, interface: 'OSFP', text: '2 ports' } });
  Fabric.addNode(graph, { id: 'a', model: limited, qty: 1 });
  Fabric.addNode(graph, { id: 'b', model: 'atomic-two-port', qty: 1 });
  expectError(() => Fabric.addLink(graph, { source: 'a', target: 'b', count: 3, media: singleMedia('atomic-media') }), 'INVALID_LINK', /超出 1 个笼位/);
  assert.equal(graph.links.length, 0);
  assert.equal(Object.keys(graph.media).length, 0, 'failed media registration is rolled back');
});

test('10 normalizeGraph accepts wrapper, JSON, missing coordinates and is deterministic', () => {
  const original = defaultTwinGraph();
  const input = JSON.parse(JSON.stringify(original));
  delete input.nodes[0].x;
  delete input.nodes[0].y;
  const normalized = Fabric.normalizeGraph({ graph: input });
  assert.equal(normalized.nodes[0].x, 0);
  assert.equal(normalized.nodes[0].y, 0);
  const viaString = Fabric.normalizeGraph(JSON.stringify({ graph: input }));
  assert.deepEqual(viaString, normalized);
  assert.deepEqual(Fabric.buildBom(normalized), Fabric.buildBom(original));
  assert.doesNotThrow(() => JSON.stringify(Fabric.buildBom(original)));
});

test('11 import reports Chinese structural, illegal field and incomplete reference errors', () => {
  expectError(() => Fabric.normalizeGraph('{not json'), 'INVALID_JSON', /导入 JSON 无法解析/);
  expectError(() => Fabric.normalizeGraph({ schema: 'other', nodes: [], links: [] }), 'INVALID_SCHEMA', /physical-topology-v1/);
  expectError(() => Fabric.normalizeGraph({ nodes: [], links: [], exec: 'process.exit()' }), 'UNKNOWN_FIELD', /非法字段/);
  expectError(() => Fabric.normalizeGraph('{"__proto__":{"polluted":true},"nodes":[],"links":[]}'), 'UNSAFE_FIELD', /非法字段/);
  expectError(() => Fabric.normalizeGraph({ nodes: [{ id: 'orphan', model: 'not-stored', qty: 1 }], links: [] }), 'MISSING_MODEL', /缺失的模型/);
  const missingMedia = Fabric.emptyGraph();
  Fabric.addNode(missingMedia, { id: 'a', model: 'SN5610', qty: 1 });
  Fabric.addNode(missingMedia, { id: 'b', model: 'SN5610', qty: 1 });
  missingMedia.links.push({ source: 'a', target: 'b', count: 1 });
  expectError(() => Fabric.normalizeGraph(missingMedia), 'MISSING_MEDIA', /缺少介质/);
  const invalid = Fabric.validateGraph({ nodes: [{ id: 'bad', model: 'SN5610', qty: 0 }], links: [] });
  assert.equal(invalid.valid, false);
  assert.match(invalid.errors.join('\n'), /qty/);
});

test('12 optics and cabling selectors are independent and preserve physical link totals', () => {
  const graph = defaultTwinGraph();
  const noMedia = Fabric.buildBom(graph, { includeOptics: false, includeCabling: false });
  assert.equal(noMedia.bom.items.some((entry) => entry.typeKey === 'optic' || entry.typeKey === 'cable'), false);
  assert.equal(noMedia.stats.totalOptics, 0);
  assert.equal(noMedia.compute.requiredOptics, 17);
  assert.equal(noMedia.compute.totalLinks, 15);
  assert.equal(item(noMedia, 'switch').qty, 5);
  assert.equal(item(noMedia, 'power').qty, 20);

  const cablesOnly = Fabric.buildBom(graph, { includeOptics: false, includeCabling: true });
  assert.equal(cablesOnly.bom.items.some((entry) => entry.typeKey === 'optic'), false);
  assert.equal(item(cablesOnly, 'cable').qty, 15);
  assert.equal(cablesOnly.stats.totalOptics, 0);

  const opticsOnly = Fabric.buildBom(graph, { includeOptics: true, includeCabling: false });
  assert.equal(item(opticsOnly, 'optic').qty, 17);
  assert.equal(opticsOnly.bom.items.some((entry) => entry.typeKey === 'cable'), false);

  const fromInput = Fabric.emptyGraph({ includeOptics: false, includeCabling: false });
  assert.deepEqual(Fabric.buildBom(fromInput).input.includeOptics, false);
  assert.deepEqual(Fabric.buildBom(fromInput, { includeOptics: true }).input.includeOptics, true);
});

test('13 arbitrary non-NVIDIA vendor and arbitrary declared MPO family survive JSON round trip', () => {
  const graph = Fabric.emptyGraph();
  const model = switchModel('vendor-x-switch', { label: 'Vendor X X12', vendor: 'Vendor X GmbH', family: 'vendor-x-ethernet', description: 'Vendor X exact hardware description' });
  Fabric.addNode(graph, { id: 'x1', model, qty: 1 });
  Fabric.addNode(graph, { id: 'x2', model: 'vendor-x-switch', qty: 1 });
  Fabric.addLink(graph, {
    source: 'x1', target: 'x2', count: 2,
    media: twinMedia('vendor-x-media', {
      family: 'vendor-x-ethernet',
      module: 'Vendor X proprietary pluggable',
      cables: ['MPO-16/APC customer-specific SMF']
    })
  });
  const result = Fabric.buildBom(graph);
  assert.equal(item(result, 'switch').vendor, 'Vendor X GmbH');
  assert.equal(item(result, 'switch').description, 'Vendor X exact hardware description');
  assert.equal(item(result, 'switch').family, 'vendor-x-ethernet');
  assert.equal(item(result, 'cable').model, 'MPO-16/APC customer-specific SMF');
  assert.equal(item(result, 'cable').family, 'vendor-x-ethernet');
  assert.equal(result.bom.items.some((entry) => entry.model.startsWith('NVIDIA')), false);
  const roundTrip = Fabric.buildBom(JSON.parse(JSON.stringify(result.topology.graph)));
  assert.deepEqual(roundTrip.bom, result.bom);
});

test('14 duplicate device/media pairs are rejected in either direction without data loss', () => {
  const graph = Fabric.emptyGraph();
  Fabric.addNode(graph, { id: 'a', model: switchModel('duplicate-a'), qty: 1 });
  Fabric.addNode(graph, { id: 'b', model: endpointModel('duplicate-b'), qty: 1 });
  Fabric.addLink(graph, { id: 'original', source: 'a', target: 'b', count: 2, media: twinMedia('duplicate-media'), cable: 'MPO-12/APC Customer SMF' });
  const before = JSON.stringify(graph);
  expectError(() => Fabric.addLink(graph, { source: 'a', target: 'b', count: 1, media: 'duplicate-media' }), 'DUPLICATE_LINK', /拒绝重复计数/);
  expectError(() => Fabric.addLink(graph, { source: 'b', target: 'a', count: 1, media: 'duplicate-media' }), 'DUPLICATE_LINK', /拒绝重复计数/);
  assert.equal(JSON.stringify(graph), before);
  expectError(() => Fabric.addLink(graph, { source: 'a', target: 'a', count: 1, media: 'duplicate-media' }), 'SELF_LINK', /自环/);
  expectError(() => Fabric.addLink(graph, { source: 'a', target: 'b', count: 2, media: twinMedia('new-media', { speed: 100 }), cable: 'Not declared cable' }), 'UNDECLARED_CABLE', /未在介质/);
  assert.equal(JSON.stringify(graph), before);
});

test('15 family, interface and module packing errors are explicit', () => {
  const graph = Fabric.emptyGraph();
  Fabric.addNode(graph, { id: 'a', model: switchModel('compat-a', { family: 'acme-only' }), qty: 1 });
  Fabric.addNode(graph, { id: 'b', model: endpointModel('compat-b', { family: 'acme-only' }), qty: 1 });
  expectError(() => Fabric.addLink(graph, { source: 'a', target: 'b', count: 1, media: singleMedia('wrong-family', { family: 'other-family' }) }), 'FAMILY_MISMATCH', /技术族/);
  expectError(() => Fabric.addLink(graph, {
    source: 'a', target: 'b', count: 1,
    media: singleMedia('wrong-interface', { family: 'acme-only', interface: 'QSFP-DD' })
  }), 'INTERFACE_MISMATCH', /不兼容/);
  expectError(() => Fabric.addLink(graph, {
    source: 'a', target: 'b', count: 1,
    media: singleMedia('wrong-ratio', { ratio: 0.75 })
  }), 'CONFLICTING_ALIAS', /别名值互相冲突/);
  expectError(() => Fabric.addLink(graph, {
    source: 'a', target: 'b', count: 1,
    media: { id: 'three-port', name: 'invalid', speed: 400, linksPerModule: 3, ratio: 1 / 3, module: 'invalid' }
  }), 'INVALID_MODULE_PACKING', /1 或 2/);
});

test('16 declared management ports are separate from data cages and missing links warn', () => {
  const graph = Fabric.emptyGraph();
  const managementOnly = {
    id: 'management-appliance', label: 'Management appliance', kind: 'endpoint',
    data: { count: 0, nativeRate: 0, interface: 'None', text: '无数据端口' },
    management: { count: 1, interface: 'RJ45', text: '1×RJ45', required: true },
    powerCords: 0
  };
  Fabric.addNode(graph, { id: 'unmanaged', model: managementOnly, qty: 1 });
  Fabric.addNode(graph, { id: 'managed-switch', model: switchModel('mgmt-switch'), qty: 1 });
  Fabric.addLink(graph, { id: 'management-only-link', source: 'unmanaged', target: 'managed-switch', count: 1, media: 'cat6_mgmt' });
  const result = Fabric.buildBom(graph);
  const detail = result.topology.validation.links[0];
  assert.equal(detail.kind, 'management');
  assert.equal(detail.source.cagesPerUnit, 0);
  assert.equal(detail.target.cagesPerUnit, 0);
  assert.equal(detail.source.managementPerUnit, 1);
  assert.equal(detail.source.modules, 0);
  assert.equal(result.compute.totalLinks, 0);
  assert.equal(result.stats.totalOptics, 0);
  assert.equal(item(result, 'cable').model, 'Cat6/Cat6A RJ45');
  assert.equal(result.warnings.some((warning) => warning.includes('Management') || warning.includes('管理连接')), false, 'declared management requirement is physically connected');

  const isolated = Fabric.emptyGraph();
  Fabric.addNode(isolated, { id: 'warning-node', model: managementOnly, qty: 2 });
  const warningResult = Fabric.buildBom(isolated);
  assert.equal(warningResult.valid, true);
  assert.ok(warningResult.warnings.some((warning) => warning.includes('无外接管理') && warning.includes('management-appliance')));
});

test('17 default NVIDIA model replacement requires allowReplace', () => {
  const spec = Object.assign({}, TopologyCatalog.DEVICES.SN5610, { label: 'Not the default SN5610' });
  expectError(() => Fabric.createModel(spec), 'MODEL_EXISTS', /allowReplace/);
  const replacement = Fabric.createModel(Object.assign({}, spec, { allowReplace: true, vendor: 'Other Vendor' }));
  assert.equal(replacement.label, 'Not the default SN5610');
  assert.equal(replacement.vendor, 'Other Vendor');
  assert.equal(replacement.catalog, false);
  assert.equal(replacement.allowReplace, true, 'serializable approval survives createModel → addNode');
  const graph = Fabric.emptyGraph();
  Fabric.addNode(graph, { id: 'replacement', model: replacement, qty: 1 });
  assert.equal(item(Fabric.buildBom(graph), 'switch').model, 'Not the default SN5610');
});

test('18 createModel aliases and BOM required fields are stable for integration', () => {
  const model = Fabric.normalizeModel({
    id: 'aliases-1', label: 'Alias model', kind: 'server',
    data: { portCount: 2, speed: 100, connector: 'QSFP28', text: '2×100G QSFP28' },
    management: { count: 0 }, powerCords: 0
  });
  assert.equal(model.data.count, 2);
  assert.equal(model.data.nativeRate, 100);
  assert.equal(model.data.interface, 'QSFP28');
  assert.equal(model.management.count, 0);
  assert.equal(model.powerCords, 0);
  const result = Fabric.buildBom(defaultTwinGraph());
  assert.equal(result.stats.lines, result.bom.items.length);
  assert.equal(result.stats.networkLines, result.bom.items.length);
  assert.equal(result.stats.serverLines, 0);
  const keys = ['category', 'model', 'description', 'qty', 'unit', 'basis', 'tag', 'manualKey', 'itemUid', 'en', 'typeKey'];
  result.bom.items.forEach((entry) => keys.forEach((key) => assert.ok(Object.prototype.hasOwnProperty.call(entry, key), `missing ${key}`)));
  assert.ok(result.bom.groups.length >= 4);
  assert.equal(result.topology.mode, 'custom');
  assert.equal(result.topology.schema, 'physical-topology-v1');
  assert.equal(result.topology.validation.valid, true);
  assert.equal(result.topology.graph.mode, 'custom');
});

test('19 catalog DAC consumes one cage per link but never invents separate optics', () => {
  const graph = Fabric.emptyGraph();
  Fabric.addNode(graph, { id: 'dac-a', model: 'SN2201', qty: 1 });
  Fabric.addNode(graph, { id: 'dac-b', model: 'SN4700', qty: 1 });
  Fabric.addLink(graph, { id: 'dac-link', source: 'dac-a', target: 'dac-b', count: 2, media: 'dac100' });
  const result = Fabric.buildBom(graph);
  const detail = result.topology.validation.links[0];
  assert.equal(graph.media.dac100.moduleRatio, 0);
  assert.equal(graph.media.dac100.cagesPerLink, 1);
  assert.equal(detail.source.modules, 0);
  assert.equal(detail.target.modules, 0);
  assert.equal(detail.source.cagesPerUnit, 2);
  assert.equal(result.stats.totalOptics, 0);
  assert.equal(item(result, 'cable').model, '1–3m DAC Copper');
  assert.equal(item(result, 'cable').qty, 2);
});

test('20 custom management media supports no data ports and no data optics', () => {
  const graph = Fabric.emptyGraph();
  const model = {
    id: 'custom-mgmt-appliance', label: 'Custom management appliance', kind: 'endpoint',
    data: { count: 0, nativeRate: 0, interface: 'None', text: 'none' },
    management: { count: 2, interface: 'RJ45', text: '2×RJ45' }, powerCords: 0
  };
  Fabric.addNode(graph, { id: 'm1', model, qty: 1 });
  Fabric.addNode(graph, { id: 'm2', model: 'custom-mgmt-appliance', qty: 1 });
  Fabric.addLink(graph, {
    id: 'custom-management', source: 'm1', target: 'm2', count: 2,
    media: {
      id: 'custom-cat6a', name: 'Customer management patch', speed: 1,
      linksPerModule: 1, management: true, module: 'Cat6A patch lead, no optic',
      cables: [{ name: 'Customer RJ45 Cat6A', perEndpoint: 1 }]
    }
  });
  const result = Fabric.buildBom(graph);
  assert.equal(result.compute.totalLinks, 0);
  assert.equal(result.stats.totalOptics, 0);
  assert.equal(result.bom.items.some((entry) => entry.typeKey === 'optic'), false);
  assert.equal(item(result, 'cable').qty, 4, 'perEndpoint=1 means two cords per logical link');
  assert.equal(result.topology.validation.links[0].source.managementPerUnit, 2);
  assert.equal(result.topology.validation.links[0].target.cagesPerUnit, 0);
});

test('21 JSON import cannot execute getters or resolve inherited object keys', () => {
  let executed = false;
  const payload = Fabric.emptyGraph();
  Object.defineProperty(payload, 'nodes', {
    enumerable: true,
    get() { executed = true; return []; }
  });
  expectError(() => Fabric.normalizeGraph(payload), 'NON_SERIALIZABLE', /getter/);
  assert.equal(executed, false, 'normalization must not invoke supplied JavaScript');
  expectError(() => Fabric.normalizeGraph({ nodes: [{ id: 'bad', model: 'toString', qty: 1 }], links: [] }), 'MISSING_MODEL', /缺失的模型/);
  expectError(() => Fabric.normalizeGraph({ nodes: new Array(1), links: [] }), 'NON_SERIALIZABLE', /稀疏项/);
});

console.log(`\n${passed}/${total} custom-fabric tests passed`);
if (passed !== total) process.exitCode = 1;
