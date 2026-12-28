/* RD-style GB300 hot-aisle rendering.
 * Screen: crisp HTML/CSS portrait rack cards (native font sizes, no whole-plan
 * scaling). Export: SVG with the same portrait rack cards and uniform row length.
 * One hot aisle = two opposing rack rows. CDU is counted but not positioned.
 */
(function (global) {
  'use strict';

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (text, length) => {
    const clean = String(text || '');
    return clean.length <= length ? clean : clean.slice(0, Math.max(1, length - 1)) + '…';
  };

  function conciseComponent(component) {
    const text = String(component.label || '');
    let label = '设备';
    if (/^GPU/i.test(text)) label = 'GPU';
    else if (/compute trays/i.test(text)) label = 'TRAY';
    else if (/SN2201_M/.test(text)) label = 'TOR';
    else if (/BF3240/.test(text)) label = 'BF3';
    else if (/CI Leaf/i.test(text)) label = 'CI Leaf';
    else if (/CI Spine/i.test(text)) label = 'CI Spine';
    else if (/HPS Leaf/i.test(text)) label = 'HP Leaf';
    else if (/Control Leaf/i.test(text)) label = 'CP Leaf';
    else if (/HPS 服务器/.test(text)) label = 'HPS';
    else if (/普通服务器/.test(text)) label = 'SRV';
    else if (/Leaf/i.test(text)) label = 'Leaf';
    else if (/SuperSpine|Spine/i.test(text)) label = 'Spine';
    else if (/Border/i.test(text)) label = 'Border';
    else if (/CDU/i.test(text)) label = 'CDU';
    return `${label} ×${Number(component.qty || 0).toLocaleString('en-US')}`;
  }

  function slotTitle(slot) {
    const rack = slot.rack || {};
    if (slot.blocked === true) return `${slot.code || ''} · 不可落位位置（上传规划中标记为黑色，不能放置机柜）`;
    if (slot.actualCabinet === true && !slot.rack) {
      return `${slot.code || ''} · 实际机柜（未配设备，计入资产表 Rack，无设备 RackSpace；不计入 BOM 设备）`;
    }
    if (slot.placeholder === true) {
      if (slot.available === true) return `${slot.code || ''} · 空闲柜位（机房每列剩余柜位，规划未使用，不计入 BOM / 非采购，可后续编辑/扩容）`;
      return `${slot.label || '预留'} · ${slot.detail || '对称预留空位，不计入 BOM / 非采购设备'}`;
    }
    return `${slot.code || rack.rackCode || ''} · ${rack.id} · ${rack.label}\n设备信息：${rack.equipmentSummary || rack.modelSummary || ''}\n设备额定：${rack.power ?? 0} kW · PDU：${powerLabel(rack)}\n${rack.source || ''}\n${(rack.components || []).map(part => `${part.roleCode ? `[${part.roleCode}] ` : ''}${part.label}: ${part.qty} ${part.unit || ''}${part.role ? `（${part.role}）` : ''}`).join('；')}`;
  }

  function rackSummary(rack) {
    const count = Number(rack?.member) || 0;
    if (!rack) return '';
    if (rack.type === 'gpu') return `${count} GPU`;
    if (['spx', 'eth', 'oob', 'core'].includes(rack.type)) return `${count} 台交换机`;
    if (rack.type === 'hps') return `${count} 台 HPS 服务器`;
    if (rack.type === 'app') return `${count} 台普通服务器`;
    if (rack.type === 'spare') return '扩容预留位';
    return `${count} 台设备`;
  }

  function powerLabel(rack) {
    const pdu = Number(rack?.pduCapacityKw);
    return Number.isFinite(pdu) && pdu > 0 ? `${pdu} kW` : 'RD未标注';
  }

  function ratedPowerText(rack) {
    return rack.powerSource === 'pending-node-power' ? '待确认' : `${rack.power ?? 0} kW`;
  }

  function uniqueGroups(plan, groupId) {
    return groupId ? (plan.groups || []).filter(group => group.id === groupId) : plan.groups || [];
  }

  /* ---------------------------------------------------------------------------
   * On-screen HTML/CSS cards. Selected rack and data-rack-* attributes mirror
   * the SVG groups so existing select / inspector / drag handlers keep working.
   * ------------------------------------------------------------------------- */
  function htmlSlot(slot, selected, gridColumn, gridRow, context = {}) {
    const reserved = slot.placeholder === true;
    const rack = slot.rack || {};
    const chosen = !reserved && selected && selected.id === rack.id;
    const title = slotTitle(slot);
    const marker = `data-slot-type="${esc(slot.type)}"`;
    const position = `grid-column:${gridColumn};grid-row:${gridRow}`;
    const slotMeta = `data-ha-group="${esc(context.groupId || '')}" data-ha-row-index="${esc(context.rowIndex ?? '')}" data-ha-slot-index="${esc(context.slotIndex ?? '')}"`;
    if (reserved) {
      const actualCabinet = slot.actualCabinet === true;
      const available = slot.available === true;
      const blocked = slot.blocked === true;
      const extra = blocked ? ' ha-rack--blocked' : (actualCabinet ? ' ha-rack--actual-cabinet' : (available ? ' ha-rack--free' : ''));
      const label = blocked ? '不可落位（黑色标记）' : (actualCabinet ? '实际机柜（未配设备）' : (available ? '空闲柜位（机房预留）' : '预留位（非采购）'));
      const aria = actualCabinet
        ? `${slot.code || ''} 实际机柜，未配设备，计入资产表 Rack`
        : (available
          ? `${slot.code || ''} 空闲柜位，机房每列剩余柜位，规划未使用，非采购设备，可后续编辑/扩容`
          : `${slot.code || ''} ${slot.label || '预留'}，预留位，非采购设备`);
      return `<div class="ha-rack ha-rack--reserved${extra}" style="${position}" role="img" aria-label="${esc(aria)}" ${marker} ${slotMeta} ${actualCabinet ? 'data-actual-cabinet="true"' : (available ? 'data-free-slot="true"' : 'data-reserved-slot="true"')} data-slot-code="${esc(slot.code || '')}" title="${esc(title)}">
        <span class="ha-fields"><span class="ha-field"><span class="ha-field-label">机柜编号</span><span class="ha-rack-code">${esc(slot.code || '')}</span></span><span class="ha-field ha-field--equip"><span class="ha-field-label">设备信息</span><span class="ha-rack-equip">${esc(label)}</span></span></span>
      </div>`;
    }
    const code = slot.code || rack.rackCode || '';
    return `<button type="button" class="ha-rack${chosen ? ' is-selected' : ''}" style="--rack-color:${esc(rack.color || '#8bcb45')};${position}" title="${esc(title)}" aria-label="${esc(rack.id)}, ${esc(rack.label)}" ${marker} ${slotMeta} data-rack-id="${esc(rack.id)}" data-rack-row="${esc(rack.rowId)}" data-row-id="${esc(rack.rowId)}" data-rack-room="${esc(rack.roomId)}" data-rack-position="${esc(rack.position)}" data-rack-type="${esc(rack.type)}" data-rack-code="${esc(code)}">
      <span class="ha-fields">
        <span class="ha-field"><span class="ha-field-label">机柜编号</span><span class="ha-rack-code">${esc(code)}</span></span>
        <span class="ha-field ha-field--equip"><span class="ha-field-label">设备信息</span><span class="ha-rack-equip">${esc(rack.equipmentSummary || rack.modelSummary || rackSummary(rack))}</span></span>
        <span class="ha-field"><span class="ha-field-label">额定功率</span><span class="ha-rack-rated">${esc(ratedPowerText(rack))}</span></span>
        <span class="ha-field"><span class="ha-field-label">PDU功率</span><span class="ha-rack-pdu">${esc(powerLabel(rack))}</span></span>
      </span>
    </button>`;
  }

  function html(state, selected, compact, groupId) {
    const plan = state.aislePlan || {};
    const groups = uniqueGroups(plan, groupId);
    if (!groups.length) return '<div class="ha-plan ha-plan--empty">没有可显示的机柜布局</div>';
    const planRowLength = Number(plan.rowLength) || Math.max(1, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const renderLength = Math.max(planRowLength, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const capacity = Math.max(renderLength, Number(plan.rowCapacity) || renderLength);
    const freeSlots = Math.max(0, capacity - planRowLength);
    const aisleMm = Number(state.settings.aisleMm) || 1500;
    const perRowLabel = freeSlots ? `${planRowLength} 规划柜位/排（机房每列 ${capacity} 柜位，空闲 ${freeSlots}）` : `${planRowLength} 柜位/排`;
    const groupHeading = group => {
      const base = group.tier === 'hac'
        ? `2 排 × ${perRowLabel} · 共享 1 个热通道 · 另计 ${group.cduCount ?? 0} 台 CDU（不排位置）`
        : `2 排 × ${perRowLabel} · 共享 1 个热通道 · 配套区（只读，汇聚 / 存储 / 服务器）`;
      const hall = group.siteHallCode ? `${group.siteHallCode} · ` : '';
      return hall + (group.suRange ? `${group.suRange} · ${base}` : base);
    };
    const allGroups = plan.groups || [];
    const hallStats = new Map();
    for (const group of allGroups) {
      const code = group.siteHallCode;
      if (!code) continue;
      const stat = hallStats.get(code) || { blocks: 0, columns: 0, rowStart: '', rowEnd: '' };
      stat.blocks += 1;
      stat.columns += 2;
      if (!stat.rowStart) stat.rowStart = group.rows[0]?.code || '';
      stat.rowEnd = group.rows[1]?.code || stat.rowEnd;
      hallStats.set(code, stat);
    }
    const showHallDivider = hallStats.size > 1;
    let out = `<div class="ha-plan${compact ? ' ha-plan--compact' : ''}${groupId ? ' ha-plan--zoom' : ''}" data-hot-aisle-version="v4">`;
    const capacityNote = freeSlots ? ` · 机房每列 <b>${capacity}</b> 个柜位，剩余 <b>${freeSlots}</b> 个空闲柜位已标注（不占 BOM，可后续编辑/扩容）` : '';
    const rowUnit = freeSlots ? '个规划柜位' : '个柜位';
    out += `<div class="ha-plan-head"><div><h3>${esc(state.settings.roomName)} · GB300 热通道机柜行</h3><p>整条热通道竖向排列：左右两列机柜共享中间竖向热通道 · 所有热通道统一每排 <b>${planRowLength}</b> ${rowUnit}（含汇聚层、存储和其他服务器）${capacityNote} · CDU 只计数量，不排位置${showHallDivider ? ' · 多 Data Hall 时每个机房排号从 A 排重新开始' : ''}</p></div><div class="ha-plan-meta">${Number(state.settings.widthMm).toLocaleString('en-US')} × ${Number(state.settings.depthMm).toLocaleString('en-US')} mm · ${Number(state.settings.sitePowerMw).toLocaleString('en-US')} MW IT</div></div>`;
    out += '<div class="ha-plan-grid">';
    let lastHall = null;
    for (const group of groups) {
      if (showHallDivider && group.siteHallCode && group.siteHallCode !== lastHall) {
        const stat = hallStats.get(group.siteHallCode) || { blocks: 0, columns: 0, rowStart: '', rowEnd: '' };
        out += `<div class="ha-hall-divider" data-ha-hall="${esc(group.siteHallCode)}"><strong>Data Hall ${esc(group.siteHallCode)}</strong><span>${stat.blocks} 个热通道块 / ${stat.columns} 列 · 排号 ${esc(stat.rowStart)}–${esc(stat.rowEnd)}（本机房从 A 排重新开始）</span></div>`;
        lastHall = group.siteHallCode;
      }
      out += `<section class="ha-block" data-ha-group="${esc(group.id)}"><div class="ha-block-head"><h4>${esc(group.label)}</h4><span class="ha-block-meta">${groupHeading(group)}</span></div>`;
      out += `<div class="ha-vgrid" style="--ha-rows:${renderLength}"><div class="ha-vhead" style="grid-column:1;grid-row:1">${esc(group.rows[0].label)} · 左列${group.rows[0].suLabel ? ` · ${esc(group.rows[0].suLabel)}` : ''}</div><div class="ha-vhead ha-vhead--aisle" style="grid-column:2;grid-row:1">热通道</div><div class="ha-vhead" style="grid-column:3;grid-row:1">${esc(group.rows[1].label)} · 右列${group.rows[1].suLabel ? ` · ${esc(group.rows[1].suLabel)}` : ''}</div>`;
      for (let i = 0; i < renderLength; i += 1) {
        if (group.rows[0]?.slots[i]) out += htmlSlot(group.rows[0].slots[i], selected, 1, i + 2, { groupId: group.id, rowIndex: 0, slotIndex: i });
        if (group.rows[1]?.slots[i]) out += htmlSlot(group.rows[1].slots[i], selected, 3, i + 2, { groupId: group.id, rowIndex: 1, slotIndex: i });
      }
      out += `<div class="ha-aisle ha-aisle--vertical" style="grid-column:2;grid-row:2 / span ${renderLength}">热通道 / Hot Aisle Containment · ${aisleMm.toLocaleString('en-US')} mm · 左右排共享</div>`;
      out += '</div></section>';
    }
    out += '</div>';
    out += `<p class="ha-plan-note">整个热通道块竖放（左列 / 右列）· 机柜编号由系统按行列生成（A01、A02…）· ${freeSlots ? `前 ${planRowLength} 个为规划柜位，其余 ${freeSlots} 个浅色虚线格为机房剩余空闲柜位（不占 BOM，可后续编辑/扩容）· ` : ''}带“预留”的格子仅作占位，不计入 BOM · 点击任一机柜在右侧查看完整设备清单 · PDU 功率未提供的项目待工程确认。</p></div>`;
    return out;
  }

  /* ---------------------------------------------------------------------------
   * Exported SVG: portrait rack cards, uniform row length across all blocks.
   * ------------------------------------------------------------------------- */
  function drawSlot(slot, x, y, w, selected, rowH, context = {}) {
    const rack = slot.rack || {};
    const reserved = slot.placeholder === true;
    const actualCabinet = slot.actualCabinet === true && !slot.rack;
    const available = reserved && slot.available === true;
    const blocked = slot.blocked === true;
    const label = reserved ? (blocked ? '不可落位' : (actualCabinet ? '实际机柜（未配设备）' : (available ? '空闲柜位' : (slot.label || '预留')))) : rack.label;
    const chosen = !reserved && selected && selected.id === rack.id;
    const marker = `data-slot-type="${esc(slot.type)}"`;
    const slotMeta = `data-ha-group="${esc(context.groupId || '')}" data-ha-row-index="${esc(context.rowIndex ?? '')}" data-ha-slot-index="${esc(context.slotIndex ?? '')}"`;
    const identity = reserved
      ? `class="rl-placeholder${actualCabinet ? ' rl-placeholder--actual' : (available ? ' rl-placeholder--free' : '')}" role="img" aria-label="${esc(label)}，${actualCabinet ? '实际机柜，未配设备，计入资产表 Rack' : (available ? '机房每列剩余空闲柜位，非采购设备，可后续编辑/扩容' : '预留位，非采购设备')}" ${marker} ${slotMeta} ${actualCabinet ? 'data-actual-cabinet="true"' : (available ? 'data-free-slot="true"' : 'data-reserved-slot="true"')}`
      : `class="rl-real-rack" tabindex="0" role="button" aria-label="${esc(rack.id)}, ${esc(rack.label)}" ${marker} ${slotMeta} data-rack-id="${esc(rack.id)}" data-row-id="${esc(rack.rowId)}" data-rack-row="${esc(rack.rowId)}" data-rack-room="${esc(rack.roomId)}" data-rack-position="${esc(rack.position)}" data-rack-type="${esc(rack.type)}"`;
    const stroke = reserved ? '#627e6d' : esc(rack.color);
    let out = `<g ${identity}><title>${esc(slotTitle(slot))}</title>
      <rect x="${x}" y="${y}" width="${w}" height="${rowH}" rx="7" fill="${reserved ? '#172720' : esc(rack.color)}" fill-opacity="${reserved ? '.72' : '.24'}" stroke="${stroke}" stroke-width="${chosen ? 3 : reserved ? 1.4 : 1.5}" ${reserved ? 'stroke-dasharray="5 3"' : 'class="rl-rack-cell"'}/>`;
    if (reserved) {
      const equipLabel = blocked ? '不可落位（黑色标记）' : (actualCabinet ? '实际机柜（未配设备）' : (available ? '空闲柜位（机房预留）' : '预留位（非采购）'));
      out += `<text x="${x + 9}" y="${y + 19}" font-size="10" fill="#8eac9f">机柜编号 <tspan fill="#a6bdb0" font-size="12" font-weight="700">${esc(slot.code || '')}</tspan></text>
        <text x="${x + 9}" y="${y + 40}" font-size="10" fill="#8eac9f">设备信息 <tspan fill="#829b8b" font-weight="600">${equipLabel}</tspan></text></g>`;
      return out;
    }
    out += `<text x="${x + 9}" y="${y + 18}" font-size="10" fill="#8eac9f">机柜编号 <tspan fill="#ffe6a3" font-size="12" font-weight="700">${esc(slot.code || rack.rackCode || '')}</tspan></text>`;
    out += `<text x="${x + w - 9}" y="${y + 18}" text-anchor="end" font-size="10" fill="#8eac9f">额定功率 <tspan fill="#cfe4d9" font-weight="700">${esc(ratedPowerText(rack))}</tspan></text>`;
    out += `<text x="${x + 9}" y="${y + 37}" font-size="10" fill="#8eac9f" pointer-events="none">设备信息 <tspan fill="#e8f4ed" font-weight="600">${esc(short(`${label} · ${rack.equipmentSummary || rack.modelSummary || rackSummary(rack)}`, 32))}</tspan></text>`;
    out += `<text x="${x + 9}" y="${y + 55}" font-size="10" fill="#8eac9f" pointer-events="none">PDU功率 <tspan fill="#cfe4d9" font-weight="700">${esc(powerLabel(rack))}</tspan></text></g>`;
    return out;
  }

  function svg(state, selected, compact, groupId) {
    const plan = state.aislePlan || {};
    const groups = uniqueGroups(plan, groupId);
    if (!groups.length) return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="无可显示的机柜布局"></svg>';
    const planRowLength = Number(plan.rowLength) || Math.max(1, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const renderLength = Math.max(planRowLength, ...groups.flatMap(group => group.rows.map(row => row.slots.length)));
    const capacity = Math.max(renderLength, Number(plan.rowCapacity) || renderLength);
    const freeSlots = Math.max(0, capacity - planRowLength);
    const margin = 24;
    const cardW = 216;
    const cardH = 68;
    const cardGap = 5;
    const aisleW = 44;
    const gapX = 8;
    const pad = 12;
    const blockW = cardW * 2 + aisleW + gapX * 2 + pad * 2;
    const topHeader = 68;
    const blockH = topHeader + renderLength * cardH + (renderLength - 1) * cardGap + 14;
    const columns = groupId ? 1 : 2;
    const blockRows = Math.ceil(groups.length / columns);
    const blockGap = 22;
    const headerH = 80;
    const width = Math.max(520, margin * 2 + columns * blockW + (columns - 1) * blockGap);
    const height = Math.max(200, headerH + blockRows * blockH + (blockRows - 1) * blockGap + 40);
    const aisleMm = Number(state.settings.aisleMm) || 1500;

    let content = `<svg xmlns="http://www.w3.org/2000/svg" class="layout-svg" data-placement-svg="true" data-hot-aisle-version="v5" viewBox="0 0 ${width} ${height}" role="img" aria-label="GB300 竖向热通道规划：左右两列机柜共享中间热通道，所有热通道统一每排 ${planRowLength} 个规划柜位${freeSlots ? `，机房每列 ${capacity} 个柜位（剩余 ${freeSlots} 个空闲柜位已标注）` : ''}，含 ${state.racks.length} 台机柜，CDU 位置不在本图考虑" preserveAspectRatio="xMinYMin meet"><style>
      text{font-family:Arial,"PingFang SC",sans-serif}.rl-rack-name{font-size:12.5px;font-weight:700;pointer-events:none}.rl-real-rack{cursor:grab}.rl-real-rack:hover .rl-rack-cell{stroke:#f1fff7;stroke-width:2.5}.rl-hac-title{font-size:20px;font-weight:800;fill:#eefaf3}.rl-aisle-title{font-size:11.5px;font-weight:700;fill:#fff1c1}.rl-side{fill:#a8c4b6;font-size:12px}.rl-sub{font-size:12px;fill:#9fc1b2;pointer-events:none}.rl-block-summary{font-size:11.5px;fill:#a8cdbb;font-weight:500}
    </style><rect width="${width}" height="${height}" fill="#08130f"/>`;
    content += `<text x="${margin}" y="26" class="rl-hac-title">${esc(state.settings.roomName)} · GB300 热通道机柜行</text><text x="${width - margin}" y="26" text-anchor="end" class="rl-side">${Number(state.settings.widthMm).toLocaleString('en-US')} × ${Number(state.settings.depthMm).toLocaleString('en-US')} mm · ${Number(state.settings.sitePowerMw).toLocaleString('en-US')} MW IT</text>`;
    const svgRowUnit = freeSlots ? '个规划柜位' : '个柜位';
    content += `<text x="${margin}" y="48" class="rl-sub">所有热通道统一每排 ${planRowLength} ${svgRowUnit}（含汇聚层、存储与其他服务器）${freeSlots ? ` · 机房每列 ${capacity} 个柜位，剩余 ${freeSlots} 个空闲柜位已标注（可后续编辑/扩容）` : ''} · 整块竖放：左右两列机柜共享中间竖向热通道 · CDU 只计数量，不排位置</text>`;
    content += `<text x="${margin}" y="65" class="rl-sub">点击任一机柜查看完整设备清单；带“预留”的虚线格只作占位，不计入 BOM${freeSlots ? '；浅色带“空闲柜位”的格子为机房每列剩余未用柜位，不占 BOM' : ''}。</text>`;

    groups.forEach((group, index) => {
      const bx = margin + (index % columns) * (blockW + blockGap);
      const by = headerH + Math.floor(index / columns) * (blockH + blockGap);
      content += `<rect x="${bx}" y="${by}" width="${blockW}" height="${blockH}" rx="12" fill="#0c1d17" stroke="#355c46" stroke-width="1.3"/>`;
      content += `<text x="${bx + pad}" y="${by + 23}" class="rl-hac-title">${esc(group.label)}</text>`;
      const capNote = freeSlots ? ` · 机房每列 ${capacity} 柜位（空闲 ${freeSlots}）` : '';
      const svgPerRow = freeSlots ? `${planRowLength} 规划柜位/排` : `${planRowLength} 柜位/排`;
      const summary = (group.siteHallCode ? `${group.siteHallCode} · ` : '') + (group.suRange ? `${group.suRange} · ` : '') + (group.tier === 'hac'
        ? `2 排 × ${svgPerRow}${capNote} · 共享 1 个热通道 · 另计 ${group.cduCount ?? 0} 台 CDU（不排位置）`
        : `2 排 × ${svgPerRow}${capNote} · 共享 1 个热通道 · 配套区（只读）`);
      content += `<text x="${bx + pad}" y="${by + 42}" class="rl-block-summary">${summary}</text>`;
      const leftX = bx + pad;
      const aisleX = leftX + cardW + gapX;
      const rightX = aisleX + aisleW + gapX;
      content += `<text x="${leftX}" y="${by + 60}" class="rl-block-summary">${esc(group.rows[0].label)} · 左列${group.rows[0].suLabel ? ` · ${esc(group.rows[0].suLabel)}` : ''}</text><text x="${rightX}" y="${by + 60}" class="rl-block-summary">${esc(group.rows[1].label)} · 右列${group.rows[1].suLabel ? ` · ${esc(group.rows[1].suLabel)}` : ''}</text>`;
      for (let i = 0; i < renderLength; i += 1) {
        const cy = by + topHeader + i * (cardH + cardGap);
        if (group.rows[0]?.slots[i]) content += drawSlot(group.rows[0].slots[i], leftX, cy, cardW, selected, cardH, { groupId: group.id, rowIndex: 0, slotIndex: i });
        if (group.rows[1]?.slots[i]) content += drawSlot(group.rows[1].slots[i], rightX, cy, cardW, selected, cardH, { groupId: group.id, rowIndex: 1, slotIndex: i });
      }
      const aisleY = by + topHeader;
      const aisleH = renderLength * cardH + (renderLength - 1) * cardGap;
      content += `<rect x="${aisleX}" y="${aisleY}" width="${aisleW}" height="${aisleH}" rx="5" fill="#332d1d" stroke="#b29b56" stroke-width="1.2" stroke-dasharray="7 4"/>`;
      content += `<text transform="translate(${aisleX + aisleW / 2} ${aisleY + aisleH / 2}) rotate(-90)" text-anchor="middle" class="rl-aisle-title">热通道 / Hot Aisle Containment · ${aisleMm.toLocaleString('en-US')} mm · 左右排共享</text>`;
    });

    content += `<text x="${margin}" y="${height - 26}" class="rl-sub">设备为冻结 BOM 的规划配属，不是厂商逐 U 装配单 · 所有热通道统一每排 ${planRowLength} 规划柜位${freeSlots ? `（机房每列 ${capacity} 柜位，空闲 ${freeSlots} 个已标注）` : ''} · RD 图 OOB 位于 Eth 柜内，本页保留现有独立端部 OOB 柜</text>`;
    content += `<text x="${margin}" y="${height - 10}" class="rl-sub">精确 U 位、PDU、布线及制冷余量仍需工程复核；CDU 只计数量（4 台/HAC），不排位置。</text></svg>`;
    return content;
  }

  global.HotAisleRenderer = { svg, html };
})(typeof window !== 'undefined' ? window : globalThis);
