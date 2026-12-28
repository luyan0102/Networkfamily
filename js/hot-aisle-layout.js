/* Hot-aisle planning and equipment content. Presentation-only: never mutates BOM
 * totals. Mirrored placeholders are view slots, not purchases or extra racks.
 */
(function (global) {
  'use strict';

  const device = (label, qty, extra = {}) => ({ label, qty, unit: '台', ...extra });
  const unique = (list, prefix) => `${prefix}-${String(list.length + 1).padStart(2, '0')}`;
  function rowLetter(index) {
    let n = Math.max(0, Math.floor(Number(index) || 0));
    let letters = '';
    do {
      letters = String.fromCharCode(65 + (n % 26)) + letters;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return letters;
  }

  function assign(parts, racks) {
    if (!Array.isArray(parts) || !Array.isArray(racks) || !racks.length) return;
    // Allocate each [label, quantity, role] independently from every other role;
    // never consume the applied [0] descriptor when allocating the next rack.
    parts.forEach(([label, total, role]) => {
      const count = Math.max(0, Math.round(Number(total) || 0));
      if (!count) return;
      const base = Math.floor(count / racks.length);
      const remainder = count % racks.length;
      racks.forEach((rack, index) => {
        const amount = base + (index < remainder ? 1 : 0);
        if (amount > 0) rack.components.push(device(label, amount, { role: role || 'switch' }));
      });
    });
  }

  function componentUnits(rack) {
    return (rack?.components || []).reduce((sum, part) => sum + (Number(part.qty) || 0), 0);
  }

  function assignCapped(parts, racks, capacity, overflow) {
    if (!Array.isArray(parts)) return;
    const list = Array.isArray(racks) ? racks : [];
    const capOf = typeof capacity === 'function' ? capacity : () => Math.max(0, Number(capacity) || 0);
    if (!list.length) {
      parts.forEach(([label, total, role]) => {
        const qty = Math.max(0, Math.round(Number(total) || 0));
        if (qty > 0 && Array.isArray(overflow)) overflow.push([label, qty, role]);
      });
      return;
    }
    const loads = list.map(componentUnits);
    parts.forEach(([label, total, role]) => {
      let left = Math.max(0, Math.round(Number(total) || 0));
      if (!left) return;
      const allocated = list.map(() => 0);
      while (left > 0) {
        let chosen = -1;
        let low = Infinity;
        for (let i = 0; i < list.length; i += 1) {
          if (loads[i] >= capOf(list[i])) continue;
          if (loads[i] < low) { low = loads[i]; chosen = i; }
        }
        if (chosen < 0) break;
        loads[chosen] += 1;
        allocated[chosen] += 1;
        left -= 1;
      }
      list.forEach((rack, index) => {
        if (allocated[index] > 0) rack.components.push(device(label, allocated[index], { role: role || 'switch' }));
      });
      if (left > 0 && Array.isArray(overflow)) overflow.push([label, left, role]);
    });
  }

  function networkTypeOf(result) {
    return String(result?.networkType || result?.input?.networkType || 'roce').toLowerCase();
  }

  function computeSwitchModel(result) {
    if (networkTypeOf(result) === 'ib') return 'Q3400';
    return 'Spectrum ' + (result?.input?.switchModel || 'SN5610');
  }

  function splitsCoreSpines(result) {
    const c = result?.compute || {};
    return result?.arch?.computeTier === 'two' && networkTypeOf(result) !== 'ib' && Number(c.spines) > 0;
  }

  function roleCounts(state, rack, otherRacks) {
    const r = state.sourceResult || {};
    const c = r.compute || {}, cv = r.converged || {}, o = r.oob || {};
    // The same Core Pod fanout is exported under either key; never count both.
    const oobCorePodLeaf = Math.max(Number(o.coreLeaf) || 0, Number(o.corePodLeaf) || 0);
    const counts = {
      spx: [['Spectrum ' + (r.input?.switchModel || 'SN5610') + ' · 计算 Leaf', c.leaves || 0, 'Leaf–Node / Leaf–Spine'],
        ['Spectrum ' + (r.input?.switchModel || 'SN5610') + ' · 计算 Spine', c.spines || 0, 'Leaf–Spine']],
      eth: [['融合 CI Leaf (SN5610)', cv.ciLeaf || 0, 'BF3 / CI Leaf–Spine'],
        ['融合 CI Spine (SN5610)', cv.ciSpine || 0, 'CI / shared spine'],
        ['HPS Leaf (SN5610)', cv.hpsLeaf || 0, 'HPS storage leaf'],
        ['HPS Spine (SN5610)', cv.hpsSpine || 0, 'HPS spine / core uplink'],
        ['Control Leaf (SN5610)', cv.cpLeaf || 0, 'Control / object access'],
        ['Control Spine (SN5610)', cv.cpSpine || 0, 'Control spine / core uplink']],
      oob: [['OOB Leaf (SN2201)', o.suMgmtLeaf || 0, '行末管理（不计机架内附带）'],
        ['OOB Spine (SN4700)', o.oobSpine || 0, 'OOB Spine / Core Pod'],
        ['OOB Core (SN5610)', o.oobCore || 0, 'OOB Core'],
        ['OOB Core Pod Leaf (SN2201)', oobCorePodLeaf, 'Core Pod OOB 接入 Leaf'],
        ['OOB for OOB', o.oobForOob || 0, 'OOB 管理平面扩展设备']],
      firewall: [['Firewall（旁挂 Internet Border）', cv.border?.firewall || 0, '双机 HA，旁挂 Internet Border']]
    };
    return counts;
  }

  function allocRoles(rack, allRacks, state) {
    const r = state.sourceResult || {}, c = r.compute || {}, a = r.arch || {}, cv = r.converged || {};
    const type = rack.type;
    if (type === 'custom') {
      rack.components.push({
        label: rack.customLabel || rack.model || '特殊物料',
        model: rack.customModel || rack.model || rack.customLabel || '特殊物料',
        qty: rack.member || 1,
        unit: '台',
        uHeight: Math.max(1, Math.round(Number(rack.customUHeight) || 1)),
        role: rack.customRole || '特殊物料'
      });
      return;
    }
    if (type === 'gpu') {
      // Chassis / included equipment is labeled distinctly; no fictional rack.
      rack.components.push({ label: 'GPU（GB300 NVL72）', qty: rack.member || 72, unit: 'GPU', role: 'GPU trays from frozen BOM; 18 trays per complete GB300 rack' });
      rack.components.push({ label: 'GB300 NVL72 compute trays (4 GPUs / tray)', qty: Math.round((rack.member || 72) / 4), unit: 'trays', role: '18 trays / rack · source Appendix' });
      rack.components.push(device('BF3240 计算网络接口 / OSFP 笼位', (rack.member || 72) * 2, { unit: '个', role: '计算网络接口归属；不等于新增独立 NIC 或光学器件假设计数' }));
      rack.components.push(device('SN2201 随柜附带管理口', rack.inRackTor || 2, { role: '机柜内附带、单独不占独立机柜位；DC busbar' }));
      return;
    }
    if (['spx', 'eth', 'oob', 'core', 'hps', 'app'].includes(type)) return;
    // Network and server-part quantities are assigned once per scoped pool in
    // compose(). The per-rack section below handles GPU/chassis and CDU only.
    if (type === 'cdu') {
      return rack.components.push(device('In-Row CDU · 1.3 MW 级', 1, { unit: '台', role: 'each HAC four, 1+1 · Appendix F（独立冷却数量，电源不计入IT设备）' }));
    }
    if (type === 'spare') rack.components.push({ label: '预留扩容位', qty: 1, unit: '柜位', role: '预留，不是设备采购项' });
  }

  // Visual slots are row positions, not inventory. A missing supporting rack is
  // a reserved position with no rack id and never enters BOM totals.
  // CDU remains part of the GB300 inventory/validation (4 per HAC), but its
  // rack-row position is explicitly out of scope for this visualization.
  const HAC_ORDER = ['gpu', 'spx', 'eth', 'oob', 'core', 'hps', 'app', 'spare'];
  const GROUP_TITLES = {
    'CORE-POD': 'Core Pod / 上层汇聚',
    core: '共享核心 / Border',
    STORAGE: 'HPS 存储',
    'DATA-LAKE': '数据湖 / 普通服务器',
    EXPANSION: '扩容预留',
    SPECIAL: '特殊物料机柜'
  };
  function realSlot(rack) { return { type: rack.type, rack, placeholder: false, label: rack.label }; }
  function reserveSlot(type, label = '预留') {
    return { type, placeholder: true, label, detail: '对称预留空位（非采购件，不计入 BOM）' };
  }
  function slotsForRows(list, type) {
    const side = Math.ceil(list.length / 2);
    const rows = [list.slice(0, side).map(realSlot), list.slice(side).map(realSlot)];
    const length = Math.max(rows[0].length, rows[1].length);
    rows.forEach((slots) => { while (slots.length < length) slots.push(reserveSlot(type)); });
    return rows;
  }
  function chunks(list, size) {
    const output = [];
    for (let i = 0; i < list.length; i += size) output.push(list.slice(i, i + size));
    return output;
  }
  function placementFor(state, groupId, raw) {
    const placement = state.placement?.groups?.[groupId];
    if (!placement || !Array.isArray(placement.rows?.A) || !Array.isArray(placement.rows?.B)) return null;
    const byId = new Map(raw.map(rack => [rack.id, rack]));
    const required = raw.filter(rack => rack.type !== 'cdu').map(rack => rack.id);
    const ids = [...placement.rows.A, ...placement.rows.B].filter(Boolean);
    if (ids.length !== required.length || new Set(ids).size !== required.length) return null;
    if (!required.every(id => ids.includes(id)) || !ids.every(id => byId.has(id))) return null;
    const columns = Math.max(placement.rows.A.length, placement.rows.B.length);
    if (columns < 1) return null;
    return [0, 1].map((index) => {
      const ordered = index === 0 ? placement.rows.A : placement.rows.B;
      const slots = Array.from({ length: columns }, (_, i) => {
        const rack = ordered[i] ? byId.get(ordered[i]) : null;
        return rack ? realSlot(rack) : reserveSlot('reserved', '预留');
      });
      return { label: index === 0 ? 'A 排' : 'B 排', index, slots };
    });
  }

  function serviceRows(racks, rowLength) {
    const mid = Math.ceil(racks.length / 2);
    const halves = [racks.slice(0, mid), racks.slice(mid)];
    return halves.map((items, index) => ({
      label: index === 0 ? 'A 排' : 'B 排',
      index,
      slots: Array.from({ length: rowLength }, (_, i) => items[i] ? realSlot(items[i]) : reserveSlot('reserved', '预留'))
    }));
  }

  function rdPduKw(rack) {
    if (!rack) return null;
    if (rack.type === 'gpu') return 135; // User-confirmed GB300 rack PDU 135 kW (aligned with rated power)
    if (rack.type === 'spx') {
      const member = Number(rack.member) || 0;
      return member > 0 ? Math.round(member * 2.75 * 100) / 100 : null; // RD Table 16: 2.75 kW/switch (8 = 22 kW)
    }
    if (rack.type === 'eth') return 24; // RD Figure 36: Designed for 24 kW
    if (rack.type === 'cdu') return null;
    // Ordinary (non-RD-labelled) cabinets: PDU 21 kW when rated demand is
    // at most 20 kW; higher-demand ordinary cabinets keep the 22 kW PDU.
    return (Number(rack.power) || 0) <= 20 ? 21 : 22;
  }

  const ROLE_CODE_RE = /^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+|^border\s+(?!Leaf\b)/i;
  const NETWORK_ROLE_LEGEND = [
    'GS0 东西向接入 Leaf', 'GS1 东西向 Spine', 'GS2 东西向 SuperSpine/Core',
    'S0 南北向接入 Leaf', 'S1 南北向 Spine', 'S2 南北向 Core',
    'border Border Leaf', 'MS0 OOB管理网络设备接入', 'MS1 OOB管理汇聚', 'MS2 OOB管理核心',
    'BS0 服务器管理口接入', 'BS1 服务器管理汇聚', 'BS2 服务器管理核心'
  ];

  function normalizeRoleCode(code) {
    const value = String(code || '').trim();
    if (!value) return '';
    if (/^border$/i.test(value)) return 'border';
    return value.toUpperCase();
  }

  function roleCodeFor(input, role, rackType) {
    const raw = [input, role].filter(Boolean).join(' ');
    const stripped = raw.replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+/i, '').replace(/^border\s+(?!Leaf\b)/i, '');
    const text = stripped.replace(/[（(][^）)]*[）)]/g, ' ').trim();
    if (!text) return '';
    if (/SN2201(?:_M)?/i.test(text) && /(?:随柜附带|机架内\s*TOR|SN2201_M)/i.test(raw)
      || /SN2201\s*随柜附带管理口|机架内\s*TOR/i.test(raw)
      || /服务器\s*\/\s*OBJ&CP\s*管理\s*Leaf/i.test(raw)) return 'BS0';
    if (/Border\s*Leaf|Border\b|防火墙|Firewall|Internet\s*Border/i.test(raw)) return 'border';
    if (/OOB/i.test(raw)) {
      if (/OOB.*(?:Leaf|for\s*OOB)|OOB管理\s*扩展|管理平面扩展|Core\s*Pod\s*Leaf/i.test(raw)) return 'MS0';
      if (/Spine/i.test(raw)) return 'MS1';
      if (/Core/i.test(raw)) return 'MS2';
      return 'MS0';
    }
    if (/SuperSpine|Super\s*Spine/i.test(raw) || (/东西向/.test(raw) && /Core/i.test(raw))) return 'GS2';
    if (/共享核心|Shared\s*CI|Common\s*Core|HPS\s*Common\s*Core/i.test(raw)) return 'S2';
    if (/南北向|TAN\s*Leaf|融合\s*CI|CI\s*(?:Leaf|Spine)|HPS\s*(?:Leaf|Spine)|Control\s*(?:Leaf|Spine)/i.test(raw)) {
      if (/Spine/i.test(raw)) return 'S1';
      if (/Leaf/i.test(raw)) return 'S0';
      if (/Core/i.test(raw)) return 'S2';
    }
    if (/东西向|Compute\s*Leaf|Compute\s*Spine|Two-Tier\s*Spine/i.test(raw)) {
      if (/Spine/i.test(raw)) return 'GS1';
      if (/Leaf/i.test(raw)) return 'GS0';
      if (/Core/i.test(raw)) return 'GS2';
    }
    return '';
  }

  function roleDisplayLabel(role, code) {
    const cleanRole = String(role || '').replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+/i, '').replace(/^border\s+(?!Leaf\b)/i, '').trim();
    const cleanCode = normalizeRoleCode(code);
    if (!cleanCode) return cleanRole;
    return cleanRole ? `${cleanCode} ${cleanRole}` : cleanCode;
  }

  function classifyComponent(rackType, label) {
    const text = String(label || '');
    const modelMatch = text.match(/\b(?:Q3400(?:-RA)?|SN\d{4}(?:_M)?)\b/);
    const computeModel = modelMatch ? modelMatch[0] : 'SN5610';
    let result = null;
    if (/Compute Leaf/.test(text)) result = { role: '东西向 Leaf', model: computeModel };
    else if (/(?:Two-Tier Spine|Compute Spine)/.test(text)) result = { role: '东西向 Spine', model: computeModel };
    else if (/CI Leaf/.test(text) && /SN5610/.test(text)) result = { role: '南北向 TAN Leaf', model: 'SN5610' };
    else if (/CI Spine/.test(text) && /SN5610/.test(text)) result = { role: '南北向 Spine', model: 'SN5610' };
    else if (/HPS Leaf/.test(text) && /SN5610/.test(text)) result = { role: '南北向 HPS Leaf', model: 'SN5610' };
    else if (/HPS Spine/.test(text) && /SN5610/.test(text)) result = { role: '南北向 HPS Spine', model: 'SN5610' };
    else if (/Control Leaf/.test(text) && /SN5610/.test(text)) result = { role: '南北向 普通服务器 Leaf', model: 'SN5610' };
    else if (/Control Spine/.test(text) && /SN5610/.test(text)) result = { role: '南北向 普通服务器 Spine', model: 'SN5610' };
    else if (/Firewall|防火墙/.test(text)) result = { role: '防火墙', model: '防火墙' };
    else if (/Border Leaf/.test(text)) result = { role: '南北向 Border Leaf', model: /SN4700/.test(text) ? 'SN4700' : 'SN5610' };
    else if (/^SuperSpine \/ Core/.test(text)) result = { role: '东西向 SuperSpine / Core', model: computeModel };
    else if (/Shared CI \/ HPS Common Core/.test(text)) result = { role: '共享核心', model: 'SN5610' };
    else if (/^OOB Core Pod Leaf/.test(text)) result = { role: 'OOB管理 Core Pod Leaf', model: 'SN2201' };
    else if (/^OOB for OOB/.test(text)) result = { role: 'OOB管理扩展', model: 'SN2201 / SN4700' };
    else if (/OOB Leaf/.test(text)) result = { role: 'OOB管理 Leaf', model: 'SN2201' };
    else if (/OOB Spine/.test(text)) result = { role: 'OOB管理 Spine', model: 'SN4700' };
    else if (/OOB Core/.test(text)) result = { role: 'OOB管理 Core', model: 'SN5610' };
    else if (/^SN2201(?:_M)?\b.*(?:随柜附带|机架内\s*TOR)|^SN2201\s*随柜附带管理口|机架内\s*TOR/i.test(text)) result = { role: 'SN2201 机架内 TOR（随柜附带）', model: 'SN2201' };
    if (!result) return null;
    return Object.assign({ roleCode: roleCodeFor(text, result.role, rackType) }, result);
  }

  function annotateNetworkRoles(state, options) {
    if (!state || !Array.isArray(state.racks)) return state;
    const refresh = !!(options && options.refreshSummaries);
    for (const rack of state.racks) {
      if (!rack) continue;
      for (const component of rack.components || []) {
        if (!component || typeof component !== 'object') continue;
        const classified = classifyComponent(rack.type, component.label);
        const code = classified?.roleCode || roleCodeFor(component.label, component.role, rack.type) || normalizeRoleCode(component.roleCode);
        if (code) {
          component.roleCode = code;
          if (classified) component.role = classified.role;
        } else {
          delete component.roleCode;
        }
      }
      if (refresh && rack.equipmentSummary) {
        const next = equipmentTextFor(rack);
        if (next) rack.equipmentSummary = next;
      }
    }
    return state;
  }

  function equipmentTextFor(rack) {
    if (!rack) return '';
    if (rack.type === 'custom') {
      const label = rack.customLabel || rack.modelSummary || rack.customModel || '特殊物料';
      const model = rack.customModel && rack.customModel !== label ? `（${rack.customModel}）` : '';
      return `${label}${model} ×${Number(rack.member) || 0}`;
    }
    if (rack.type === 'gpu') return 'GB300 NVL72 ×1';
    if (rack.type === 'spare') return '扩容预留位 ×1';
    const groups = new Map();
    for (const component of rack.components || []) {
      const classified = classifyComponent(rack.type, component.label);
      if (!classified || !classified.roleCode) continue;
      const code = classified.roleCode;
      if (!groups.has(code)) groups.set(code, new Map());
      const models = groups.get(code);
      models.set(classified.model, (models.get(classified.model) || 0) + (Number(component.qty) || 0));
    }
    const parts = [...groups.entries()].map(([code, models]) =>
      `${code} · ${[...models.entries()].map(([model, qty]) => `${model} ×${qty}`).join(' / ')}`
    );
    if (rack.type === 'hps' || rack.type === 'app') {
      const server = (rack.components || []).find(component => rack.type === 'hps' ? /^HPS 服务器/.test(component.label) : /^普通服务器/.test(component.label));
      const qty = Number(server?.qty) || 0;
      if (qty > 0) parts.push(`${rack.modelSummary} ×${qty}`);
    }
    return parts.join(' / ') || rack.modelSummary || '';
  }

  function ratedPowerFor(rack) {
    if (!rack) return 0;
    if (rack.type === 'custom') return Math.round((Number(rack.member) || 0) * (Number(rack.customPowerPerDevice) || 0) * 100) / 100;
    if (rack.type === 'gpu') return 135; // User-confirmed GB300 NVL72 rack rated power
    if (rack.type === 'cdu' || rack.type === 'spare') return 0;
    let total = 0;
    for (const component of rack.components || []) {
      const qty = Number(component.qty) || 0;
      const label = String(component.label || '');
      if (/^HPS 服务器/.test(label)) total += qty * 1.25;
      else if (/^普通服务器/.test(label)) total += qty * 1.125;
      else if (/^SuperSpine \/ Core|Q3400/.test(label)) total += qty * 2.2;
      else if (/Shared CI \/ HPS Common Core/.test(label)) total += qty * 2.75;
      else if (/^Firewall/.test(label)) total += qty * 1;
      else if (/^OOB for OOB/.test(label)) total += qty * 1;
      else if (/^OOB Core Pod Leaf/.test(label)) total += qty * 0.5;
      else if (/Q3400/.test(label)) total += qty * 2.2;
      else if (/SN56(?:00|10)/.test(label)) total += qty * 2.2;
      else if (/SN4700/.test(label)) total += qty * 1.5;
      else if (/SN2201/.test(label)) total += qty * 0.5;
    }
    return Math.round(total * 100) / 100;
  }

  function modelTextFor(rack, source) {
    if (!rack) return '';
    if (rack.type === 'custom') return rack.customModel || rack.customLabel || '特殊物料';
    if (rack.type === 'gpu') return 'GB300 NVL72';
    if (rack.type === 'spare') return '扩容预留位';
    if (rack.type === 'hps') {
      const spec = source?.converged?.hpsSpec?.label || source?.input?.hpsPortForm || '';
      return `HPS 服务器${spec ? `（${spec}）` : ''}`;
    }
    if (rack.type === 'app') {
      const part = (rack.components || []).find(component => /^普通服务器/.test(component.label || ''));
      const spec = part ? String(part.label).replace(/^普通服务器\s*·\s*/, '').trim() : '';
      return `普通服务器${spec ? `（${spec}）` : ''}`;
    }
    const labels = (rack.components || []).map(component => String(component.label || '')).join(' ');
    const models = [...new Set(labels.match(/Q3400|SN\d+[A-Za-z0-9_]*/g) || [])];
    return models.length ? models.join(' / ') : (rack.model || '');
  }

  function groupByOrder(racks) {
    const out = new Map();
    for (const rack of racks) {
      const key = rack.corePod ? 'CORE-POD' : rack.groupId;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(rack);
    }
    return out;
  }

  function snapshotPlacement(state) {
    const groups = {};
    for (const group of state.aislePlan?.groups || []) {
      const lists = [0, 1].map((rowIndex) => {
        const row = group.rows?.[rowIndex];
        return (row?.slots || []).map((slot) => slot && !slot.placeholder && slot.rack ? slot.rack.id : null);
      });
      const columns = Math.max(1, lists[0].length, lists[1].length);
      groups[group.id] = {
        columns,
        rows: {
          A: Array.from({ length: columns }, (_, i) => lists[0][i] || null),
          B: Array.from({ length: columns }, (_, i) => lists[1][i] || null)
        }
      };
    }
    return { schema: 'aolani.rack-placement/v2', locked: true, groups };
  }

  function composeLocked(state, result) {
    const racks = (state.racks || []).map((rack) => Object.assign({}, rack, { components: (rack.components || []).map((part) => Object.assign({}, part)) }));
    const byId = new Map(racks.map((rack) => [rack.id, rack]));
    const groups = (state.aislePlan?.groups || []).map((group) => Object.assign({}, group, {
      rows: (group.rows || []).map((row) => Object.assign({}, row, {
        slots: (row.slots || []).map((slot) => slot && slot.rack
          ? Object.assign({}, slot, { rack: byId.get(slot.rack.id) || slot.rack })
          : Object.assign({}, slot))
      }))
    }));
    const newState = Object.assign({}, state, { racks, groups });
    newState.sourceResult = result || state.sourceResult || {};
    newState.aislePlan = Object.assign({}, state.aislePlan, { groups });
    annotateNetworkRoles(newState);
    for (const rack of racks) {
      rack.modelSummary = modelTextFor(rack, newState.sourceResult || {});
      rack.equipmentSummary = equipmentTextFor(rack);
    }
    if (global.LayoutModel?.syncAislePlacement) global.LayoutModel.syncAislePlacement(newState);
    return newState;
  }

  function composeFree(state, result) {
    const newState = Object.assign({}, state, { racks: (state.racks || []).map(rack => Object.assign({}, rack)) });
    newState.sourceResult = result || state.sourceResult || {};
    const byId = new Map(newState.racks.map(rack => [rack.id, rack]));
    const free = state.freePlacement || {};
    const capacity = Math.max(1, Number(free.capacity) || Number(state.aislePlan?.rowCapacity) || Number(state.settings?.racksPerColumn) || 1);
    const templateGroups = Array.isArray(state.aislePlan?.groups) ? state.aislePlan.groups : [];
    const ledgerRows = (Array.isArray(state.rowLedger) && state.rowLedger.length)
      ? state.rowLedger
      : (Array.isArray(state.settings?.rows)
        ? state.settings.rows
        : (Array.isArray(state.settings?.dataHall?.rows) ? state.settings.dataHall.rows : []));
    let ledgerCursor = 0;
    const groupCapacities = [];
    const groups = templateGroups.map(group => {
      const placement = free.groups?.[group.id];
      const groupCapacity = Math.max(1, Number(placement?.columns) || Number(group.siteRacksPerColumn) || capacity);
      groupCapacities.push(groupCapacity);
      const roomUHeight = Number(group.siteRackUHeight) || 0;
      const rows = [0, 1].map(rowIndex => {
        const baseRow = group.rows?.[rowIndex] || {};
        const side = rowIndex === 0 ? 'A' : 'B';
        const rowCode = baseRow.code || (rowIndex === 0 ? 'A' : 'B');
        const ledgerEntry = ledgerRows[ledgerCursor] || null;
        const ledgerRowId = ledgerEntry && ledgerEntry.id !== undefined && ledgerEntry.id !== null && String(ledgerEntry.id) !== ''
          ? String(ledgerEntry.id)
          : String(ledgerCursor + 1);
        ledgerCursor += 1;
        const blockedIndices = new Set(Array.isArray(placement?.blocked?.[side]) ? placement.blocked[side].map(Number) : []);
        const slots = [];
        let usableIndex = 0;
        for (let index = 0; index < groupCapacity; index += 1) {
          if (blockedIndices.has(index)) {
            slots.push({
              type: 'blocked', placeholder: true, blocked: true, available: false,
              label: '不可落位（黑色标记）', detail: '上传规划中标记为黑色，不可放置机柜', code: ''
            });
            continue;
          }
          usableIndex += 1;
          const code = `${rowCode}${String(usableIndex).padStart(2, '0')}`;
          const rackId = placement?.rows?.[side]?.[index] || null;
          const rack = rackId ? byId.get(rackId) : null;
          if (rack) {
            rack.rackCode = code;
            rack.groupId = group.id;
            rack.zone = group.label || group.id;
            rack.roomId = group.siteHallCode || state.settings?.roomId || rack.roomId || '';
            rack.rowId = ledgerRowId;
            rack.position = index + 1;
            rack.siteHallCode = group.siteHallCode || rack.siteHallCode || '';
            rack.siteBuildingName = group.siteBuildingName || rack.siteBuildingName || '';
            rack.siteRoomName = group.siteRoomName || rack.siteRoomName || '';
            if (roomUHeight >= 48) rack.rackUHeight = rack.type === 'gpu' ? 48 : roomUHeight;
            rack.suSpan = group.suRange || rack.suSpan || '';
            rack.suLabel = (rack.type === 'oob' && group.tier === 'hac')
              ? (group.suRange || baseRow.suLabel || '')
              : (baseRow.suLabel || group.suRange || rack.suLabel || '');
            const slot = realSlot(rack);
            slot.code = code;
            slots.push(slot);
          } else {
            const slot = reserveSlot('reserved', '空闲柜位');
            slot.available = true;
            slot.label = '空闲柜位';
            slot.code = code;
            slots.push(slot);
          }
        }
        return Object.assign({}, baseRow, { code: rowCode, label: baseRow.label || `${rowCode} 排`, ledgerRowId, slots });
      });
      const original = rows.flatMap(row => row.slots.map(slot => slot.rack).filter(Boolean));
      return Object.assign({}, group, {
        rows,
        original,
        siteRacksPerColumn: groupCapacity,
        rowCapacity: groupCapacity,
        cduCount: Number(group.cduCount) || 0,
        unpositionedCduIds: Array.isArray(group.unpositionedCduIds) ? group.unpositionedCduIds : []
      });
    });
    annotateNetworkRoles(newState);
    for (const rack of newState.racks) {
      rack.modelSummary = modelTextFor(rack, newState.sourceResult || {});
      if (rack.freeEquipment) {
        const prefix = rack.type === 'eth' ? rack.suSpan : rack.suLabel;
        rack.equipmentSummary = prefix ? `${prefix} · ${rack.freeEquipment}` : rack.freeEquipment;
      } else {
        rack.equipmentSummary = equipmentTextFor(rack);
      }
    }
    const rows = [];
    const seenRows = new Set();
    for (const group of groups) {
      for (const row of group.rows) {
        const racks = row.slots.map(slot => slot.rack).filter(Boolean).sort((a, b) => a.position - b.position);
        if (!racks.length) continue;
        const roomId = racks[0].roomId || '';
        const ledgerRowId = row.ledgerRowId || row.code;
        const key = `${roomId}|${ledgerRowId}`;
        if (seenRows.has(key)) continue;
        seenRows.add(key);
        rows.push({ roomId, rowId: ledgerRowId, label: `${roomId ? `${roomId} ` : ''}${row.label}`, racks });
      }
    }
    newState.rows = rows;
    const maxCapacity = groupCapacities.length ? Math.max(...groupCapacities) : capacity;
    const minCapacity = groupCapacities.length ? Math.min(...groupCapacities) : capacity;
    newState.aislePlan = Object.assign({}, state.aislePlan, {
      schema: state.aislePlan?.schema || 'aolani.hot-aisle-plan/v4',
      sourceRevision: result && result.revision ? result.revision : newState.originRevision,
      groups,
      rowLength: minCapacity,
      rowCapacity: maxCapacity,
      planRowLength: minCapacity,
      freeSlotsPerRow: Math.max(0, maxCapacity - minCapacity),
      rowOrder: '用户上传的自由摆放：整台机柜可位于任意机柜位，系统只核对总BOM与落位设备清单一致',
      rowPolicy: '每列按机房容量保留全部柜位；占用位固定，其余为空闲柜位',
      cduPlacement: 'not positioned; CDU count remains in inventory and validation',
      gapLabel: '热通道 / Hot Aisle Containment',
      freePlacement: true
    });
    return newState;
  }

  function compose(state, result) {
    if (state.placement?.locked) return composeLocked(state, result);
    if (state.freePlacement?.active) return composeFree(state, result);
    const newState = Object.assign({}, state, { racks: (state.racks || []).map(rack => Object.assign({}, rack, { components: [] })) });
    // Source must be available before allocation, not only after topology drawing.
    newState.sourceResult = result || state.sourceResult || {};
    const grouped = groupByOrder(newState.racks);
    const groups = [];
    let n = 0;
    const serviceSources = [];
    grouped.forEach((raw, key) => {
      const hasGpu = raw.some(rack => rack.type === 'gpu');
      // Balance payload between adjacent same-kind supporting racks (reallocation,
      // not a new equipment fact). Total members/kW/required RU stay identical.
      for (const type of ['spx', 'eth', 'oob', 'hps', 'app']) {
        const list = raw.filter(rack => rack.type === type);
        for (let j = 0; j + 1 < list.length; j += 2) {
          const pair = [list[j], list[j + 1]];
          const member = pair.reduce((sum, item) => sum + (Number(item.member) || 0), 0) / pair.length;
          const power = pair.reduce((sum, item) => sum + (Number(item.power) || 0), 0) / pair.length;
          const ru = pair.reduce((sum, item) => sum + (Number(item.ru) || 0), 0) / pair.length;
          if (!Number.isInteger(member)) continue;
          pair.forEach(item => { item.member = member; item.power = power; item.ru = ru; item.mirrorPayloadBalanced = true; });
        }
      }
      let rows;
      if (hasGpu) {
        const parts = {};
        for (const type of HAC_ORDER) {
          const list = raw.filter(rack => rack.type === type);
          if (list.length) parts[type] = slotsForRows(list, type);
        }
        const extras = ['core', 'hps', 'app', 'spare'].filter(type => parts[type]);
        // RD Fig.35 order: Eth (+ end-of-row OOB) | NVL72 x7 | Sp-X x2.
        // Top and bottom rows have the same left-to-right rack order and share
        // ONE horizontal hot aisle in the plan view. CDU positions are omitted.
        const manual = placementFor(newState, key, raw);
        rows = manual || [0, 1].map((index) => {
          const slots = [];
          for (const type of ['eth', 'oob']) if (parts[type]) slots.push(...parts[type][index]);
          if (parts.gpu) slots.push(...parts.gpu[index]);
          if (parts.spx) slots.push(...parts.spx[index]);
          for (const type of extras) slots.push(...parts[type][index]);
          return { label: index === 0 ? 'A 排' : 'B 排', index, slots };
        });
      } else {
        serviceSources.push({ key, raw });
        return;
      }
      groups.push({
        id: key,
        label: GROUP_TITLES[key] || key,
        hasAisle: hasGpu,
        rows,
        cduCount: raw.filter(rack => rack.type === 'cdu').length,
        unpositionedCduIds: raw.filter(rack => rack.type === 'cdu').map(rack => rack.id),
        original: raw,
        tier: hasGpu ? 'hac' : 'service',
        groupIndex: ++n
      });
    });

    // All hot-aisle blocks use the same defined row length (cabinets per row).
    // Aggregation/core, storage, ordinary servers and expansion racks now also
    // form two opposing rows around a hot aisle, instead of shorter "service"
    // rows that did not match the HAC row length.
    const rowLength = Math.max(1, ...groups.map(group => group.rows[0].slots.length));
    const networkRacks = [];
    const serverRacks = [];
    for (const source of serviceSources) {
      if (source.key === 'CORE-POD' || source.key === 'core') networkRacks.push(...source.raw);
      else serverRacks.push(...source.raw);
    }
    const pools = [
      { id: 'SERVICE-CORE', label: '汇聚层 / Core Pod', racks: networkRacks },
      { id: 'SERVICE-COMPUTE', label: '存储 / 服务器 / 扩容', racks: serverRacks }
    ].filter(pool => pool.racks.length);
    const perAisle = rowLength * 2;
    for (const pool of pools) {
      if (pool.id === 'SERVICE-CORE') {
        const east = pool.racks.filter(rack => rack.type === 'spx' && rack.corePod);
        const agg = pool.racks.filter(rack => rack.aggregationKind === 'network');
        const coreOnly = pool.racks.filter(rack => rack.type === 'core' && rack.aggregationKind !== 'network');
        if (agg.length === 4 && coreOnly.length >= 2 && east.length >= 2) {
          const half = Math.floor(east.length / 2);
          const ordered = [...east.slice(0, half), ...agg.slice(0, 2), coreOnly[0], ...east.slice(half), ...agg.slice(2), coreOnly[1]];
          const used = new Set(ordered);
          pool.racks = [...ordered, ...pool.racks.filter(rack => !used.has(rack))];
        }
      }
      if (pool.id === 'SERVICE-COMPUTE') {
        const hps = pool.racks.filter(rack => rack.type === 'hps');
        const app = pool.racks.filter(rack => rack.type === 'app');
        const spare = pool.racks.filter(rack => rack.type === 'spare');
        if (hps.length && app.length && spare.length >= 2) {
          const ordered = [...hps, spare[0], ...app, spare[1]];
          const used = new Set(ordered);
          pool.racks = [...ordered, ...pool.racks.filter(rack => !used.has(rack))];
        }
      }
      const count = Math.ceil(pool.racks.length / perAisle);
      for (let i = 0; i < count; i += 1) {
        const racks = pool.racks.slice(i * perAisle, (i + 1) * perAisle);
        groups.push({
          id: `${pool.id}-${String(i + 1).padStart(2, '0')}`,
          label: `${pool.label}${count > 1 ? `（${i + 1}/${count}）` : ''}`,
          hasAisle: true,
          rows: serviceRows(racks, rowLength),
          cduCount: 0,
          unpositionedCduIds: [],
          original: racks,
          tier: 'service',
          groupIndex: ++n
        });
      }
    }

    // Allocate every role once per real scoped pool with explicit per-rack
    // capacity so totals stay closed without overloading individual racks.
    const r = newState.sourceResult || {};
    const roles = roleCounts(newState, null, newState.racks);
    const isIb = networkTypeOf(r) === 'ib';
    const splitSpines = splitsCoreSpines(r);
    const computeModel = computeSwitchModel(r);
    const networkOverflow = [];
    const spxRacks = newState.racks.filter(rack => rack.type === 'spx');
    const localSpxRacks = splitSpines ? spxRacks.filter(rack => !rack.corePod) : spxRacks;
    const coreSpxRacks = splitSpines ? spxRacks.filter(rack => rack.corePod) : [];
    const spxCapacity = (rack) => Math.max(1, Number(rack.density) || 8);
    assignCapped([[`${computeModel} · Compute Leaf`, r.compute?.leaves || 0, 'Compute Leaf']], localSpxRacks, spxCapacity, networkOverflow);
    assignCapped([[`${computeModel} · ${splitSpines ? 'Two-Tier Spine' : 'Compute Spine'}`, r.compute?.spines || 0, 'Core Pod spine']],
      splitSpines && coreSpxRacks.length ? coreSpxRacks : localSpxRacks, spxCapacity, networkOverflow);

    const ethRacks = newState.racks.filter(rack => rack.type === 'eth');
    const hpsRacks = newState.racks.filter(rack => rack.type === 'hps');
    const appRacks = newState.racks.filter(rack => rack.type === 'app');
    const oobRacks = newState.racks.filter(rack => rack.type === 'oob');
    const aggRacks = newState.racks.filter(rack => rack.aggregationKind === 'network');
    const coreOnlyRacks = newState.racks.filter(rack => rack.type === 'core' && rack.aggregationKind !== 'network');
    const coreAllRacks = newState.racks.filter(rack => rack.type === 'core');
    const aggHalf = Math.ceil(aggRacks.length / 2);
    const aggTargets = [];
    for (let i = 0; i < aggHalf; i += 1) {
      if (aggRacks[i]) aggTargets.push(aggRacks[i]);
      if (aggRacks[i + aggHalf]) aggTargets.push(aggRacks[i + aggHalf]);
    }
    const aggregationTargets = aggTargets.length ? aggTargets : [...coreOnlyRacks, ...oobRacks, ...ethRacks];

    for (const part of roles.eth) {
      if (/^HPS Leaf /.test(part[0])) assignCapped([part], hpsRacks, 2, networkOverflow);
      else if (/^Control Leaf /.test(part[0])) assignCapped([part], appRacks, 2, networkOverflow);
    }
    const hacEthGroups = groups.filter(group => group.tier === 'hac').map(group => (group.original || []).filter(rack => rack.type === 'eth')).filter(racks => racks.length);
    const tanLeafPart = roles.eth.find(([label]) => label.includes('CI Leaf'));
    if (tanLeafPart && Number(tanLeafPart[1])) {
      if (hacEthGroups.length) {
        const total = Number(tanLeafPart[1]);
        const base = Math.floor(total / hacEthGroups.length);
        const remainder = total % hacEthGroups.length;
        hacEthGroups.forEach((racks, index) => assignCapped([[tanLeafPart[0], base + (index < remainder ? 1 : 0), tanLeafPart[2]]], racks, 8, networkOverflow));
      } else {
        assignCapped([tanLeafPart], ethRacks, 8, networkOverflow);
      }
    }

    const oobCorePart = roles.oob.find(([label]) => /^OOB Core /.test(label));
    if (oobCorePart) assignCapped([oobCorePart], aggregationTargets, 8, networkOverflow);
    const southSpinePart = roles.eth.find(([label]) => label.includes('CI Spine'));
    if (southSpinePart) assignCapped([southSpinePart], aggregationTargets, 8, networkOverflow);
    for (const part of roles.eth) {
      if (/^HPS Spine /.test(part[0]) || /^Control Spine /.test(part[0])) networkOverflow.push(part);
    }

    const hacGroupsForOob = groups.filter(group => group.tier === 'hac');
    const hacOobRacks = (group) => (group.original || []).filter(rack => rack.type === 'oob');
    const oobLeafPart = roles.oob.find(([label]) => /^OOB Leaf /.test(label));
    if (oobLeafPart && Number(oobLeafPart[1])) {
      let remaining = Number(oobLeafPart[1]);
      if (hacGroupsForOob.length) {
        const total = remaining;
        const base = Math.floor(total / hacGroupsForOob.length);
        const remainder = total % hacGroupsForOob.length;
        hacGroupsForOob.forEach((group, index) => {
          const racks = hacOobRacks(group);
          if (!racks.length) return;
          const qty = base + (index < remainder ? 1 : 0);
          if (!qty) return;
          assignCapped([[oobLeafPart[0], qty, oobLeafPart[2]]], racks, 8, networkOverflow);
          remaining -= qty;
        });
      }
      if (remaining > 0) assignCapped([[oobLeafPart[0], remaining, oobLeafPart[2]]], oobRacks, 8, networkOverflow);
    }
    const oobSpinePart = roles.oob.find(([label]) => /^OOB Spine /.test(label));
    if (oobSpinePart && Number(oobSpinePart[1])) {
      let remaining = Number(oobSpinePart[1]);
      hacGroupsForOob.forEach(group => {
        const racks = hacOobRacks(group);
        if (!racks.length || remaining <= 0) return;
        const qty = Math.min(2, remaining);
        assignCapped([[oobSpinePart[0], qty, oobSpinePart[2]]], racks, 8, networkOverflow);
        remaining -= qty;
      });
      if (remaining > 0) assignCapped([[oobSpinePart[0], remaining, oobSpinePart[2]]], aggregationTargets, 8, networkOverflow);
    }
    const oobCorePodLeafPart = roles.oob.find(([label]) => /^OOB Core Pod Leaf /.test(label));
    if (oobCorePodLeafPart && Number(oobCorePodLeafPart[1])) {
      const targets = oobRacks.length ? oobRacks : [...aggregationTargets, ...ethRacks];
      assignCapped([oobCorePodLeafPart], targets, 8, networkOverflow);
    }
    const oobForOobPart = roles.oob.find(([label]) => /^OOB for OOB/.test(label));
    if (oobForOobPart && Number(oobForOobPart[1])) {
      const targets = oobRacks.length ? oobRacks : [...aggregationTargets, ...ethRacks];
      assignCapped([oobForOobPart], targets, 8, networkOverflow);
    }
    const superSpineLabel = isIb ? 'SuperSpine / Core（Q3400）' : 'SuperSpine / Core';
    const coreParts = [
      [superSpineLabel, r.compute?.superspines || 0, 'Fabric super-spine'],
      ['Shared CI / HPS Common Core', Math.max(r.converged?.ciCore || 0, r.converged?.hpsCore || 0), 'once, not duplicated for CI & HPS'],
      ['Border Leaf · 专线（SN5610）', r.converged?.border?.lease || 0, 'Border external to NCP RA'],
      ['Border Leaf · 互联网（SN4700）', r.converged?.border?.internet || 0, 'Border external to NCP RA'],
      ...(roles.firewall || []),
    ].filter(([, qty]) => Number(qty) > 0);
    assignCapped(coreParts, coreOnlyRacks.length ? coreOnlyRacks : (coreAllRacks.length ? coreAllRacks : [...ethRacks, ...aggRacks]), 8, networkOverflow);

    assign([['HPS 服务器' + (r.converged?.hpsSpec?.label ? `（${r.converged.hpsSpec.label}）` : ''), r.converged?.hpsQty || 0, 'HPS total servers, not per rack']], hpsRacks);
    const appParts = (r.converged?.appGroups || []).map(group => [`普通服务器 · ${group.spec?.label || ''}`, group.qty || 0, group.spec?.label || 'server group']);
    if (appParts.length) assign(appParts, appRacks);

    const networkPool = [...ethRacks, ...aggRacks, ...coreOnlyRacks];
    if (networkOverflow.length && networkPool.length) {
      const leftover = [];
      assignCapped(networkOverflow, networkPool, 8, leftover);
      if (leftover.length) {
        leftover.forEach(([label, qty, role]) => networkPool[0].components.push(device(label, qty, { role: role || 'switch' })));
      }
    }

    // Annotate each real rack with exact device role counts from the frozen engine.
    for (const rack of newState.racks) allocRoles(rack, newState.racks, newState);
    for (const rack of newState.racks) {
      if (rack.type === 'spx') {
        // member keeps the compute-switch count for the Spectrum-X density rule.
        const actual = (rack.components || []).filter(component => /Compute Leaf|Two-Tier Spine|Compute Spine/.test(component.label)).reduce((sum, component) => sum + (Number(component.qty) || 0), 0);
        if (actual > 0) rack.member = actual;
      } else if (['eth', 'oob', 'core', 'hps', 'app'].includes(rack.type)) {
        const actual = (rack.components || []).reduce((sum, component) => sum + (Number(component.qty) || 0), 0);
        if (actual > 0) rack.member = actual;
      }
    }
    const skipPower = newState.backbone?.layoutKind === 'b300';
    if (!skipPower) {
      for (const rack of newState.racks) rack.power = ratedPowerFor(rack);
    }
    for (const rack of newState.racks) rack.modelSummary = modelTextFor(rack, newState.sourceResult || {});
    for (const rack of newState.racks) {
      const pduKw = rdPduKw(rack);
      if (pduKw === null) continue;
      if (newState.recommendation?.kind === 'recommendation' || rack.pduCapacityKw === undefined) rack.pduCapacityKw = pduKw;
    }
    const flatRows = [];
    for (const group of groups || []) for (const row of group.rows || []) flatRows.push({ group, row });
    if (!Array.isArray(newState.rowLedger) || !newState.rowLedger.length) {
      newState.rowLedger = flatRows.map((_, index) => ({ id: String(index + 1), maxRacks: Math.max(1, Number(newState.settings?.maxRacksPerRow) || 16) }));
      newState.rowOverflow = 0;
    }
    flatRows.forEach((entry, index) => {
      const ledgerRow = (newState.rowLedger || [])[index];
      if (!entry.row.ledgerRowId) entry.row.ledgerRowId = ledgerRow && ledgerRow.id !== undefined ? String(ledgerRow.id) : String(index + 1);
    });
    let rowCounter = 0;
    let suCounter = 0;
    for (const group of groups) {
      group.rows.forEach((row, rowIndex) => {
        const letter = rowLetter(rowCounter++);
        row.code = letter;
        row.label = `${letter} 排`;
        row.index = rowIndex;
        if (group.tier === 'hac') row.suLabel = `SU${++suCounter}`;
        row.slots.forEach((slot, index) => {
          slot.code = `${letter}${String(index + 1).padStart(2, '0')}`;
          if (slot.rack) {
            slot.rack.rackCode = slot.code;
            if (row.suLabel) slot.rack.suLabel = row.suLabel;
          }
        });
      });
      if (group.tier === 'hac') {
        group.suRange = group.rows.map(row => row.suLabel).join('–');
        for (const rack of group.original || []) {
          rack.suSpan = group.suRange;
          if (rack.type === 'oob') rack.suLabel = group.suRange;
        }
      }
    }
    annotateNetworkRoles(newState);
    for (const rack of newState.racks) rack.equipmentSummary = equipmentTextFor(rack);
    newState.aislePlan = {
      schema: 'aolani.hot-aisle-plan/v4',
      sourceRevision: result && result.revision ? result.revision : newState.originRevision,
      groups,
      rowLength,
      rowOrder: 'RD Fig.35 cabinet order: Eth | OOB | GPU x7 | Sp-X x2; two rows share one hot aisle',
      rowPolicy: 'all hot-aisle rows, including aggregation and server racks, use the same rowLength',
      cduPlacement: 'not positioned; CDU count remains in inventory and validation',
      gapLabel: '热通道 / Hot Aisle Containment'
    };
    if (global.LayoutModel?.syncAislePlacement) global.LayoutModel.syncAislePlacement(newState);
    if (global.LayoutModel?.refreshRoomBounds && newState.backbone?.layoutKind !== 'b300') global.LayoutModel.refreshRoomBounds(newState);
    return newState;
  }

  global.HotAisleLayout = { compose, snapshotPlacement, groupByOrder, classifyComponent, equipmentTextFor, ratedPowerFor, pduCapacityFor: rdPduKw, roleCodeFor, roleDisplayLabel, annotateNetworkRoles, NETWORK_ROLE_LEGEND, ROLE_CODE_RE };
})(typeof window !== 'undefined' ? window : globalThis);
