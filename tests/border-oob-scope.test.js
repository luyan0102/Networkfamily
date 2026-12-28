'use strict';
const assert = require('node:assert/strict');
for (const file of ['xlsx-writer.js', 'materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'link-calc-document.js']) require(`../js/${file}`);
for (const [name, engine] of [['roce', BOMEngine], ['ib', BOMEngineIB]]) {
  const r = engine.calculate({ racks: 112, hpsServers: 64 });
  assert.ok(r.valid);
  for (const text of ['Border Leaf - 专线', 'Border Leaf - 互联网', '旁挂 Internet Border']) {
    const item = r.bom.items.find((row) => row.model.includes(text));
    assert.equal(item.category, 'N2', `${name}: ${text} belongs to converged list`);
  }
  assert.equal(r.bom.items.some((item) => /OOB Border Leaf/.test(item.model)), false, 'shared Internet Border Leaf must not be purchased twice');
  const firewallOptics = r.bom.items.filter((item) => item.lineSpec?.domain === 'border' && item.lineSpec.segment === 'firewall-border' && item.lineSpec.kind === 'transceiver');
  assert.equal(firewallOptics.reduce((n, item) => n + item.qty, 0), 8, 'Dual-homed firewall uplinks carry four optic modules at each end');
  firewallOptics.forEach((item) => assert.equal(item.lineSpec.logicalRateGbps, 100));
  assert.equal(firewallOptics.find((item) => item.lineSpec.endpoint === 'firewall').qty, 4);
  assert.equal(firewallOptics.find((item) => item.lineSpec.endpoint === 'border-leaf').qty, 4);
  const firewallCable = r.bom.items.find((item) => item.model.startsWith('100G双归属光纤') && item.unit === '条');
  assert.ok(firewallCable, JSON.stringify(r.bom.items.filter((item) => /100G/.test(item.model))));
  assert.equal(firewallCable.qty, 4);
  assert.equal(r.converged.borderOptics, 52, 'Border–Spine + firewall endpoints + leased-line optics');
  const adapter = r.bom.items.find((item) => item.lineSpec?.kind === 'adapter');
  assert.equal(adapter.qty, 4, 'Two EOLO adapters per leased-line Border Leaf');
  assert.equal(Materials.classify(adapter).id, 'M11', 'adapter is not an optical transceiver');
  assert.equal(adapter.lineSpec.opn, 'EOLO-8HG-PCT-A');
  const wan = r.bom.items.filter((item) => item.lineSpec?.domain === 'border' && item.lineSpec.segment === 'leased-wan' && item.lineSpec.kind === 'transceiver');
  assert.equal(wan.reduce((n, item) => n + item.qty, 0), 4);
  assert.ok(wan.every((item) => item.lineSpec.mfgModel.includes('MMA1B00-C100D')));
  const leasedCable = r.bom.items.find((item) => item.model.includes('100G SR4 MPO 多模线缆'));
  assert.equal(leasedCable.qty, 4);
  const obj200 = r.bom.items.filter((item) => item.lineSpec?.deviceKey === 'app-server-200');
  assert.ok(obj200.length > 0);
  obj200.forEach((item) => {
    assert.equal(item.lineSpec.logicalRateGbps, 200);
    assert.equal(item.lineSpec.opn, '980-9I068-00NM00');
    assert.equal(item.lineSpec.reference.file, 'Source/YCO_Aolani_140_GB300_Aolani_MY 1124.xlsx');
  });
  const spineEndpoint = r.bom.items.find((item) => item.lineSpec?.domain === 'border' && item.lineSpec.segment === 'border-fabric');
  assert.equal(spineEndpoint.qty, 16, 'Spine-end modules are explicitly present');
  assert.match(spineEndpoint.model, /Spine侧/);
  assert.equal(r.bom.items.some((item) => item.category === 'N5' && item.unit === '台' && /NVIDIA .*Border Leaf|Firewall（旁挂/.test(item.model)), false);
  assert.equal(r.bom.items.some((item) => item.category === 'N6' && /Border Leaf|Firewall/.test(item.model)), false);
  const cross = r.bom.items.filter((item) => item.category === 'N5' && item.lineSpec?.domain === 'oob' && item.lineSpec.segment === 'core-border-400g');
  assert.equal(cross.length, 4, 'OOB Core end, Border Leaf end, adapter and fiber are four distinct rows');
  cross.forEach((item) => assert.equal(item.qty, 4));
  assert.deepEqual(cross.map((item) => item.lineSpec.kind).sort(), ['adapter', 'cable', 'transceiver', 'transceiver']);
  const opticSum = r.bom.items.filter((item) => item.unit === '个' && (!item.lineSpec || item.lineSpec.kind === 'transceiver') && !/分支/.test(item.model) && !/patch panel/i.test(item.model)).reduce((n, item) => n + item.qty, 0);
  assert.equal(opticSum, r.stats.totalOptics, 'splitting domains must not drop or duplicate optics');
  const sheet = LinkCalcDocument.buildSheet(r, 'zh');
  const calcRows = sheet.rows.filter((row) => row[0]?.value === 'N5' && row[1]?.value === 'core-border');
  assert.equal(calcRows.length, 3);
  calcRows.forEach((row) => assert.equal(row[10].value, 4));
  const firewallCalc = sheet.rows.filter((row) => row[0]?.value === 'N2' && row[1]?.value === 'firewall-border');
  assert.equal(firewallCalc.length, 3, '100G firewall endpoints and cable must each appear in Link Calc');
  firewallCalc.forEach((row) => { assert.equal(row[10].value, 4); assert.match(row[7].value, /100G/); });
  console.log(`PASS ${name}: Border/Firewall in N2; OOB cross-domain 4 links / 8 modules; optical totals unchanged`);
}
