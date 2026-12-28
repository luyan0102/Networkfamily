'use strict';
const assert = require('node:assert/strict');
for (const file of ['materials.js', 'engine.js', 'architecture.js']) require(`../js/${file}`);

for (const [racks, trayLeaf, leafSpine, expectedParent] of [
  [32, 4608, 4608, 9216],
  [112, 16128, 16384, 16384]
]) {
  const result = BOMEngine.calculate({ racks });
  const groups = Materials.organizeLinkRows(result.bom.groups);
  for (const parent of result.bom.items.filter((item) => item.category === 'N1' && Array.isArray(item.cableParts))) {
    const expected = expectedParent;
    assert.equal(parent.qty, expected);
    const partTotal = parent.cableParts.reduce((sum, part) => sum + part.qty, 0);
    assert.equal(partTotal, expected, 'MPO aggregate quantity must split safely');
    for (const part of parent.cableParts.filter((entry) => entry.qty > 0)) {
      const group = groups.find((candidate) => candidate.linkGroupKey === `${part.domain}|${part.segment}`);
      assert.ok(group, `Missing physical child group ${part.domain}/${part.segment}`);
      const child = group.items.find((item) => item.lineSpec?.kind === 'cable');
      assert.ok(child, 'Child segment has no recognized cable item');
      assert.equal(child.qty, part.qty);
      assert.equal(child.lineSpec.segment, part.segment);
    }
  }
}

const dual = BOMEngine.calculate({ racks: 32 });
const dualGroups = Materials.organizeLinkRows(dual.bom.groups);
const access = dualGroups.find((group) => group.linkGroupKey === 'compute|node-leaf');
const spine = dualGroups.find((group) => group.linkGroupKey === 'compute|leaf-spine');
assert.equal(dual.arch.plane, 'dual');
assert.deepEqual(access.items.filter((item) => item.lineSpec?.kind === 'cable').map((item) => item.qty), [4608]);
assert.deepEqual(spine.items.filter((item) => item.lineSpec?.kind === 'cable').map((item) => item.qty), [4608]);
assert.equal(dual.compute.leafSpineLinks, 4608);
console.log('PASS: compute tray-leaf and leaf-spine cable items are separately allocated in small dual and quad modes');
