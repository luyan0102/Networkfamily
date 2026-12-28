'use strict';
const assert = require('node:assert/strict');
for (const file of ['xlsx-writer.js', 'materials.js', 'engine.js', 'architecture.js', 'engine-ib.js', 'topology-catalog.js', 'topology-engine.js', 'link-calc-document.js']) require(`../js/${file}`);
for (const [name, engine, expected] of [
  ['roce', BOMEngine, { links100: 560, optics100: 560, spine: 36, core: 18, optics400: 54, cables: 36 }],
  ['ib', BOMEngineIB, { links100: 554, optics100: 554, spine: 32, core: 16, optics400: 48, cables: 32 }]
]) {
  const r = engine.calculate({ racks: 112, includeOptics: true, includeCabling: true });
  assert.deepEqual([r.oob.fanoutPlan.totals.splitters, r.oob.fanoutPlan.totals.panels, r.oob.fanoutPlan.totals.lcPatchCords], name === 'roce' ? [144, 24, 560] : [140, 28, 554]);
  r.oob.fanoutPlan.groups.forEach((pod) => {
    assert.equal(pod.splitters, Math.ceil(pod.links / 4));
    assert.equal(pod.panels, Math.ceil(pod.splitters * 4 / 24));
    assert.equal(pod.lcPatchCords, pod.torQty * 2 + pod.leafQty * 2 + (pod.corePodLeafQty || 0) * 2);
  });
  assert.equal(r.oob.inRackDac, 0);
  assert.equal(r.bom.items.some((item) => /QSFP28 DAC/.test(item.model)), false, `${name}: DAC must not be sold`);
  assert.equal(r.oob.links100, expected.links100);
  assert.equal(r.oob.optics100, expected.optics100);
  assert.equal(r.oob.optics400, expected.optics400);
  const native = r.bom.items.find((item) => /SN2201_M/.test(item.model));
  assert.equal(native.tag, 'included');
  assert.equal(native.qty, r.oob.inRackTor);
  assert.equal(r.stats.rackIncludedSwitchQty, r.oob.inRackTor);
  assert.equal(r.stats.purchaseSwitchCount, r.stats.totalSwitchCount - r.oob.inRackTor);
  const spine = r.bom.items.find((item) => item.lineSpec?.segment === 'spine-core-400g' && item.lineSpec.endpoint === 'spine');
  const panel = r.bom.items.find((item) => /patch panel/i.test(item.model));
  assert.ok(panel);
  assert.notEqual(Materials.classify(panel).id, 'M2');
  const core = r.bom.items.find((item) => item.lineSpec?.segment === 'spine-core-400g' && item.lineSpec.endpoint === 'core');
  assert.equal(spine.qty, expected.spine);
  assert.equal(spine.lineSpec.opn, '980-9I16Y-00W000');
  assert.equal(spine.lineSpec.mfgModel, 'MMS1V00-WM');
  assert.equal(spine.lineSpec.linksPerModule, 1);
  assert.equal(core.qty, expected.core);
  assert.equal(core.lineSpec.opn, '980-9I30G-F4NM00');
  assert.equal(core.lineSpec.linksPerModule, 2);
  const graph = TopologyEngine.fromResult(r);
  const torLink = graph.links.find((link) => link.id === 'oob-tor-spine');
  assert.equal(torLink.mediaId, 'qsfp100');
  assert.match(graph.nodes.find((node) => node.id === 'oob-tor').label, /随柜附带/);
  const wiring = LinkCalcDocument.buildWiringSheet(r, 'zh');
  assert.equal(wiring.name, 'Wiring Map');
  const spineBranch = wiring.rows.find((row) => row[0]?.value === '1');
  assert.deepEqual([spineBranch[4].value, spineBranch[5].value], name === 'roce' ? [18, 144] : [20, 140]);
  const leafOptic = wiring.rows.find((row) => row[0]?.value === '5');
  assert.deepEqual([leafOptic[4].value, leafOptic[5].value], name === 'roce' ? [70, 560] : [80, 554]);
  assert.match(leafOptic[2].value, /MMS1V70-CM/);
  const sheet = LinkCalcDocument.buildSheet(r, 'zh');
  const entries = sheet.rows.filter((row) => row[0]?.value === 'N5' && row[1]?.value === 'spine-core-400g');
  assert.deepEqual(entries.map((row) => row[10].value), [expected.spine, expected.core, expected.cables]);
  assert.equal(r.stats.totalOptics, r.bom.items.filter((item) => item.unit === '个' && (!item.lineSpec || item.lineSpec.kind === 'transceiver') && !/分支/.test(item.model) && !/patch panel/i.test(item.model)).reduce((total, item) => total + item.qty, 0));
  console.log(`PASS ${name}: rack-included TOR + optical uplinks, Spine ${expected.spine} single-400G, Core ${expected.core} twin-800G`);
}
