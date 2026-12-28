'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);

function checkAllocations(result) {
  const groups = Materials.organizeLinkRows(result.bom.groups);
  const rendered = groups.flatMap((group) => group.items);
  const ids = rendered.map((item) => item.itemUid).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, 'Allocated cable material IDs must be unique');
  const parentRows = result.bom.items.filter((item) => Array.isArray(item.cableParts));
  assert.ok(parentRows.length > 0);
  for (const parent of parentRows) {
    const partSum = parent.cableParts.reduce((sum, part) => sum + part.qty, 0);
    assert.equal(partSum, parent.qty, `Parts must conserve quantity: ${parent.model}`);
    const displayed = rendered.filter((item) => item.sourceItemUid === parent.itemUid);
    assert.equal(displayed.reduce((sum, item) => sum + item.qty, 0), parent.qty, `Displayed allocations must not double: ${parent.model}`);
    parent.cableParts.forEach((part) => {
      assert.ok(part.domain && part.segment);
      if (part.qty > 0) {
        const child = displayed.find((item) => item.lineSpec?.domain === part.domain && item.lineSpec.segment === part.segment);
        assert.ok(child, `Missing ${part.domain}/${part.segment} allocation`);
        assert.equal(child.qty, part.qty);
      }
    });
  }
  return { groups, rendered };
}

const roce = BOMEngine.calculate({ racks: 112 });
const { groups: rGroups } = checkAllocations(roce);
function cablesAt(groups, key) {
  const group = groups.find((entry) => entry.linkGroupKey === key);
  assert.ok(group, `Missing link group ${key}`);
  return group.items.filter((item) => item.lineSpec?.kind === 'cable').map((item) => item.qty);
}
assert.deepEqual(cablesAt(rGroups, 'ci|node-leaf'), [4032]);
assert.deepEqual(cablesAt(rGroups, 'ci|leaf-spine'), [1024]);
assert.deepEqual(cablesAt(rGroups, 'hps|server-leaf'), [128]);
assert.deepEqual(cablesAt(rGroups, 'hps|leaf-fabric'), [128]);
assert.deepEqual(cablesAt(rGroups, 'control|leaf-fabric'), [8]);
assert.equal(rGroups.flatMap((group) => group.items).filter((item) => /^border\/border-fabric/.test(`${item.lineSpec?.domain}/${item.lineSpec?.segment}`) && item.lineSpec.kind === 'cable').reduce((sum, item) => sum + item.qty, 0), 32);
assert.equal(roce.bom.items.filter((item) => item.model.startsWith('MPO-12 单模主干/跳线（CI 融合网）')).length, 0, 'The CI 5056-line aggregate must not remain a second purchase row');

const ib = BOMEngineIB.calculate({ racks: 112 });
const { groups: iGroups } = checkAllocations(ib);
assert.deepEqual(cablesAt(iGroups, 'ci|node-leaf'), [4032]);
assert.deepEqual(cablesAt(iGroups, 'ci|leaf-spine'), [448]);
assert.deepEqual(cablesAt(iGroups, 'hps|server-leaf'), [128]);
assert.deepEqual(cablesAt(iGroups, 'hps|leaf-fabric'), [128]);
const computeBundle = iGroups.find((group) => group.linkGroupKey === 'compute|leaf-spine');
assert.ok(computeBundle);
assert.deepEqual(computeBundle.items.filter((item) => item.lineSpec?.segment === 'leaf-spine').map((item) => item.qty), [4032, 4032, 8064]);
const fnm = iGroups.find((group) => group.linkGroupKey === 'ufm|fnm');
assert.equal(fnm.items.filter((item) => item.lineSpec?.kind === 'transceiver').length, 2);
assert.equal(fnm.items.filter((item) => item.lineSpec?.kind === 'cable').reduce((sum, item) => sum + item.qty, 0), 4);

const three = BOMEngine.calculate({ racks: 112, convergedTierMode: 'three' });
const core = three.bom.items.find((item) => item.category === 'N2' && item.model.startsWith('MPO-12 单模光纤'));
assert.ok(core.cableParts.some((part) => part.segment === 'spine-core' && part.qty === three.converged.ciSpineCore));
 const threeGroups = Materials.organizeLinkRows(three.bom.groups);
const coreBundle = threeGroups.find((group) => group.linkGroupKey === 'ci|spine-core');
assert.ok(coreBundle && coreBundle.items.some((item) => item.qty === three.converged.ciSpineCore));
assert.match(coreBundle.name, /Common Core/);
console.log('PASS: cables split by physical child links, unique IDs, conserved quantities, UFM and three-tier mappings');
