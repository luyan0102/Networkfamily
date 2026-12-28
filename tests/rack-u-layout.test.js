const assert = require('node:assert/strict');
global.fflate = require('../js/fflate.js');
for (const file of ['xlsx-writer.js', 'engine.js', 'hot-aisle-layout.js', 'layout-model.js', 'layout-recommendation.js', 'hot-aisle-renderer.js', 'rack-u-layout.js']) require('../js/' + file);
const result = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
const state = LayoutRecommendation.buildRecommended(result);
const rackById = id => state.racks.find(rack => rack.id === id);
function plan(id, rackU = 48) { const rack = rackById(id); return RackULayout.planRack(rack, rackU, { code: rack.rackCode }); }
function noOverlap(p) {
  const used = new Set();
  for (const placement of p.placements) {
    for (let u = placement.uStart; u <= placement.uEnd; u += 1) {
      assert.equal(used.has(u), false, `overlap at U${u} in ${p.rackId}`);
      assert(u >= 1 && u <= p.rackU, `out of range U${u}`);
      used.add(u);
    }
    assert.equal(placement.uEnd - placement.uStart + 1, placement.uHeight);
  }
  assert.equal(used.size, p.totalPlacedU);
}
let done = 0;
function test(label, fn) { fn(); done += 1; console.log('PASS ' + label); }

test('device U-height dictionary matches asset defaults and explicit overrides', () => {
  assert.equal(RackULayout.resolveDeviceU({ type: 'spx' }, { label: 'Spectrum SN5610 · Compute Leaf' }), 2);
  assert.equal(RackULayout.resolveDeviceU({ type: 'oob' }, { label: 'OOB Leaf (SN2201)' }), 1);
  assert.equal(RackULayout.resolveDeviceU({ type: 'core' }, { label: 'Border Leaf（SN4700）' }), 1);
  assert.equal(RackULayout.resolveDeviceU({ type: 'spx' }, { label: 'Q3400' }), 4);
  assert.equal(RackULayout.resolveDeviceU({ type: 'gpu' }, { label: 'GB300 NVL72' }), 48);
  assert.equal(RackULayout.resolveDeviceU({ type: 'custom', customUHeight: 2 }, { label: '特殊托盘' }), 2);
  assert.equal(RackULayout.resolveDeviceU({ type: 'custom', customUHeight: 2 }, { label: '特殊托盘', uHeight: 3 }), 3);
  assert.equal(RackULayout.resolveDeviceU({ type: 'hps' }, { label: 'HPS 服务器（2×400G）' }), 2);
  assert.equal(RackULayout.resolveDeviceU({ type: 'app' }, { label: '普通服务器 · 200G×2' }), 2);
  assert.equal(RackULayout.resolveDeviceU({ type: 'custom' }, { label: '未知设备' }), 1);
});

test('servers default to 2U and HPS/server racks start servers at U3 while keeping the S0 access switch above', () => {
  const rack = {
    id: 'srv-test', type: 'hps',
    components: [
      { label: 'HPS 服务器（2×400G）', model: 'HPS', qty: 3, unit: '台' },
      { label: 'HPS Leaf (SN5610)', model: 'SN5610', qty: 1, unit: '台' }
    ]
  };
  const p = RackULayout.planRack(rack, 48, { code: 'S01' });
  assert.equal(p.unplaced.length, 0);
  assert.equal(p.items.every(item => item.uHeight === 2), true);
  assert.equal(p.totalRequiredU, 8);
  assert.deepEqual(p.placements.map(x => [x.uStart, x.uEnd]), [[3, 4], [5, 6], [7, 8], [28, 29]]);
  assert(p.ruleSummary.includes('服务器从 U3 起向上连续放置（U3–U8）'));
  assert(p.ruleSummary.includes('上方接入设备保持 U28–U29'));
  assert(p.ruleSummary.includes('与服务器间隔 19U'));
  noOverlap(p);
});

test('GPU rack is fixed 48U: one 48U whole-rack device filling U1-U48 regardless of project rack U', () => {
  const p = plan('gpu-001');
  assert.equal(p.strategy, 'gpu');
  assert.equal(p.rackU, 48);
  assert.equal(p.totalRequiredU, 48);
  assert.equal(p.totalPlacedU, 48);
  assert.equal(p.placements.length, 1);
  assert.deepEqual([p.placements[0].uStart, p.placements[0].uEnd, p.placements[0].uHeight], [1, 48, 48]);
  assert(p.ruleSummary.includes('GPU 整柜 48U 占满 48U 机柜（U1–U48）'));
  noOverlap(p);
  // Even if another cabinet height is 52/56/60U, GB300 stays fixed at 48U.
  for (const projectU of [52, 56, 60]) {
    const fixed = RackULayout.planRack(rackById('gpu-001'), projectU, { code: 'A01' });
    assert.equal(fixed.rackU, 48);
    assert.deepEqual([fixed.placements[0].uStart, fixed.placements[0].uEnd], [1, 48]);
    assert(fixed.ruleSummary.includes('GPU 整柜 48U 占满 48U 机柜'));
  }
});

test('few same-category devices are centered with 1U gaps and 5U top/bottom reserve', () => {
  const p = plan('core-182');
  assert.equal(p.strategy, 'centered');
  assert.equal(p.rackU, 48);
  assert.equal(p.totalRequiredU, 4);
  assert.equal(p.placements.length, 3);
  assert.deepEqual(p.placements.map(x => [x.uStart, x.uEnd]), [[22, 23], [25, 25], [27, 27]]);
  assert(p.ruleSummary.includes('设备数量不多，优先居中放置'));
  assert(p.ruleSummary.includes('设备间隔 1U'));
  assert(p.ruleSummary.includes('下/上留白 21/21U'));
  noOverlap(p);
  const eth = plan('eth-161');
  assert.equal(eth.strategy, 'centered');
  assert.equal(eth.rackU, 48);
  assert.deepEqual([eth.placements[0].uStart, eth.placements.at(-1).uEnd], [19, 29]);
  assert.deepEqual(eth.placements.map(x => x.uStart), [19, 22, 25, 28]);
  assert.equal(eth.placements[1].uStart - eth.placements[0].uEnd - 1, 1);
});

test('OOB devices keep top-down order inside a centered stack with 1U gaps and reserved margins', () => {
  const p = plan('oob-172');
  assert.equal(p.strategy, 'classified');
  assert.equal(p.rackU, 48);
  assert.equal(p.items.length, 5);
  assert(p.items.every(item => item.category === 'oob'));
  assert.deepEqual(p.placements.map(x => x.uStart), [28, 26, 24, 22, 20]);
  assert(p.ruleSummary.includes('管理网/OOB 设备从上往下放置（U20–U28；设备间隔 1U，下/上留白 19/20U）'));
  const sorted = p.placements.slice().sort((a, b) => a.uStart - b.uStart);
  for (let i = 1; i < sorted.length; i += 1) assert.equal(sorted[i].uStart - sorted[i - 1].uEnd - 1, 1);
  assert(sorted[0].uStart - 1 >= 5);
  assert(p.rackU - sorted.at(-1).uEnd >= 5);
  noOverlap(p);
});

test('mixed cabinet places management/OOB devices top-down and east-west/north-south networks bottom-up', () => {
  const rack = {
    id: 'mixed-net', type: 'oob',
    components: [
      { label: 'Compute Leaf (SN5610)', model: 'SN5610', qty: 1, unit: '台' },
      { label: '融合 CI Leaf (SN5610)', model: 'SN5610', qty: 1, unit: '台' },
      { label: 'OOB Leaf (SN2201)', model: 'SN2201', qty: 2, unit: '台' },
      { label: 'OOB Spine (SN4700)', model: 'SN4700', qty: 1, unit: '台' }
    ]
  };
  const p = RackULayout.planRack(rack, 48, { code: 'M01' });
  assert.equal(p.unplaced.length, 0);
  assert.deepEqual(p.items.map(item => item.category), ['network', 'network', 'oob', 'oob', 'oob']);
  assert.deepEqual(p.items.map(item => item.roleCode), ['GS0', 'S0', 'MS0', 'MS0', 'MS1']);
  const byRole = code => p.placements.filter(x => x.item.roleCode === code).map(x => x.uStart);
  const gs0 = byRole('GS0')[0];
  const s0 = byRole('S0')[0];
  const ms0 = byRole('MS0');
  const ms1 = byRole('MS1')[0];
  assert(gs0 < s0, '东西向/南北向网络从下往上排列');
  assert(s0 < ms0[0], '管理网设备位于业务网络上方');
  assert(ms0[0] > ms0[1] && ms0[1] > ms1, '管理网设备组内从上往下排列');
  assert(p.ruleSummary.includes('管理网/OOB 从上往下'));
  assert(p.ruleSummary.includes('东西/南北向网络从下往上'));
  noOverlap(p);
});

test('many network switches and mixed racks keep 1U gaps and center as a group', () => {
  const spx = plan('spx-113');
  assert.equal(spx.items.length, 8);
  assert.equal(spx.totalRequiredU, 16);
  assert.equal(spx.placements[0].uStart, 13);
  assert.equal(spx.placements.at(-1).uEnd, 35);
  assert(spx.ruleSummary.includes('东西/南北向网络从下往上（U13–U35）'));
  assert(spx.ruleSummary.includes('下/上留白 12/13U'));
  noOverlap(spx);

  const hps = plan('hps-183');
  assert.equal(hps.items.length, 17);
  assert.equal(hps.totalRequiredU, 34);
  const servers = hps.placements.filter(x => x.category === 'server');
  const network = hps.placements.filter(x => x.category === 'network');
  assert.equal(hps.items.every(item => item.uHeight === 2), true);
  assert.equal(servers.length, 16);
  assert.equal(network.length, 1);
  assert.equal(hps.unplaced.length, 0);
  assert.equal(hps.gapCompressed, true);
  assert.equal(hps.deviceGapU, 0);
  assert.deepEqual([servers[0].uStart, servers.at(-1).uEnd], [3, 34]);
  assert.deepEqual([network[0].uStart, network[0].uEnd], [40, 41]);
  assert(hps.ruleSummary.includes('服务器从 U3 起向上连续放置（U3–U34）'));
  assert(hps.ruleSummary.includes('上方接入设备保持 U40–U41'));
  assert(hps.ruleSummary.includes('与服务器间隔 5U'));
  noOverlap(hps);
  const app = plan('app-187');
  const appServers = app.placements.filter(x => x.category === 'server');
  const appNetwork = app.placements.filter(x => x.category === 'network');
  assert.deepEqual([appServers[0].uStart, appServers.at(-1).uEnd], [3, 34]);
  assert.deepEqual([appNetwork[0].uStart, appNetwork[0].uEnd], [40, 41]);
  assert(app.ruleSummary.includes('与服务器间隔 5U'));
  noOverlap(app);
});

test('special materials center when alone and honour 1U gaps and their u_height', () => {
  const rack = { id: 'custom-1', type: 'custom', customUHeight: 2, components: [{ label: '特殊托盘', model: 'SuperTray X1', qty: 3, unit: '台', uHeight: 2 }] };
  const p = RackULayout.planRack(rack, 48, { code: 'A01' });
  assert.equal(p.strategy, 'custom');
  assert.equal(p.rackU, 48);
  assert.equal(p.totalRequiredU, 6);
  assert.deepEqual(p.placements.map(x => [x.uStart, x.uEnd]), [[21, 22], [24, 25], [27, 28]]);
  assert(p.ruleSummary.includes('特殊物料优先居中放置'));
  assert(p.ruleSummary.includes('下/上留白 20/20U'));
  noOverlap(p);
});

test('other cabinets adjust to 52/56/60U; spacing, margins and overflow follow the same rule', () => {
  const eth52 = plan('eth-161', 52);
  assert.equal(eth52.rackU, 52);
  assert.equal(eth52.strategy, 'centered');
  assert.deepEqual([eth52.placements[0].uStart, eth52.placements.at(-1).uEnd], [21, 31]);
  assert.deepEqual(eth52.placements.map(x => x.uStart), [21, 24, 27, 30]);
  const oob52 = plan('oob-172', 52);
  assert.equal(oob52.rackU, 52);
  assert.deepEqual(oob52.placements.map(x => x.uStart), [30, 28, 26, 24, 22]);
  assert(oob52.ruleSummary.includes('管理网/OOB 设备从上往下放置（U22–U30；设备间隔 1U，下/上留白 21/22U）'));
  const spx56 = plan('spx-113', 56);
  assert.equal(spx56.rackU, 56);
  assert.deepEqual([spx56.placements[0].uStart, spx56.placements.at(-1).uEnd], [17, 39]);
  const custom60 = RackULayout.planRack({ id: 'custom-60', type: 'custom', components: [{ label: '特殊托盘', qty: 3, unit: '台', uHeight: 2 }] }, 60, { code: 'A01' });
  assert.equal(custom60.rackU, 60);
  assert.deepEqual(custom60.placements.map(x => [x.uStart, x.uEnd]), [[27, 28], [30, 31], [33, 34]]);

  const big = { id: 'custom-big', type: 'custom', components: [{ label: '大设备A', qty: 1, unit: '台', uHeight: 30 }, { label: '大设备B', qty: 1, unit: '台', uHeight: 20 }] };
  const p = RackULayout.planRack(big, 48, { code: 'X01' });
  assert.equal(p.rackU, 48);
  assert.equal(p.totalRequiredU, 50);
  assert.equal(p.totalPlacedU, 30);
  assert.equal(p.unplaced.length, 1);
  assert(p.warnings.some(w => w.includes('U 位不足') && w.includes('50U') && w.includes('48U')));
  assert(p.ruleSummary.includes('U 位不足，1 台 / 20U 未放置'));
  noOverlap(p);
});

test('all auto-planned non-GPU racks keep spacing or documented compression, 5U reserve and centering', () => {
  const generated = RackULayout.generate(state, { rackUHeight: 48 });
  for (const entry of generated.cards) {
    const p = entry.plan;
    if (p.rack.type === 'gpu' || !p.placements.length) continue;
    assert.equal(p.unplaced.length, 0, p.rackId);
    const sorted = p.placements.slice().sort((a, b) => a.uStart - b.uStart);
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = sorted[i].uStart - sorted[i - 1].uEnd - 1;
      assert(gap >= (p.gapCompressed ? 0 : 1), `${p.rackId}: device gap`);
    }
    if (p.rack.type === 'hps' || p.rack.type === 'app') {
      const servers = sorted.filter(placement => placement.category === 'server');
      if (servers.length) {
        assert.equal(servers[0].uStart, 3, `${p.rackId}: server fixed start U3`);
        assert(p.ruleSummary.includes('服务器从 U3 起向上连续放置'), `${p.rackId}: fixed server rule`);
      }
      continue;
    }
    assert(sorted[0].uStart - 1 >= 5, `${p.rackId}: bottom reserve`);
    assert(p.rackU - sorted.at(-1).uEnd >= 5, `${p.rackId}: top reserve`);
    assert(Math.abs((sorted[0].uStart - 1) - (p.rackU - sorted.at(-1).uEnd)) <= 1, `${p.rackId}: centered`);
  }
});

test('every rack plan has non-overlapping U slots and respects rack U height', () => {
  const generated = RackULayout.generate(state, { rackUHeight: 48 });
  assert.equal(generated.cards.length, 208);
  assert.equal(generated.rackU, 48);
  assert.equal(generated.gpuRackU, 48);
  for (const entry of generated.cards) {
    noOverlap(entry.plan);
    assert(entry.plan.totalPlacedU <= entry.plan.rackU);
    assert.equal(entry.plan.rackU, entry.rack.type === 'gpu' ? 48 : 48);
    assert.equal(entry.plan.placements.length + entry.plan.unplaced.length, entry.plan.items.length);
  }
  const spare = generated.cards.find(entry => entry.rack.type === 'spare');
  assert.equal(spare.plan.items.length, 0);
  assert(spare.plan.ruleSummary.includes('预留扩容位'));
});

test('detail HTML includes U height, device U height, placement rules, focus elevation and cabinet overview', () => {
  const html = RackULayout.html(state, { selectedId: 'gpu-001' });
  assert(html.includes('class="rl-u-rules-bar"'));
  assert(html.includes('机柜 U 高：默认 48U · GB300 固定 48U'));
  assert(html.includes('放置规则：'));
  assert(html.includes('设备 U 高：'));
  assert(html.includes('SN5610 / SN5600 → 2U'));
  assert(html.includes('HPS / 普通服务器 → 2U'));
  assert(html.includes('HPS / 普通服务器机柜：服务器自 U3 起连续向上排列'));
  assert(html.includes('GB300 / GB200 NVL72 → 48U'));
  assert(html.includes('管理网 / OOB 网络设备（MS*/BS*、OOB Leaf/Spine/Core、机架内管理口）：组内从上往下排列，整体按间隔与留白居中放置'));
  assert(html.includes('相邻设备之间保留 1U 间隔'));
  assert(html.includes('data-u-focus="1"') && html.includes('data-u-rack-id="gpu-001"'));
  assert(html.includes('data-u-rack-height="48"'));
  assert(html.includes('data-u-start="1" data-u-end="48" data-u-height="48"'));
  assert(html.includes('data-u-group="HAC-01"'));
  assert.equal((html.match(/data-rack-id="/g) || []).length, 208);
  assert(html.includes('全部机柜内部 U 位总览'));
  assert(html.includes('热通道'));
  assert(html.includes('机柜编号') && html.includes('设备信息') && html.includes('额定功率') && html.includes('PDU功率'));
  assert(!html.includes('RD未标注'));
  assert(html.includes('22 kW') && html.includes('135 kW'));

  const oobHtml = RackULayout.html(state, { selectedId: 'oob-172' });
  assert(oobHtml.includes('data-u-rack-id="oob-172"'));
  assert(oobHtml.includes('data-u-rack-height="48"'));
  assert(oobHtml.includes('管理网/OOB 设备从上往下放置（U20–U28；设备间隔 1U，下/上留白 19/20U）'));
  assert(oobHtml.includes('data-u-category="oob" data-u-start="28"'));

  const state52 = LayoutRecommendation.buildRecommended(result, { dataHallCount: 1, columnsPerHall: 20, racksPerColumn: 11, rackUHeight: 52 });
  const html52 = RackULayout.html(state52, { selectedId: 'gpu-001' });
  assert(html52.includes('机柜 U 高：其他机柜 52U · GB300 固定 48U'));
  assert(html52.includes('data-u-focus="1"') && html52.includes('data-u-rack-height="48"'));
  assert(html52.includes('data-u-start="1" data-u-end="48" data-u-height="48"'));
  const oob52Html = RackULayout.html(state52, { selectedId: 'oob-172' });
  assert(oob52Html.includes('data-u-rack-height="52"'));
  assert(oob52Html.includes('管理网/OOB 设备从上往下放置（U22–U30；设备间隔 1U，下/上留白 21/22U）'));
});

test('multi-Data-Hall U overview groups cabinets under both Halls', () => {
  const two = LayoutRecommendation.buildRecommended(result, { dataHallCount: 2, columnsPerHall: 10, racksPerColumn: 11, rackUHeight: 48 });
  const html = RackULayout.html(two, { selectedId: 'gpu-001' });
  assert(html.includes('data-u-hall="DH-01"') && html.includes('data-u-hall="DH-02"'));
  assert(html.includes('Data Hall DH-01') && html.includes('Data Hall DH-02'));
  assert.equal((html.match(/data-rack-id="/g) || []).length, 208);
});

console.log(`${done} rack U-layout tests passed`);
