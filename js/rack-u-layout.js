/* Rack elevation / U-position detail.

 * Generated AFTER the rack-level placement (which rack holds which devices) is
 * determined. It uses the cabinet U height, per-device U heights and documented
 * placement rules to lay each device onto U1..UN without overlapping.
 *
 * Placement rules:
 *  - GPU GB300 NVL72 rack: one 42U whole-rack device, centered (fills U1-U42 in 42U).
 *  - Few devices of one category (<=4 devices or <=25% of rack height), excluding
 *    OOB-only cabinets: keep the block vertically centered.
 *  - Otherwise classify devices by network role: management/OOB (MS/BS, OOB
 *    Leaf/Spine/Core, in-rack management) from top down; servers and east-west /
 *    north-south business network devices from bottom up; custom / special
 *    material centered when alone or stacked bottom-up when mixed. Overflow is
 *    reported, never overlapped.
 */
(function (global) {
  'use strict';

  const DEFAULT_RACK_U = 48;
  const GPU_RACK_U = 48;
  const RACK_MARGIN_U = 5;
  const DEVICE_GAP_U = 1;
  const ROW_PX = 12; // focus elevation U row height in px
  const MINI_ROW_PX = 3; // compact overview U row height in px
  const CATEGORY_META = {
    gpu: { label: 'GPU 整柜', color: '#8bcb45' },
    oob: { label: '管理网 / OOB（从上往下）', color: '#ffc46b' },
    network: { label: '东西/南北向网络（从下往上）', color: '#91bdff' },
    server: { label: '服务器', color: '#ff9c6e' },
    custom: { label: '特殊物料', color: '#e6b566' },
    other: { label: '其他设备', color: '#a8b4c7' },
    spare: { label: '预留', color: '#5b6c7b' }
  };
  const DEVICE_U_RULES = [
    { key: 'nvl72', match: 'GB300 / GB200 NVL72', u: 48, note: '整柜 48U（GB300 机柜固定 48U）' },
    { key: 'q3400', match: 'Q3400', u: 4, note: '4U' },
    { key: 'sn5610', match: 'SN5610 / SN5600', u: 2, note: '2U' },
    { key: 'sn4700', match: 'SN4700 / SN2201', u: 1, note: '1U' },
    { key: 'server', match: 'HPS / 普通服务器', u: 2, note: '默认 2U（常见机架式服务器规格）' },
    { key: 'custom', match: '特殊物料', u: null, note: '按 BOM 调整模板 u_height 字段' }
  ];
  const PLACEMENT_RULES = [
    { key: 'spacing', label: '相邻设备之间保留 1U 间隔；机柜底部与顶部各预留约 5U 运维空间' },
    { key: 'center', label: '扣除设备与间隔后空间充裕时，设备组整体尽量向机柜中部居中放置' },
    { key: 'server-u3', label: 'HPS / 普通服务器机柜：服务器自 U3 起连续向上排列；上方 S0 接入设备保持原上方位置，与服务器保持间距' },
    { key: 'few', label: '设备较少（≤4 台或 ≤25% 柜高）且同类：在 1U 间隔与上下留白后居中放置' },
    { key: 'oob', label: '管理网 / OOB 网络设备（MS*/BS*、OOB Leaf/Spine/Core、机架内管理口）：组内从上往下排列，整体按间隔与留白居中放置' },
    { key: 'classified', label: '设备较多 / 多类别：分类排列（服务器与东西/南北向网络 GS*/S*/border 从下往上、管理网/OOB 从上往下），保持 1U 间隔' },
    { key: 'gpu', label: 'GB300 NVL72：机柜固定 48U，48U 整柜占满 U1–U48（不适用间隔/留白）' },
    { key: 'custom', label: '特殊物料：按 1U 间隔和上下留白整体居中放置' },
    { key: 'overflow', label: '设备 U 高与 1U 间隔超出机柜可用空间：报 U 位不足，不重叠' }
  ];

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = value => Number(value || 0).toLocaleString('en-US');
  const num = value => { const x = Number(value); return Number.isFinite(x) ? x : 0; };

  function colorFor(category) {
    return (CATEGORY_META[category] || CATEGORY_META.other).color;
  }

  function resolveDeviceU(rack, component) {
    const explicit = Number(component?.uHeight ?? component?.u_height);
    if (Number.isFinite(explicit) && explicit >= 1) return Math.round(explicit);
    if (rack?.type === 'custom') {
      const custom = Number(rack.customUHeight);
      if (Number.isFinite(custom) && custom >= 1) return Math.round(custom);
    }
    const text = `${component?.model || ''} ${component?.label || ''}`.toUpperCase();
    if (text.includes('Q3400')) return 4;
    if (text.includes('SN5610') || text.includes('SN5600')) return 2;
    if (text.includes('SN4700') || text.includes('SN2201')) return 1;
    if ((text.includes('NVL72') && (text.includes('GB300') || text.includes('GB200'))) || text.includes('GB200')) return 48;
    if (/服务器|\bHPS\b|\bSERVER\b/.test(text)) return 2;
    return 1;
  }

  function resolveCategory(rack, component) {
    const label = String(component?.label || '');
    const model = String(component?.model || '');
    const text = `${label} ${model}`;
    // Classify by device role instead of cabinet type: mixed cabinets can hold
    // both business network (GS*/S*/border) and management/OOB (MS*/BS*) gear.
    const roleCode = String(component?.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(label, component?.role, rack?.type) : '') || '').trim().toUpperCase();
    if (/^(?:MS|BS)\d$/.test(roleCode)) return 'oob';
    if (/^(?:GS|S)\d$/.test(roleCode) || roleCode === 'BORDER') return 'network';
    // Fallbacks for labels without a role code.
    if (/\bOOB\b|OOB管理|管理网|管理口|管理\s*Leaf|管理\s*Spine|管理平面|服务器\s*\/\s*OBJ&CP\s*管理|SN2201(?:_M)?|机架内\s*TOR|随柜附带管理/i.test(text)) return 'oob';
    if (/Firewall|防火墙|Leaf|Spine|Switch|Core|Border|SN\d{4}|Q3400/i.test(text)) return 'network';
    if (/服务器|HPS|server/i.test(text) || rack?.type === 'hps' || rack?.type === 'app') return 'server';
    if (rack?.type === 'custom') return 'custom';
    if (rack?.type === 'spare') return 'spare';
    return 'other';
  }

  function componentDeviceName(component) {
    const label = String(component?.label || '').trim() || '设备';
    const model = String(component?.model || '').trim();
    if (!model || label.toLowerCase().includes(model.toLowerCase())) return label;
    return `${label}（${model}）`;
  }

  function compactDeviceName(rack, component, roleCode) {
    if (!roleCode) return componentDeviceName(component);
    const classified = global.HotAisleLayout?.classifyComponent ? global.HotAisleLayout.classifyComponent(rack?.type, component.label) : null;
    const model = String(classified?.model || component.model || '').trim();
    return model ? `${roleCode} · ${model}` : roleCode;
  }

  function expandDevices(rack) {
    if (!rack || rack.type === 'spare' || rack.type === 'cdu') return [];
    if (rack.type === 'gpu') {
      return [{
        label: 'GB300 NVL72 整柜', model: 'GB300 NVL72', role: 'GPU 计算整柜', category: 'gpu',
        uHeight: GPU_RACK_U, qty: 1, instance: 1, note: 'GB300 机柜固定 48U；整柜 48U，含 18×compute trays 与 2×SN2201 机柜内 TOR'
      }];
    }
    const items = [];
    for (let componentIndex = 0; componentIndex < (rack.components || []).length; componentIndex += 1) {
      const component = rack.components[componentIndex];
      const qty = Math.max(0, Math.round(Number(component.qty) || 0));
      if (!qty) continue;
      const unit = String(component.unit || '台');
      if (unit !== '台' && rack.type !== 'custom') continue;
      const uHeight = resolveDeviceU(rack, component);
      const category = resolveCategory(rack, component);
      const roleCode = String(component.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(component.label, component.role, rack.type) : ''));
      for (let index = 1; index <= qty; index += 1) {
        items.push({
          label: compactDeviceName(rack, component, roleCode),
          rawLabel: String(component.label || ''),
          model: String(component.model || ''),
          role: String(component.role || ''),
          roleCode,
          category,
          uHeight,
          qty,
          instance: index,
          componentIndex,
          sourceLabel: component.label || ''
        });
      }
    }
    return items;
  }

  function placementRecord(item, uStart, uEnd, ruleKey) {
    return { item, uStart, uEnd, uHeight: item.uHeight, category: item.category, ruleKey };
  }

  function planRack(rack, rackUInput, options = {}) {
    // GB300 GPU cabinets are fixed at 48U. Non-GPU cabinets follow the project
    // rack U height (default 48U, can be adjusted to 52/56/60U etc.).
    const isGpu = rack?.type === 'gpu';
    const rackU = isGpu
      ? GPU_RACK_U
      : Math.max(1, Math.round(Number(rackUInput) || Number(rack?.rackUHeight) || DEFAULT_RACK_U));
    const rackCode = options.code || rack?.rackCode || '';
    const items = expandDevices(rack);
    const totalRequiredU = items.reduce((sum, item) => sum + item.uHeight, 0);
    const warnings = [];
    const placements = [];
    const unplaced = [];
    // Explicit per-device U starts edited from RackLayout detail (array aligned to expandDevices items).
    if (Array.isArray(rack?.uStarts) && rack.uStarts.length === items.length) {
      const usedU = new Set();
      let valid = true;
      const manualPlacements = [];
      items.forEach((item, index) => {
        const start = Number(rack.uStarts[index]);
        const end = start + item.uHeight - 1;
        if (!Number.isInteger(start) || start < 1 || end > rackU) { valid = false; return; }
        for (let u = start; u <= end; u += 1) {
          if (usedU.has(u)) { valid = false; return; }
          usedU.add(u);
        }
        manualPlacements.push(placementRecord(item, start, end, 'manual'));
      });
      if (valid && manualPlacements.length === items.length) {
        const totalPlacedU = manualPlacements.reduce((sum, placement) => sum + placement.uHeight, 0);
        const startU = Math.min(...manualPlacements.map(placement => placement.uStart));
        const endU = Math.max(...manualPlacements.map(placement => placement.uEnd));
        return {
          rackId: rack?.id || null, rackCode, rackU, rack, items, placements: manualPlacements, unplaced: [], warnings: [],
          totalRequiredU, totalPlacedU, freeU: Math.max(0, rackU - totalPlacedU),
          strategy: 'manual', ruleKey: 'manual',
          ruleSummary: `手动调整 U 位（${items.length} 台 / ${totalRequiredU}U，U${startU}–U${endU}）`,
          deviceCount: items.length
        };
      }
    }
    const empty = {
      rackId: rack?.id || null, rackCode, rackU, rack, items, placements, unplaced, warnings,
      totalRequiredU: 0, totalPlacedU: 0, freeU: rackU, strategy: rack?.type === 'spare' ? 'spare' : 'empty',
      ruleKey: rack?.type === 'spare' ? 'spare' : 'empty',
      ruleSummary: rack?.type === 'spare' ? '预留扩容位：空柜，无设备' : '无设备',
      deviceCount: 0
    };
    if (!items.length) return empty;

    const categories = [...new Set(items.map(item => item.category))];
    const oobOnly = categories.length === 1 && categories[0] === 'oob';
    const few = items.length <= 4 || totalRequiredU <= Math.floor(rackU * 0.25);
    let strategy = 'classified';
    if (items.length === 1 && items[0].category === 'gpu') strategy = 'gpu';
    else if (categories.length === 1 && categories[0] === 'custom') strategy = 'custom';
    else if (categories.length === 1 && few && !oobOnly) strategy = 'centered';

    let ruleKey = strategy;
    let ruleSummary = '';
    let bottomMargin = 0;
    let topMargin = 0;
    let usedGap = DEVICE_GAP_U;
    let gapCompressed = false;

    if (strategy === 'gpu') {
      usedGap = 0;
      const item = items[0];
      const itemU = item?.uHeight || GPU_RACK_U;
      const start = totalRequiredU <= rackU ? Math.floor((rackU - totalRequiredU) / 2) + 1 : 1;
      if (item && start + itemU - 1 <= rackU) {
        placements.push(placementRecord(item, start, start + itemU - 1, 'gpu'));
        ruleSummary = start === 1 && itemU === rackU
          ? `GPU 整柜 ${itemU}U 占满 ${rackU}U 机柜（U1–U${rackU}）`
          : `GPU 整柜 ${itemU}U 居中放置（U${start}–U${start + itemU - 1}，机柜 ${rackU}U）`;
      } else {
        if (item) unplaced.push({ item, reason: 'U 位不足' });
        ruleSummary = `GPU 整柜 ${itemU}U 无法放入当前机柜 U 高`;
      }
    } else {
      const bottomOrder = ['server', 'network', 'custom', 'other', 'gpu'];
      const known = new Set([...bottomOrder, 'oob']);
      const bottomItems = [];
      for (const category of bottomOrder) bottomItems.push(...items.filter(item => item.category === category));
      bottomItems.push(...items.filter(item => !known.has(item.category)));
      const oobItems = items.filter(item => item.category === 'oob');
      const ordered = [...bottomItems, ...oobItems.slice().reverse()];
      const gapCount = Math.max(0, ordered.length - 1);
      const strictBlock = totalRequiredU + gapCount * DEVICE_GAP_U;
      const compactBlock = totalRequiredU;
      let chosenGap = DEVICE_GAP_U;
      let fittedItems = ordered;
      let unplacedOrdered = [];
      if (strictBlock <= rackU - RACK_MARGIN_U * 2) {
        chosenGap = DEVICE_GAP_U;
      } else if (compactBlock <= rackU - RACK_MARGIN_U * 2) {
        chosenGap = 0;
      } else if (strictBlock <= rackU) {
        chosenGap = DEVICE_GAP_U;
      } else if (compactBlock <= rackU) {
        chosenGap = 0;
      } else {
        let used = 0;
        fittedItems = [];
        for (const item of ordered) {
          const addition = item.uHeight + (fittedItems.length ? DEVICE_GAP_U : 0);
          if (used + addition > rackU) break;
          used += addition;
          fittedItems.push(item);
        }
        unplacedOrdered = ordered.slice(fittedItems.length)
          .slice()
          .sort((a, b) => items.indexOf(a) - items.indexOf(b));
      }
      const fittedSet = new Set(fittedItems);
      const used = totalRequiredU - unplacedOrdered.reduce((sum, item) => sum + item.uHeight, 0) + Math.max(0, fittedItems.length - 1) * chosenGap;
      const remaining = Math.max(0, rackU - used);
      bottomMargin = Math.floor(remaining / 2);
      topMargin = remaining - bottomMargin;
      let cursor = bottomMargin + 1;
      const positions = new Map();
      fittedItems.forEach((item, index) => {
        if (index > 0) cursor += chosenGap;
        positions.set(item, { start: cursor, end: cursor + item.uHeight - 1 });
        cursor += item.uHeight;
      });
      for (const item of items) {
        if (!fittedSet.has(item)) continue;
        const spot = positions.get(item);
        const key = item.category === 'oob' ? 'oob-top-down' : 'classified-bottom-up';
        placements.push(placementRecord(item, spot.start, spot.end, key));
      }
      unplacedOrdered.forEach(item => unplaced.push({ item, reason: 'U 位不足' }));
      usedGap = chosenGap;
      gapCompressed = chosenGap < DEVICE_GAP_U;

      const rangeText = range => `U${range.min}${range.min === range.max ? '' : `–U${range.max}`}`;
      const marginText = `设备间隔 ${usedGap}U${gapCompressed ? '（空间不足，已压缩间隔以保留全部设备与上下留白）' : ''}，下/上留白 ${bottomMargin}/${topMargin}U`;
      if (strategy === 'custom' || strategy === 'centered') {
        const startU = placements.length ? Math.min(...placements.map(p => p.uStart)) : 0;
        const endU = placements.length ? Math.max(...placements.map(p => p.uEnd)) : 0;
        if (strategy === 'custom') {
          ruleSummary = placements.length
            ? `特殊物料优先居中放置（${items.length} 台 / ${totalRequiredU}U，U${startU}–U${endU}；${marginText}）`
            : '特殊物料无法放入当前机柜 U 高';
        } else {
          ruleSummary = placements.length
            ? `设备数量不多，优先居中放置（${items.length} 台 / ${totalRequiredU}U，U${startU}–U${endU}；${marginText}）`
            : '设备无法放入当前机柜 U 高';
        }
      } else {
        const oobPlaced = placements.filter(p => p.category === 'oob');
        const ranges = {};
        for (const placement of placements) {
          if (placement.category === 'oob') continue;
          const category = placement.category;
          if (!ranges[category]) ranges[category] = { min: placement.uStart, max: placement.uEnd };
          else {
            ranges[category].min = Math.min(ranges[category].min, placement.uStart);
            ranges[category].max = Math.max(ranges[category].max, placement.uEnd);
          }
        }
        const parts = [];
        if (oobPlaced.length) {
          const min = Math.min(...oobPlaced.map(p => p.uStart));
          const max = Math.max(...oobPlaced.map(p => p.uEnd));
          parts.push(`管理网/OOB 从上往下（${rangeText({ min, max })}）`);
        }
        for (const category of bottomOrder) {
          if (!ranges[category]) continue;
          const label = category === 'server' ? '服务器' : category === 'network' ? '东西/南北向网络' : category === 'custom' ? '特殊物料' : CATEGORY_META[category]?.label || category;
          parts.push(`${label}从下往上（${rangeText(ranges[category])}）`);
        }
        if (parts.length === 1 && oobPlaced.length) {
          const min = Math.min(...oobPlaced.map(p => p.uStart));
          const max = Math.max(...oobPlaced.map(p => p.uEnd));
          ruleSummary = `管理网/OOB 设备从上往下放置（${rangeText({ min, max })}；${marginText}）`;
        } else {
          ruleSummary = parts.length
            ? `设备较多，分类放置：${parts.join('；')}（${marginText}）`
            : 'U 位不足，无可放置设备';
        }
      }
    }

    if (unplaced.length) {
      const missingU = unplaced.reduce((sum, item) => sum + item.item.uHeight, 0);
      const totalGapU = Math.max(0, items.length - 1) * DEVICE_GAP_U;
      const requiredWithGaps = totalRequiredU + totalGapU;
      warnings.push(`U 位不足：设备共需 ${totalRequiredU}U${totalGapU ? ` + ${totalGapU}U 间隔` : ''}（${requiredWithGaps}U），机柜仅 ${rackU}U；${unplaced.length} 台设备（${missingU}U）未放置。`);
      ruleSummary += `；U 位不足，${unplaced.length} 台 / ${missingU}U 未放置`;
    }

    // Fixed plan for HPS / CPU (ordinary server) cabinets: servers stack upward from
    // U3; network access devices stay at their existing above-server U position,
    // leaving a clear service gap between servers and the S0 access switch.
    if ((rack?.type === 'hps' || rack?.type === 'app') && placements.length && !unplaced.length) {
      const serverPlacements = placements.filter(p => p.category === 'server').sort((a, b) => a.uStart - b.uStart);
      const otherPlacements = placements.filter(p => p.category !== 'server');
      if (serverPlacements.length) {
        let cursor = 3;
        const moved = serverPlacements.map(p => {
          const next = { placement: p, start: cursor, end: cursor + p.uHeight - 1 };
          cursor += p.uHeight;
          return next;
        });
        const serverEnd = cursor - 1;
        const conflict = moved.some(item => item.end > rackU)
          || moved.some(item => otherPlacements.some(other => !(item.end < other.uStart || item.start > other.uEnd)));
        if (!conflict) {
          moved.forEach(item => { item.placement.uStart = item.start; item.placement.uEnd = item.end; });
          const firstStart = moved[0].start;
          const lastEnd = moved[moved.length - 1].end;
          const serverRange = `U${firstStart}–U${lastEnd}`;
          const networkPlacements = otherPlacements.filter(p => p.category === 'network');
          if (networkPlacements.length) {
            const netStart = Math.min(...networkPlacements.map(p => p.uStart));
            const netEnd = Math.max(...networkPlacements.map(p => p.uEnd));
            const netRange = netEnd > netStart ? `U${netStart}–U${netEnd}` : `U${netStart}`;
            ruleSummary = `服务器从 U3 起向上连续放置（${serverRange}）；上方接入设备保持 ${netRange}，与服务器间隔 ${netStart - serverEnd - 1}U`;
          } else {
            ruleSummary = `服务器从 U3 起向上连续放置（${serverRange}）；顶部留白 ${rackU - serverEnd}U`;
          }
        }
      }
    }

    const totalPlacedU = placements.reduce((sum, item) => sum + item.uHeight, 0);
    return {
      rackId: rack?.id || null, rackCode, rackU, rack, items, placements, unplaced, warnings,
      totalRequiredU, totalPlacedU, freeU: Math.max(0, rackU - totalPlacedU), strategy, ruleKey, ruleSummary,
      deviceGapU: usedGap,
      gapCompressed,
      deviceCount: items.length
    };
  }

  function rackTypeLabel(rack) {
    const map = { gpu: 'GPU 整柜', spx: '计算交换柜', eth: 'Eth 融合网络柜', oob: 'OOB 管理柜', core: '汇聚 / 核心网络柜', hps: 'HPS 存储柜', app: '普通服务器柜', spare: '预留柜', custom: '特殊物料柜', cdu: 'CDU' };
    return map[rack?.type] || rack?.type || '机柜';
  }

  function pduText(rack) {
    const pdu = Number(rack?.pduCapacityKw);
    return Number.isFinite(pdu) && pdu > 0 ? `${pdu} kW` : '待确认';
  }
  function powerText(rack) {
    const power = Number(rack?.power);
    return Number.isFinite(power) ? `${power} kW` : '待确认';
  }
  function equipmentSummary(rack) {
    return rack?.equipmentSummary || rack?.modelSummary || rackTypeLabel(rack);
  }
  function shortText(text, max = 28) {
    const value = String(text || '');
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  }
  function deviceTitle(plan, placement) {
    const item = placement.item;
    const code = plan.rackCode ? `${plan.rackCode} · ` : '';
    return `${code}${item.label}${item.qty > 1 ? `（${item.instance}/${item.qty}）` : ''}\nU${placement.uStart}${placement.uHeight > 1 ? `–U${placement.uEnd}` : ''} · ${item.uHeight}U · ${(CATEGORY_META[item.category] || CATEGORY_META.other).label}\n规则：${plan.ruleSummary}`;
  }
  function miniTitle(plan, placement) {
    const item = placement.item;
    return `${plan.rackCode ? `${plan.rackCode} · ` : ''}${item.label}${item.qty > 1 ? ` #${item.instance}` : ''} · U${placement.uStart}${placement.uHeight > 1 ? `–U${placement.uEnd}` : ''} · ${item.uHeight}U`;
  }

  function generate(state, options = {}) {
    const rackU = Math.max(1, Math.round(Number(options.rackUHeight ?? state?.siteConditions?.rackUHeight ?? state?.settings?.ruin) || DEFAULT_RACK_U));
    const groups = (state?.aislePlan?.groups || []).filter(group => group.hasAisle);
    const plans = new Map();
    const cards = [];
    for (const group of groups) {
      for (const row of group.rows || []) {
        for (const slot of row.slots || []) {
          if (!slot.rack) continue;
          const overrideU = slot.rack.type === 'gpu' ? GPU_RACK_U : (Number(slot.rack.rackUHeight) || rackU);
          const plan = planRack(slot.rack, overrideU, { code: slot.code });
          plans.set(slot.rack.id, plan);
          cards.push({ rack: slot.rack, slot, row, group, plan });
        }
      }
    }
    if (!cards.length) {
      for (const rack of state?.racks || []) {
        if (rack.type === 'cdu') continue;
        const overrideU = rack.type === 'gpu' ? GPU_RACK_U : (Number(rack.rackUHeight) || rackU);
        const plan = planRack(rack, overrideU, { code: rack.rackCode });
        plans.set(rack.id, plan);
        cards.push({ rack, slot: { code: rack.rackCode || rack.id, rack }, row: null, group: null, plan });
      }
    }
    return { rackU, gpuRackU: GPU_RACK_U, groups, plans, cards };
  }

  function deviceBlocks(plan, mode) {
    const rowVar = mode === 'mini' ? 'var(--rl-mini-row)' : 'var(--rl-u-row)';
    return plan.placements.map(placement => {
      const color = colorFor(placement.category);
      const top = `calc((${plan.rackU} - ${placement.uEnd}) * ${rowVar})`;
      const height = `calc(${placement.uHeight} * ${rowVar} - 1px)`;
      const style = `top:${top};height:${height};--u-color:${color}`;
      const meta = mode === 'mini'
        ? `<span class="rl-u-mini-device" data-u-category="${esc(placement.category)}" data-u-start="${placement.uStart}" data-u-end="${placement.uEnd}" data-u-height="${placement.uHeight}" data-u-role-code="${esc(placement.item.roleCode || '')}" style="${style}" title="${esc(miniTitle(plan, placement))}"></span>`
        : `<div class="rl-u-device rl-u-device--${esc(placement.category)}" data-u-category="${esc(placement.category)}" data-u-start="${placement.uStart}" data-u-end="${placement.uEnd}" data-u-height="${placement.uHeight}" data-u-role-code="${esc(placement.item.roleCode || '')}" style="${style}" title="${esc(deviceTitle(plan, placement))}"><span class="rl-u-device-name">${esc(shortText(placement.item.label, placement.uHeight <= 1 ? 18 : 26))}${placement.item.qty > 1 ? ` #${placement.item.instance}` : ''}</span><span class="rl-u-device-range">U${placement.uStart}${placement.uHeight > 1 ? `–U${placement.uEnd}` : ''} · ${placement.uHeight}U</span></div>`;
      return meta;
    }).join('');
  }

  function axisHtml(plan) {
    const labels = [];
    for (let i = 0; i < plan.rackU; i += 1) {
      const u = plan.rackU - i;
      labels.push(`<span style="top:${i * ROW_PX}px">${u}</span>`);
    }
    return labels.join('');
  }

  function focusRackHtml(entry) {
    const { rack, slot, plan } = entry;
    const code = slot.code || rack.rackCode || rack.id;
    const ok = !plan.unplaced.length && !plan.warnings.length;
    const listItems = plan.placements.map(placement => {
      const item = placement.item;
      const cat = (CATEGORY_META[placement.category] || CATEGORY_META.other).label;
      return `<li><i class="rl-u-dot" style="--u-color:${colorFor(placement.category)}"></i><span class="rl-u-list-u">U${placement.uStart}${placement.uHeight > 1 ? `–U${placement.uEnd}` : ''}（${item.uHeight}U）</span><span class="rl-u-list-name"${item.roleCode ? ` data-u-role-code="${esc(item.roleCode)}"` : ''}>${esc(item.label)}${item.qty > 1 ? ` #${item.instance}/${item.qty}` : ''}</span><span class="rl-u-list-cat">${esc(cat)}</span></li>`;
    }).join('');
    const unplacedItems = plan.unplaced.map(entryUnplaced => `<li class="rl-u-list-unplaced"><span class="rl-u-list-u">未放置</span><span class="rl-u-list-name">${esc(entryUnplaced.item.label)}（${entryUnplaced.item.uHeight}U）</span><span class="rl-u-list-cat">${esc(entryUnplaced.reason || 'U 位不足')}</span></li>`).join('');
    const warnings = plan.warnings.map(text => `<p class="rl-u-warning">${esc(text)}</p>`).join('');
    return `<section class="rl-u-focus" data-u-focus="1" data-u-rack-id="${esc(rack.id)}" data-u-rack-code="${esc(code)}" data-u-rack-height="${plan.rackU}" data-u-strategy="${esc(plan.strategy)}">
      <div class="rl-u-focus-head">
        <div><span class="eyebrow">CURRENT RACK · 机柜内部 U 位详图</span><h4>${esc(code)} · ${esc(rack.id)} · ${esc(rackTypeLabel(rack))}</h4></div>
        <div class="rl-u-focus-badges"><span class="rl-u-badge">机柜 U 高 ${plan.rackU}U</span><span class="rl-u-badge ${ok ? 'ok' : 'warn'}">已用 ${plan.totalPlacedU}/${plan.rackU}U · 空闲 ${plan.freeU}U</span><span class="rl-u-badge">设备 ${plan.deviceCount} 台</span></div>
      </div>
      <div class="rl-u-focus-body">
        <div class="rl-u-focus-elev">
          <div class="rl-u-elev" style="--rl-u-row:${ROW_PX}px;--rl-u-height:${plan.rackU}">
            <div class="rl-u-axis" style="height:calc(${plan.rackU} * ${ROW_PX}px)">${axisHtml(plan)}</div>
            <div class="rl-u-slots" style="height:calc(${plan.rackU} * ${ROW_PX}px)">${deviceBlocks(plan, 'focus')}</div>
          </div>
          <div class="rl-u-axis-caption">U${plan.rackU}（顶）→ U1（底） · 每格 1U</div>
        </div>
        <div class="rl-u-focus-side">
          <div class="rl-u-fields">
            <div><span>机柜编号</span><b>${esc(code)}</b></div>
            <div><span>设备信息</span><b>${esc(equipmentSummary(rack))}</b></div>
            <div><span>额定功率</span><b>${esc(powerText(rack))}</b></div>
            <div><span>PDU功率</span><b>${esc(pduText(rack))}</b></div>
          </div>
          <p class="rl-u-rule-note"><strong>放置规则：</strong>${esc(plan.ruleSummary)}</p>
          ${warnings}
          <div class="rl-u-device-list"><h5>逐 U 设备清单（${plan.placements.length + plan.unplaced.length} 台）</h5>${listItems || unplacedItems ? `<ul>${listItems}${unplacedItems}</ul>` : '<p class="rl-u-empty-note">该机柜无设备（预留/空柜）。</p>'}</div>
        </div>
      </div>
    </section>`;
  }

  function miniCardHtml(entry, selectedId) {
    const { rack, slot, row, plan } = entry;
    const code = slot.code || rack.rackCode || rack.id;
    const selected = rack.id === selectedId;
    const reserved = !rack || rack.__placeholder;
    return `<article class="rl-u-card${selected ? ' is-selected' : ''}" data-rack-id="${esc(rack.id)}" data-rack-type="${esc(rack.type)}" data-u-card-code="${esc(code)}" data-u-strategy="${esc(plan.strategy)}" tabindex="0" aria-label="${esc(code)} ${esc(equipmentSummary(rack))} 机柜内部 U 位">
      <div class="rl-u-card-head"><strong>${esc(code)}</strong><span>${esc(rackTypeLabel(rack))}${row ? ` · ${esc(row.label)}` : ''}</span><em>${plan.totalPlacedU}/${plan.rackU}U</em></div>
      <div class="rl-u-mini" style="--rl-mini-row:${MINI_ROW_PX}px;--rl-mini-height:${plan.rackU}">
        <div class="rl-u-mini-axis"><span>${plan.rackU}U</span><span>1U</span></div>
        <div class="rl-u-mini-slots" title="${esc(code)} · ${esc(equipmentSummary(rack))}">${deviceBlocks(plan, 'mini')}</div>
      </div>
      <div class="rl-u-card-name" title="${esc(equipmentSummary(rack))}">${esc(shortText(equipmentSummary(rack), 32))}</div>
      <div class="rl-u-card-power"><span>额定功率 ${esc(powerText(rack))}</span><span>PDU功率 ${esc(pduText(rack))}</span></div>
    </article>`;
  }

  function ruleBarHtml(state, generated) {
    const cards = generated.cards;
    const totalDevices = cards.reduce((sum, entry) => sum + entry.plan.deviceCount, 0);
    const totalPlacedU = cards.reduce((sum, entry) => sum + entry.plan.totalPlacedU, 0);
    const overflow = cards.filter(entry => entry.plan.unplaced.length).length;
    const legend = Object.entries(CATEGORY_META).map(([key, meta]) => `<span class="rl-u-legend-item"><i class="rl-u-dot" style="--u-color:${meta.color}"></i>${esc(meta.label)}</span>`).join('');
    const deviceRules = DEVICE_U_RULES.map(rule => rule.u ? `${rule.match} → ${rule.u}U` : `${rule.match} → ${rule.note}`).join(' · ');
    const roleLegend = (global.HotAisleLayout?.NETWORK_ROLE_LEGEND || ['GS0 东西向接入 Leaf', 'GS1 东西向 Spine', 'GS2 东西向 SuperSpine/Core', 'S0 南北向接入 Leaf', 'S1 南北向 Spine', 'S2 南北向 Core', 'border Border Leaf', 'MS0/MS1/MS2 OOB网络设备接入/汇聚/核心', 'BS0/BS1/BS2 服务器管理口接入/汇聚/核心']).join(' · ');
    const uHeightLabel = generated.rackU === GPU_RACK_U
      ? `机柜 U 高：默认 ${generated.rackU}U · GB300 固定 ${GPU_RACK_U}U`
      : `机柜 U 高：其他机柜 ${generated.rackU}U · GB300 固定 ${GPU_RACK_U}U`;
    return `<div class="rl-u-rules-bar">
      <div class="rl-u-rules-line"><strong>${uHeightLabel}</strong><span>已生成 ${cards.length} 台机柜 · 设备 ${n(totalDevices)} 台 · 已用 U 位合计 ${n(totalPlacedU)}U${overflow ? ` · ${overflow} 台机柜 U 位不足` : ''}</span></div>
      <div class="rl-u-rules-line"><b>放置规则：</b><span>${PLACEMENT_RULES.map(rule => esc(rule.label)).join('；')}</span></div>
      <div class="rl-u-rules-line"><b>设备 U 高：</b><span>${esc(deviceRules)}</span></div>
      <div class="rl-u-rules-line"><b>网络角色：</b><span>${esc(roleLegend)}</span></div>
      <div class="rl-u-rules-legend">${legend}</div>
    </div>`;
  }

  function html(state, options = {}) {
    if (!state || !state.aislePlan) return '<div class="rl-u-empty">当前没有可生成 U 位落位的机柜布局。</div>';
    const generated = generate(state, options);
    if (!generated.cards.length) return '<div class="rl-u-empty">当前布局没有可展示的机柜。</div>';
    const selectedId = options.selectedId || '';
    let focus = selectedId ? generated.cards.find(entry => entry.rack.id === selectedId) : null;
    if (!focus) focus = generated.cards.find(entry => entry.rack.type === 'gpu') || generated.cards[0];
    const focusHtml = focusRackHtml(focus);

    const groups = generated.groups;
    const hallCounts = new Map();
    for (const group of groups) {
      const hall = group.siteHallCode || '';
      if (!hall) continue;
      const stat = hallCounts.get(hall) || { blocks: 0, columns: 0 };
      stat.blocks += 1;
      stat.columns += 2;
      hallCounts.set(hall, stat);
    }
    const showHallDivider = hallCounts.size > 1;
    let overview = '<div class="rl-u-overview">';
    overview += '<div class="rl-u-overview-head"><h4>全部机柜内部 U 位总览</h4><p>按 Data Hall / 热通道块编排；每个机柜为独立 U 位缩略图，点击任一机柜在上方展开逐 U 大图并同步右侧设备清单。</p></div>';
    let lastHall = '';
    for (const group of groups) {
      if (showHallDivider && group.siteHallCode && group.siteHallCode !== lastHall) {
        const stat = hallCounts.get(group.siteHallCode) || { blocks: 0, columns: 0 };
        overview += `<div class="rl-u-hall-divider" data-u-hall="${esc(group.siteHallCode)}"><strong>Data Hall ${esc(group.siteHallCode)}</strong><span>${stat.blocks} 个热通道块 / ${stat.columns} 列 · GB300 固定 48U / 其他机柜 ${generated.rackU}U，排号从 A 排开始</span></div>`;
        lastHall = group.siteHallCode;
      }
      const groupTitle = group.label === group.id ? group.id : `${group.id} · ${group.label}`;
      const planForCount = generated.cards.filter(entry => entry.group?.id === group.id);
      const rackCount = planForCount.filter(entry => entry.rack && entry.rack.type !== 'spare').length;
      const spareCount = planForCount.filter(entry => entry.rack && entry.rack.type === 'spare').length;
      const planSlots = (group.rows[0]?.slots || []).filter(slot => !slot.available).length;
      const rowCapacity = Math.max(planSlots, ...(group.rows || []).map(row => (row.slots || []).length));
      const capacityNote = rowCapacity > planSlots ? `（机房每列 ${rowCapacity} 柜位，空闲 ${rowCapacity - planSlots} 个）` : '';
      const freeRange = (row) => {
        const codes = (row?.slots || []).filter(slot => slot.available).map(slot => slot.code).filter(Boolean);
        return codes.length ? `${codes[0]}–${codes[codes.length - 1]}（${codes.length} 个）` : '';
      };
      const freeNote = rowCapacity > planSlots
        ? `<div class="rl-u-free-note">机房空闲柜位（不占 BOM，可后续编辑/扩容）：左列 ${esc(freeRange(group.rows[0]))}${group.rows[1] && freeRange(group.rows[1]) ? ` / 右列 ${esc(freeRange(group.rows[1]))}` : ''}</div>`
        : '';
      overview += `<section class="rl-u-block" data-u-group="${esc(group.id)}"><div class="rl-u-block-head"><h4>${esc(groupTitle)}</h4><span>${group.siteHallCode ? `${esc(group.siteHallCode)} · ` : ''}${esc(group.rows[0].label)} / ${esc(group.rows[1].label)} · ${planSlots} 规划柜位/排${capacityNote} · 机柜 ${rackCount}${spareCount ? ` + 预留 ${spareCount}` : ''} · U 高 ${generated.rackU}U</span></div>${freeNote}<div class="rl-u-cards">`;
      for (const row of group.rows || []) {
        for (const slot of row.slots || []) {
          if (slot.available || slot.blocked) continue;
          if (slot.placeholder || !slot.rack) {
            const placeholderRank = generated.rackU;
            overview += `<article class="rl-u-card rl-u-card--reserved" data-u-card-code="${esc(slot.code || '')}" title="${esc(slot.code || '')} 预留位（非采购，无设备）"><div class="rl-u-card-head"><strong>${esc(slot.code || '')}</strong><span>预留位</span><em>0/${placeholderRank}U</em></div><div class="rl-u-reserved-frame" style="height:calc(${placeholderRank} * ${MINI_ROW_PX}px + 8px)"><span>预留位（非采购）</span></div><div class="rl-u-card-name">预留位（非采购）</div><div class="rl-u-card-power"><span>额定功率 —</span><span>PDU功率 —</span></div></article>`;
            continue;
          }
          const entry = generated.cards.find(item => item.rack.id === slot.rack.id && item.group?.id === group.id);
          if (entry) overview += miniCardHtml(entry, focus.rack.id);
        }
      }
      overview += '</div></section>';
    }
    overview += '</div>';
    return `<div class="rl-u-plan" data-u-rack-height="${generated.rackU}">${ruleBarHtml(state, generated)}${focusHtml}${overview}</div>`;
  }

  global.RackULayout = {
    DEFAULT_RACK_U, GPU_RACK_U, RACK_MARGIN_U, DEVICE_GAP_U, ROW_PX, MINI_ROW_PX, CATEGORY_META, DEVICE_U_RULES, PLACEMENT_RULES,
    resolveDeviceU, resolveCategory, expandDevices, planRack, generate, html
  };
})(typeof window !== 'undefined' ? window : globalThis);
