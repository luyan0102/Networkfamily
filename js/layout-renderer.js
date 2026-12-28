/* Pure SVG renderer for the rack plan. The architecture session can reuse this
 * scene (id, room, row, column, device and geometry) without recalculating BOM. */
(function (global) {
  'use strict';
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeId = (value) => escape(String(value ?? '')).replace(/[\u0000-\u001f\u007f]/g, '') || 'rack';
  const safeAttr = (value) => escape(String(value ?? '')).replace(/[\u0000-\u001f\u007f]/g, '');
  const num = (n) => Number(n).toLocaleString('en-US');
  // Room geometry ends up inside SVG attributes. Imported projects can carry
  // strings there, so coerce to a finite number before interpolation instead of
  // trusting the caller (defence in depth: validation also rejects these).
  const metric = (value, fallback, allowZero) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    if (n < 0) return fallback;
    if (!allowZero && n === 0) return fallback;
    return n;
  };
  const roomOf = (settings) => {
    const raw = settings || {};
    return Object.assign({}, raw, {
      widthMm: metric(raw.widthMm, 18000),
      depthMm: metric(raw.depthMm, 54900),
      widthMmPerRack: metric(raw.widthMmPerRack, 600),
      depthMmPerRack: metric(raw.depthMmPerRack, 1200),
      aisleMm: metric(raw.aisleMm, 1500, true),
      rowMarginMm: metric(raw.rowMarginMm, 1600, true),
      sitePowerMw: metric(raw.sitePowerMw, 25, true)
    });
  };
  function badge(state) {
    const status = state.status || global.LayoutModel.validate(state);
    return status.valid ? '布局校验通过 → LAYOUT OK' : `布局校验未通过 · ${status.errors.length} 项错误`;
  }
  function renderLegacySvg(state, selected, compact) {
    const M = global.LayoutModel;
    const scene = M.geometry(state);
    const room = roomOf(state.settings);
    const rows = M.sortedRows(state);
    const side = compact ? 125 : 210;
    const selectedId = selected && selected.id;
    let content = `<svg xmlns="http://www.w3.org/2000/svg" class="layout-svg" data-placement-svg="true" viewBox="0 0 ${room.widthMm} ${room.depthMm}" role="img" aria-label="机房机柜布局，包含 ${num(scene.length)} 个机柜" preserveAspectRatio="xMinYMin meet"><style>
      .rl-room{fill:#0b1714;stroke:#39554a;stroke-width:28}.rl-zone{fill:#0c201a;stroke:#254838;stroke-width:18}.rl-rowlabel{fill:#9bdac6;font-size:180px;font-weight:600}.rl-name{fill:#eaf7ee;font-size:250px;font-weight:700}.rl-units{fill:#9cb5aa;font-size:160px}.rl-aisle{fill:#274032;fill-opacity:.7;stroke:#354e40;stroke-width:12}.rl-txt{pointer-events:none;user-select:none;font-family:Arial,"PingFang SC",sans-serif}.rl-cell{stroke:#172529;stroke-width:14}.rl-cell-selected{stroke:#50f0b4;stroke-width:38}.rl-dim{fill:#658779;font-size:140px}.rl-box-label{fill:#061611;font-weight:700;font-size:120px}.rl-cell:hover{stroke:#d6ffe8;stroke-width:24}
    </style>
      <rect x="0" y="0" width="${room.widthMm}" height="${room.depthMm}" class="rl-room"/>
      <text x="${room.rowMarginMm}" y="460" class="rl-name rl-txt">${escape(room.roomName)}</text>
      <text x="${room.widthMm - room.rowMarginMm}" y="460" text-anchor="end" class="rl-units rl-txt">${escape(room.roomId)} · ${num(room.widthMm)} × ${num(room.depthMm)} mm · ${num(room.sitePowerMw)} MW</text>`;
    rows.forEach((row, index) => {
      const positionY = room.rowMarginMm + Math.floor(index / 2) * (room.depthMmPerRack * 2 + room.aisleMm) + (index % 2) * room.depthMmPerRack;
      const rowWidth = row.racks.length * room.widthMmPerRack;
      const startX = Math.max(room.rowMarginMm, (room.widthMm - rowWidth) / 2);
      const heading = `Row ${String(row.rowId).padStart(2, '0')} · ${(row.racks[0].zone || 'Rack layout').replace(/HAC\s+\d+ \/ /, 'HAC ')}`;
      const laneY = positionY + room.depthMmPerRack + 100;
      content += `<g data-row-id="${safeId(row.rowId)}" data-row-room="${escape(row.roomId)}">`;
      content += `<rect x="${startX - 90}" y="${positionY - 150}" width="${rowWidth + 180}" height="${room.depthMmPerRack + 320}" class="rl-zone"/>`;
      content += `<text x="${Math.max(140, startX - 1250)}" y="${positionY + 730}" class="rl-rowlabel rl-txt">${escape(heading)}</text>`;
      if (index % 2 === 1) content += `<rect x="${startX}" y="${laneY}" width="${rowWidth}" height="${Math.max(280, room.aisleMm - 200)}" class="rl-aisle"/>
        <text class="rl-units rl-txt" x="${startX + rowWidth / 2}" y="${laneY + 450}" text-anchor="middle">热通道 / HOT AISLE · ${num(room.aisleMm)} mm</text>`;
      content += `</g>`;
    });
    scene.forEach((place) => {
      const rack = place.rack;
      const label = rack.type === 'gpu' ? (state.backbone.layoutKind === 'b300' ? 'HGX' : 'NVL') : rack.type === 'spx' ? 'SpX' : rack.type === 'cdu' ? 'CDU' : rack.type === 'spare' ? '·' : rack.label.split(' ')[0];
      const tinyLegend = compact ? label : `${label} · ${rack.position}`;
      content += `<g tabindex="0" role="button" aria-label="${escape(`${rack.id}, ${rack.model}, Row ${rack.rowId}, 第 ${rack.position} 位`)}" data-rack-id="${safeId(rack.id)}" data-rack-type="${escape(rack.type)}" data-rack-row="${safeId(rack.rowId)}" data-rack-room="${escape(rack.roomId)}" data-rack-position="${safeAttr(rack.position)}" data-rack-label="${escape(`${rack.label} · ${rack.member} u`)}" style="cursor:grab">
         <title>${escape(`${rack.id} · ${rack.model}\n${rack.roomId} / Row ${rack.rowId} / ${rack.position}\n${rack.power} kW · ${rack.ru}U · ${rack.cooling}\n${rack.source}`)}</title>
         <rect x="${place.x + 14}" y="${place.y + 24}" width="${place.width - 28}" height="${place.depth - 48}" rx="24" fill="${escape(rack.color || '#8bcb45')}" class="${selectedId === rack.id ? 'rl-cell rl-cell-selected' : 'rl-cell'}"/>
         <text x="${place.x + place.width / 2}" y="${place.y + 450}" class="rl-box-label rl-txt" text-anchor="middle">${escape(tinyLegend)}</text>
         <text x="${place.x + place.width / 2}" y="${place.y + place.depth - 260}" class="rl-box-label rl-txt" text-anchor="middle">${rack.powerSource === 'pending-node-power' ? '功耗待确认' : num(rack.power) + ' kW'}</text>
      </g>`;
    });
    content += `<text x="${room.rowMarginMm}" y="${room.depthMm - 600}" class="rl-dim rl-txt">${badge(state)} · GPU ${scene.filter((p) => p.rack.type === 'gpu').length} / ${state.backbone.racks} · CDU ${scene.filter((p) => p.rack.type === 'cdu').length} · 行归一化与几何检查由 Rack Layout 模型完成</text></svg>`;
    return content;
  }
  function overviewLegacy(state, selected) {
    const M = global.LayoutModel;
    const rows = M.sortedRows(state);
    const rowsPer = 3;
    const height = 120 + Math.ceil(rows.length / rowsPer) * 142;
    const allTypes = M.JOBS;
    const s = roomOf(state.settings);
    const gpuLabel = state.backbone.layoutKind === 'b300' ? 'HGX节点柜' : 'GB300';
    let html = `<svg xmlns="http://www.w3.org/2000/svg" class="layout-svg layout-thumb-svg" viewBox="0 0 1200 ${height}" role="img" aria-label="机柜布局缩略图，共 ${state.racks.length} 个柜"><style>
      .thumb-room{fill:#0b1714}.thumb-group{fill:#10251f;stroke:#284638;stroke-width:2}.thumb-selected{stroke:#60efad;stroke-width:3}.thumb-text{font-family:Arial,"PingFang SC",sans-serif;fill:#bddfd1}.thumb-title{font-size:22px;font-weight:700;fill:#e7faf1}.thumb-meter{font-size:19px;fill:#bed7cd}.thumb-small{font-size:15px;fill:#98b5a7}.thumb-rack{stroke:#153525;stroke-width:.6}.thumb-rack:hover{stroke:white;stroke-width:2}.thumb-label{font-size:24px;font-weight:600;fill:#e1f8ed}
    </style><rect width="1200" height="${height}" class="thumb-room"/><text x="22" y="44" class="thumb-title thumb-text">${escape(s.roomName)}</text><text x="22" y="80" class="thumb-meter thumb-meter">${escape(s.roomId)} · ${num(s.widthMm)}×${num(s.depthMm)}mm · ${num(s.sitePowerMw)} MW · 点击选择 / 可拖动行列位</text>`;
    rows.forEach((row, i) => {
      const col = i % rowsPer, r = Math.floor(i / rowsPer);
      const x = 22 + col * 396, y = 110 + r * 142;
      const source = row.racks[0];
      const provision = row.racks.reduce((n, v) => n + v.power, 0);
      const powerLabel = row.racks.some((rack) => rack.powerSource === 'pending-node-power') ? '功耗待确认' : `${num(Math.round(provision))} kW`;
      html += `<rect data-row-id="${safeId(row.rowId)}" class="thumb-group" x="${x}" y="${y}" width="376" height="128" rx="10"/><text x="${x + 10}" y="${y + 25}" class="thumb-title thumb-text">${escape(source.zone || '设备区')} · R${escape(row.rowId)}</text><text x="${x + 10}" y="${y + 47}" class="thumb-meter">${row.racks.length} 机柜 · ${powerLabel} · ${row.racks.filter((v) => v.type === 'gpu').length} ${gpuLabel}</text>`;
      const cellWidth = Math.min(35, 352 / row.racks.length);
      row.racks.forEach((rack, k) => {
        const xv = x + 10 + k * cellWidth;
        html += `<rect data-rack-id="${safeId(rack.id)}" data-rack-row="${safeId(rack.rowId)}" data-rack-room="${escape(rack.roomId)}" data-rack-position="${safeAttr(rack.position)}" x="${xv}" y="${y + 58}" width="${cellWidth - 2}" height="34" rx="4" fill="${escape(rack.color || '#8bcb45')}" class="${selected?.id === rack.id ? 'thumb-rack thumb-selected' : 'thumb-rack'}"><title>${escape(rack.label)}</title></rect>`;
      });
      html += `<text x="${x + 10}" y="${y + 110}" class="thumb-small thumb-text">${escape(row.racks.slice(0, 4).map((v) => v.label).join(' · '))}${row.racks.length > 4 ? ' …' : ''}</text>`;
    });
    return html + '</svg>';
  }

  function svg(state, selected, compact) {
    return global.HotAisleRenderer ? global.HotAisleRenderer.svg(state, selected, compact) : renderLegacySvg(state, selected, compact);
  }
  function overview(state, selected) {
    if (global.HotAisleRenderer && global.HotAisleLayout && !state.aislePlan && state.sourceResult) {
      state = global.HotAisleLayout.compose(state, state.sourceResult);
    }
    return global.HotAisleRenderer ? global.HotAisleRenderer.svg(state, selected, true) : overviewLegacy(state, selected);
  }
  global.LayoutRenderer = { svg, overview };
})(typeof window !== 'undefined' ? window : globalThis);
