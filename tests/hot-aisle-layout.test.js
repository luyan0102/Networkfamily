const assert = require('node:assert/strict');
for (const file of ['hot-aisle-layout.js', 'layout-model.js', 'engine.js', 'hot-aisle-renderer.js']) require('../js/' + file);
const result = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
const state = LayoutModel.defaultState(result, { roomId: 'DH1', roomName: 'Proof Hall', rows: [] });
const allGroups = state.aislePlan.groups;
const hacGroups = allGroups.filter(group => group.tier === 'hac');
let done = 0;
function test(label, fn) { fn(); done++; console.log('PASS ' + label); }
const typesOf = slots => slots.map(slot => slot.type);

test('source BOM and raw inventory remain unchanged', () => {
  assert.equal(state.racks.length, 240);
  assert.equal(state.backbone.gpus, 8064);
  assert.equal(state.racks.filter(r => r.type === 'gpu').length, 112);
  assert.equal(state.racks.filter(r => r.type === 'cdu').length, 32);
  assert.equal(state.status.valid, true, JSON.stringify(state.status.errors));
  assert.equal(hacGroups.length, 8);
});

test('each HAC is two horizontal rack rows with an equal ordered slot layout', () => {
  assert(hacGroups.every(group => group.rows.length === 2));
  for (const group of hacGroups) {
    assert.deepEqual(typesOf(group.rows[0].slots), typesOf(group.rows[1].slots), group.label);
    assert.equal(group.rows[0].slots.length, group.rows[1].slots.length);
    assert.equal(group.rows[0].slots.length, 11);
    const expected = ['eth', 'oob', ...Array(7).fill('gpu'), 'spx', 'spx'];
    assert.deepEqual(typesOf(group.rows[0].slots), expected, group.label);
    assert.equal(group.cduCount, 4);
    assert.equal(group.unpositionedCduIds.length, 4);
    assert(group.rows.every(row => row.slots.every(slot => slot.type !== 'cdu')));
  }
});

test('all hot aisles, including aggregation and servers, use one uniform row length', () => {
  assert.equal(state.aislePlan.rowLength, 11);
  assert.equal(allGroups.length, 10);
  assert(allGroups.every(group => group.hasAisle && group.rows.length === 2 && group.rows.every(row => row.slots.length === 11)));
  const service = allGroups.filter(group => group.tier === 'service');
  assert.equal(service.length, 2);
  const serviceTypes = new Set(service.flatMap(group => group.rows.flatMap(row => row.slots.filter(slot => !slot.placeholder).map(slot => slot.rack.type))));
  for (const type of ['spx', 'core', 'hps', 'app', 'spare']) assert(serviceTypes.has(type), type);
  assert(service.every(group => group.cduCount === 0));
  const coreGroup = allGroups.find(group => group.id === 'SERVICE-CORE-01');
  assert(coreGroup.rows.every(row => row.slots.filter(slot => slot.rack).length === 11 && row.slots.every(slot => slot.rack)));
  assert(coreGroup.rows.every(row => row.slots.filter(slot => slot.rack?.aggregationKind === 'network').length === 2));
  const html = HotAisleRenderer.html(state, null, false);
  assert.equal((html.match(/class="ha-vgrid"/g) || []).length, 10);
  assert.equal((html.match(/ha-aisle--vertical/g) || []).length, 10);
  assert.equal((html.match(/class="ha-rack(?: |")/g) || []).length, 220);
  assert(html.includes('汇聚层 / Core Pod') && html.includes('存储 / 服务器 / 扩容'));
  assert(html.includes('所有热通道统一每排 <b>11</b> 个柜位'));
  assert(html.includes('整条热通道竖向排列：左右两列机柜共享中间竖向热通道'));
  assert(html.includes('机柜编号') && html.includes('设备信息') && html.includes('额定功率') && html.includes('PDU功率'));
  assert(html.includes('A03') && html.includes('GB300 NVL72 ×1') && html.includes('GS0 · SN5610 ×8') && html.includes('S0 · SN5610 ×4') && html.includes('135 kW') && html.includes('22 kW'));
});

test('no reserved slot holds a fake rack and every real rack is used exactly once', () => {
  const realSlots = state.aislePlan.groups.flatMap(group => group.rows.flatMap(row => row.slots.filter(slot => !slot.placeholder)));
  const ids = realSlots.map(slot => slot.rack.id).sort();
  const sourceIds = state.racks.filter(rack => rack.type !== 'cdu').map(rack => rack.id).sort();
  assert.deepEqual(ids, sourceIds);
  assert.equal(new Set(ids).size, ids.length);
  const reserved = state.aislePlan.groups.flatMap(group => group.rows.flatMap(row => row.slots.filter(slot => slot.placeholder)));
  assert(reserved.length > 0);
  assert(reserved.every(slot => !slot.rack && !slot.id && slot.type));
  assert(!state.racks.some(rack => rack.placeholder));
  assert.equal(realSlots.filter(slot => slot.type === 'gpu').length, 112);
  assert.equal(state.racks.filter(rack => rack.type === 'cdu').length, 32);
  assert(!state.aislePlan.groups.some(group => group.rows.some(row => row.slots.some(slot => slot.type === 'cdu'))));
  assert(Object.values(state.aislePlan.groups.reduce((count, group) => { count[group.id] = group.cduCount; return count; }, {})).filter(n => n > 0).length >= 8);
  assert(state.aislePlan.cduPlacement.startsWith('not positioned'));
});

test('each HAC has 14 real NVL72 racks split 7+7 with load-balanced support racks', () => {
  for (const group of hacGroups) {
    const gpuRows = group.rows.map(row => row.slots.filter(slot => slot.type === 'gpu' && !slot.placeholder));
    assert.deepEqual(gpuRows.map(rows => rows.length), [7, 7]);
    assert.deepEqual(gpuRows.map(rows => rows.reduce((n, slot) => n + slot.rack.member, 0)), [504, 504]);
    for (const row of group.rows) {
      const real = row.slots.filter(slot => !slot.placeholder);
      assert(real.every(slot => slot.type !== 'cdu'));
      assert(real.filter(slot => slot.type === 'spx').every(slot => slot.rack.member === 8));
      assert(real.filter(slot => slot.type === 'spx').every(slot => slot.rack.power === 17.6 && slot.rack.pduCapacityKw === 22));
    }
  }
  const first = hacGroups[0];
  assert(first.rows.every(row => row.slots.filter(slot => slot.type === 'gpu' && slot.rack.components.some(c => c.label.includes('SN2201'))).length === 7));
  // Every HAC is symmetric: two complete rows, each Eth/OOB/7×GPU/2×SpX.
  for (const group of hacGroups) {
    assert(group.rows.every(row => row.slots.every(slot => !slot.placeholder)), group.id);
    assert.deepEqual(group.rows[0].slots.map(slot => slot.type), ['eth', 'oob', ...Array(7).fill('gpu'), 'spx', 'spx'], group.id);
    assert.deepEqual(group.rows[1].slots.map(slot => slot.type), group.rows[0].slots.map(slot => slot.type), group.id);
  }
  for (const group of hacGroups) {
    const eth = group.rows.flatMap(row => row.slots).filter(slot => slot.rack && slot.rack.type === 'eth');
    const oob = group.rows.flatMap(row => row.slots).filter(slot => slot.rack && slot.rack.type === 'oob');
    assert.equal(eth.length, 2, group.id); assert.equal(oob.length, 2, group.id);
  }
});

test('role quantities are integers and reconcile with the frozen compute roles', () => {
  const sum = (type, pattern) => state.racks.filter(r => r.type === type).flatMap(r => r.components).filter(c => pattern.test(c.label)).reduce((n, c) => n + Number(c.qty), 0);
  assert.equal(sum('spx', /Compute Leaf/), result.compute.leaves);
  assert.equal(sum('spx', /Two-Tier Spine/), result.compute.spines);
  const allSum = pattern => state.racks.flatMap(r => r.components || []).filter(c => pattern.test(c.label)).reduce((n, c) => n + Number(c.qty), 0);
  assert.equal(sum('eth', /CI Leaf/), result.converged.ciLeaf);
  assert.equal(allSum(/CI Spine/), result.converged.ciSpine);
  assert.equal(allSum(/HPS Leaf/), result.converged.hpsLeaf);
  assert.equal(allSum(/Control Leaf/), result.converged.cpLeaf);
  // Every HAC (14 NVL72, 2 SU) receives 8 SN5610 TAN Leaf; HPS/ordinary server Leaf sit in their server cabinets.
  for (const group of hacGroups) {
    const tan = group.rows.flatMap(row => row.slots).filter(slot => slot.rack && slot.rack.type === 'eth').flatMap(slot => slot.rack.components || []).filter(c => /CI Leaf/.test(c.label)).reduce((n, c) => n + Number(c.qty), 0);
    assert.equal(tan, 8, group.id);
  }
  assert.equal(allSum(/CI Leaf/), 64);
  for (const group of hacGroups) {
    const oobLeaf = group.rows.flatMap(row => row.slots).filter(slot => slot.rack && slot.rack.type === 'oob').flatMap(slot => slot.rack.components || []).filter(c => /^OOB Leaf/.test(c.label)).reduce((n, c) => n + Number(c.qty), 0);
    assert.equal(oobLeaf, 7, group.id);
    const oobSpine = group.rows.flatMap(row => row.slots).filter(slot => slot.rack && slot.rack.type === 'oob').flatMap(slot => slot.rack.components || []).filter(c => /^OOB Spine/.test(c.label)).reduce((n, c) => n + Number(c.qty), 0);
    assert.equal(oobSpine, 2, group.id);
  }
  assert(state.racks.filter(r => /HPS Leaf/.test((r.components || []).map(c => c.label).join(' '))).every(r => r.type === 'hps'));
  assert(state.racks.filter(r => /Control Leaf/.test((r.components || []).map(c => c.label).join(' '))).every(r => r.type === 'app'));
  const coreBlock = state.aislePlan.groups.find(g => g.id === 'SERVICE-CORE-01');
  const coreBlockRacks = coreBlock.rows.flatMap(row => row.slots.map(slot => slot.rack)).filter(Boolean);
  assert.equal(coreBlockRacks.reduce((n, r) => n + (r.components || []).filter(c => /CI Spine/.test(c.label)).reduce((m, c) => m + c.qty, 0), 0), 16);
  assert(state.racks.filter(r => r.type === 'eth').every(r => !(r.components || []).some(c => /CI Spine/.test(c.label))));
  assert.deepEqual(hacGroups.flatMap(g => g.rows.map(r => r.suLabel)), Array.from({ length: 16 }, (_, i) => `SU${i + 1}`));
  assert.equal(hacGroups[0].suRange, 'SU1–SU2');
  assert.equal(state.racks.find(r => r.id === 'gpu-001').equipmentSummary, 'GB300 NVL72 ×1');
  assert(state.racks.find(r => r.id === 'eth-161').equipmentSummary === 'S0 · SN5610 ×4');
  assert(state.racks.find(r => r.id === 'hps-183').equipmentSummary === 'S0 · SN5610 ×1 / HPS 服务器（2×400G） ×16');
  assert(state.racks.find(r => r.id === 'app-187').equipmentSummary === 'S0 · SN5610 ×1 / 普通服务器（200G×2） ×16');
  for (const rack of state.racks) for (const part of rack.components) {
    assert(Number.isInteger(part.qty) && part.qty >= 0);
    assert(part.label && part.role);
  }
});

test('SVG shows two horizontal rows around one aisle in RD rack order', () => {
  const first = hacGroups[0];
  const order = first.rows[0].slots.filter(slot => !slot.placeholder).map(slot => slot.rack.id);
  assert.deepEqual(order.slice(0, 2), ['eth-161', 'oob-172']);
  assert.deepEqual(order.slice(-2), ['spx-113', 'spx-121']); // first half of the HAC pool stays in row A
  assert.equal(order.length, 11);
  const svg = HotAisleRenderer.svg(state, null, false);
  const modal = HotAisleRenderer.svg(state, state.racks.find(r => r.type === 'gpu'), false, 'HAC-01');
  assert(svg.includes('热通道 / Hot Aisle Containment'));
  assert(svg.includes('所有热通道统一每排 11 个柜位'));
  assert(svg.includes('整块竖放：左右两列机柜共享中间竖向热通道'));
  assert(svg.includes('CDU 只计数量，不排位置'));
  assert(!svg.includes('data-rack-id="cdu-'));
  assert(svg.includes('data-rack-id="gpu-001"'));
  assert(svg.includes('GB300 NVL72'));
  assert(svg.includes('SN5610'));
  assert(svg.includes('额定功率'));
  assert(svg.includes('PDU功率'));
  assert(svg.includes('135 kW'));
  assert(svg.includes('135 kW'));
  assert(svg.includes('22 kW'));
  assert(!svg.includes('RD未标注'));
  assert(svg.includes('预留'));
  assert(svg.includes('data-reserved-slot="true"'));
  assert(!svg.includes('undefined'));
  assert(modal.includes('HAC-01'));
  assert(!modal.includes('>HAC-02<'));
  assert.equal(JSON.parse(JSON.stringify(state)).aislePlan.schema, 'aolani.hot-aisle-plan/v4');
});

test('east-west Spines are exclusive; Q/R are mirrored with equal aggregation cabinets; HPS/app stay in their own columns', () => {
  const eastSpine = state.racks.filter(r => r.type === 'spx' && r.corePod);
  assert.equal(eastSpine.length, 16);
  assert(eastSpine.every(r => r.components.length === 1 && /Two-Tier Spine/.test(r.components[0].label) && r.components[0].qty === 8));
  assert(eastSpine.every(r => r.equipmentSummary === 'GS1 · SN5610 ×8'));
  const agg = state.racks.filter(r => r.aggregationKind === 'network');
  assert.equal(agg.length, 4);
  assert.equal(agg.reduce((n, r) => n + r.components.reduce((m, c) => m + c.qty, 0), 0), 20);
  assert.equal(state.racks.flatMap(r => r.components || []).filter(c => /OOB Border/.test(c.label)).length, 0);
  assert.equal(state.inventory.oobExternal, 76);
  const g = state.aislePlan.groups.find(g => g.id === 'SERVICE-CORE-01');
  const side = row => g.rows[row].slots.map(sl => sl.rack).filter(r => r?.aggregationKind === 'network');
  const left = side(0), right = side(1);
  assert.equal(left.length, 2); assert.equal(right.length, 2);
  assert.equal(left.reduce((n, r) => n + r.components.reduce((m, c) => m + c.qty, 0), 0), 10);
  assert.equal(right.reduce((n, r) => n + r.components.reduce((m, c) => m + c.qty, 0), 0), 10);
  assert(g.rows.every(row => row.slots.length === 11 && row.slots.every(sl => sl.rack)));
  const computer = state.aislePlan.groups.find(group => group.id === 'SERVICE-COMPUTE-01');
  const rowType = (row, type) => row.slots.some(slot => slot.rack && slot.rack.type === type);
  assert.equal(computer.rows[0].slots.some(slot => rowType(computer.rows[0], 'hps')) && computer.rows[0].slots.some(slot => rowType(computer.rows[0], 'app')), false);
  assert(computer.rows[0].slots.some(slot => rowType(computer.rows[0], 'hps')) && computer.rows[1].slots.some(slot => rowType(computer.rows[1], 'app')));
  assert(computer.rows[0].slots.every(slot => slot.placeholder || ['hps', 'spare'].includes(slot.rack?.type)));
  assert(computer.rows[1].slots.every(slot => slot.placeholder || ['app', 'spare'].includes(slot.rack?.type)));
  for (const group of hacGroups) {
    // unchanged HAC symmetry
    assert(group.rows.every(row => row.slots.every(slot => slot.rack)));
  }
  const signature = r => (r.components || []).map(c => `${c.label}:${c.qty}`).sort().join('|');
  assert.deepEqual(left.map(signature), right.map(signature));
  const border = g.rows.flatMap(row => row.slots.map(sl => sl.rack)).filter(r => r && r.type === 'core' && r.aggregationKind !== 'network');
  assert.equal(border.length, 2);
  assert.equal(signature(border[0]), signature(border[1]));
  assert.equal(state.racks.flatMap(r => r.components || []).filter(c => /Firewall|防火墙/.test(c.label)).reduce((n, c) => n + c.qty, 0), 2);
  assert(border.every(r => (r.components || []).filter(c => /Firewall|防火墙/.test(c.label)).reduce((n, c) => n + c.qty, 0) === 1));
  assert(border.every(r => r.equipmentSummary === 'border · SN5610 ×1 / SN4700 ×1 / 防火墙 ×1'));
  assert.equal(JSON.stringify(border), JSON.stringify(border));
});
console.log(`${done} hot-aisle planning tests passed`);
