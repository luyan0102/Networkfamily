'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js']) require(`../js/${file}`);

for (const [name, engine] of [['RoCE', BOMEngine], ['IB', BOMEngineIB]]) {
  const r = engine.calculate({ racks: 112 });
  const groups = Materials.organizeLinkRows(r.bom.groups);
  const lease = groups.find((group) => group.linkGroupKey === 'border|border-fabric-lease');
  const internet = groups.find((group) => group.linkGroupKey === 'border|border-fabric-internet');
  const shared = groups.filter((group) => group.linkGroupKey === 'border|border-fabric');
  assert.ok(lease && internet, `${name}: independent border functional groups must exist`);
  assert.ok(internet.items.some((item) => /Firewall（旁挂/.test(item.model)), `${name}: Firewall must be shown with the Internet group`);
  const firewallOptics = internet.items.filter((item) => item.lineSpec?.segment === 'firewall-border' && item.lineSpec.kind === 'transceiver');
  assert.deepEqual(firewallOptics.map((item) => item.qty), [4, 4], `${name}: FW side and Border side each use four optics`);
  const cable = internet.items.find((item) => item.lineSpec?.segment === 'firewall-border' && item.lineSpec.kind === 'cable');
  assert.equal(cable.qty, 4, `${name}: two firewalls each use two dual-homed uplinks`);
  assert.equal(firewallOptics[0].lineSpec.endpoint, 'firewall');
  assert.equal(firewallOptics[1].lineSpec.endpoint, 'border-leaf');
  assert.equal(shared.length, 1, `${name}: shared Spine is single, not duplicated into both groups`);
  assert.equal(shared[0].items.filter((item) => item.lineSpec?.kind === 'transceiver').reduce((sum, item) => sum + item.qty, 0), 16, `${name}: retain the existing shared-spine optic allocation without inventing a split`);
  assert.equal(groups.some((group) => group.name.includes('专线和 Internet Border ↔')), false, 'Do not fuse leased and internet border into one purchase group');
  console.log(`PASS ${name}: dedicated Leased-line and Internet Border groups; 4 FW links, 4 cables, 8 endpoint optics; shared Spine kept separate`);
}
