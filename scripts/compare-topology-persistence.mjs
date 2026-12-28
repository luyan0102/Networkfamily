import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
for (const f of ['materials.js','engine.js','architecture.js','engine-ib.js','topology-catalog.js','topology-engine.js']) require(path.resolve('js',f));
const baseInput={racks:112,hpsServers:64,hpsPortForm:'400Gx2',appServerGroups:[{form:'200Gx2',qty:64}],includeOptics:true,includeCabling:true};

const summarize=(r)=>({stats:r.stats.totalOptics,leafs:r.converged.hpsLeaf,controlLeaf:r.converged.cpLeaf,hpsCapacity:r.converged.hpsCapacity,controlCapacity:r.converged.cpCapacity});
function graphFrom(r){return globalThis.TopologyEngine.fromResult(r);}
function rebase(graph,result){
  graph.baseResult=JSON.parse(JSON.stringify(result));
  graph.sourceInput=JSON.parse(JSON.stringify(result.input));
  return graph;
}

const roce=globalThis.BOMEngine.calculate(baseInput);
const graph=graphFrom(roce);
graph.nodes.find(n=>n.id==='compute-leaf').qty=272;
graph.nodes.find(n=>n.id==='compute-leaf').model='SN5600';
graph.links.find(e=>e.id==='leaf-spine').count=50;
const a=globalThis.TopologyEngine.buildResult(graph).result;
rebase(graph,a);
const b=globalThis.TopologyEngine.buildResult(graph).result;

const upgradedInput={...baseInput,hpsServers:1000,appServerGroups:[{form:'100Gx4',qty:2000}]};
const newBase=globalThis.BOMEngine.calculate(upgradedInput);
// An actual rebind/load resets source input to current inputs, but preserves RA node data.
graph.baseResult=JSON.parse(JSON.stringify(newBase));delete graph.baseResult.topology;
graph.sourceInput=JSON.parse(JSON.stringify(newBase.input));
// Add Node Shapes normal read-only RA nodes keyed to editable metadata; don't user edit them.
const hopsserver=graph.nodes.find(n=>n.id==='hps-leaf');
if(hopsserver) hopsserver.qty=8;
const out=globalThis.TopologyEngine.buildResult(graph).result;
console.log(JSON.stringify({unchangedRoceResave:{first:summarize(a),second:summarize(b)},upgraded:{current:summarize(newBase),rebuilt:summarize(out)}},null,2));
assert.equal(b.stats.totalOptics, a.stats.totalOptics, 'no-change re-save adds purchased optical modules');
assert.equal(out.converged.hpsLeaf, 32, 'old read-only hpsLeaf cannot override new HPS=1000');
assert.equal(out.converged.cpLeaf, 17, 'control demand cannot be restored old saved quantity');
