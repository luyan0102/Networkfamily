'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'js/engine.js'));
const originalGb300Calculate = global.BOMEngine.calculate;
const originalGb300Defaults = JSON.stringify(global.BOMEngine.DEFAULTS);
require(path.join(root, 'js/engine-b300.js'));

const base = {
  platform: 'b300', servers: 128,
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  planeMode: 'auto', tierMode: 'auto', railGrouping: 'grouped', coolingMode: 'liquid',
  switchModel: 'SN5610', shuffleMode: 'direct',
  includeOptics: true, includeCabling: true, includeSoftware: false
};
const roce = (changes = {}) => global.BOMEngineB300.calculate({ ...base, ...changes });
const ib = (changes = {}) => global.BOMEngineB300IB.calculate({ ...base, ...changes, switchModel: 'Q3400-RA' });
const find = (r, text) => r.bom.items.find((item) => item.model.includes(text));
const transceivers = (r) => r.bom.items.filter((item) => item.lineSpec && item.lineSpec.kind === 'transceiver');
const opticSum = (r) => transceivers(r).reduce((sum, item) => sum + item.qty, 0);
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

// Fail synchronously if this engine ever reaches for GB300 architecture overrides.
global.BOMArchitecture = { apply() { throw new Error('B300 must not call BOMArchitecture.apply'); }, annotate() {} };

test('exports B300 profiles and keeps GB300/custom shared engine untouched', () => {
  assert.match(global.BOMEngineB300.PROFILE.sourceDoc, /HGX B300.*Spectrum-X/);
  assert.equal(global.BOMEngineB300.PROFILE.fileLabelVersion, 'v2');
  assert.equal(global.BOMEngineB300.PROFILE.footerVersion, null);
  assert.equal(global.BOMEngineB300IB.PROFILE.version, 'v4.1');
  assert.equal(global.BOMEngineB300IB.PROFILE, global.BOMEngineB300.PROFILE_IB);
  assert.equal(global.BOMEngine.calculate, originalGb300Calculate);
  assert.equal(JSON.stringify(global.BOMEngine.DEFAULTS), originalGb300Defaults);
});

for (const [servers, su, leaves, spines, eq] of [
  [128, 4, 32, 16, 2048], [256, 8, 64, 32, 4096],
  [512, 16, 128, 64, 8192], [1024, 32, 256, 128, 16384]
]) {
  test(`RoCE Table 2 grouped Dual: ${servers} nodes`, () => {
    const r = roce({ servers, planeMode: 'dual' });
    assert.equal(r.valid, true);
    assert.equal(r.arch.su, su);
    assert.equal(r.arch.servers, servers);
    assert.equal(r.arch.gpus, servers * 8);
    assert.equal(r.arch.racksPerSU, null);
    assert.equal(r.arch.racksEstimated, true);
    assert.equal(r.compute.leaves, leaves);
    assert.equal(r.compute.spines, spines);
    assert.equal(r.compute.trayLeafLinks, eq);
    assert.equal(r.compute.leafSpineLinks, eq);
    assert.equal(r.compute.nativeNodeLeafLinks, eq);
    assert.equal(r.compute.logicalRateGbps, 400);
    assert.equal(r.compute.leafSpineShuffleRequired, false);
  });
}

for (const [servers, su, leaves, spines, eq] of [
  [128, 2, 32, 16, 2048], [256, 4, 64, 32, 4096],
  [512, 8, 128, 64, 8192], [1024, 16, 256, 128, 16384],
  [2048, 32, 512, 256, 32768], [4096, 64, 1024, 512, 65536]
]) {
  test(`RoCE Table 3 grouped Quad: ${servers} nodes`, () => {
    const r = roce({ servers, planeMode: 'quad' });
    assert.equal(r.arch.su, su);
    assert.equal(r.compute.leaves, leaves);
    assert.equal(r.compute.spines, spines);
    assert.equal(r.compute.trayLeafLinks, eq);
    assert.equal(r.compute.leafSpineLinks, eq);
    assert.equal(r.compute.nativeNodeLeafLinks, eq * 2);
    assert.equal(r.compute.nativeLeafSpineLinks, eq * 2);
    assert.equal(r.compute.logicalRateGbps, 200);
    assert.equal(r.compute.linksPerModule, 4);
    assert.equal(r.compute.leafSpineShuffleRequired, servers >= 2048);
  });
}

for (const [servers, su, leaves, spines, supers, eq] of [
  [8192, 128, 2048, 2048, 1024, 131072],
  [16384, 256, 4096, 4096, 2048, 262144]
]) {
  test(`RoCE Table 4 Three-Tier: ${servers} nodes`, () => {
    const r = roce({ servers, planeMode: 'quad' });
    assert.equal(r.arch.computeTier, 'three');
    assert.equal(r.arch.su, su);
    assert.equal(r.compute.leaves, leaves);
    assert.equal(r.compute.spines, spines);
    assert.equal(r.compute.superspines, supers);
    assert.equal(r.compute.trayLeafLinks, eq);
    assert.equal(r.compute.leafSpineLinks, eq);
    assert.equal(r.compute.spineSuperLinks, eq);
    assert.equal(r.compute.totalLinks, eq * 3);
    assert.equal(r.compute.nativeTotalLinks, eq * 6);
    assert.equal(r.compute.leafSpineShuffleRequired, false);
    assert.equal(r.compute.spineSuperShuffleRequired, false);
  });
}

test('RoCE Dual/Quad module rows use native links and host optics stay 8 per node', () => {
  for (const plane of ['dual', 'quad']) {
    const r = roce({ servers: 128, planeMode: plane, includeOptics: true });
    const c = r.compute;
    const native = plane === 'quad' ? 4096 : 2048;
    assert.equal(c.hostOptics, 1024);
    assert.equal(c.leafDownOptics, 1024);
    assert.equal(c.leafUpOptics, 1024);
    assert.equal(c.spineOptics, 1024);
    assert.equal(c.switchOptics, 3072);
    assert.equal(c.optics, 4096);
    const host = transceivers(r).find((item) => item.lineSpec.endpoint === 'compute-node');
    const leaf = transceivers(r).find((item) => item.lineSpec.endpoint === 'leaf-downlink');
    assert.equal(host.qty, 1024);
    assert.equal(host.lineSpec.segmentLinks, native);
    assert.equal(host.lineSpec.nativeLinks, native);
    assert.equal(host.lineSpec.moduleRateGbps, 800);
    assert.equal(host.lineSpec.logicalRateGbps, plane === 'quad' ? 200 : 400);
    assert.equal(host.lineSpec.linksPerModule, plane === 'quad' ? 4 : 2);
    assert.equal(leaf.qty, 1024);
    assert.equal(leaf.lineSpec.segmentLinks, native);
    assert.equal(r.stats.totalOptics, opticSum(r));
    assert.equal(host.lineSpec.opn, null);
    assert.doesNotMatch(host.model, /MMS|980-/);
  }
});

test('RoCE rounding is by node SU, tags non-public point, and racks are only estimates', () => {
  const r = roce({ servers: 129, planeMode: 'quad', coolingMode: 'liquid' });
  assert.equal(r.arch.su, 3);
  assert.equal(r.arch.servers, 192);
  assert.equal(r.arch.gpus, 1536);
  assert.equal(r.arch.racks, 24);
  assert.equal(r.arch.racksEstimated, true);
  assert.equal(r.reviewRequired, true);
  assert.equal(r.arch.publicDesignPoint, false);
  assert.match(r.warnings.join(' '), /不是.*公开|非公开工程/);
  assert.equal(find(r, '计算 Leaf').tag, 'assumption');
  const air = roce({ servers: 129, planeMode: 'quad', coolingMode: 'air' });
  assert.equal(air.arch.servers, 192);
  assert.equal(air.arch.racks, 48);
  assert.equal(air.oob.rows, 3);
});

test('Rail-isolated SU sizes retain the same node-based switch counts', () => {
  const dual = roce({ servers: 128, planeMode: 'dual', railGrouping: 'isolated' });
  assert.equal(dual.arch.nodesPerSU, 64);
  assert.equal(dual.arch.su, 2);
  assert.equal(dual.compute.leaves, 32);
  assert.equal(dual.compute.spines, 16);
  const quad = roce({ servers: 2048, planeMode: 'quad', railGrouping: 'isolated' });
  assert.equal(quad.arch.nodesPerSU, 128);
  assert.equal(quad.arch.su, 16);
  assert.equal(quad.compute.leaves, 512);
  assert.equal(quad.compute.spines, 256);
  const three = roce({ servers: 16384, railGrouping: 'isolated', tierMode: 'three' });
  assert.equal(three.arch.su, 128);
  assert.equal(three.compute.leaves, 4096);
  assert.match(three.warnings.join(' '), /8K\/16K|冲突/);
});

test('Quad Direct/Box cables differ from host optics and retain Leaf-Spine Shuffle', () => {
  const direct = roce({ servers: 2048, shuffleMode: 'direct' });
  assert.equal(direct.compute.hostOptics, 16384);
  assert.equal(find(direct, '2×2 Direct').qty, 16384);
  assert.equal(find(direct, 'RoCE计算网常规段').qty, 32768);
  assert.equal(find(direct, 'Leaf-Spine Shuffle 配线').tag, 'assumption');
  assert.equal(find(direct, 'Leaf-Spine Shuffle 配线').qty, null);
  const box = roce({ servers: 128, shuffleMode: 'box' });
  assert.equal(find(box, 'Shuffle Box').qty, 16);
  assert.equal(find(box, 'RoCE计算网常规段').qty, 6144);
});

test('RoCE converged Two-Tier follows the Page-22 node rules', () => {
  let r = roce({ servers: 128 });
  assert.equal(r.converged.blocks, 2);
  assert.equal(r.converged.ciLeaf, 4);
  assert.equal(r.converged.ciSpine, 4);
  assert.equal(r.converged.ciTrayLeaf, 256);
  assert.equal(r.converged.ciLeafSpine, 32);
  r = roce({ servers: 1024 });
  assert.equal(r.converged.ciLeaf, 32);
  assert.equal(r.converged.ciSpine, 16);
  assert.equal(r.converged.ciLeafSpine, 1024);
  assert.equal(r.converged.ciCore, 0);
});

test('RoCE Table 8 Three-Tier hits all published full-fabric totals', () => {
  for (const [nodes, groups, leaf, spine, core, tray, leafSpine, spineCore] of [
    [2048, 8, 64, 32, 8, 4096, 2048, 512],
    [4096, 16, 128, 64, 16, 8192, 4096, 1024],
    [8192, 32, 256, 128, 32, 16384, 8192, 2048]
  ]) {
    const r = roce({ servers: nodes });
    assert.equal(r.converged.groups, groups);
    assert.equal(r.converged.ciLeaf, leaf);
    assert.equal(r.converged.ciSpine, spine);
    assert.equal(r.converged.ciCore, core);
    assert.equal(r.converged.ciTrayLeaf, tray);
    assert.equal(r.converged.ciLeafSpine, leafSpine);
    assert.equal(r.converged.ciSpineCore, spineCore);
    assert.equal(r.converged.hpsCore, core);
    assert.equal(r.converged.hpsSpineTag, 'assumption');
    assert.equal(r.converged.cpSpine, 4);
  }
});

test('Zero HPS creates no HPS fabric; configured HPS expands by actual ports', () => {
  const zero = roce({ servers: 128, hpsServers: 0, appServerGroups: [] });
  assert.equal(zero.converged.hpsMinLeaf, 1);
  assert.equal(zero.converged.hpsLeaf, 0);
  assert.equal(zero.converged.hpsOptics, 0);
  assert.equal(zero.converged.hpsSpine, 0);
  assert.equal(find(zero, 'HPS Leaf'), undefined);
  assert.equal(zero.converged.tenants, 2);
  assert.equal(zero.converged.controlNodes, 18);
  assert.equal(zero.converged.cpLeaf, 4);
  const configured = roce({ servers: 128, hpsServers: 1000, hpsPortForm: '400Gx2' });
  assert.equal(configured.converged.hpsLeafRequired, 32);
  assert.equal(configured.converged.hpsLeaf, 32);
  assert.equal(configured.converged.hpsCapacity, 2048);
  assert.ok(configured.converged.hpsUtilization <= 1);
  assert.match(configured.notes.map((n) => n.body).join(' '), /不是用户购买.*强制义务/);
});

test('HPS 200G host lanes and 100G app breakouts keep distinct rates and quantities', () => {
  const r = roce({ servers: 128, hpsServers: 10, hpsPortForm: '200Gx4', appServerGroups: [{ form: '100Gx4', qty: 3 }] });
  assert.equal(r.converged.hpsServerPorts, 40);
  assert.equal(r.converged.hpsLeafPorts, 20);
  assert.equal(r.converged.hpsBreakouts, 20);
  assert.equal(r.converged.appBreakout14, 3);
  assert.equal(r.converged.app100Ports, 12);
  const host = transceivers(r).find((item) => item.lineSpec.domain === 'hps' && item.lineSpec.endpoint === 'server');
  const leaf = transceivers(r).find((item) => item.lineSpec.domain === 'hps' && item.lineSpec.endpoint === 'leaf-downlink');
  assert.equal(host.qty, 40);
  assert.equal(host.lineSpec.logicalRateGbps, 200);
  assert.equal(host.lineSpec.linksPerModule, 1);
  assert.equal(leaf.lineSpec.logicalRateGbps, 400);
  assert.equal(leaf.lineSpec.moduleRateGbps, 800);
  assert.equal(leaf.lineSpec.linksPerModule, 2);
  assert.equal(find(r, '1:2 MPO 分支（HPS').qty, 20);
  assert.equal(find(r, '1:4 MPO 分支').qty, 3);
  assert.equal(r.stats.totalBreakouts, 23);
});

test('Ordinary server groups are additional to self-managed control nodes', () => {
  const r = roce({ servers: 128, hpsServers: 0, appServerGroups: [{ form: '200Gx2', qty: 1000 }] });
  assert.equal(r.converged.controlNodes, 18);
  assert.equal(r.converged.appLeaf400, 1000);
  assert.equal(r.converged.requiredCpPorts, 1036);
  assert.equal(r.converged.cpLeafRequired, 9);
  assert.equal(r.converged.cpLeaf, 9);
  assert.ok(r.converged.cpUtilization <= 1);
  assert.equal(r.stats.controlNodes, 18);
  assert.equal(r.stats.serverCount, 1018);
});

test('RoCE OOB is 64 nodes/row, never two TOR per estimated rack', () => {
  const two = roce({ servers: 2048 });
  assert.equal(two.oob.tier, 'two');
  assert.equal(two.oob.rows, 32);
  assert.equal(two.oob.computeLeaf, 96);
  assert.equal(two.oob.fabricMgmtLeaf, 64);
  assert.equal(two.oob.leafTotal, 160);
  assert.equal(two.oob.inRackTor, 0);
  assert.equal(find(two, 'OOB Spine').tag, 'assumption');
  assert.equal(two.oob.rackPdu, null);
  const three = roce({ servers: 2049 });
  assert.equal(three.arch.servers, 2112);
  assert.equal(three.oob.tier, 'three');
  assert.equal(three.oob.corePosition, 32);
  assert.equal(three.oob.inRackTor, 0);
});

for (const [servers, su, leaves, spines, native] of [
  [72, 1, 8, 4, 576], [144, 2, 16, 8, 1152], [288, 4, 32, 18, 2304],
  [576, 8, 64, 36, 4608], [1152, 16, 128, 72, 9216], [1296, 18, 144, 72, 10368]
]) {
  test(`IB Table 2: ${servers} nodes / ${su} SU`, () => {
    const r = ib({ servers });
    assert.equal(r.valid, true);
    assert.equal(r.arch.su, su);
    assert.equal(r.arch.gpus, servers * 8);
    assert.equal(r.arch.racksEstimated, false);
    assert.equal(r.arch.racks, null);
    assert.equal(r.compute.leaves, leaves);
    assert.equal(r.compute.spines, spines);
    assert.equal(r.compute.trayLeafLinks, native);
    assert.equal(r.compute.leafSpineLinks, native);
    assert.equal(r.compute.nativeNodeLeafLinks, native);
    assert.equal(r.compute.logicalRateGbps, 800);
    assert.match(r.compute.tableHeaderConflict, /400G.*800G|header/);
  });
}

for (const [servers, su, leaves, spines, cores, native] of [
  [2592, 36, 288, 288, 144, 20736], [5184, 72, 576, 576, 288, 41472]
]) {
  test(`IB Three-Tier public point: ${servers} nodes`, () => {
    const r = ib({ servers });
    assert.equal(r.arch.computeTier, 'three');
    assert.equal(r.arch.gpus, servers === 2592 ? 20736 : 41472);
    assert.equal(r.arch.su, su);
    assert.equal(r.compute.leaves, leaves);
    assert.equal(r.compute.spines, spines);
    assert.equal(r.compute.cores, cores);
    assert.equal(r.compute.trayLeafLinks, native);
    assert.equal(r.compute.leafSpineLinks, native);
    assert.equal(r.compute.spineSuperLinks, native);
  });
}

test('IB Table 10 splits RHS host and IHS switch 1.6T twin-port modules', () => {
  const r = ib({ servers: 72 });
  assert.equal(r.compute.hostOptics, 576);
  assert.equal(r.compute.leafDownOptics, 288);
  assert.equal(r.compute.leafUpOptics, 288);
  assert.equal(r.compute.spineOptics, 288);
  assert.equal(r.compute.switchOptics, 864);
  assert.equal(r.compute.optics, 1440);
  const host = find(r, '980-9IAU0-00XM00');
  const switches = r.bom.items.filter((item) => item.model.includes('980-9IAH1-00XM00'));
  assert.equal(host.qty, 576);
  assert.equal(host.lineSpec.moduleRateGbps, 1600);
  assert.equal(host.lineSpec.logicalRateGbps, 800);
  assert.equal(host.lineSpec.linksPerModule, 2);
  assert.equal(host.lineSpec.segmentLinks, 576);
  assert.deepEqual(switches.map((item) => item.qty), [288, 288, 288]);
  assert.ok(switches.every((item) => item.model.includes('IHS')));
  assert.ok(switches.every((item) => item.lineSpec.moduleRateGbps === 1600 && item.lineSpec.linksPerModule === 2));
  assert.equal(r.stats.totalOptics, opticSum(r));
});

test('IB rounding, Three-Tier snap and >72 SU range review are explicit', () => {
  const small = ib({ servers: 73 });
  assert.equal(small.arch.servers, 144);
  assert.equal(small.arch.su, 2);
  const nonPublic = ib({ servers: 145 });
  assert.equal(nonPublic.arch.servers, 216);
  assert.equal(nonPublic.arch.su, 3);
  assert.equal(nonPublic.reviewRequired, true);
  assert.equal(nonPublic.compute.spines, 18);
  assert.equal(find(nonPublic, '计算 Leaf').tag, 'assumption');
  const snapped = ib({ servers: 1300 });
  assert.equal(snapped.arch.computeTier, 'three');
  assert.equal(snapped.arch.su, 36);
  assert.equal(snapped.arch.servers, 2592);
  assert.match(snapped.warnings.join(' '), /吸附|切换/);
  const beyond = ib({ servers: 5185 });
  assert.equal(beyond.arch.su, 81);
  assert.equal(beyond.arch.servers, 5832);
  assert.equal(beyond.reviewRequired, true);
  assert.ok(beyond.warnings.some((w) => /外推|超过 72 SU/.test(w)));
  assert.equal(find(beyond, '计算 Leaf').tag, 'assumption');
});

test('IB Two-Tier Converged Table 5 including 9 SU', () => {
  for (const [su, nodes, leaf, spine] of [[2, 144, 4, 4], [4, 288, 8, 4], [8, 576, 16, 4], [9, 648, 18, 4], [16, 1152, 32, 8], [18, 1296, 36, 8]]) {
    const r = ib({ servers: nodes });
    assert.equal(r.converged.ciLeaf, leaf);
    assert.equal(r.converged.ciSpine, spine);
    assert.equal(r.converged.ciTrayLeaf, nodes * 2);
    assert.equal(r.converged.ciLeafSpine, leaf * spine * 2);
    assert.equal(r.converged.ciCore, 0);
  }
});

test('IB Three-Tier Converged Table 6 and HPS Table 7 project rules', () => {
  for (const [nodes, su, leaf, spine, core, ciLeafSpine, hpsLeaf, hpsSpine, hpsLinks, hpsCoreLinks] of [
    [2592, 36, 72, 36, 12, 2304, 16, 12, 648, 576],
    [5184, 72, 144, 72, 24, 4608, 32, 24, 1296, 1152]
  ]) {
    const r = ib({ servers: nodes });
    assert.equal(r.converged.ciLeaf, leaf);
    assert.equal(r.converged.ciSpine, spine);
    assert.equal(r.converged.ciCore, core);
    assert.equal(r.converged.ciLeafSpine, ciLeafSpine);
    assert.equal(r.converged.ciSpineCore, 96);
    assert.equal(r.converged.hpsMinLeaf, hpsLeaf);
    assert.equal(r.converged.hpsLeaf, hpsLeaf);
    assert.equal(r.converged.hpsSpine, hpsSpine);
    assert.equal(r.converged.hpsCore, core);
    assert.equal(r.converged.hpsUplinks, hpsLinks);
    assert.equal(r.converged.hpsSpineCore, hpsCoreLinks);
    // Shared core is one physical pool, not another HPS Core purchase line.
    assert.equal(r.bom.items.some((item) => item.model.includes('HPS Core')), false);
  }
});

test('IB Two-Tier HPS minimum is conditional on actual HPS being configured', () => {
  const zero = ib({ servers: 144, hpsServers: 0, appServerGroups: [] });
  assert.equal(zero.converged.hpsMinLeaf, 4);
  assert.equal(zero.converged.hpsLeaf, 0);
  assert.equal(zero.converged.hpsUplinks, 0);
  assert.equal(zero.converged.hpsOptics, 0);
  assert.equal(find(zero, 'HPS Leaf'), undefined);
  const r = ib({ servers: 144, hpsServers: 1 });
  assert.equal(r.converged.hpsLeafRequired, 1);
  assert.equal(r.converged.hpsLeaf, 4);
  assert.equal(r.converged.hpsUplinks, 256);
});

test('IB tenant control formula and app groups drive Control Leaf capacity', () => {
  const small = ib({ servers: 72, hpsServers: 0, appServerGroups: [] });
  assert.equal(small.converged.tenants, 3);
  assert.equal(small.converged.controlNodes, 23);
  assert.equal(small.converged.cpLeaf, 4);
  const large = ib({ servers: 5184, hpsServers: 0, appServerGroups: [] });
  assert.equal(large.converged.tenants, 162);
  assert.equal(large.converged.controlNodes, 818);
  assert.equal(large.converged.requiredCpPorts, 1636);
  assert.equal(large.converged.cpLeaf, 14);
  assert.match(large.notes.map((n) => n.body).join(' '), /ceil小规模整数化.*项目规则/);
});

test('IB OOB uses twelve SN2201 per 288 nodes and labels aggregation as assumption', () => {
  const r = ib({ servers: 72 });
  assert.equal(r.oob.rows, 1);
  assert.equal(r.oob.leafTotal, 12);
  assert.equal(r.oob.inRackTor, 0);
  assert.equal(find(r, '每288节点12台').qty, 12);
  assert.equal(find(r, 'OOB Spine').tag, 'assumption');
  assert.equal(r.oob.rackPdu, null);
});

test('UFM/FNM accessories obey optics and cabling switches; Cat6A is management only', () => {
  const r = ib({ servers: 144 });
  assert.equal(find(r, 'UFM 4.5').qty, 2);
  assert.equal(find(r, 'MMS4X00-NM /').qty, 4);
  assert.equal(find(r, 'MMS4X00-NS400 /').qty, 4);
  assert.equal(find(r, '10GBASE-T').qty, 2);
  assert.equal(find(r, 'Leaf FNM → UFM').qty, 4);
  assert.equal(find(r, 'Cat6A（UFM N/S Control）').qty, 2);
  assert.equal(find(r, 'UFM OOB + BMC').qty, 4);
  assert.equal(find(r, 'UFM DRBD').qty, 1);
  assert.match(find(r, 'Cat6A（UFM N/S Control）').description, /不是800G|不得当作800G/);
  assert.equal(r.stats.totalOptics, opticSum(r));
  const disabled = ib({ servers: 144, includeOptics: false, includeCabling: false });
  assert.equal(disabled.stats.totalOptics, 0);
  assert.equal(transceivers(disabled).length, 0);
  assert.equal(find(disabled, 'UFM 4.5').qty, 2);
  assert.equal(disabled.bom.items.some((item) => /MPO|Cat6A|电源线/.test(item.model)), false);
});

test('Q3401-RD DC variant is respected for Compute switches', () => {
  const r = ib({ servers: 72 });
  assert.equal(r.compute.switchModel, 'Q3400-RA');
  assert.match(find(r, '计算 Leaf').model, /Q3400-RA/);
  const dc = global.BOMEngineB300IB.calculate({ ...base, servers: 72, switchModel: 'Q3401-RD' });
  assert.equal(dc.compute.switchModel, 'Q3401-RD');
  assert.match(find(dc, '计算 Leaf').model, /Q3401-RD/);
  assert.match(find(dc, '计算 Leaf').description, /Q3401-RD/);
});

test('includeOptics/includeCabling/includeSoftware independently control BOM lines', () => {
  const r = roce({ servers: 128, includeOptics: false, includeCabling: false, includeSoftware: true });
  assert.equal(r.stats.totalOptics, 0);
  assert.equal(transceivers(r).length, 0);
  assert.equal(r.bom.items.some((item) => item.unit === '条' || item.unit === '套'), false);
  assert.equal(r.bom.items.filter((item) => item.category === 'N7').length, 4);
  assert.equal(r.stats.totalSwitchCount > 0, true);
});

test('input.racks is ignored and omitted scale uses only B300 profile defaults', () => {
  const r = roce({ servers: 128, racks: 999 });
  assert.equal(r.arch.servers, 128);
  assert.equal(r.arch.gpus, 1024);
  assert.equal(r.arch.racks, 16);
  assert.equal(r.input.racks, undefined);
  assert.equal(global.BOMEngineB300.calculate().input.servers, 128);
  assert.equal(global.BOMEngineB300IB.calculate().input.servers, 144);
});

for (const bad of [0, -1, 1.5, 'abc', null, undefined]) {
  test(`invalid B300 scale ${String(bad)} returns a complete failure schema`, () => {
    for (const calculate of [roce, ib]) {
      const r = calculate({ servers: bad });
      assert.equal(r.valid, false);
      assert.ok(r.errors[0].includes('input.servers'));
      assert.deepEqual(r.warnings, []);
      assert.deepEqual(r.notes, []);
      assert.equal(r.arch.servers, 0);
      assert.equal(r.arch.racksEstimated, true);
      assert.equal(r.stats.totalOptics, 0);
      assert.deepEqual(r.bom, { items: [], groups: [] });
    }
  });
}

test('IB unresolved density stays unresolved instead of inventing a rack purchase count', () => {
  const r = ib({ servers: 144, racks: 18 });
  assert.equal(r.arch.racks, null);
  assert.equal(r.arch.racksEstimated, false);
  assert.equal(r.arch.planningNodesPerRack, null);
  assert.equal(r.stats.totalRacksEstimated, false);
  assert.equal(r.input.racks, undefined);
  assert.match(r.arch.rackEstimateBasis, /未给节点\/机柜固定换算|OEM\/设施输入/);
});

test('all representative module statistics equal the actual exported transceiver rows', () => {
  for (const r of [
    roce({ servers: 1024, planeMode: 'dual' }),
    roce({ servers: 8192, planeMode: 'quad', tierMode: 'three' }),
    ib({ servers: 72 }),
    ib({ servers: 2592 })
  ]) {
    const overflow = r.converged.capacityIssues.length > 0;
    assert.equal(r.valid, !overflow, 'physical optic-cage overflow must be rejected, not silently valid');
    if (overflow) assert.ok(r.errors.some((message) => /笼位|cages/i.test(message)), JSON.stringify(r.errors));
    assert.equal(r.stats.totalOptics, opticSum(r));
    assert.equal(r.bom.items.every((item) => item.qty === null || Number.isFinite(item.qty)), true);
    assert.equal(r.bom.items.every((item) => item.qty === null || item.qty >= 0), true);
    assert.equal(r.bom.items.some((item) => /YCO|GB300NVL72|GB300 NVL72/.test(`${item.model} ${item.basis}`)), false);
  }
});

let failed = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (error) { failed += 1; console.error(`FAIL ${name}\n${error.stack}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
if (failed) process.exitCode = 1;
