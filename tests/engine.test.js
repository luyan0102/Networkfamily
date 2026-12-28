'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'js/engine.js'));
require(path.join(root, 'js/architecture.js'));
require(path.join(root, 'js/engine-ib.js'));

const baseInput = {
  projectName: 'RA regression', racks: 112, hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }], planeMode: 'auto', tierMode: 'auto',
  switchModel: 'SN5610', shuffleMode: 'direct',
  includeOptics: true, includeCabling: true, includeSoftware: false
};
const ib = (changes = {}) => global.BOMEngineIB.calculate({ ...baseInput, ...changes });
const roce = (changes = {}) => global.BOMEngine.calculate({ ...baseInput, ...changes });
const find = (r, text) => r.bom.items.find((item) => item.model.includes(text));
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

// RD-12505-001-V5.1, Table 3.
const table3 = [
  [1, 16, 16, 8, 0, 1152], [2, 32, 32, 18, 0, 2304],
  [4, 64, 64, 36, 0, 4608], [7, 112, 112, 72, 0, 8064],
  [8, 128, 128, 72, 0, 9216], [9, 144, 144, 72, 0, 10368],
  [18, 288, 288, 288, 144, 20736], [36, 576, 576, 576, 288, 41472]
];
for (const [su, racks, leaves, spines, cores, nodeLinks] of table3) {
  test(`IB Table 3: ${su} SU / ${racks} racks`, () => {
    const r = ib({ racks });
    const c = r.compute;
    assert.equal(r.valid, true);
    assert.equal(r.arch.su, su);
    assert.equal(c.leaves, leaves);
    assert.equal(c.spines, spines);
    assert.equal(c.cores, cores);
    assert.equal(c.trayLeafLinks, nodeLinks);
    assert.equal(c.leafSpineLinks, nodeLinks);
    assert.equal(c.spineSuperLinks, nodeLinks === 20736 || nodeLinks === 41472 ? nodeLinks : 0);
  });
}

test('IB Table 11: one OSFP per CX-8 and per-device twin-port switch modules', () => {
  const r = ib();
  assert.equal(r.compute.totalLinks, 16128);
  assert.equal(r.compute.optics, 20160);
  assert.equal(r.compute.hostOptics, 8064);
  assert.equal(r.compute.switchOptics, 12096);
  assert.equal(find(r, 'RHS OSFP').qty, 8064);
  // Split rows: 4,032 node-leaf + 4,032 leaf-spine leaf + 4,032 leaf-spine spine.
  const q3400Rows = r.bom.items.filter((item) => item.model.includes('Q3400 / IHS'));
  assert.deepEqual(q3400Rows.map((item) => item.qty), [4032, 4032, 4032]);
  assert.equal(q3400Rows.reduce((sum, item) => sum + item.qty, 0), 12096);
  assert.equal(r.stats.totalOptics, 28010);
  assert.equal(find(r, '800G XDR OSFP 单端口'), undefined);
});

test('UFM Appendix G: separate endpoints and every associated cable', () => {
  const r = ib();
  assert.equal(find(r, 'MMS4X00-NM FNM').qty, 4);
  assert.equal(find(r, 'MMS4X00-NS400').qty, 4);
  assert.equal(find(r, '10GBASE-T').qty, 2);
  assert.equal(find(r, 'Leaf FNM → UFM').qty, 4);
  assert.equal(find(r, 'Cat6A（UFM N/S Control）').qty, 2);
  assert.equal(find(r, 'UFM OOB + BMC').qty, 4);
  assert.equal(find(r, 'UFM DRBD').qty, 1);
  assert.equal(find(r, 'Q3400 FNM 800G'), undefined);
});

test('BOM scope switches also govern UFM optics and power cords', () => {
  const r = ib({ includeOptics: false, includeCabling: false });
  assert.equal(r.stats.totalOptics, 0);
  assert.equal(r.bom.items.some((i) => /光模块|MMS4X00|10GBASE-T/.test(i.model)), false);
  assert.equal(r.bom.items.some((i) => /电源线|MPO-12|Cat6A/.test(i.model)), false);
  assert.equal(find(r, 'UFM 4.5 Cyber-AI').qty, 2);
});

test('Two-tier IB above 144 recovers as a marked three-tier engineering BOM', () => {
  const r = ib({ racks: 145, tierMode: 'two' });
  assert.equal(r.valid, true);
  assert.equal(r.arch.computeTier, 'three');
  assert.equal(r.arch.racks, 288);
  assert.equal(r.bom.items.length > 0, true);
  assert.match(r.warnings.join(' '), /Two-Tier|Three-Tier/);
});

test('IB HPS leaf expands with configured server port demand', () => {
  const r = ib({ hpsServers: 1000 });
  assert.equal(r.converged.hpsLeafRequired, 32);
  assert.equal(r.converged.hpsLeaf, 32);
  assert.ok(r.converged.hpsUtilization <= 1);
  assert.equal(find(r, 'HPS Leaf').qty, 32);
});

test('IB ordinary servers contribute to capacity, optics and breakouts', () => {
  const baseline = ib({ appServerGroups: [{ form: '200Gx2', qty: 0 }] });
  const r = ib({ appServerGroups: [{ form: '200Gx2', qty: 5000 }, { form: '100Gx4', qty: 100 }] });
  assert.equal(r.converged.requiredCpPorts - baseline.converged.requiredCpPorts, 5100);
  // 5,110 required leaf ports (5,000 app + 100×4/4 + 10 Appendix F nodes) / 120 = 43.
  assert.equal(r.converged.cpLeaf, 43);
  assert.ok(r.converged.cpUtilization <= 1);
  const app200 = r.bom.items.find((item) => item.model.includes('control · server-leaf · Configured ordinary server 200G'));
  const app100 = r.bom.items.find((item) => item.model.includes('control · server-leaf · Configured ordinary server 100G'));
  assert.equal(app200.qty, 10000);
  assert.equal(app100.qty, 400);
  assert.equal(find(r, '1:2 MPO 分支（普通服务器').qty, 5000);
  assert.equal(find(r, '1:4 MPO 分支（普通服务器').qty, 100);
});

test('IB three-tier converged fabric follows Tables 6 and 7', () => {
  for (const [racks, ciLeaf, ciSpine, ciCore, ciLeafSpine, ciSpineCore, hpsLeaf, hpsSpine] of [
    [288, 144, 72, 12, 4608, 864, 2, 12], [576, 288, 144, 24, 9216, 1728, 2, 24]
  ]) {
    const r = ib({ racks });
    assert.equal(r.converged.ciLeaf, ciLeaf);
    assert.equal(r.converged.ciSpine, ciSpine);
    assert.equal(r.converged.ciCore, ciCore);
    assert.equal(r.converged.ciLeafSpine, ciLeafSpine);
    assert.equal(r.converged.ciSpineCore, ciSpineCore);
    assert.equal(r.converged.hpsLeaf, hpsLeaf);
    assert.equal(r.converged.hpsSpine, hpsSpine);
  }
});

test('RoCE default topology remains backwards compatible', () => {
  const r = roce();
  assert.equal(r.compute.leaves, 256);
  assert.equal(r.compute.spines, 128);
  assert.equal(r.compute.trayLeafLinks, 16128);
  assert.equal(r.compute.leafSpineLinks, 16384);
  assert.equal(r.compute.optics, 32640);
  assert.equal(r.converged.cpLeaf, 2);
  assert.equal(r.converged.hpsLeaf, 2);
  // 32,640 compute + 7,072 CI + 704 HPS + 224 control + 308 OOB + 40 border = 40,988.
  // OBJ&CP uses 16x400G per Leaf (6.4T), adding 40 optical modules vs the old 4x400G rule.
  // CI downlinks follow the RD block layout: 6×72 + 2×36, not 63 per Leaf.
  assert.equal(r.converged.ciOptics, 4032 + 2016 + 512 + 512);
  assert.equal(r.stats.totalOptics, 41054);
  assert.equal(r.oob.suMgmtLeaf, 56);
  assert.equal(r.oob.oobSU, 8);
  assert.equal(r.bom.items.find((item) => item.lineSpec?.segment === 'leaf-spine-100g').qty, 560);
  assert.equal(r.inRackDac || r.oob.inRackDac, 0);
  assert.equal(find(r, 'LC/UPC-LC/UPC patch cord').qty, 560);
  assert.equal(r.oob.inRackDac, 0);
  assert.equal(r.bom.items.find((item) => item.lineSpec?.endpoint === 'spine' && item.lineSpec.segment === 'spine-core-400g').qty, 36);
  assert.equal(r.bom.items.find((item) => item.lineSpec?.endpoint === 'core' && item.lineSpec.segment === 'spine-core-400g').qty, 18);
});

test('RoCE Quad optics round per device and include all three-tier ends', () => {
  for (const [racks, expected] of [[14, 4080], [112, 32640], [896, 392192]]) {
    const r = roce({ racks, planeMode: 'quad' });
    assert.equal(r.compute.optics, expected);
    const c = r.compute;
    assert.equal(c.optics, c.hostOptics + c.leafDownOptics + c.leafUpOptics + c.spineOptics + c.spineUpOptics + c.superSpineOptics);
  }
});

test('Direct Shuffle counts physical segments once, without duplicate patch cords', () => {
  const r = roce();
  assert.equal(find(r, 'MPO-12 单模主干/跳线（计算网）').qty, 16384);
  assert.equal(find(r, '2×2 Shuffle Cable').qty, 8064);
  assert.equal(find(r, 'MPO-12 单模 Shuffle 跳线/主干'), undefined);
});

test('RoCE three-tier follows CI/HPS tables and expands common core once for capacity', () => {
  const r = roce({ racks: 224 });
  assert.equal(r.converged.autoCiCore, 12);
  assert.equal(r.converged.ciCore, 20);
  assert.equal(r.converged.coreExpansion.from, 12);
  assert.equal(r.converged.coreExpansion.to, 20);
  assert.equal(r.converged.ciSpineCore, 1536);
  assert.equal(r.converged.hpsLeaf, 2);
  assert.equal(r.converged.hpsSpine, 12);
  assert.equal(r.converged.hpsSpineCore, 576);
  assert.equal(r.converged.cpSpineCore, 8);
  assert.equal(r.converged.hpsLinks, 128 + 96 + 576);
  assert.equal(r.converged.hpsOptics, 876);
  assert.equal(r.converged.switchCount, 128 + 64 + 20 + 2 + 12 + 2 + 4);
  assert.equal(find(r, 'HPS Spine').qty, 12);
  assert.equal(r.bom.items.some((i) => i.model.includes('HPS Core')), false);
  assert.ok(r.warnings.some((w) => w.includes('Common Core')));
  assert.ok(r.converged.opticalCageChecks.filter((check) => check.devices > 0).every((check) => check.valid));
});

test('RoCE Dual OOB follows 16-rack HAC and seven end-of-row leaves', () => {
  const r = roce({ racks: 16, planeMode: 'dual' });
  assert.equal(r.oob.oobSU, 1);
  assert.equal(r.oob.suMgmtLeaf, 7);
  assert.equal(r.oob.perSuSpine, 2);
  assert.equal(r.oob.inRackTor, 32);
  assert.equal(r.oob.optics100, 78);
  assert.equal(r.oob.inRackDac, 0);
  assert.equal(r.oob.spineSinglePortOptics, 8);
  assert.equal(r.oob.coreTwinPortOptics, 4);
});

test('IB three-tier HPS/control links and common core match Table 7', () => {
  const r = ib({ racks: 288 });
  assert.equal(r.converged.hpsSpineCore, 576);
  assert.equal(r.converged.cpSpineCore, 48);
  assert.equal(r.converged.hpsSpine, 12);
  assert.equal(r.converged.ciCore, 12);
  assert.equal(r.converged.switchCount, 144 + 72 + 12 + 2 + 12 + 2 + 4);
  // 576 links: 12 spine × ceil(576/12/2) + 12 core × 24 = 576 modules.
  const hpsCore = r.bom.items.filter((item) => item.model.includes('hps · spine-core'));
  assert.equal(hpsCore.reduce((sum, item) => sum + item.qty, 0), 576);
  // 48 control spine-core links: 4 spine × 6 + 12 core × 2 = 48 modules.
  const cpCore = r.bom.items.filter((item) => item.model.includes('control · spine-core'));
  assert.equal(cpCore.reduce((sum, item) => sum + item.qty, 0), 48);
});

test('Manual compute leaf recomputes fabric, optics, statistics and BOM tags', () => {
  const before = ib();
  const r = ib({ architectureOverrides: { computeLeaf: 128 } });
  assert.equal(r.compute.leaves, 128);
  assert.equal(r.compute.leafSpineLinks, 9216);
  assert.equal(r.compute.totalLinks, 17280);
  // 63 downlinks per Leaf: 128×ceil(63/2) = 4096;
  // 72 uplinks per Leaf = 4608; 9216 total links / 72 spines → 4608 cages.
  // Source uses adapter-level cages, 8064. Device-level total = 8064 + 13312.
  assert.equal(r.compute.optics, 21376);
  assert.equal(r.compute.hostOptics, 8064);
  assert.equal(r.compute.switchOptics, 13312);
  assert.equal(r.compute.leafDownOptics, 4096);
  assert.equal(r.compute.leafUpOptics, 4608);
  assert.equal(r.compute.spineOptics, 4608);
  const manualQ3400 = r.bom.items.filter((item) => item.model.includes('Q3400 / IHS'));
  assert.equal(manualQ3400.reduce((sum, item) => sum + item.qty, 0), 13312);
  assert.deepEqual(manualQ3400.map((item) => item.qty), [4096, 4608, 4608]);
  const row = find(r, 'NVIDIA Quantum-3 Q3400-RA Leaf');
  assert.equal(row.qty, 128);
  assert.equal(row.tag, 'manual');
  assert.equal(row.manualKey, 'computeLeaf');
  assert.match(row.basis, /RA 自动 112/);
  const delta = global.BOMArchitecture.diffBom(before, r);
  assert.ok(delta.some((item) => item.model === row.model && item.before === 112 && item.after === 128));
});

test('Manual access and OOB nodes propagate into capacity and cables', () => {
  const r = roce({ architectureOverrides: { hpsLeaf: 16, controlLeaf: 8, oobInRackTor: 240 } });
  assert.equal(r.converged.hpsCapacity, 1024);
  assert.equal(r.converged.hpsUplinks, 1024);
  assert.equal(r.converged.cpCapacity, 960);
  assert.equal(r.converged.cpUplinks, 32);
  assert.equal(r.inRackDac || r.oob.inRackDac, 0);
  assert.equal(r.oob.inRackDac, 0);
  assert.equal(find(r, 'LC/UPC-LC/UPC patch cord').qty, 592);
  assert.equal(find(r, '机架内 TOR').tag, 'manual');
  assert.equal(r.warnings.some((w) => w.includes('人工架构覆盖')), true);
});

test('Restore automatic values removes overrides, warnings and tags', () => {
  const r = ib({ architectureOverrides: { computeLeaf: 112 } });
  delete r.input.architectureOverrides.computeLeaf;
  const restored = ib(r.input);
  assert.equal(restored.compute.leaves, 112);
  assert.equal(restored.bom.items.some((i) => i.tag === 'manual'), false);
  assert.equal(restored.warnings.some((w) => w.includes('人工架构覆盖')), false);
});

test('Invalid overrides are ignored instead of poisoning BOM quantities', () => {
  const r = ib({ architectureOverrides: { computeLeaf: 'not-a-number', hpsLeaf: -9, unknownNode: 99 } });
  // Invalid values are ignored (auto value stays) and reported; they are not
  // silently clamped to 0 and the result is not presented as valid.
  assert.equal(r.compute.leaves, 112);
  assert.equal(r.converged.hpsLeaf, 2);
  assert.equal(r.valid, false);
  assert.equal(r.errors.some((e) => e.includes('不是整数') || e.includes('超出允许范围')), true);
  assert.equal(r.bom.items.every((i) => i.qty === null || Number.isFinite(i.qty)), true);
});

let failed = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log(`PASS ${name}`); }
  catch (error) { failed += 1; console.error(`FAIL ${name}\n${error.stack}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
if (failed) process.exitCode = 1;
