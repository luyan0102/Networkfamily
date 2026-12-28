'use strict';
/* Internet Border firewalls: two HA units, one attached to each Internet Border
 * Leaf (旁挂 / bypass, not inline). They must appear in the topology graph and in
 * the BOM, must be labelled as a project assumption (Fortinet example), and must
 * never consume switch OSFP cages or add optics. */
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js', 'x6-fabric.js']) {
  require(`../js/${file}`);
}
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('PASS', name); };

const input = { racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true };
const roce = () => { const r = BOMEngine.calculate(input); r.networkType = 'roce'; return r; };
const ib = () => { const r = BOMEngineIB.calculate(input); r.networkType = 'ib'; return r; };
const opticSum = (r) => r.bom.items.filter((i) => (i.lineSpec && i.lineSpec.kind === 'transceiver')
  || (/光模块|OSFP|QSFP|SFP|MMS\d|DR[148]/.test(String(i.model)) && String(i.unit) === '个' && !/DAC|铜缆|线缆|跳线|主干/.test(String(i.model))))
  .reduce((n, i) => n + Number(i.qty || 0), 0);

test('the firewall is a catalog appliance with a distinct chassis', () => {
  const spec = TopologyCatalog.device('FORTINET-FW');
  assert.ok(spec, 'FORTINET-FW must exist in the catalog');
  assert.equal(spec.kind, 'appliance');
  const svg = X6Fabric._devicePreview('FORTINET-FW', 'roce');
  assert.ok(svg.includes('FortiGate · 旁挂 1U'), 'firewall chassis badge');
});

test('Both HA firewalls are dual-homed to both Internet Border Leafs', () => {
  const g = TopologyEngine.fromResult(roce());
  const fw = g.nodes.filter((n) => /^fw-\d$/.test(n.id));
  assert.deepEqual(fw.map((n) => n.id).sort(), ['fw-1', 'fw-2']);
  fw.forEach((n) => { assert.equal(n.qty, 1); assert.equal(n.model, 'FORTINET-FW'); });
  const attached = g.links.filter((e) => e.kind === 'attached');
  assert.equal(attached.length, 2, 'two attached firewall links');
  attached.forEach((e) => {
    assert.equal(e.source, 'border-internet');
    assert.ok(['fw-1', 'fw-2'].includes(e.target));
    assert.equal(e.count, 2, 'each firewall has two dual-homed links (one to each Border Leaf)');
    assert.match(e.label, /双归属/);
  });
  assert.equal(attached.reduce((total, edge) => total + edge.count, 0), 4, 'Two FWs × two dual-homed upload links');
});

test('attached firewall links do not add optics outside the existing allocation', () => {
  const base = roce();
  const g = TopologyEngine.fromResult(base);
  const built = TopologyEngine.buildResult(g);
  assert.equal(built.valid, true, built.errors && built.errors.join(';'));
  assert.equal(built.result.stats.totalOptics, base.stats.totalOptics);
  assert.equal(opticSum(built.result), opticSum(base));
  assert.equal(built.result.bom.items.length, base.bom.items.length);
});

test('both engines sell the firewall pair as an assumption, not an option', () => {
  for (const engine of [roce, ib]) {
    const r = engine();
    const line = r.bom.items.find((i) => /Firewall（旁挂/.test(String(i.model || '')));
    assert.ok(line, 'firewall BOM line missing');
    assert.equal(line.qty, 2);
    assert.equal(line.tag, 'assumption');
    assert.ok(/Fortinet/.test(line.description) || /Fortinet/.test(line.en && line.en.description || ''), 'vendor example disclosed');
    assert.ok(/旁挂|attached/i.test(line.basis + (line.en && line.en.basis || '')), 'bypass attachment disclosed');
  }
});

test('the IB topology also shows the two attached firewalls', () => {
  const g = TopologyEngine.fromResult(ib());
  assert.equal(g.nodes.filter((n) => /^fw-\d$/.test(n.id)).length, 2);
  assert.equal(g.links.filter((e) => e.kind === 'attached').length, 2);
});


test('link labels carry provenance instead of a blanket (RA)', () => {
  const g = TopologyEngine.fromResult(roce());
  const byId = new Map(g.links.map((e) => [e.id, e]));
  assert.ok(/表|Table|Figure/.test(byId.get('rack-leaf').label), 'RA segment names the table: ' + byId.get('rack-leaf').label);
  assert.ok(/推导/.test(byId.get('hps-to-leaf').label), 'derived segment says so: ' + byId.get('hps-to-leaf').label);
  assert.ok(/项目假设/.test(byId.get('ci-border-lease').label), 'assumption segment says so: ' + byId.get('ci-border-lease').label);
  const blanket = g.links.filter((e) => /（RA）$/.test(String(e.label || '')));
  assert.equal(blanket.length, 0, 'no link may end with a bare （RA）: ' + blanket.map((e) => e.id).join(','));
});

console.log(`${passed} firewall checks passed`);
