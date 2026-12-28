/* Read-only audit scenarios. Produces evidence JSON; does not change the product. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js']) {
  require(path.join(root, 'js', file));
}
const base = {
  projectName: 'RD sample comparison', hpsServers: 64, hpsPortForm: '400Gx2',
  appServerGroups: [{ form: '200Gx2', qty: 64 }], planeMode: 'auto', tierMode: 'auto',
  switchModel: 'SN5610', shuffleMode: 'direct', includeOptics: true,
  includeCabling: true, includeSoftware: false
};
const roce = (racks, changes = {}) => global.BOMEngine.calculate({ ...base, racks, ...changes });
const ib = (racks, changes = {}) => global.BOMEngineIB.calculate({ ...base, racks, ...changes });
const pick = (r) => ({
  valid: r.valid, requestedRacks: r.arch.requestedRacks, designRacks: r.arch.racks,
  gpus: r.arch.gpus, su: r.arch.su,
  compute: Object.fromEntries(['leaves','spines','cores','trayLeafLinks','leafSpineLinks','spineSuperLinks','hostOptics','leafDownOptics','leafUpOptics','spineOptics','spineUpOptics','coreOptics','switchOptics','optics'].map(k => [k, r.compute[k] ?? 0])),
  converged: Object.fromEntries(['ciLeaf','ciSpine','ciCore','ciTrayLeaf','ciLeafSpine','ciSpineCore','ciLinks','ciOptics','hpsQty','hpsLeafPorts','hpsLeaf','hpsUplinks','hpsOptics','controlNodes','appQty','appPorts','appLeaf400','cpLeaf','cpUplinks','cpOptics'].map(k => [k, r.converged[k] ?? 0])),
  oob: Object.fromEntries(['inRackTor','suMgmtLeaf','coreLeaf','perSuSpine','otherSpine','links100','optics100','links400','optics400','switchCount'].map(k => [k, r.oob[k] ?? 0])),
  stats: r.stats,
  bom: r.bom.items.map(i => ({ category: i.category, model: i.model, qty: i.qty, basis: i.basis, tag: i.tag }))
});
const output = {
  methodology: 'Current engines with explicit inputs; original source workbooks recalculated separately. Only comparable scopes should be compared.',
  spectrum98: pick(roce(98)),
  spectrum182: pick(roce(182)),
  ib144Default: pick(ib(144)),
  ib144SampleInputs: pick(ib(144, { hpsServers: 200, appServerGroups: [{ form: '100Gx2', qty: 150 }] })),
  ib288: pick(ib(288)), ib576: pick(ib(576)),
  roceZeroApps: pick(roce(112, { appServers: 0, appServerGroups: [{ form: '200Gx2', qty: 0 }] })),
  ibZeroApps: pick(ib(112, { appServers: 0, appServerGroups: [{ form: '200Gx2', qty: 0 }] })),
  ibNegativeHpsLeaf: pick(ib(112, { architectureOverrides: { hpsLeaf: -9 } })),
  roceZeroComputeSpine: pick(roce(112, { architectureOverrides: { computeSpine: 0 } })),
  shuffle112: Object.fromEntries(['direct','box','intra','inter'].map(mode => [mode, roce(112, { shuffleMode: mode }).bom.items.filter(i => i.category === 'N1' && /MPO|Shuffle/.test(i.model)).map(i => ({ model: i.model, qty: i.qty, basis: i.basis }))])),
  physicalGraph224: (() => { const r = roce(224); const g = global.TopologyEngine.fromResult(r); return { expected: { hpsSpine: r.converged.hpsSpine, cpSpine: r.converged.cpSpine }, nodes: g.nodes.map(n => ({ id: n.id, label: n.label, qty: n.qty })), edges: g.links.filter(e => /hps|control/.test(e.id)) }; })(),
  crashes: {}
};
for (const [name, changes] of Object.entries({ ibZeroLeaf: { architectureOverrides: { computeLeaf: 0 } }, ibZeroSpine: { architectureOverrides: { computeSpine: 0 } } })) {
  try { output.crashes[name] = { result: pick(ib(112, changes)) }; }
  catch (error) { output.crashes[name] = { error: error.name, message: error.message, stack: error.stack }; }
}
const destination = path.join(root, 'artifacts', 'rd-review', 'current-engine-cases.json');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify(output, null, 2));
console.log(destination);
for (const name of ['spectrum98','spectrum182','ib144Default','ib144SampleInputs','ib288','ib576']) {
  const r = output[name];
  console.log(name, JSON.stringify({ racks: r.designRacks, compute: r.compute, ci: { leaf: r.converged.ciLeaf, spine: r.converged.ciSpine, links: r.converged.ciLinks, optics: r.converged.ciOptics }, hps: { qty: r.converged.hpsQty, leaf: r.converged.hpsLeaf, optics: r.converged.hpsOptics }, cp: { controlNodes: r.converged.controlNodes, appQty: r.converged.appQty, leaf: r.converged.cpLeaf, optics: r.converged.cpOptics } }));
}
