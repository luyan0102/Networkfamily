'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
for (const file of ['xlsx-writer.js', 'materials.js', 'link-calc-document.js', 'csv-bom-export.js', 'bom-document.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(`../js/${file}`);
for (const racks of [224, 231, 448, 896]) {
  const r = BOMEngine.calculate({ racks, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
  const required = racks > 224 && r.arch.computeTier === 'two';
  assert.equal(r.compute.leafSpineShuffleRequired, required, `${racks}: ${r.compute.spines} spines`);
  const cable = r.bom.items.find((item) => item.category === 'N1' && /MPO-12 单模主干|Leaf–Spine Shuffle 配线/.test(item.model));
  assert.ok(cable, `${racks}: cable row missing`);
  if (required) {
    assert.match(cable.model, /Leaf–Spine Shuffle/);
    assert.equal(cable.tag, 'assumption');
    assert.equal(cable.qty, r.compute.leafSpineLinks);
    assert.match(cable.description, /不把该数直接作为普通 MPO-12 采购条数/);
    const sheet = LinkCalcDocument.buildSheet(r, 'zh');
    const candidates = sheet.rows.filter((row) => row[0] && row[1] && row[2]
      && row[0].value === 'N1' && row[1].value === 'leaf-spine' && row[2].value === '本段线缆');
    assert.ok(candidates.length > 0, `${racks}: no shuffle cable calculation row`);
    const linkRow = candidates[0];
    assert.match(linkRow[7].value, /Shuffle/);
    assert.match(linkRow[7].value, /非普通 MPO/);
    assert.match(linkRow[13].value, /规划假设/);
  } else {
    assert.doesNotMatch(cable.model, /Leaf–Spine Shuffle 配线/);
  }
  console.log('PASS', racks, 'leafSpineShuffleRequired =', required);
}
