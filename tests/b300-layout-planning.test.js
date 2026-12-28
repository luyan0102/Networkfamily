'use strict';
const assert = require('node:assert/strict');
for (const file of ['reference-profiles.js', 'engine.js', 'engine-b300.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-renderer.js', 'data-hall.js', 'b300-layout-planning.js']) require(`../js/${file}`);

const input = {
  platform: 'b300', projectName: 'B300 room plan',
  hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }],
  includeOptics: true, includeCabling: true
};
const roce = changes => BOMEngineB300.calculate({ ...input, ...changes });
const ib = changes => BOMEngineB300IB.calculate({ ...input, switchModel: 'Q3400-RA', ...changes });
const gpuRacks = state => state.racks.filter(rack => rack.type === 'gpu');
const nodeSum = state => gpuRacks(state).reduce((sum, rack) => sum + rack.nodeCount, 0);
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('PASS', name); }

test('RoCE 128 uses liquid RD reference 8 nodes/rack and preserves 1,024 GPUs', () => {
  const r = roce({ servers: 128, coolingMode: 'liquid' });
  const state = LayoutModel.defaultState(r, { roomName: 'RH1', roomId: 'R1', platformInputs: { nodePowerKw: 12 } });
  assert.equal(gpuRacks(state).length, 16);
  assert.equal(state.backbone.gpus, 1024);
  assert.equal(nodeSum(state), 128);
  assert.equal(state.status.valid, true, state.status.errors.map(e=>e.text).join(';'));
  assert.equal(state.backbone.layoutKind, 'b300');
  assert.equal(gpuRacks(state).every(rack => /^SU-/.test(rack.groupId)), true);
  assert.equal(state.racks.some(rack => rack.type === 'cdu'), false);
});

test('RoCE 128 respects air=4 nodes/rack and keeps exact RU/power planning values', () => {
  const state = LayoutModel.defaultState(roce({ servers: 128, coolingMode: 'air' }), { platformInputs: { nodePowerKw: 12, ru: 4 } });
  assert.equal(gpuRacks(state).length, 32);
  assert.equal(nodeSum(state), 128);
  assert.equal(gpuRacks(state)[0].power, 48);
  assert.equal(gpuRacks(state)[0].ru, 16);
  assert.notEqual(gpuRacks(state)[0].power, 136);
});

test('IB density is required, never substituted by GB300 or RoCE8 aesthetics', () => {
  const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { nodePowerKw: 12 } });
  assert.equal(state.racks.length, 0);
  assert.equal(state.status.valid, false);
  assert.equal(state.status.errors.some(e => e.key === 'b300-density-required'), true);
  assert.equal(state.backbone.racks, 0);
  assert.equal(state.backbone.nodes, 144);
});

test('fractional / nonnumeric IB densities fail closed without guessed row counts', () => {
  for (const density of ['abc', 0, 2.5, null]) {
    const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { density, nodePowerKw: 12 } });
    if (density === null) assert.equal(state.backbone.racks, 0);
    for (const candidateStatus of [B300Planning.validate(state), LayoutModel.validate(state)]) {
      assert.equal(candidateStatus.valid, false);
      assert.equal(state.status.errors.some(e => /density/.test(e.key)), true);
    }
  }
});

test('IB 144 at density4 closes 36 racks / 1,152 GPUs / 12 management leaves', () => {
  const result = ib({ servers: 144 });
  const state = LayoutModel.defaultState(result, { platformInputs: { density: 4, nodePowerKw: 12 } });
  assert.equal(gpuRacks(state).length, 36);
  assert.equal(nodeSum(state), 144);
  assert.equal(state.backbone.gpus, 1152);
  assert.equal(state.planning.reservations.controlNodes, 33);
  assert.equal(state.planning.reservations.ufm, 2);
  assert.equal(state.inventory.computeSwitch, 24);
  assert.equal(state.inventory.oobExternal, 14);
  assert.equal(state.status.valid, true, state.status.errors.map(e=>e.text).join(';'));
  assert.equal(result.arch.racks, null, 'must not alter IB unknown source rack count');
  assert.equal(result.input.density, undefined);
});

test('density7 keeps final-rack remainder exact, not inverse phantom nodes', () => {
  const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { density: 7, nodePowerKw: 12 } });
  const physical = gpuRacks(state);
  assert.equal(physical.length, 22);
  assert.equal(physical[0].nodeCount, 7);
  assert.equal(physical[physical.length - 1].nodeCount, 2);
  assert.equal(nodeSum(state), 144);
  assert.equal(state.status.valid, true);
});

test('missing power is an explicit planning blocker, not a 0kW success', () => {
  const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { density: 8 } });
  assert.equal(gpuRacks(state)[0].power, null);
  assert.equal(gpuRacks(state)[0].powerSource, 'pending-node-power');
  assert.equal(state.status.valid, false);
  assert.equal(state.status.errors.some(e => e.key === 'b300-node-power-required'), true);
  assert.equal(state.status.errors.some(e => e.key === 'b300-gpu-power-unknown'), true);
});

test('Oversize U, site-power and cooling deficits are blocked with guidance', () => {
  const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { density: 4, nodePowerKw: 20, ru: 13 }, sitePowerMw: 0.1, coolingMw: 0.1 });
  assert.equal(state.status.errors.some(e => e.key === 'rack-ru-over'), true);
  assert.equal(state.status.errors.some(e => e.key === 'site-power'), true);
  assert.equal(state.status.errors.some(e => e.key === 'cooling-short'), true);
});

test('Larger actual room with proper project density/power/RU can validate', () => {
  const state = LayoutModel.defaultState(ib({ servers: 144 }), { platformInputs: { density: 4, nodePowerKw: 10, ru: 4 }, roomName: 'Real project hall', roomId: 'REAL-01', widthMm: 24000, depthMm: 40000, sitePowerMw: 100, coolingMw: 20 });
  const svg = LayoutRenderer.svg(state, null, false);
  assert.equal(state.status.valid, true, state.status.errors.map(e=>e.text).join(';'));
  assert.match(svg, /HGX/);
  assert.doesNotMatch(svg, /每 HAC 应有|136kW/);
});

test('Editable row compaction/move keeps the B300 source profile and required inputs', () => {
  const result = ib({ servers: 144 });
  const before = LayoutModel.defaultState(result, { platformInputs: { density: 4, nodePowerKw: 12 } });
  const target = before.racks.find(rack => rack.type === 'gpu');
  const after = LayoutModel.moveRack(before, target.id, target.roomId, 'C2', 3);
  assert.equal(after.backbone.layoutKind, 'b300');
  assert.equal(after.racks.find(rack => rack.id === target.id).rowId, 'C2');
  assert.equal(after.planning.density, 4);
  assert.equal(after.planning.nodePowerKw, 12);
  assert.equal(nodeSum(after), 144);
  assert.equal(B300Planning.normalize(after).planning.density, 4);
});

test('ProjectStore saves B300 plans and persists OEM planning parameters', () => {
  const memory = new Map();
  globalThis.localStorage = { getItem: key => memory.has(key) ? memory.get(key) : null, setItem: (key, value) => memory.set(key, value) };
  require('../js/project-store.js');
  const source = ib({ servers: 144 });
  source.revision = 1;
  const layout = LayoutModel.defaultState(source, { platformInputs: { density: 4, nodePowerKw: 12 } });
  layout.inputKey=JSON.stringify({type: source.networkType || 'ib', input: source.input, overrides: source.architectureOverrides || {}, adjustment: source.adjustmentSignature || '', specialMaterials: source.specialMaterials || [], bomOverrides: source.bomOverrides || null});
  layout.sourceBomId='demo-b300-ib';
  const hall = DataHall.template();
  hall.metadata={surveyBy:'工程团队',surveyDate:'2026-12-15'};
  hall.evidence={source:'site-survey',confirmedBy:'机房经理',note:'真实容量参数'};
  hall.platformInputs={density:4,powerKw:12,ru:4};
  const normalized=DataHall.normalize(hall);
  assert.equal(normalized.valid,true,normalized.errors.join(';'));
  const project=ProjectStore.create({result:source,layout,name:'B300 room plan',rootMetadata:{sourceBomId:'demo-b300-ib',hall:normalized.hall,hallId:normalized.hall.identity.hallId}});
  assert.equal(project.layout.backbone.layoutKind,'b300');
  assert.equal(project.layout.backbone.nodes,144);
  assert.equal(project.layout.planning.density,4);
  assert.equal(project.layout.planning.nodePowerKw,12);
  assert.equal(layout.status.valid,true);
});

test('Missing required source energy/density cannot be persisted as valid implementation', () => {
  const source = ib({ servers: 144 }); source.revision = 1;
  const layout = LayoutModel.defaultState(source, { platformInputs: { nodePowerKw: 12 } });
  assert.throws(()=>ProjectStore.create({result:source,layout,name:'Invalid-late-stage',rootMetadata:{sourceBomId:'none'}}),/未通过|inconsistent|不一致/);
});
console.log(`\n${passed} B300 planning tests passed`);

test('B300 six-table snapshot v1 uses one HGX row per node, TBD rows for missing U and explicit warnings', () => {
  const result = ib({ servers: 144 });
  const layout = LayoutModel.defaultState(result, { platformInputs: { density: 4, nodePowerKw: 12, ru: 4 } });
  assert.equal(layout.status.valid, true);
  const snapshot = B300Planning.toAssetRack(layout, { projectName: 'B300 六表样例' });
  assert.equal(snapshot.snapshot_version, 'b300-six-table/v1');
  assert.equal(snapshot.preliminary, true);
  assert.equal(snapshot.source_platform, 'b300');
  const hgx = snapshot.rackSpaces.filter((row) => row.roleCode === 'HGX');
  assert.equal(hgx.length, 144);
  assert.equal(hgx[0].deviceType, 'HGX B300');
  assert.equal(hgx[0].unit, 1);
  assert.ok(hgx[0].spaceLabel.includes('HGX') || hgx[0].spaceLabel.length > 0);
  assert.equal(snapshot.counts.rackSpaces, snapshot.rackSpaces.length);
  assert.ok(snapshot.racks.length > 0 && snapshot.rows.length > 0 && snapshot.rooms.length === 1);
  assert.ok(Array.isArray(snapshot.warnings) && snapshot.warnings.length > 0);
  assert.ok(snapshot.warnings.some((text) => /CDU|PDU/.test(text)));
  assert.ok(snapshot.rackSpaces.some((row) => row.unit === '' && /TBD/.test(row.spaceLabel)), 'non-GPU rows without placement use explicit TBD rows');
});

test('B300 six-table snapshot marks HGX nodes TBD when node RU exceeds rack height', () => {
  const result = ib({ servers: 72 });
  const layout = LayoutModel.defaultState(result, { platformInputs: { density: 4, nodePowerKw: 12, ru: 50 } });
  const snapshot = B300Planning.toAssetRack(layout, { projectName: 'B300 overflow' });
  const hgx = snapshot.rackSpaces.filter((row) => row.roleCode === 'HGX');
  assert.equal(hgx.length, result.arch.servers);
  assert.ok(hgx.every((row) => row.unit === ''));
  assert.ok(snapshot.warnings.some((text) => /HGX/.test(text) && /U 位/.test(text)));
});
