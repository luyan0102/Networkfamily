/* Rack Layout model. Orthogonal to BOM arithmetic; uses BOM/architecture as facts.
 * RA guide where relevant, project planning assumptions always labelled separately.
 */
(function (global) {
  'use strict';

  const SCHEMA = 'aolani.rack-layout/v1';
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const round = (n, d = 2) => Number(Number(n).toFixed(d));
  const id = (type, i) => `${type}-${String(i + 1).padStart(3, '0')}`;

  const DETAILS = {
    gpu: { label: 'GB300 NVL72 计算机柜', short: 'NVL72', color: '#8bcb45', cooling: 'Liquid', power: 135, ru: 48 },
    spx: { label: 'Spectrum-X 计算交换机柜', short: 'Sp-X', color: '#91bdff', cooling: 'Air', power: 22, ru: 18 },
    eth: { label: '融合 Ethernet 机柜', short: 'Eth', color: '#9d93e6', cooling: 'Air', power: 24, ru: 18 },
    core: { label: 'Core Pod / Spine 机柜', short: 'Core', color: '#a8b4c7', cooling: 'Air', power: 24, ru: 18 },
    hps: { label: 'HPS 服务器机柜', short: 'HPS', color: '#ff9c6e', cooling: 'Air', power: 20, ru: 8 },
    app: { label: '其他服务器 / Data Lake 机柜', short: 'CPU / misc', color: '#d0aaef', cooling: 'Air', power: 18, ru: 8 },
    oob: { label: 'OOB / 管理机柜', short: 'OOB', color: '#ffc46b', cooling: 'Air', power: 12, ru: 12 },
    cdu: { label: '液冷 CDU', short: 'CDU', color: '#4fdee3', cooling: 'LiquidSupport', power: 0, ru: 8 },
    spare: { label: '预留机柜 / 扩容位', short: 'Reserve', color: '#5b6c7b', cooling: 'Air', power: 0, ru: 0 },
    custom: { label: '特殊物料机柜', short: 'Special', color: '#e6b566', cooling: 'Air', power: 12, ru: 18 }
  };
  const JOBS = ['gpu', 'spx', 'eth', 'core', 'hps', 'app', 'oob', 'cdu', 'spare', 'custom'];

  function ceiling(a, b) { return Math.ceil(a / b); }

  // Source-of-truth device inventory, derived only from the frozen engine result.
  // Physical equipment must close against this before any project density choice.
  function sourceInventory(result) {
    const a = result.arch;
    const c = result.compute || {};
    const cv = result.converged || {};
    const o = result.oob || {};
    const border = ((cv.border && cv.border.lease) || 0) + ((cv.border && cv.border.internet) || 0);
    // CI and HPS share one physical common-core entity; never add it twice.
    const sharedCore = Math.max(0, Number(cv.ciCore || 0), Number(cv.hpsCore || 0));
    return {
      gpu: Number(a.racks || 0),
      computeSwitch: Number(c.leaves || 0) + Number(c.spines || 0),
      coreSwitch: Number(c.superspines || 0) + sharedCore + border,
      convergedSwitch: Number(cv.ciLeaf || 0) + Number(cv.ciSpine || 0) + Number(cv.hpsLeaf || 0) + Number(cv.hpsSpine || 0) + Number(cv.cpLeaf || 0) + Number(cv.cpSpine || 0),
      // oob.oobBorderLeaf is the shared Internet Border Leaf pair, already counted in border/coreSwitch; never add it as a separate OOB device.
      oobExternal: Number(o.suMgmtLeaf || 0) + Number(o.oobSpine || 0) + Number(o.oobCore || 0) + Number(o.oobForOob || 0) + Number(o.coreLeaf || o.corePodLeaf || 0),
      oobInRack: Number(o.inRackTor || 0),
      hps: Number(cv.hpsQty || 0),
      app: Number(cv.appQty || 0),
      cdu: 4 * Number(a.hacs || 0),
      border
    };
  }

  // Split a device pool into rack members that sum exactly to the pool size.
  function pool(total, perRack) {
    const out = [];
    let left = Math.max(0, Math.round(Number(total) || 0));
    const cap = Math.max(1, Math.round(perRack));
    while (left > 0) { const take = Math.min(cap, left); out.push(take); left -= take; }
    return out;
  }

  function componentSource(result) {
    const a = result.arch;
    const c = result.compute || {};
    const cv = result.converged || {};
    const inv = sourceInventory(result);
    const groups = [];
    let n = 0;
    const push = (type, member, extra = {}) => {
      const base = DETAILS[type] || DETAILS.spare;
      groups.push({
        id: id(type, n++), type, qty: 1,
        label: `${base.short} ${String(n).padStart(2, '0')}`,
        model: base.label,
        power: base.power, ru: base.ru,
        member: Math.max(0, Math.round(member)) || 1,
        source: 'project-generated',
        cooling: base.cooling, color: base.color,
        ...extra
      });
    };
    // Power per switch comes from the RD rack budgets, not from invented
    // coefficients: Spectrum-X 8 switches = 22 kW (2.75 kW each) and the OOB
    // 16-switch reference rack = 12 kW (0.75 kW each). See roce-rd.txt:1697-1706.
    const kW = { convergedSwitch: 2.75, oobSwitch: 0.75 };
    // Density is a planning parameter, but the device total is a source fact.
    const computeDensity = a.plane === 'dual' ? 16 : 8;
    // RD: converged Ethernet racks carry 8 leaf switches per rack (4 per row), and
    // each HAC has 7 OOB leaf + 2 spine. 16/rack put whole HACs without support.
    const supportDensity = 8;   // converged Eth / OOB racks per RD
    const serverDensity = 16;   // HPS / ordinary servers stay at the planning density
    const hacRacks = a.hacRacks || (a.plane === 'dual' || result.networkType === 'ib' ? 16 : 14);
    const hacs = Math.max(1, a.hacs || 1);
    const hacId = (i) => `HAC-${String((i % hacs) + 1).padStart(2, '0')}`;

    // GPU racks: HAC structure with exact remainder.
    for (let i = 0; i < hacs; i++) {
      const groupId = `HAC-${String(i + 1).padStart(2, '0')}`;
      const count = Math.min(hacRacks, Math.max(0, a.racks - i * hacRacks));
      for (let k = 0; k < count; k++) {
        push('gpu', 72, { groupId, groupIndex: i + 1, inRackTor: 2, source: `${hacRacks} racks per physical HAC · RA Appendix F` });
      }
    }
    // Compute fabric switches (Leaf + Spine), exact pool across HACs.
    // Two-tier RD puts leaf switches in the Compute HAC and spines in the
    // Core Pod. Three-tier keeps leaf+spine in the HAC; SuperSpine/Core are
    // already counted in the core pool.
    const leafPool = Number(c.leaves || 0);
    const spinePool = Number(c.spines || 0);
    const splitSpines = a.computeTier === 'two' && result.networkType !== 'ib' && spinePool > 0;
    pool(splitSpines ? leafPool : inv.computeSwitch, computeDensity).forEach((member, i) => {
      push('spx', member, {
        groupId: splitSpines ? hacId(i) : hacId(i), density: computeDensity,
        ru: Math.max(18, member * 2), power: member <= 8 ? 22 : 44,
        source: `${splitSpines ? leafPool : inv.computeSwitch} compute ${splitSpines ? 'leaf' : 'leaf+spine'} switches at ${computeDensity}/rack · RA density / project grouping`
      });
    });
    if (splitSpines) {
      pool(spinePool, computeDensity).forEach((member) => {
        push('spx', member, {
          groupId: 'CORE-POD', corePod: true, density: computeDensity,
          ru: Math.max(18, member * 2), power: member <= 8 ? 22 : 44,
          source: `${spinePool} compute spines at ${computeDensity}/rack · two-tier RD Core Pod placement`
        });
      });
    }
    // Converged switches (CI/HPS/Control Leaf+Spine), exact pool.
    pool(inv.convergedSwitch, supportDensity).forEach((member, i) => {
      push('eth', member, {
        groupId: hacId(i), power: Math.round(member * kW.convergedSwitch * 10) / 10,
        source: `${inv.convergedSwitch} converged switches (CI/HPS/Control) at ${supportDensity}/rack`
      });
    });
    // External OOB switches only; in-rack SN2201 stays inside each GPU rack.
    pool(inv.oobExternal, supportDensity).forEach((member, i) => {
      push('oob', member, {
        groupId: hacId(i), power: Math.round(member * kW.oobSwitch * 10) / 10,
        source: `${inv.oobExternal} external OOB switches (Mgmt Leaf/Spine/Core/Border) · in-rack TOR counted in GPU racks`
      });
    });
    // Core Pod: compute super-spines + one shared CI/HPS core + border/firewall, once.
    const firewallQty = Math.max(0, Number(cv.border?.firewall || 0));
    pool(inv.coreSwitch + firewallQty, supportDensity).forEach((member) => {
      push('core', member, {
        groupId: 'core', power: Math.round(member * 1.5 * 10) / 10,
        source: `${inv.coreSwitch} core entities: ${Number(c.superspines || 0)} super-spine + ${Math.max(0, Number(cv.ciCore || 0), Number(cv.hpsCore || 0))} shared core + ${inv.border} border + ${firewallQty} firewall (no duplicate core)`
      });
    });
    // HPS / other server racks keep project density, totals closed by last rack.
    pool(inv.hps, serverDensity).forEach((member) => {
      push('hps', member, { groupId: 'STORAGE', source: `${inv.hps} HPS servers at ${serverDensity}/rack (editable planning density)` });
    });
    pool(inv.app, serverDensity).forEach((member) => {
      push('app', member, { groupId: 'DATA-LAKE', source: `${inv.app} other servers at ${supportDensity}/rack (editable planning density)` });
    });
    const specials = Array.isArray(result.specialMaterials) ? result.specialMaterials : [];
    specials.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      const total = Math.max(0, Math.round(Number(item.qty) || 0));
      if (!total) return;
      const perRack = Math.max(1, Math.min(500, Math.round(Number(item.perRack) || 1)));
      const label = String(item.name || item.role || '特殊物料').trim() || '特殊物料';
      const model = String(item.model || label).trim() || label;
      const role = String(item.role || '特殊物料').trim() || '特殊物料';
      const powerPer = Math.max(0, Number(item.powerKw) || 0);
      const uPer = Math.max(1, Math.round(Number(item.uHeight) || 1));
      pool(total, perRack).forEach((member) => {
        push('custom', member, {
          groupId: 'SPECIAL',
          source: `特殊物料调整：${label} · ${total} 台 / ${perRack} 台每柜`,
          model,
          customLabel: label,
          customModel: model,
          customRole: role,
          customPowerPerDevice: powerPer,
          customUHeight: uPer,
          power: Math.round(member * powerPer * 100) / 100,
          ru: Math.max(1, member * uPer)
        });
      });
    });
    for (let hac = 1; hac <= hacs; hac++) {
      for (let k = 0; k < 4; k++) push('cdu', 1, { groupId: `HAC-${String(hac).padStart(2, '0')}`, source: '4 × 1.3MW In-Row CDU per HAC, 1+1 · RA Appendix F' });
    }
    push('spare', 1, { groupId: 'EXPANSION', source: 'Expansion positions · project reserve, not unallocated BOM items' });
    push('spare', 1, { groupId: 'EXPANSION', source: 'Expansion positions · project reserve, not unallocated BOM items' });
    return groups;
  }

  function sortedRows(state) {
    const rooms = new Map();
    for (const rack of state.racks) {
      const key = `${rack.roomId}|${rack.rowId}`;
      if (!rooms.has(key)) rooms.set(key, { roomId: rack.roomId, rowId: rack.rowId, racks: [] });
      rooms.get(key).racks.push(rack);
    }
    const data = [...rooms.values()].sort((a, b) => (a.roomId + String(a.rowId).padStart(4, '0')).localeCompare(b.roomId + String(b.rowId).padStart(4, '0')));
    data.forEach((row) => {
      // Do not rewrite positions: duplicate slots must remain visible to validation.
      row.racks.sort((a, b) => Number(a.position) - Number(b.position) || a.id.localeCompare(b.id));
    });
    return data;
  }

  function allocate(groups, settings) {
    return groups.map((g) => Object.assign({}, g, { roomId: settings.roomId, rowId: 'A', position: 1 }));
  }

  // Canonical physical rows. When HotAisleLayout has composed an aislePlan, it is
  // the only position/row-capacity source; CDU is inventory-only and never a slot.
  function aisleRows(state) {
    const groups = state && state.aislePlan && Array.isArray(state.aislePlan.groups) ? state.aislePlan.groups : null;
    if (!groups || !groups.length) return null;
    const rows = [];
    for (const group of groups) {
      for (const row of group.rows || []) {
        const racks = (row.slots || []).filter((slot) => slot && !slot.placeholder && slot.rack).map((slot) => slot.rack);
        const first = racks[0] || null;
        const roomId = String(group.siteHallCode || group.siteRoomName || (first && first.roomId) || (state.settings && state.settings.roomId) || '');
        const rowId = String(row.ledgerRowId || (first && first.rowId) || `${roomId || 'row'}-${row.code || rows.length + 1}`);
        rows.push({ group, row, roomId, rowId, racks, slots: (row.slots || []).map((slot, index) => ({ slot, index })) });
      }
    }
    return rows;
  }

  function cloneLayout(state) {
    const next = clone(state);
    if (next && next.aislePlan && Array.isArray(next.aislePlan.groups)) {
      const byId = new Map((next.racks || []).map((rack) => [rack.id, rack]));
      for (const group of next.aislePlan.groups) {
        for (const row of group.rows || []) {
          for (const slot of row.slots || []) {
            if (slot && slot.rack) slot.rack = byId.get(slot.rack.id) || slot.rack;
          }
        }
      }
    }
    return next;
  }

  function syncAislePlacement(state) {
    const rows = aisleRows(state);
    if (!rows) return state;
    let ledger = Array.isArray(state.rowLedger) && state.rowLedger.length ? state.rowLedger : [];
    if (!ledger.length) {
      const max = maxRowOf(state.settings || {});
      ledger = rows.map((_, index) => ({ id: String(index + 1), maxRacks: max }));
      state.rowLedger = ledger;
      state.rowOverflow = 0;
    }
    const ledgerMap = new Map(ledger.map((entry) => [String(entry && entry.id), Number(entry && entry.maxRacks) || 1]));
    const used = new Set();
    let nextId = ledger.length + 1;
    rows.forEach((entry, index) => {
      const row = entry.row;
      const firstRack = entry.racks[0] || null;
      let id = row.ledgerRowId !== undefined && row.ledgerRowId !== null && row.ledgerRowId !== '' ? String(row.ledgerRowId) : '';
      if (!id || (used.has(id) && ledgerMap.has(id))) {
        const candidate = ledger[index] && ledger[index].id !== undefined ? String(ledger[index].id) : '';
        if (candidate && !used.has(candidate)) id = candidate;
      }
      if (!id || used.has(id)) {
        while (used.has(String(nextId)) || ledgerMap.has(String(nextId))) nextId += 1;
        id = String(nextId);
        nextId += 1;
      }
      used.add(id);
      row.ledgerRowId = id;
      const roomId = entry.roomId || (firstRack && firstRack.roomId) || state.settings?.roomId || '';
      (row.slots || []).forEach((slot, slotIndex) => {
        if (!slot || !slot.rack) return;
        slot.rack.rowId = id;
        slot.rack.position = slotIndex + 1;
        slot.rack.roomId = roomId || slot.rack.roomId || '';
        slot.code = slot.code || `${row.code || ''}${String(slotIndex + 1).padStart(2, '0')}`;
        slot.rack.rackCode = slot.code;
        if (entry.group.siteHallCode) slot.rack.siteHallCode = entry.group.siteHallCode;
        if (entry.group.siteBuildingName) slot.rack.siteBuildingName = entry.group.siteBuildingName;
        if (entry.group.siteRoomName) slot.rack.siteRoomName = entry.group.siteRoomName;
        if (entry.group.siteRackUHeight) slot.rack.rackUHeight = slot.rack.type === 'gpu' ? 48 : entry.group.siteRackUHeight;
        if (slot.rack.type === 'eth' && entry.group.suRange) slot.rack.suSpan = entry.group.suRange;
        if (slot.rack.type === 'oob' && entry.group.tier === 'hac') slot.rack.suLabel = entry.group.suRange || slot.rack.suLabel;
      });
    });
    for (const rack of state.racks || []) {
      if (rack.type !== 'gpu' && Array.isArray(rack.components) && rack.components.length) {
        const total = rack.components.reduce((sum, part) => sum + (Number(part?.qty) || 0), 0);
        if (total > 0) rack.member = total;
      }
    }
    state.rows = rows.map((entry) => ({
      roomId: entry.roomId,
      rowId: entry.rowId,
      label: entry.row.label || `Row ${entry.rowId}`,
      racks: entry.racks.slice().sort((a, b) => Number(a.position) - Number(b.position) || a.id.localeCompare(b.id))
    }));
    return state;
  }

  function corridorWidth(row, settings) {
    return row.racks.length * settings.widthMmPerRack;
  }

  function chunkRacks(racks, maxRow) {
    const chunks = [];
    for (let i = 0; i < racks.length; i += maxRow) chunks.push(racks.slice(i, i + maxRow));
    return chunks;
  }

  function maxRowOf(settings) { return Math.max(1, Number(settings.maxRacksPerRow) || 16); }

  function layoutRows(state) {
    const maxRow = maxRowOf(state.settings);
    const plans = [];
    const group = (role, list) => {
      if (!list.length) return;
      chunkRacks(list, maxRow).forEach((part) => plans.push({ role, racks: part }));
    };
    const inHac = (rack, key) => rack.groupId === key && !rack.corePod;
    // RD: a Compute HAC is one physical block: two GPU rows plus that HAC's
    // Spectrum-X / Ethernet / OOB / CDU racks on the same rows.
    const hacGroups = [...new Set(state.racks.filter((r) => r.type === 'gpu').map((r) => r.groupId))];
    hacGroups.forEach((gid, i) => {
      const gpu = state.racks.filter((r) => r.groupId === gid && r.type === 'gpu').sort((a, b) => a.id.localeCompare(b.id));
      const split = Math.ceil(gpu.length / 2);
      const front = gpu.slice(0, split);
      const rear = gpu.slice(split);
      const support = state.racks.filter((r) => inHac(r, gid) && ['spx', 'eth', 'oob', 'cdu'].includes(r.type));
      const supportFront = [];
      const supportRear = [];
      support.forEach((rack, index) => (index % 2 === 0 ? supportFront : supportRear).push(rack));
      const rows = [
        { role: `HAC ${i + 1} / front`, racks: front.concat(supportFront) },
        { role: `HAC ${i + 1} / rear`, racks: rear.concat(supportRear) }
      ];
      rows.forEach((row) => {
        if (!row.racks.length) return;
        chunkRacks(row.racks, maxRow).forEach((part, partIndex) => {
          plans.push({ role: partIndex ? `${row.role} +` : row.role, racks: part });
        });
      });
    });
    // Core Pod: two-tier compute spines + SuperSpine/Core + Border, never in a HAC row.
    group('Core Pod / Spine', state.racks.filter((r) => r.type === 'core' || r.corePod));
    group('HPS / Data lake', state.racks.filter((r) => r.type === 'hps' || r.type === 'app'));
    group('特殊物料', state.racks.filter((r) => r.type === 'custom'));
    group('Future expansion', state.racks.filter((r) => r.type === 'spare'));
    return plans;
  }

  function roomDepthFor(plans, settings) {
    const count = Array.isArray(plans) ? plans.length : Number(plans) || 0;
    if (!count) return 14000;
    const last = count - 1;
    const margin = Number(settings.rowMarginMm) || 0;
    const depth = Number(settings.depthMmPerRack) || 0;
    const aisle = Number(settings.aisleMm) || 0;
    const y = margin + Math.floor(last / 2) * (depth * 2 + aisle) + (last % 2) * depth;
    return Math.max(14000, y + depth);
  }

  function ensureHacNetworkSupport(state) {
    const hacIds = [...new Set(state.racks.filter((rack) => rack.type === 'gpu').map((rack) => rack.groupId))];
    const number = (id) => Number((String(id || '').match(/(\d+)$/) || [0, 0])[1]);
    let nextNumeric = Math.max(0, ...state.racks.map((rack) => number(rack.id))) + 1;
    for (const groupId of hacIds) {
      for (const type of ['eth', 'oob']) {
        const own = state.racks.filter((rack) => rack.groupId === groupId && rack.type === type && !rack.corePod);
        while (own.length < 2) {
          const reference = own[0] || state.racks.find((rack) => rack.type === type);
          if (!reference) break;
          const n = nextNumeric++;
          const added = Object.assign({}, reference, {
            id: `${type}-${n}`,
            label: `${type === 'eth' ? 'Eth' : 'OOB'} ${n}`,
            groupId, type, qty: 1, member: 1,
            components: [],
            source: '网络支撑柜补齐：每 HAC 2×Eth + 2×OOB，设备数量不变（同 HAC 对称支撑）'
          });
          delete added.rackCode; delete added.suLabel; delete added.suSpan; delete added.equipmentSummary; delete added.pduCapacityKw; delete added.mirrorPayloadBalanced;
          state.racks.push(added);
          own.push(added);
        }
      }
    }
    // Keep pre-compose totals unchanged: added cabinets redistribute the same
    // initial member budget (compose recomputes every rack from its components).
    for (const type of ['eth', 'oob']) {
      const racks = state.racks.filter((rack) => rack.type === type);
      const total = racks.reduce((sum, rack) => sum + (Number(rack.member) || 0), 0);
      const base = Math.floor(total / Math.max(1, racks.length));
      const remainder = total % Math.max(1, racks.length);
      racks.forEach((rack, index) => { rack.member = base + (index < remainder ? 1 : 0); });
    }
    return state;
  }

  function capBomListSupportRacks(state) {
    // Uploaded BOMList may carry many more TAN/HPS/OOB switches than the engine
    // default. Keep the RD 2 Eth + 2 OOB cabinets per HAC and let those cabinets
    // absorb the actual device quantities, preserving the hot-aisle row length.
    for (const type of ['eth', 'oob']) {
      const hacIds = [...new Set(state.racks.filter((rack) => rack.type === 'gpu').map((rack) => rack.groupId))];
      const keep = new Set();
      for (const groupId of hacIds) {
        const own = state.racks
          .filter((rack) => rack.groupId === groupId && rack.type === type && !rack.corePod)
          .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        own.slice(0, 2).forEach((rack) => keep.add(rack.id));
      }
      state.racks = state.racks.filter((rack) => rack.type !== type || keep.has(rack.id));
      const racks = state.racks.filter((rack) => rack.type === type);
      if (!racks.length) continue;
      const total = racks.reduce((sum, rack) => sum + (Number(rack.member) || 0), 0);
      const base = Math.floor(total / racks.length);
      const remainder = total % racks.length;
      racks.forEach((rack, index) => { rack.member = base + (index < remainder ? 1 : 0); });
    }
    return state;
  }

  function ensureQrAggregationRacks(state) {
    if (state.racks.some((rack) => rack.aggregationKind === 'network')) return state;
    const reference = state.racks.find((rack) => rack.type === 'core');
    if (!reference) return state;
    const number = (id) => Number((String(id || '').match(/(\d+)$/) || [0, 0])[1]);
    let nextNumeric = Math.max(0, ...state.racks.map((rack) => number(rack.id))) + 1;
    for (let i = 1; i <= 4; i += 1) {
      const n = nextNumeric++;
      const added = Object.assign({}, reference, {
        id: `agg-${n}`, label: `网络汇聚柜 ${String(i).padStart(2, '0')}`,
        type: 'core', aggregationKind: 'network', groupId: reference.groupId,
        qty: 1, member: 1, components: [], power: 0, ru: reference.ru || 18,
        source: 'Q/R 预留机柜转为网络汇聚柜：承载移出的南北向 Spine / OOB 汇聚设备，不新增设备'
      });
      delete added.rackCode; delete added.suLabel; delete added.suSpan; delete added.equipmentSummary; delete added.pduCapacityKw; delete added.mirrorPayloadBalanced;
      state.racks.push(added);
    }
    // Mirror the Border Leaf pair across Q/R: split core-182's four Border
    // Leaf switches (2×SN5610 leased + 2×SN4700 Internet) into two identical
    // cabinets, one on each side. Device count is unchanged.
    const borderCores = state.racks.filter((rack) => rack.type === 'core' && rack.aggregationKind !== 'network');
    if (borderCores.length === 1) {
      const n = nextNumeric++;
      const mirrored = Object.assign({}, borderCores[0], {
        id: `core-${n}`, label: 'Border Leaf 柜 02', type: 'core', groupId: borderCores[0].groupId,
        member: 1, components: [], power: 0,
        source: 'Border Leaf 对称冗余柜：原4台 Border Leaf 分两柜（每侧1×SN5610专线 + 1×SN4700互联网），设备总数不变'
      });
      delete mirrored.rackCode; delete mirrored.suLabel; delete mirrored.suSpan; delete mirrored.equipmentSummary; delete mirrored.pduCapacityKw; delete mirrored.mirrorPayloadBalanced;
      state.racks.push(mirrored);
    }
    return state;
  }

  function defaultState(result, settings = {}) {
    if (result && result.input && result.input.platform === 'b300' && global.B300Planning && !result.arch.__gb300Adapter) {
      return global.B300Planning.defaultState(result, settings);
    }
    const initial = Object.assign({
      schemaVersion: 1,
      roomName: 'Hall A / GB300 规划',
      roomId: 'DH-A',
      widthMm: 18000,
      depthMm: 14000,
      widthMmPerRack: 600,
      depthMmPerRack: 1200,
      aisleMm: 1500,
      rowMarginMm: 1600,
      sitePowerMw: 25,
      coolingMw: 25,
      ruin: 48,
      maxRacksPerRow: 16,
      rows: null,
      evidenceOk: true
    }, settings);
    const state = {
      schema: SCHEMA,
      room: initial,
      resultRevision: result.revision,
      input: clone(result.input),
      backbone: {
        tier: result.arch.computeTier, convergedTier: result.arch.convergedTier,
        plane: result.arch.plane, networkType: result.networkType || result.input.networkType || 'roce',
        racks: result.arch.racks, gpus: result.arch.gpus,
        hacCount: result.arch.hacs, suCount: result.arch.su,
        leaf: result.compute.leaves, spines: result.compute.spines,
        cores: result.compute.superspines || 0,
        hpsLeaf: result.converged.hpsLeaf, controlLeaf: result.converged.cpLeaf
      },
      settings: initial,
      inventory: sourceInventory(result),
      racks: allocate(componentSource(result), initial)
    };
    // Keep the physical HAC design symmetric: every HAC gets two Eth and two
    // OOB network cabinets (one per row). This adds cabinet positions only;
    // switch quantities are unchanged and are redistributed in compose().
    ensureHacNetworkSupport(state);
    if (result.bomOverrides) capBomListSupportRacks(state);
    ensureQrAggregationRacks(state);
    const plans = layoutRows(state);
    // A declared Data Hall row ledger constrains generation; it never invents rows.
    const ledger = Array.isArray(initial.rows) ? initial.rows.filter((row) => row && row.id !== undefined) : [];
    plans.forEach((plan, idx) => {
      const entry = ledger[idx] || null;
      const rowId = entry ? String(entry.id) : idx + 1;
      plan.racks.forEach((rack, i) => {
        rack.roomId = initial.roomId;
        rack.zone = plan.role;
        rack.rowId = rowId;
        rack.position = i + 1;
      });
    });
    state.rowLedger = ledger.length
      ? ledger.map((row) => ({ id: String(row.id), maxRacks: Number(row.maxRacks) || 1 }))
      : [];
    state.rowOverflow = ledger.length ? Math.max(0, plans.length - ledger.length) : 0;
    const declaredDepth = Number(initial.depthMm) || 0;
    const requiredDepth = roomDepthFor(plans, initial);
    const effectiveDepth = Math.max(declaredDepth, requiredDepth);
    state.declaredDepthMm = declaredDepth;
    state.expandedDepthMm = effectiveDepth > declaredDepth ? effectiveDepth : null;
    state.room = Object.assign({}, initial, { depthMm: effectiveDepth });
    state.rows = sortedRows(state);
    state.status = validate(state);
    const composed = global.HotAisleLayout ? global.HotAisleLayout.compose(state, result) : state;
    if (global.HotAisleLayout) composed.status = validate(composed);
    return composed;
  }

  function groupCount(state, type) { return state.racks.filter((rack) => rack.type === type).length; }

  function geometry(state) {
    const places = [];
    const aisle = aisleRows(state);
    if (aisle) {
      aisle.forEach((entry, index) => {
        const row = entry.row;
        const slots = row.slots || [];
        const rowWidth = slots.length * state.settings.widthMmPerRack;
        const x = Math.max(state.settings.rowMarginMm, (state.settings.widthMm - rowWidth) / 2);
        const y = state.settings.rowMarginMm + Math.floor(index / 2) * (state.settings.depthMmPerRack * 2 + state.settings.aisleMm) + (index % 2) * state.settings.depthMmPerRack;
        slots.forEach((slot, slotIndex) => {
          if (!slot || slot.placeholder || !slot.rack) return;
          places.push({ rack: slot.rack, x: x + slotIndex * state.settings.widthMmPerRack, y, width: state.settings.widthMmPerRack, depth: state.settings.depthMmPerRack, rowId: entry.rowId, index, slotIndex, groupId: entry.group.id, zOrder: places.length });
        });
        row.y = y;
        row.rowWidth = rowWidth;
        row.x = x;
        row.index = index;
      });
      return places;
    }
    sortedRows(state).forEach((row, index) => {
      const racks = row.racks.filter((rack) => rack.type !== 'cdu');
      if (!racks.length) return;
      const rowWidth = racks.length * state.settings.widthMmPerRack;
      const x = Math.max(state.settings.rowMarginMm, (state.settings.widthMm - rowWidth) / 2);
      const y = state.settings.rowMarginMm + Math.floor(index / 2) * (state.settings.depthMmPerRack * 2 + state.settings.aisleMm) + (index % 2) * state.settings.depthMmPerRack;
      racks.forEach((rack, position) => {
        places.push({ rack, x: x + position * state.settings.widthMmPerRack, y, width: state.settings.widthMmPerRack, depth: state.settings.depthMmPerRack, rowId: row.rowId, index, zOrder: places.length });
      });
      row.y = y;
      row.rowWidth = rowWidth;
      row.x = x;
      row.index = index;
    });
    return places;
  }

  function finitePower(rack) {
    const value = Number(rack.power);
    return Number.isFinite(value) ? value : 0;
  }

  function panelStats(state) {
    const aisle = aisleRows(state);
    const rows = aisle || sortedRows(state).map((row) => ({ racks: row.racks.filter((rack) => rack.type !== 'cdu') })).filter((row) => row.racks.length);
    const power = state.racks.reduce((sum, r) => sum + (r.type === 'cdu' ? 0 : Math.max(0, finitePower(r))), 0) / 1000;
    const occupied = state.racks.filter((r) => r.type !== 'spare').reduce((n, r) => n + (Number.isFinite(Number(r.ru)) ? Math.max(0, Number(r.ru)) : 0), 0);
    return {
      rackCount: state.racks.length,
      rackSlots: rows.reduce((n, row) => n + row.racks.length, 0),
      powerMw: round(power, 3),
      sitePowerMw: state.settings.sitePowerMw,
      powerUse: round(power / state.settings.sitePowerMw * 100, 1),
      gpuCount: state.racks.filter((r) => r.type === 'gpu').length,
      gpuExpected: state.backbone.gpus,
      usedRUs: occupied,
      freeRUs: state.racks.length * state.settings.ruin - occupied,
      rows: rows.length,
      maxColumns: Math.max(1, ...rows.map((row) => row.racks.length)),
      roomUtilization: round(state.racks.length * state.settings.widthMmPerRack * state.settings.depthMmPerRack / (state.settings.widthMm * state.settings.depthMm) * 100, 1),
      operationParams: `${state.backbone.networkType.toUpperCase()} / ${state.backbone.plane}`
    };
  }

  function validateFreePlacement(state) {
    const errors = [], warnings = [];
    const groups = Array.isArray(state.aislePlan?.groups) ? state.aislePlan.groups : [];
    const placed = [];
    const seen = new Set();
    const occupiedRows = [];
    groups.forEach((group) => {
      (group.rows || []).forEach((row) => {
        let rackCount = 0;
        (row.slots || []).forEach((slot) => {
          const rack = slot && slot.rack;
          if (!rack) return;
          if (seen.has(rack.id)) errors.push({ key: 'placement-rack-duplicate', text: `机柜 ${rack.id} 在落位图中重复出现。` });
          seen.add(rack.id);
          placed.push(rack.id);
          rackCount += 1;
        });
        occupiedRows.push({ group, row, rackCount, slotCount: (row.slots || []).length });
      });
    });
    const expectedIds = (state.racks || []).filter((rack) => rack.type !== 'cdu').map((rack) => rack.id);
    const expectedSet = new Set(expectedIds);
    const missing = expectedIds.filter((id) => !seen.has(id));
    const extra = placed.filter((id) => !expectedSet.has(id));
    if (missing.length || extra.length || placed.length !== expectedIds.length) {
      errors.push({
        key: 'placement-rack-set',
        text: `落位设备清单与总 BOM 机柜清单不一致：缺少 ${missing.slice(0, 5).join('、') || '无'}；多出/未知 ${extra.slice(0, 5).join('、') || '无'}（应为 ${expectedIds.length} / 实际 ${placed.length}）。`
      });
    }
    const stats = panelStats(state);
    const settings = state.settings || {};
    const realHall = !!settings.dataHall;
    if (!realHall) {
      warnings.push({ key: 'manual-free-placement', text: '当前为上传的自由摆放布局：已核对总 BOM 与落位设备清单一致；当前无真实 Data Hall，不受机房条件阻断。' });
    }
    let widthLimit = Number(settings.widthMm);
    let depthLimit = Number(settings.depthMm);
    if (realHall) {
    const hall = settings.dataHall;
    if (global.DataHall && typeof global.DataHall.normalize === 'function') {
      try {
        const checked = global.DataHall.normalize(hall);
        (checked.errors || []).forEach((message) => errors.push({ key: 'hall-contract', text: `真实 Data Hall 校验未通过：${message}` }));
      } catch (error) {
        errors.push({ key: 'hall-contract', text: `真实 Data Hall 校验未通过：${error.message || error}` });
      }
    }
    widthLimit = Number(hall?.space?.widthMm ?? settings.widthMm);
    depthLimit = Number(hall?.space?.depthMm ?? settings.depthMm);
    if (!(widthLimit > 0) || !(depthLimit > 0) || !(Number(settings.ruin) > 0)) {
      errors.push({ key: 'settings', text: '真实 Data Hall 的房间宽度、深度和机柜 U 位必须为正数。' });
    }
    if (settings.evidenceOk === false) {
      errors.push({ key: 'evidence', text: '真实 Data Hall 缺少勘测人/勘测日期/确认人或仍为模板来源，不能作为正式机房保存。' });
    }
    const ledgerSource = Array.isArray(hall?.rows) && hall.rows.length
      ? hall.rows
      : (Array.isArray(state.rowLedger) && state.rowLedger.length ? state.rowLedger : (Array.isArray(settings.rows) ? settings.rows : []));
    const ledger = new Map();
    ledgerSource.forEach((entry) => {
      if (!entry || entry.id === undefined || entry.id === null || String(entry.id) === '') return;
      ledger.set(String(entry.id), Math.max(1, Number(entry.maxRacks) || Number(settings.maxRacksPerRow) || 1));
    });
    if (!ledger.size) errors.push({ key: 'row-undeclared', text: '真实 Data Hall 未声明 Row 行台账，不能执行自由摆放。' });
    const usedLedger = new Set();
    const occupiedSlots = new Set();
    occupiedRows.forEach(({ group, row, rackCount, slotCount }) => {
      const rowId = String(row.ledgerRowId !== undefined && row.ledgerRowId !== null ? row.ledgerRowId : '');
      if (rackCount === 0 && !ledger.has(rowId)) {
        return;
      }
      if (!ledger.has(rowId)) {
        errors.push({ key: 'row-undeclared', text: `Row ${rowId || '（未声明）'} 未在真实 Data Hall 行台账中声明，不能落位。` });
      } else {
        if (usedLedger.has(rowId)) errors.push({ key: 'row-duplicate', text: `Row ${rowId} 在自由摆放中被多个列重复引用。` });
        usedLedger.add(rowId);
        const limit = ledger.get(rowId);
        if (rackCount > limit) {
          errors.push({ key: 'row-capacity', text: `Row ${rowId}: 占用 ${rackCount} 柜，超过该行上限 ${limit} 柜。` });
        }
      }
      const roomId = String(group.siteHallCode || row.roomId || settings.roomId || '');
      (row.slots || []).forEach((slot, slotIndex) => {
        const rack = slot && slot.rack;
        if (!rack) return;
        if (rack.rowId !== undefined && rack.rowId !== null && String(rack.rowId) !== rowId) {
          errors.push({ key: 'row-rack-mismatch', text: `机柜 ${rack.id} 的 rowId=${rack.rowId} 与所在行 ${rowId} 不一致。` });
        }
        const position = Number.isFinite(Number(rack.position)) ? Number(rack.position) : slotIndex + 1;
        const slotKey = `${roomId}|${rowId}|${position}`;
        if (occupiedSlots.has(slotKey)) errors.push({ key: 'slot-collision', text: `机柜位置重复：${slotKey}` });
        occupiedSlots.add(slotKey);
      });
    });
    if (Number(state.rowOverflow) > 0) {
      errors.push({ key: 'row-ledger-short', text: `Row 台账只有 ${ledger.size} 行，仍有 ${state.rowOverflow} 行未声明。` });
    }
    }
    const globalIds = new Set();
    (state.racks || []).forEach((rack) => {
      if (globalIds.has(rack.id)) errors.push({ key: 'rack-unique', text: `重复机柜编号 ${rack.id}（必须全布局唯一）` });
      globalIds.add(rack.id);
      const power = Number(rack.power);
      if (!Number.isFinite(power)) errors.push({ key: 'rack-power-invalid', text: `${rack.id} 功率不是有限数字。` });
      else if (power < 0) errors.push({ key: 'rack-power-negative', text: `${rack.id} 功率为负数 ${power} kW。` });
      const ru = Number(rack.ru);
      if (!Number.isFinite(ru) || ru < 0) errors.push({ key: 'rack-ru-invalid', text: `${rack.id} 的 U 位必须是 0 或正数。` });
      else if (ru > settings.ruin) errors.push({ key: 'ru-over', text: `${rack.id} 需求 ${ru}U > 机柜 ${settings.ruin}U` });
      const member = Number(rack.member) || 0;
      if (!(member > 0)) errors.push({ key: 'rack-usage', text: `${rack.id} 未分配有效设备或资源数量` });
      if (rack.pduCapacityKw !== undefined && Number.isFinite(Number(rack.pduCapacityKw)) && Number.isFinite(power) && power > Number(rack.pduCapacityKw)) {
        warnings.push({ key: 'pdu-over', text: `${rack.id} 设备需求 ${power} kW 超过 PDU 容量 ${rack.pduCapacityKw} kW。` });
      }
      const density = Number(rack.density) || 8;
      if (rack.type === 'spx' && member > density) warnings.push({ key: 'rack-density', text: `${rack.id} 的 Spectrum-X 设备 ${member} 台，超过本项目密度 ${density} 台/柜。` });
      if (rack.type === 'spx' && member > 16) errors.push({ key: 'rack-density-hard', text: `${rack.id} 的 Spectrum-X 设备超过 16 台柜；按 2U / switch 超过 32U 空间。` });
      const switchCap = state.bomSyncedFromLayout ? null : (rack.type === 'spx' ? density : (['eth', 'oob', 'core'].includes(rack.type) ? 8 : null));
      if (switchCap && member > switchCap) errors.push({ key: 'rack-switch-density', text: `${rack.id} 网络设备 ${member} 台，超过逐柜容量上限 ${switchCap} 台。` });
      if (rack.type === 'spx' && Number.isFinite(power) && power > (member <= 8 ? 22 : 44)) warnings.push({ key: 'rack-power-check', text: `${rack.id} 的功率 ${power} kW 超出 ${member <= 8 ? 22 : 44} kW RA 上限。` });
      if (rack.type === 'gpu') {
        const gpusPerRack = state.backbone && Number(state.backbone.racks) > 0 ? Number(state.backbone.gpus) / Number(state.backbone.racks) : 72;
        const gpuPart = (rack.components || []).find((part) => String(part && part.label || '').startsWith('GPU'));
        const gpuQty = Number(gpuPart?.qty);
        if (!Number.isFinite(gpusPerRack) || !gpuPart || gpuQty !== gpusPerRack || member !== gpusPerRack) {
          errors.push({ key: 'gpu-rack-count', text: `${rack.id} GPU 单柜数量异常：GPU 组件 ${Number.isFinite(gpuQty) ? gpuQty : '缺失'} / member ${member}，应为 ${Number.isFinite(gpusPerRack) ? gpusPerRack : 72} GPU/柜。` });
        }
      } else if (rack.type !== 'cdu' && rack.type !== 'spare') {
        const units = (rack.components || []).filter((part) => String(part?.unit || '台') === '台').reduce((total, part) => total + (Number(part.qty) || 0), 0);
        if (units > 0 && member !== units) {
          errors.push({ key: 'rack-member-mismatch', text: `${rack.id} 成员数量 ${member} 与设备清单合计 ${units} 不一致。` });
        }
      }
      if (global.HotAisleLayout && typeof global.HotAisleLayout.ratedPowerFor === 'function'
        && !['cdu', 'spare', 'custom'].includes(rack.type)
        && !(state.detailOverrides && state.detailOverrides[rack.id] && state.detailOverrides[rack.id].power !== undefined)) {
        const expectedPower = global.HotAisleLayout.ratedPowerFor(rack);
        if (Number.isFinite(expectedPower) && Number.isFinite(power) && Math.abs(power - expectedPower) > 0.01) {
          errors.push({ key: 'rack-power-mismatch', text: `${rack.id} 功率 ${power} kW 与设备清单计算值 ${expectedPower} kW 不一致。` });
        }
      }
    });
    if (state.backbone && Number.isFinite(Number(state.backbone.racks))) {
      const gpuCount = (state.racks || []).filter((rack) => rack.type === 'gpu').length;
      if (gpuCount !== Number(state.backbone.racks)) {
        errors.push({ key: 'gpu-total', text: `GB300 柜数不匹配：布局 ${gpuCount} / 架构 ${state.backbone.racks}` });
      }
    }
    if (state.backbone && Number.isFinite(Number(state.backbone.gpus))) {
      const gpuCount = (state.racks || []).filter((rack) => rack.type === 'gpu').length;
      if (gpuCount * 72 !== Number(state.backbone.gpus)) {
        errors.push({ key: 'gpu-count', text: `GPU 总量 ${gpuCount * 72} ≠ ${state.backbone.gpus}` });
      }
    }
    if (state.inventory && !state.bomSyncedFromLayout) {
      const allComponents = (state.racks || []).flatMap((rack) => rack.components || []);
      const hasComponents = allComponents.length > 0;
      const componentQty = (pattern) => allComponents.filter((part) => pattern.test(String(part.label || ''))).reduce((total, part) => total + (Number(part.qty) || 0), 0);
      const actual = {
        gpu: (state.racks || []).filter((rack) => rack.type === 'gpu').length,
        computeSwitch: (state.racks || []).filter((rack) => rack.type === 'spx').reduce((total, rack) => total + Number(rack.member || 0), 0),
        coreSwitch: hasComponents ? componentQty(/^(?:Border Leaf.*|SuperSpine.*|Shared CI \/ HPS Common Core)$/) : (state.racks || []).filter((rack) => rack.type === 'core').reduce((total, rack) => total + Number(rack.member || 0), 0),
        convergedSwitch: hasComponents ? componentQty(/^(融合 CI (Leaf|Spine)|HPS (Leaf|Spine)|Control (Leaf|Spine)) \(SN5610\)/) : (state.racks || []).filter((rack) => rack.type === 'eth').reduce((total, rack) => total + Number(rack.member || 0), 0),
        oobExternal: hasComponents ? componentQty(/^OOB (?:Leaf|Spine|Core|Border|for OOB)/) : (state.racks || []).filter((rack) => rack.type === 'oob').reduce((total, rack) => total + Number(rack.member || 0), 0),
        hps: hasComponents ? componentQty(/^HPS 服务器/) : (state.racks || []).filter((rack) => rack.type === 'hps').reduce((total, rack) => total + Number(rack.member || 0), 0),
        app: hasComponents ? componentQty(/^普通服务器/) : (state.racks || []).filter((rack) => rack.type === 'app').reduce((total, rack) => total + Number(rack.member || 0), 0),
        cdu: (state.racks || []).filter((rack) => rack.type === 'cdu').length
      };
      const label = { gpu: 'GB300 柜', computeSwitch: '计算网交换机', coreSwitch: 'Core/共享核心/Border', convergedSwitch: '融合网交换机', oobExternal: '外部 OOB 交换机', hps: 'HPS 服务器', app: '普通服务器', cdu: 'CDU' };
      Object.keys(actual).forEach((role) => {
        const expected = Number(state.inventory[role] || 0);
        if (actual[role] !== expected) errors.push({ key: 'inventory-mismatch', text: `${label[role]}与源 BOM 不一致：布局 ${actual[role]} / 源 ${expected}` });
      });
    }
    const hacCount = Number(state.backbone?.hacCount) || 0;
    state.supportPerHac = {};
    if (!state.bomSyncedFromLayout) {
    const supportExpected = {};
    ['eth', 'oob', 'spx', 'cdu'].forEach((type) => {
      const total = (state.racks || []).filter((rack) => rack.type === type && /^HAC-\d+$/.test(String(rack.groupId || ''))).length;
      const perHac = hacCount > 0 ? total / hacCount : NaN;
      supportExpected[type] = Number.isInteger(perHac) && perHac > 0 ? perHac : null;
    });
    for (let h = 1; h <= hacCount; h++) {
      const key = `HAC-${String(h).padStart(2, '0')}`;
      const own = (state.racks || []).filter((rack) => rack.groupId === key);
      const counts = { gpu: 0, spx: 0, eth: 0, oob: 0, cdu: 0 };
      own.forEach((rack) => { if (counts[rack.type] !== undefined) counts[rack.type] += 1; });
      const gpuRows = new Set(own.filter((rack) => rack.type === 'gpu').map((rack) => String(rack.rowId)));
      const local = own.filter((rack) => ['spx', 'eth', 'oob', 'cdu'].includes(rack.type) && gpuRows.has(String(rack.rowId)));
      counts.localSupport = local.length;
      state.supportPerHac[key] = counts;
      const missing = [];
      if (!counts.gpu) missing.push('GPU');
      if (counts.eth < 2) missing.push('Eth×2');
      if (counts.oob < 2) missing.push('OOB×2');
      if (!counts.spx) missing.push('SpX');
      ['eth', 'oob', 'spx', 'cdu'].forEach((type) => {
        const expectedCount = supportExpected[type];
        if (expectedCount !== null && counts[type] !== expectedCount) {
          missing.push(`${type.toUpperCase()} ${counts[type]}/${expectedCount}`);
        }
      });
      if (local.length !== own.filter((rack) => ['spx', 'eth', 'oob', 'cdu'].includes(rack.type)).length) missing.push('同排支撑');
      gpuRows.forEach((rowId) => {
        const rowTypes = new Set(own.filter((rack) => String(rack.rowId) === rowId).map((rack) => rack.type));
        if (!rowTypes.has('eth')) missing.push(`${rowId}排缺 Eth`);
        if (!rowTypes.has('oob')) missing.push(`${rowId}排缺 OOB`);
        if (!rowTypes.has('spx')) missing.push(`${rowId}排缺 SpX`);
      });
      if (missing.length) {
        errors.push({ key: 'support-not-per-hac', text: `${key} 缺少本 HAC 的同排/完整支撑：${missing.join(' / ')}；RA 要求网络支撑柜与 GPU 柜同 HAC 同排（ib-rd:1625–1630）。` });
      }
      const cdus = own.filter((rack) => rack.type === 'cdu').length;
      if (cdus !== 4) errors.push({ key: 'cdu-ha', text: `${key} 应有 4×1.3MW CDU（1+1），当前 ${cdus} 台。` });
      const hacGpuKw = own.filter((rack) => rack.type === 'gpu').reduce((total, rack) => total + Math.max(0, finitePower(rack)), 0);
      if (hacGpuKw / 1000 > 2 * 1.3) {
        errors.push({ key: 'cdu-capacity', text: `${key} GPU 液冷负荷 ${round(hacGpuKw / 1000, 3)}MW 超过 CDU 1+1 可用容量 2.6MW。` });
      }
    }
    }
    const site = Number(settings.sitePowerMw);
    if (!Number.isFinite(site) || site <= 0) errors.push({ key: 'settings', text: '站点可用功率必须是正数。' });
    else if (stats.powerMw > site) errors.push({ key: 'site-power', text: `站点规划 ${stats.powerMw}MW > 可用 ${site}MW。` });
    else if (stats.powerUse > 85) warnings.push({ key: 'site-headroom', text: `规划用电达到 ${stats.powerUse}% 站点容量，运营余量偏紧。` });
    const cooling = Number(settings.coolingMw);
    const liquidLoadMw = (state.racks || []).filter((rack) => rack.type === 'gpu').reduce((sum, rack) => sum + Math.max(0, finitePower(rack)), 0) / 1000;
    if (!Number.isFinite(cooling) || cooling <= 0) errors.push({ key: 'cooling-missing', text: '缺少有效的液冷能力输入，冷却负荷未核算，不能判定可实施。' });
    else if (liquidLoadMw > cooling) errors.push({ key: 'cooling-short', text: `GPU 液冷负荷约 ${round(liquidLoadMw, 3)}MW 超过冷却能力 ${cooling}MW（尚未含降额/1+1 失效，需工程复核）。` });
    if (realHall) {
      const places = geometry(state);
      let depthOverflow = false;
      places.forEach((place) => {
        const widthBad = place.x < 0 || place.x + place.width > widthLimit;
        const depthBad = place.y < 0 || place.y + place.depth > depthLimit;
        if (widthBad) errors.push({ key: 'room-bounds', text: `${place.rack.id} 超出真实 Data Hall 房间宽度范围。` });
        if (depthBad && !depthOverflow) {
          depthOverflow = true;
          errors.push({ key: 'room-depth-short', text: `真实 Data Hall 声明深度 ${depthLimit} mm，自由摆放需要至少 ${Math.max(...places.map((item) => item.y + item.depth))} mm；请扩厅或调整行列。` });
        }
      });
    }
    state.errors = errors;
    state.warnings = warnings;
    state.valid = errors.length === 0;
    return { valid: state.valid, errors, warnings, stats };
  }

  function validate(state) {
    if (state && state.backbone && state.backbone.layoutKind === 'b300' && global.B300Planning) {
      return global.B300Planning.validate(state);
    }
    if (state && state.freePlacement && state.freePlacement.active) return validateFreePlacement(state);
    const errors = [], warnings = [];
    const aisle = aisleRows(state);
    const rows = aisle
      ? aisle.filter((entry) => entry.racks.length).map((entry) => ({ roomId: entry.roomId, rowId: entry.rowId, racks: entry.racks }))
      : sortedRows(state).map((row) => ({ roomId: row.roomId, rowId: row.rowId, racks: row.racks.filter((rack) => rack.type !== 'cdu') })).filter((row) => row.racks.length);
    const ledger = new Map((state.rowLedger || []).map((row) => [String(row.id), Number(row.maxRacks) || 1]));
    const hasLedger = ledger.size > 0;
    const gpuCount = state.racks.filter((r) => r.type === 'gpu').length;
    if (gpuCount !== state.backbone.racks) errors.push({ key: 'gpu-total', text: `GB300 柜数不匹配：布局 ${gpuCount} / 架构 ${state.backbone.racks}` });
    const globalIds = new Set();
    const occupiedSlots = new Set();
    state.racks.forEach((rack) => {
      if (globalIds.has(rack.id)) errors.push({ key: 'rack-unique', text: `重复机柜编号 ${rack.id}（必须全布局唯一）` });
      globalIds.add(rack.id);
      const power = Number(rack.power);
      if (!Number.isFinite(power)) errors.push({ key: 'rack-power-invalid', text: `${rack.id} 功率不是有限数字。` });
      else if (power < 0) errors.push({ key: 'rack-power-negative', text: `${rack.id} 功率为负数 ${power} kW。` });
      const ru = Number(rack.ru);
      if (!Number.isFinite(ru) || ru < 0) errors.push({ key: 'rack-ru-invalid', text: `${rack.id} 的 U 位必须是 0 或正数。` });
      else if (ru > state.settings.ruin) errors.push({ key: 'ru-over', text: `${rack.id} 需求 ${ru}U > 机柜 ${state.settings.ruin}U` });
      const density = Number(rack.density) || 8;
      if (rack.type === 'spx' && rack.member > density) warnings.push({ key: 'rack-density', text: `${rack.id} 的 Spectrum-X 设备 ${rack.member} 台，超过本项目密度 ${density} 台/柜。` });
      if (rack.type === 'spx' && rack.member > 16) errors.push({ key: 'rack-density-hard', text: `${rack.id} 的 Spectrum-X 设备超过 16 台柜；按 2U / switch 超过 32U 空间。` });
      const switchCap = state.bomSyncedFromLayout ? null : (rack.type === 'spx' ? density : (['eth', 'oob', 'core'].includes(rack.type) ? 8 : null));
      if (switchCap && rack.member > switchCap) errors.push({ key: 'rack-switch-density', text: `${rack.id} 网络设备 ${rack.member} 台，超过逐柜容量上限 ${switchCap} 台。` });
      if (rack.type === 'spx' && Number.isFinite(power) && power > (rack.member <= 8 ? 22 : 44)) warnings.push({ key: 'rack-power-check', text: `${rack.id} 的功率 ${power} kW 超出 ${rack.member <= 8 ? 22 : 44} kW RA 上限。` });
      if (!(Number(rack.member) > 0)) errors.push({ key: 'rack-usage', text: `${rack.id} 未分配有效设备或资源数量` });
      if (rack.pduCapacityKw !== undefined && Number.isFinite(Number(rack.pduCapacityKw)) && Number.isFinite(power) && power > Number(rack.pduCapacityKw)) {
        warnings.push({ key: 'pdu-over', text: `${rack.id} 设备需求 ${power} kW 超过 PDU 容量 ${rack.pduCapacityKw} kW。` });
      }
    });
    rows.forEach((row) => {
      const rowId = String(row.rowId);
      const declared = ledger.get(rowId);
      if (hasLedger && declared === undefined) errors.push({ key: 'row-undeclared', text: `${row.roomId || '布局'} / Row ${rowId} 未在行台账中声明，不能落位。` });
      const rowLimit = declared !== undefined ? declared : maxRowOf(state.settings);
      if (row.racks.length > rowLimit) errors.push({ key: 'row-capacity', text: `${row.roomId || '布局'} / Row ${rowId}: ${row.racks.length} 柜，超过该行上限 ${rowLimit} 柜。` });
      row.racks.forEach((rack) => {
        const slot = `${row.roomId}|${rowId}|${rack.position}`;
        if (occupiedSlots.has(slot)) errors.push({ key: 'slot-collision', text: `机柜位置重复：${slot}` });
        occupiedSlots.add(slot);
      });
    });
    if (state.rowOverflow > 0) errors.push({ key: 'row-ledger-short', text: `Row 台账只有 ${(state.rowLedger || []).length} 行，生成需要 ${(state.rowLedger || []).length + state.rowOverflow} 行；请补 Row 或降低柜位密度。` });
    // Device inventory must close against the frozen source BOM.
    if (state.inventory && !state.bomSyncedFromLayout) {
      const allComponents = state.racks.flatMap((r) => r.components || []);
      const hasComponents = allComponents.length > 0;
      const componentQty = (pattern) => allComponents.filter((part) => pattern.test(String(part.label || ''))).reduce((n, part) => n + (Number(part.qty) || 0), 0);
      const actual = {
        gpu: state.racks.filter((r) => r.type === 'gpu').length,
        computeSwitch: state.racks.filter((r) => r.type === 'spx').reduce((n, r) => n + Number(r.member || 0), 0),
        coreSwitch: hasComponents ? componentQty(/^(?:Border Leaf.*|SuperSpine.*|Shared CI \/ HPS Common Core)$/) : state.racks.filter((r) => r.type === 'core').reduce((n, r) => n + Number(r.member || 0), 0),
        // Converged Leaf/Spine can sit in Eth, HPS server or ordinary-server racks.
        convergedSwitch: hasComponents ? componentQty(/^(融合 CI (Leaf|Spine)|HPS (Leaf|Spine)|Control (Leaf|Spine)) \(SN5610\)/) : state.racks.filter((r) => r.type === 'eth').reduce((n, r) => n + Number(r.member || 0), 0),
        oobExternal: hasComponents ? componentQty(/^OOB (?:Leaf|Spine|Core|Border|for OOB)/) : state.racks.filter((r) => r.type === 'oob').reduce((n, r) => n + Number(r.member || 0), 0),
        hps: hasComponents ? componentQty(/^HPS 服务器/) : state.racks.filter((r) => r.type === 'hps').reduce((n, r) => n + Number(r.member || 0), 0),
        app: hasComponents ? componentQty(/^普通服务器/) : state.racks.filter((r) => r.type === 'app').reduce((n, r) => n + Number(r.member || 0), 0),
        cdu: state.racks.filter((r) => r.type === 'cdu').length
      };
      const label = { gpu: 'GB300 柜', computeSwitch: '计算网交换机', coreSwitch: 'Core/共享核心/Border', convergedSwitch: '融合网交换机', oobExternal: '外部 OOB 交换机', hps: 'HPS 服务器', app: '普通服务器', cdu: 'CDU' };
      Object.keys(actual).forEach((role) => {
        const expected = Number(state.inventory[role] || 0);
        if (actual[role] !== expected) errors.push({ key: 'inventory-mismatch', text: `${label[role]}与源 BOM 不一致：布局 ${actual[role]} / 源 ${expected}` });
      });
    }
    if (state.aislePlan && Array.isArray(state.aislePlan.groups)) {
      const placed = state.aislePlan.groups.flatMap((group) => group.rows || [])
        .flatMap((row) => (row.slots || []).filter((slot) => !slot.placeholder && slot.rack).map((slot) => slot.rack.id));
      const expectedIds = state.racks.filter((rack) => rack.type !== 'cdu').map((rack) => rack.id);
      const placedSet = new Set(placed);
      const expectedSet = new Set(expectedIds);
      const missingIds = expectedIds.filter((id) => !placedSet.has(id));
      const unknownIds = placed.filter((id) => !expectedSet.has(id));
      if (missingIds.length || unknownIds.length || placed.length !== expectedIds.length || placedSet.size !== placed.length) {
        errors.push({ key: 'aisle-plan-racks', text: `热通道布局未完整展示机柜：缺失 ${missingIds.slice(0, 5).join('、') || '无'}；重复/未知 ${unknownIds.slice(0, 5).join('、') || '无'}（应显示 ${expectedIds.length} / 实际 ${placed.length}）。` });
      }
    }
    const stats = panelStats(state);
    if (stats.gpuCount * 72 !== state.backbone.gpus) errors.push({ key: 'gpu-count', text: `GPU 总量 ${stats.gpuCount * 72} ≠ ${state.backbone.gpus}` });
    const site = Number(state.settings.sitePowerMw);
    if (!Number.isFinite(site) || site <= 0) errors.push({ key: 'settings', text: '站点可用功率必须是正数。' });
    else if (stats.powerMw > site) errors.push({ key: 'site-power', text: `站点规划 ${stats.powerMw}MW > 可用 ${site}MW。` });
    else if (stats.powerUse > 85) warnings.push({ key: 'site-headroom', text: `规划用电达到 ${stats.powerUse}% 站点容量，运营余量偏紧。` });
    // Cooling must actually gate the result, not sit unused.
    const cooling = Number(state.settings.coolingMw);
    const liquidLoadMw = state.racks.filter((r) => r.type === 'gpu').reduce((n, r) => n + Math.max(0, finitePower(r)), 0) / 1000;
    if (!Number.isFinite(cooling) || cooling <= 0) errors.push({ key: 'cooling-missing', text: '缺少有效的液冷能力输入，冷却负荷未核算，不能判定可实施。' });
    else if (liquidLoadMw > cooling) errors.push({ key: 'cooling-short', text: `GPU 液冷负荷约 ${round(liquidLoadMw, 3)}MW 超过冷却能力 ${cooling}MW（尚未含降额/1+1 失效，需工程复核）。` });
    else if (!state.settings.coolingVerified) warnings.push({ key: 'cooling-unverified', text: `冷却能力 ${cooling}MW 已做初步比对（GPU 参考负荷 ${round(liquidLoadMw, 3)}MW）；真实液冷比例、CDU 降额与 1+1 失效工况仍未核算。` });
    const realHall = !!state.settings.dataHall;
    const declaredDepth = Number(state.declaredDepthMm !== undefined ? state.declaredDepthMm : state.settings.depthMm) || 0;
    if (state.expandedDepthMm && state.expandedDepthMm > declaredDepth) {
      if (realHall) errors.push({ key: 'room-depth-short', text: `Data Hall 声明深度 ${declaredDepth} mm，本布局需要 ${state.expandedDepthMm} mm；请扩厅或拆行后再保存。` });
      else warnings.push({ key: 'room-depth-expanded', text: `Data Hall 声明深度 ${declaredDepth} mm，本布局需要 ${state.expandedDepthMm} mm；已按扩展后的深度绘制，请确认是否扩厅/拆行。` });
    }
    if (state.settings.evidenceOk === false && !state.recommendation) errors.push({ key: 'evidence', text: 'Data Hall 缺少勘测人/勘测日期/确认人或仍为模板来源，不能作为正式机房保存。' });
    if (!(Number(state.settings.widthMm) > 0) || !(Number(state.settings.depthMm) > 0) || !(Number(state.settings.ruin) > 0)) errors.push({ key: 'settings', text: '机房尺寸和机柜 U 位必须是正数。' });
    const depthLimit = realHall ? declaredDepth : (Number(state.room && state.room.depthMm) || declaredDepth);
    geometry(state).forEach((place) => {
      const widthBad = place.x < 0 || place.x + place.width > state.settings.widthMm || place.y < 0;
      const depthBad = place.y + place.depth > depthLimit && (!realHall || !state.expandedDepthMm);
      if (widthBad || depthBad) errors.push({ key: 'room-bounds', text: `${place.rack.id} 超出房间尺寸范围。状态检查未通过。` });
    });
    state.supportPerHac = {};
    if (!state.bomSyncedFromLayout) {
    // Every HAC's two rows carry 4 CDUs in total, matching RA 1+1.
    for (let h = 1; h <= state.backbone.hacCount; h++) {
      const key = `HAC-${String(h).padStart(2, '0')}`;
      const cdus = state.racks.filter((r) => r.type === 'cdu' && r.groupId === key).length;
      if (cdus !== 4) errors.push({ key: 'cdu-ha', text: `${key} 应有 4×1.3MW CDU（1+1），当前 ${cdus} 台。` });
      // 1+1 means one pair can fail and the remaining pair still carries the HAC.
      // Usable capacity is therefore 2×1.3 MW, not 4×1.3 MW.
      const hacGpuKw = state.racks.filter((r) => r.type === 'gpu' && r.groupId === key).reduce((n, r) => n + Math.max(0, finitePower(r)), 0);
      const usableMw = 2 * 1.3;
      if (hacGpuKw / 1000 > usableMw) {
        errors.push({ key: 'cdu-capacity', text: `${key} GPU 液冷负荷 ${round(hacGpuKw / 1000, 3)}MW 超过 CDU 1+1 可用容量 ${usableMw}MW。` });
      }
    }
    // RA places converged/OOB support racks inside each Compute HAC, not in one
    // global row per equipment type. Report the per-HAC support composition so a
    // layout that only groups CDUs cannot pass as "HAC local support".
    state.supportPerHac = {};
    for (let h = 1; h <= state.backbone.hacCount; h++) {
      const key = `HAC-${String(h).padStart(2, '0')}`;
      const own = state.racks.filter((r) => r.groupId === key);
      const counts = { gpu: 0, spx: 0, eth: 0, oob: 0, cdu: 0 };
      own.forEach((rack) => { if (counts[rack.type] !== undefined) counts[rack.type] += 1; });
      // Local support means the support rack shares a row with this HAC's GPU
      // racks, not merely the same groupId in a global type row.
      const gpuRows = new Set(own.filter((r) => r.type === 'gpu').map((r) => String(r.rowId)));
      const local = own.filter((r) => ['spx', 'eth', 'oob', 'cdu'].includes(r.type) && gpuRows.has(String(r.rowId)));
      counts.localSupport = local.length;
      state.supportPerHac[key] = counts;
      const missing = [];
      if (!counts.eth) missing.push('Eth');
      if (!counts.oob) missing.push('OOB');
      if (!counts.spx) missing.push('SpX');
      if (!counts.cdu) missing.push('CDU');
      if (local.length !== own.filter((r) => ['spx', 'eth', 'oob', 'cdu'].includes(r.type)).length) missing.push('同排支撑');
      if (missing.length) {
        errors.push({ key: 'support-not-per-hac', text: `${key} 缺少本 HAC 的同排 ${missing.join(' / ')} 支撑；RA 要求网络支撑柜与 GPU 柜同 HAC（ib-rd:1625–1630）。` });
      }
    }
    }
    state.errors = errors;
    state.warnings = warnings;
    state.valid = !errors.length;
    return { valid: state.valid, errors, warnings, stats };
  }

  // Explicit user transaction that compacts positions; never implied by validation.
  function compactPositions(state) {
    const next = clone(state);
    sortedRows(next).forEach((row) => { row.racks.forEach((rack, i) => { rack.position = i + 1; }); });
    next.rows = sortedRows(next);
    next.status = validate(next);
    return next;
  }

  function updateLayout(state, change) {
    const next = clone(state);
    const selected = next.racks.find((rack) => rack.id === change.id);
    if (!selected) throw new Error('找不到机柜：' + change.id);
    const allowed = ['rowId', 'position', 'power', 'ru', 'label', 'roomId', 'member'];
    for (const prop of allowed) if (Object.prototype.hasOwnProperty.call(change, prop)) selected[prop] = change[prop];
    next.rows = sortedRows(next);
    next.status = validate(next);
    return next;
  }

  function applyGroupContext(rack, group, rowCode) {
    if (!rack || !group) return;
    rack.groupId = group.id;
    rack.zone = group.label || group.id;
    rack.siteHallCode = group.siteHallCode || '';
    rack.siteBuildingName = group.siteBuildingName || '';
    rack.siteRoomName = group.siteRoomName || '';
    if (group.siteRackUHeight) rack.rackUHeight = rack.type === 'gpu' ? 48 : group.siteRackUHeight;
    if (group.suRange) rack.suSpan = group.suRange;
    if (rack.type === 'oob' && group.tier === 'hac') rack.suLabel = group.suRange || rack.suLabel;
    else if (group.rows && group.tier === 'hac') rack.suLabel = rowCode && group.rows.find((row) => row.code === rowCode)?.suLabel || rack.suLabel;
  }

  function clearSlot(slot) {
    slot.rack = null;
    slot.placeholder = true;
    slot.type = 'reserved';
    slot.label = '预留';
    slot.detail = '对称预留空位（非采购件，不计入 BOM）';
    slot.available = false;
    delete slot.actualCabinet;
  }

  function moveRack(state, id, roomId, rowId, desiredPosition, options = {}) {
    const next = cloneLayout(state);
    const moved = next.racks.find((rack) => rack.id === id);
    if (!moved) throw new Error('找不到机柜 ' + id);
    if (next.backbone?.layoutKind === 'b300') {
      const targetRow = String(rowId ?? moved.rowId);
      const targetRoom = String(roomId || moved.roomId);
      const targetPosition = Math.max(1, Math.trunc(desiredPosition || moved.position));
      const target = next.racks.filter((rack) => rack.id !== id && rack.roomId === targetRoom && String(rack.rowId) === targetRow)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      target.splice(Math.min(targetPosition - 1, target.length), 0, moved);
      target.forEach((rack, index) => { rack.position = index + 1; });
      moved.roomId = targetRoom;
      moved.rowId = targetRow;
      next.rows = sortedRows(next);
      next.status = validate(next);
      return next;
    }
    let rows = aisleRows(next);
    if (!rows || !rows.length) {
      const targetRow = String(rowId ?? moved.rowId);
      const targetRoom = String(roomId || moved.roomId);
      const targetPosition = Math.max(1, Math.trunc(desiredPosition || moved.position));
      const target = next.racks.filter((rack) => rack.id !== id && rack.roomId === targetRoom && String(rack.rowId) === targetRow)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      target.splice(Math.min(targetPosition - 1, target.length), 0, moved);
      target.forEach((rack, index) => { rack.position = index + 1; });
      moved.roomId = targetRoom;
      moved.rowId = targetRow;
      next.rows = sortedRows(next);
      next.status = validate(next);
      return next;
    }
    let source = null;
    rows.forEach((entry) => {
      (entry.row.slots || []).forEach((slot, slotIndex) => {
        if (slot && slot.rack && slot.rack.id === id) source = { entry, slot, slotIndex };
      });
    });
    if (!source) throw new Error('当前落位图中找不到机柜 ' + id);
    let targetEntry = null;
    let targetSlotIndex = null;
    if (options && options.groupId !== undefined && options.rowIndex !== undefined && options.slotIndex !== undefined) {
      const groups = next.aislePlan?.groups || [];
      const group = groups.find((item) => item.id === options.groupId);
      const row = group && group.rows && group.rows[Number(options.rowIndex)];
      if (row) {
        targetEntry = rows.find((entry) => entry.group === group && entry.row === row) || { group, row, rowId: String(row.ledgerRowId || row.code || ''), roomId: String(group.siteHallCode || group.siteRoomName || '') };
        targetSlotIndex = Number(options.slotIndex);
      }
    } else {
      const wantedRow = String(rowId ?? moved.rowId);
      const wantedRoom = String(roomId || moved.roomId || '');
      targetEntry = rows.find((entry) => String(entry.rowId) === wantedRow && (!wantedRoom || String(entry.roomId) === wantedRoom || String(entry.group.siteHallCode || '') === wantedRoom))
        || rows.find((entry) => String(entry.rowId) === wantedRow)
        || null;
      if (targetEntry) targetSlotIndex = Math.max(0, Math.trunc(Number(desiredPosition || moved.position)) - 1);
    }
    if (!targetEntry || !targetEntry.row || !Array.isArray(targetEntry.row.slots) || !targetEntry.row.slots.length) {
      throw new Error(`找不到目标行柜位：${roomId || ''} / Row ${rowId !== undefined ? rowId : ''}`);
    }
    const targetSlots = targetEntry.row.slots;
    targetSlotIndex = Math.max(0, Math.min(targetSlots.length - 1, Number.isFinite(targetSlotIndex) ? targetSlotIndex : 0));
    if (targetEntry === source.entry && targetSlotIndex === source.slotIndex) return next;
    const targetSlot = targetSlots[targetSlotIndex];
    const occupant = targetSlot && !targetSlot.placeholder ? targetSlot.rack : null;
    if (occupant && occupant.id === moved.id) return next;
    const sourceEntry = source.entry;
    const sourceRow = sourceEntry.row;
    const sourceSlot = source.slot;
    if (occupant) {
      sourceSlot.rack = occupant;
      sourceSlot.placeholder = false;
      sourceSlot.type = occupant.type;
      sourceSlot.label = occupant.label;
      delete sourceSlot.available;
      delete sourceSlot.actualCabinet;
    } else {
      clearSlot(sourceSlot);
    }
    targetSlot.rack = moved;
    targetSlot.placeholder = false;
    targetSlot.type = moved.type;
    targetSlot.label = moved.label;
    delete targetSlot.available;
    delete targetSlot.actualCabinet;
    const sourceRowCode = sourceRow.code || '';
    const targetRowCode = targetEntry.row.code || '';
    sourceSlot.code = `${sourceRowCode}${String(source.slotIndex + 1).padStart(2, '0')}`;
    targetSlot.code = `${targetRowCode}${String(targetSlotIndex + 1).padStart(2, '0')}`;
    applyGroupContext(moved, targetEntry.group, targetRowCode);
    if (occupant) applyGroupContext(occupant, sourceEntry.group, sourceRowCode);
    syncAislePlacement(next);
    if (global.HotAisleLayout?.snapshotPlacement) next.placement = global.HotAisleLayout.snapshotPlacement(next);
    if (next.freePlacement) next.freePlacement = Object.assign({}, next.freePlacement, { groups: next.placement?.groups || next.freePlacement.groups });
    next.status = validate(next);
    return next;
  }

  function removeDuplicateIds(state) {
    const seen = new Set();
    state.racks.forEach((rack, index) => {
      let base = rack.id;
      if (seen.has(rack.id)) rack.id = `${base}-${index}`;
      seen.add(base);
    });
    return state;
  }

  function rebuildRowLedger(state, rowsSource) {
    if (!state) return state;
    const source = rowsSource || state.settings?.dataHall?.rows || state.hall?.rows || state.settings?.rows;
    if (Array.isArray(source) && source.length) {
      state.rowLedger = source.filter((row) => row && row.id !== undefined && row.id !== null && String(row.id) !== '').map((row) => ({ id: String(row.id), maxRacks: Math.max(1, Number(row.maxRacks) || maxRowOf(state.settings || {})) }));
      state.rowOverflow = 0;
    }
    return state;
  }

  function refreshRoomBounds(state) {
    if (!state) return state;
    const settings = state.settings || {};
    const declared = Number(settings.depthMm) || 0;
    const rows = aisleRows(state) || sortedRows(state);
    const required = roomDepthFor(rows, settings);
    state.declaredDepthMm = declared;
    state.expandedDepthMm = required > declared ? required : null;
    state.room = Object.assign({}, state.room || {}, settings, { depthMm: Math.max(declared, required) });
    return state;
  }

  function repairPlanningHallRows(state) {
    const hall = state?.settings?.dataHall;
    if (!hall || typeof hall !== 'object') return state;
    const source = String(hall.evidence?.source || '').toLowerCase();
    const note = String(hall.evidence?.note || '');
    const planning = source === 'planning-data'
      || /规划基线|推荐落位/.test(note)
      || hall.identity?.hallId === 'REC-GB300'
      || /推荐落位|规划基线/.test(String(hall.identity?.name || ''));
    if (!planning) return state;
    const rows = Array.isArray(hall.rows) ? hall.rows.slice() : [];
    const known = new Set(rows.map((row) => String(row?.id ?? '')).filter(Boolean));
    let changed = false;
    (state.aislePlan?.groups || []).forEach((group) => {
      (group.rows || []).forEach((row) => {
        const id = row && row.ledgerRowId !== undefined && row.ledgerRowId !== null ? String(row.ledgerRowId) : '';
        if (!id || known.has(id)) return;
        const racks = (row.slots || []).filter((slot) => slot && !slot.placeholder && slot.rack).length;
        rows.push({
          id, label: `Row ${id}`,
          maxRacks: Math.min(64, Math.max(1, Number(state.settings?.maxRacksPerRow) || 16, racks)),
          zone: '推荐落位规划行', status: 'available'
        });
        known.add(id);
        changed = true;
      });
    });
    if (!changed) return state;
    hall.rows = rows;
    if (state.hall && typeof state.hall === 'object' && state.hall !== hall) state.hall.rows = rows;
    const rowSettings = rows.map((row) => ({ id: String(row.id), label: row.label, maxRacks: row.maxRacks }));
    state.settings = Object.assign({}, state.settings, { rows: rowSettings });
    state.room = Object.assign({}, state.room || {}, { rows: rowSettings });
    return state;
  }

  function normalize(state) {
    if (!state) return state;
    repairPlanningHallRows(state);
    if (global.HotAisleLayout && typeof global.HotAisleLayout.annotateNetworkRoles === 'function') {
      global.HotAisleLayout.annotateNetworkRoles(state, { refreshSummaries: true });
    }
    rebuildRowLedger(state);
    if (state.aislePlan && Array.isArray(state.aislePlan.groups)) {
      syncAislePlacement(state);
    } else {
      state.rows = sortedRows(state);
    }
    if (!state.aislePlan || !Array.isArray(state.aislePlan.groups)) refreshRoomBounds(state);
    state.status = validate(state);
    return state;
  }

  // Map a real cabinet component to the planning role it represents.
  function roleOfComponent(component) {
    const text = `${component.kind || ''} ${component.model || ''} ${component.description || ''}`.toLowerCase();
    if (/gb300|nvl72|gpu/.test(text)) return 'gpu';
    if (/cdu|liquid cooling|液冷/.test(text)) return 'cdu';
    if (/hps|storage/.test(text)) return 'hps';
    if (/sn5610|sn5600|spectrum|quantum|leaf|spine|switch|交换机/.test(text)) return 'converged-switch';
    return 'app';
  }

  function applyCabinetTemplates(state, hall) {
    const next = clone(state);
    const templates = Array.isArray(hall?.cabinetTemplates) ? hall.cabinetTemplates : [];
    const assignments = Array.isArray(hall?.rackAssignments) ? hall.rackAssignments : [];
    if (!assignments.length) return next;
    const typeByRole = { gpu: 'gpu', cdu: 'cdu', hps: 'hps', 'converged-switch': 'eth', app: 'app' };
    const detailByType = { gpu: DETAILS.gpu, cdu: DETAILS.cdu, hps: DETAILS.hps, eth: DETAILS.eth, app: DETAILS.app };
    next.racks = assignments.map((a) => {
      const t = templates.find((b) => (b.cabinetTemplateId || b.id) === a.cabinetTemplateId) || null;
      const components = t ? (t.components || []) : [];
      const demandKw = components.reduce((sum, c) => sum + (Number(c.qty) || 1) * (Number(c.powerKw ?? c.powerEachKw) || 0), 0);
      const totalRu = components.reduce((sum, c) => sum + (Number(c.qty) || 1) * (Number(c.ru ?? c.ruEach) || 0), 0);
      const member = components.reduce((sum, c) => sum + (Number(c.qty) || 1), 0);
      const roles = new Set(components.map(roleOfComponent));
      const role = roles.has('gpu') ? 'gpu' : roles.has('cdu') ? 'cdu' : roles.has('hps') ? 'hps' : roles.has('converged-switch') ? 'converged-switch' : 'app';
      const type = typeByRole[role];
      const base = detailByType[type] || DETAILS.app;
      return {
        id: String(a.rackId || a.id), type,
        label: a.rackLabel || a.label || String(a.rackId || a.id),
        model: t?.label || base.label,
        source: `${a.rowId} / slot ${a.position} · 实盘柜型 ${a.cabinetTemplateId}${a.note ? ` · ${a.note}` : ''}`,
        power: demandKw,
        pduCapacityKw: a.pduPowerKw ?? t?.pduPowerKw ?? null,
        ru: totalRu,
        rowId: a.rowId,
        roomId: hall.identity.hallId,
        position: Number(a.position || 1),
        member,
        cabType: t ? (t.id || t.cabinetTemplateId) : a.cabinetTemplateId,
        components: clone(components),
        cooling: base.cooling,
        color: base.color,
        zone: 'Imported cabinets'
      };
    });
    next.rows = sortedRows(next);
    // Imported cabinets must reconcile with the frozen source; otherwise block.
    const gpuCabinets = next.racks.filter((r) => r.type === 'gpu').length;
    if (gpuCabinets !== state.backbone.racks) {
      next.importErrors = [`实盘机柜 GB300 数量 ${gpuCabinets} 与源 BOM ${state.backbone.racks} 不一致；请补齐或改选源版本。`];
    }
    next.status = validate(next);
    return next;
  }

  global.LayoutModel = {
    SCHEMA,
    applyCabinetTemplates,
    DETAILS,
    JOBS,
    thisIsNotBom: true,
    defaultState,
    normalize,
    allocate,
    sortedRows,
    aisleRows,
    syncAislePlacement,
    rebuildRowLedger,
    refreshRoomBounds,
    panelStats,
    validate,
    updateLayout,
    moveRack,
    corridorWidth,
    geometry,
    removeDuplicateIds,
    compactPositions,
    sourceInventory,
    roleOfComponent
  };
})(typeof window !== 'undefined' ? window : globalThis);
