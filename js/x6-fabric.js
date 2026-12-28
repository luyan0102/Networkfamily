/* X6 2.x physical-fabric drawing adapter. Presentation only; never writes source graphs or BOMs. */
(function (global) {
  'use strict';

  const XMLNS = 'http://www.w3.org/2000/svg';
  const XLINK = 'http://www.w3.org/1999/xlink';
  const instances = new WeakMap();
  const EW_LINKS = new Set(['rack-leaf', 'leaf-spine', 'spine-super', 'mgmt-ufm']);
  const CV_LINKS = new Set(['gpu-ci-leaf', 'ci-leaf-spine', 'ci-spine-core', 'hps-to-leaf', 'hps-spine', 'hps-core', 'app-control', 'control-spine', 'control-core', 'ci-border-lease', 'ci-border-internet']);
  const EW_NODES = new Set(['gpu-racks', 'compute-spine', 'super-spine', 'compute-leaf', 'ufm']);
  const CV_NODES = new Set(['ci-spine', 'ci-core', 'ci-leaf', 'hps-leaf', 'hps-servers', 'control-leaf', 'app-servers', 'border-lease', 'border-internet']);
  const OOB_NODES = new Set(['oob-core', 'oob-spine', 'oob-tor', 'oob-eor', 'oob-other-spine', 'server-mgmt-leaf', 'firewall']);

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }
  function finite(value, fallback) { return Number.isFinite(Number(value)) ? Number(value) : fallback; }
  function integer(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback;
  }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function text(value, fallback) {
    const result = value == null ? '' : String(value);
    return result || (fallback || '');
  }
  function trim(value, length) {
    const result = text(value);
    return result.length > length ? `${result.slice(0, Math.max(1, length - 1))}…` : result;
  }
  function idPart(value) { return encodeURIComponent(text(value, 'none')); }
  function lines(value, maxChars, maxLines) {
    const source = text(value);
    if (!source) return [];
    const output = [];
    let line = '';
    Array.from(source).forEach((char) => {
      if (line.length >= maxChars) { output.push(line); line = ''; }
      line += char;
    });
    if (line) output.push(line);
    if (output.length > maxLines) output[maxLines - 1] = `${output[maxLines - 1].slice(0, Math.max(1, maxChars - 1))}…`;
    return output.slice(0, maxLines);
  }
  function error(options, cause) {
    if (typeof options.onError !== 'function') return;
    try { options.onError(cause instanceof Error ? cause : new Error(text(cause))); } catch (_) { /* caller errors stay isolated */ }
  }
  function primitiveCopy(value) {
    if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    return text(value);
  }
  function findNode(graph, id) { return (graph.nodes || []).find((node) => node.id === id) || null; }
  function findLink(graph, id) { return (graph.links || []).find((edge) => edge.id === id) || null; }
  function isB300(graph) {
    return !!(graph && graph.mode !== 'custom' && ((graph.baseResult && graph.baseResult.input && graph.baseResult.input.platform === 'b300') || /^b300:/.test(graph.profile || '')));
  }
  function isB300IB(graph) {
    const result = graph && graph.baseResult || {};
    return result.networkType === 'ib' || (graph && graph.profile === 'ib') || (graph && /:ib$/.test(graph.profile || ''));
  }
  function b300Source(graph) {
    return isB300IB(graph)
      ? 'NVIDIA HGX B300 Systems with Quantum-3 InfiniBand · RD-12520-001-V4.1'
      : 'NVIDIA HGX B300 Servers with Spectrum-X · NVIS138-NCPRA-B300 v2';
  }
  const B300_READONLY = 'B300 RD scope：独立引擎只读快照，不提供图卡编辑或保存到 BOM；规模参数由左侧表单修改。';
  function catalog() { return global.TopologyCatalog || null; }
  function resolveModel(graph, node) {
    let model = node.model;
    if (model && typeof model === 'object') return model;
    if (graph.models && graph.models[model]) return graph.models[model];
    const c = catalog();
    if (c && typeof c.device === 'function') return c.device(model) || null;
    return c && c.DEVICES && c.DEVICES[model] ? c.DEVICES[model] : null;
  }
  function resolveMedia(graph, edge) {
    const id = edge.mediaId != null ? edge.mediaId : edge.media;
    if (id && typeof id === 'object') return id;
    if (graph.media && graph.media[id]) return graph.media[id];
    const c = catalog();
    if (c && typeof c.media === 'function') return c.media(id) || null;
    return c && c.MEDIA && c.MEDIA[id] ? c.MEDIA[id] : null;
  }
  function roleOf(node, model, explicit) {
    const role = text(explicit || node.role || node.id).toLowerCase();
    if (/super|core/.test(role) && !/oob/.test(role)) return 'core';
    if (/spine/.test(role)) return 'oob-spine' === role ? 'oob' : 'spine';
    if (/oob|firewall|border/.test(role)) return 'oob';
    if (/leaf|control|hps-leaf|ci-leaf/.test(role)) return 'leaf';
    if ((model && model.kind && model.kind !== 'switch') || /server|rack|gpu|hps|app|endpoint|ufm/.test(role)) return 'server';
    return 'leaf';
  }
  /* Physical form factor per switch family. RD gives 1U/2U/4U and port counts;
     the drawing must show that difference instead of one generic chassis. */
  const CHASSIS = {
    SN5610: { units: 2, columns: 16, portScale: 1, rowGap: 3, psu: 4, accent: '#2f6fb2', label: '64×OSFP · 2U' },
    SN5600: { units: 2, columns: 16, portScale: 1, rowGap: 3, psu: 4, accent: '#2f6fb2', label: '64×OSFP · 2U' },
    SN4700: { units: 1, columns: 16, portScale: 1.35, rowGap: 4, psu: 2, accent: '#5c4fa8', label: '32×QSFP-DD · 1U' },
    SN2201: { units: 1, columns: 12, portScale: 0.62, rowGap: 2, psu: 2, accent: '#1f7f7a', label: '48×1G + 4×100G · 1U', accessPorts: 48 },
    Q3400: { units: 4, columns: 12, portScale: 1, rowGap: 3, psu: 8, accent: '#8a5d1f', label: '72×OSFP · 4U' },
    'FORTINET-FW': { units: 1, columns: 8, portScale: 1.1, rowGap: 4, psu: 2, accent: '#b3402f', label: 'FortiGate · 旁挂 1U' }
  };
  function chassisOf(spec, view) {
    const id = String((spec && spec.id) || (view && view.model) || '');
    return CHASSIS[id] || null;
  }

  function palette(role) {
    if (role === 'spine') return { accent: '#427cc3', background: '#e1edfc' };
    if (role === 'core') return { accent: '#3464a8', background: '#e5edfa' };
    if (role === 'server') return { accent: '#608d47', background: '#e9f3dc' };
    if (role === 'oob') return { accent: '#32817d', background: '#e4f3f1' };
    return { accent: '#b77a37', background: '#fff0d9' };
  }

  /* Only defined front-panel and management specifications are drawn. Unknown models show
     the source label/note and a specification warning instead of invented port counts. */
  function deviceSvg(view, spec, profile) {
    const width = 240;
    const height = 148;
    const colors = palette(view.role);
    const chassis = chassisOf(spec, view);
    const isGb300 = /GB300|NVL72/i.test(String(view.model || view.label || ''));
    const known = Boolean(spec) || isGb300;
    let data = spec && spec.data && typeof spec.data === 'object' ? spec.data : null;
    if (isGb300) data = profile === 'ib'
      ? { count: 72, nativeRate: 800, interface: 'XDR', text: '每 Tray 4×CX-8 单端口@800G；每柜72×800G OSFP' }
      : { count: 72, nativeRate: 800, interface: 'OSFP', text: '72×800G OSFP → 144×400G（双端口）' };
    const management = spec && spec.management && typeof spec.management === 'object' ? spec.management : null;
    const declaredPorts = data && Number.isFinite(Number(data.count)) ? Math.max(0, Math.floor(Number(data.count))) : null;
    const portCount = chassis && chassis.accessPorts ? chassis.accessPorts : declaredPorts;
    const drawnPorts = portCount == null ? 0 : Math.min(portCount, 72);
    const cols = drawnPorts ? Math.min(16, drawnPorts) : 0;
    const modelLabel = isGb300
      ? 'NVIDIA GB300 NVL72'
      : (known
        ? text(spec.label || spec.id || view.model, '型号未命名')
        : `未登记型号：${text(view.model && view.model.label || view.model && view.model.id || view.model, '未提供')}`);
    let dataText = data && data.text ? text(data.text) : '';
    if (!dataText && portCount != null) dataText = `${portCount} 个数据端口`;
    if (!dataText) dataText = known ? '数据端口规格未提供' : '端口规格未知，不作推测';
    const managementText = management && (management.text || Number(management.count) > 0)
      ? text(management.text || `${Number(management.count)}×独立管理口`)
      : (known ? '管理口规格未提供' : '管理口未知');
    // 1U / 2U / 4U are drawn at different faceplate heights so the same canvas
    // shows a visibly different box per switch family.
    const faceplateHeight = chassis ? (chassis.units === 4 ? 84 : chassis.units === 2 ? 62 : 46) : 61;
    const faceplateTop = 36;
    const portTop = faceplateTop + 6;
    const portArea = faceplateHeight - 12;
    let slots = '';
    if (cols) {
      const gap = chassis ? chassis.rowGap : 3;
      const rows = Math.max(1, Math.ceil(drawnPorts / cols));
      const slotWidth = Math.max(2.2, (208 - (cols - 1) * gap) / cols) * (chassis ? chassis.portScale : 1);
      const slotHeight = Math.max(2.2, Math.min(9, (portArea - (rows - 1) * gap) / rows));
      for (let index = 0; index < drawnPorts; index += 1) {
        const row = Math.floor(index / cols);
        const col = index % cols;
        const x = 16 + col * ((208 - (cols - 1) * gap) / cols) + ((208 - (cols - 1) * gap) / cols - slotWidth) / 2;
        const y = portTop + row * (slotHeight + gap);
        // SN2201 is an RJ45 access switch: small square jacks, not optical cages.
        const rj45 = chassis && chassis.units === 1 && /SN2201/.test(String((spec && spec.id) || ''));
        slots += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${slotWidth.toFixed(2)}" height="${slotHeight.toFixed(2)}" rx="${rj45 ? 0.4 : 1}" fill="${rj45 ? '#3a2f26' : '#28333d'}" stroke="${rj45 ? '#8a7a5c' : '#6f94aa'}" stroke-width=".55"/>`;
      }
    }
    // PSU / fan blocks on the right of the faceplate, count from the model spec.
    const psuCount = chassis ? chassis.psu : Math.max(2, Math.min(8, Number((spec && spec.powerCords) || 2)));
    let psus = '';
    for (let index = 0; index < psuCount; index += 1) {
      const sy = faceplateTop + 4 + index * ((portArea - 4) / Math.max(1, psuCount));
      psus += `<rect x="228" y="${sy.toFixed(1)}" width="6" height="${Math.max(3, (portArea / psuCount) - 3).toFixed(1)}" rx="1" fill="#5a6672" stroke="#8d99a6" stroke-width=".5"/>`;
    }
    const familyBadge = chassis
      ? `<rect x="112" y="8" width="62" height="17" rx="3" fill="#fff" stroke="${chassis.accent}" stroke-width="1.2"/><text x="143" y="20" text-anchor="middle" font-family="ui-monospace,monospace" font-size="8" font-weight="700" fill="${chassis.accent}">${esc(chassis.label)}</text>`
      : '';
    const quantity = view.displayQty == null ? view.originalQty : view.displayQty;
    const qtyText = view.isPairPlaceholder ? '待冗余' : `${integer(quantity, 0)} 台`;
    const noteLines = lines(view.note, 46, 1);
    const unknownDetails = view.spec ? [] : lines(view.note || '实际型号未登记；保留源节点说明，不推测端口数量', 34, 2);
    return `<svg xmlns="${XMLNS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(view.label)}，${esc(modelLabel)}，${esc(qtyText)}">
      <rect x="7" y="6" width="225" height="134" rx="7" fill="#d3dce3" stroke="#82929f"/>
      <rect width="240" height="143" rx="9" fill="${colors.background}" stroke="${colors.accent}" stroke-width="1.5"/>
      <text x="13" y="23" font-family="system-ui,sans-serif" font-size="13" font-weight="700" fill="#1a2f46">${esc(trim(view.label, 28))}</text>
      ${familyBadge}
      <rect x="181" y="8" width="48" height="21" rx="4" fill="#fff" stroke="${colors.accent}"/>
      <text x="205" y="23" text-anchor="middle" font-family="ui-monospace,monospace" font-size="9" fill="#263d59">${esc(qtyText)}</text>
      <rect x="10" y="${faceplateTop - 3}" width="224" height="${faceplateHeight + 6}" rx="4" fill="#cbd3da" stroke="#65727f"/>
      <rect x="13" y="${faceplateTop}" width="218" height="${faceplateHeight}" rx="2" fill="#3b4651" stroke="${chassis ? chassis.accent : '#8692a0'}"/>
      ${slots}
      ${psus}
      ${!cols ? (unknownDetails.length
        ? `${unknownDetails.map((line, index) => `<text x="120" y="${58 + index * 17}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="9" fill="#e3e9ed">${esc(line)}</text>`).join('')}<text x="120" y="91" text-anchor="middle" font-family="system-ui,sans-serif" font-size="8" fill="#d6e0e6">端口规格未知，不作推测</text>`
        : `<text x="120" y="68" text-anchor="middle" font-family="system-ui,sans-serif" font-size="10" fill="#e3e9ed">${esc(trim(dataText, 35))}</text>`) : ''}
      <text x="13" y="111" font-family="ui-monospace,monospace" font-size="8.5" fill="#263a53">${esc(trim(modelLabel, 42))}</text>
      <text x="227" y="111" text-anchor="end" font-family="system-ui,sans-serif" font-size="8" fill="#263a53">${esc(trim(dataText, 24))}</text>
      ${management && (management.text || Number(management.count) > 0) ? '<rect x="11" y="123" width="23" height="14" rx="2" fill="#65584b"/><text x="22.5" y="133" text-anchor="middle" font-family="monospace" font-size="9" fill="#fff">M</text>' : '<rect x="11" y="123" width="23" height="14" rx="2" fill="#c3cbd0"/><text x="22.5" y="133" text-anchor="middle" font-family="monospace" font-size="9" fill="#53616b">M?</text>'}
      <text x="39" y="133" font-family="system-ui,sans-serif" font-size="8" fill="#475b6d">${esc(trim(managementText, 28))}</text>
      ${view.shared ? '<text x="227" y="133" text-anchor="end" font-family="system-ui,sans-serif" font-size="8" font-weight="700" fill="#67798a">SHARED</text>' : `<text x="227" y="133" text-anchor="end" font-family="system-ui,sans-serif" font-size="8" font-weight="600" fill="${colors.accent}">${esc(view.role.toUpperCase())}</text>`}
      ${noteLines.length ? `<title>${esc(view.note)}</title>` : ''}
    </svg>`;
  }

  function plainDeviceSvg(view, spec) {
    /* 简略展示：结构与身份保留（角色配色 / 名称 / 台数），不渲染端口笼位、模块与管理口等物料细节。
       物料真值仍在模型与属性面板中，画布只是把它省略。 */
    const width = 170;
    const height = 44;
    const colors = palette(view.role);
    const label = trim(text(view.label, '未命名节点'), 19);
    const qty = integer(view.displayQty == null ? view.originalQty : view.displayQty, 0);
    const role = text(view.role || (spec && spec.kind) || 'node');
    const roleText = trim(`${role}`, 16);
    return `<svg xmlns="${XMLNS}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label)}">
<rect x="0" y="0" width="${width}" height="${height}" rx="9" fill="${colors.background}" stroke="${colors.accent}" stroke-width="1.4"/>
<rect x="0" y="0" width="6" height="${height}" rx="3" fill="${colors.accent}"/>
<text x="15" y="18.5" font-family="system-ui,sans-serif" font-size="11.5" font-weight="700" fill="#173b61">${esc(label)}</text>
<text x="15" y="33" font-family="system-ui,sans-serif" font-size="8.5" fill="#526b7d">${esc(roleText)}</text>
<text x="${width - 10}" y="18.5" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="${colors.accent}" text-anchor="end">×${qty}</text>
<text x="${width - 10}" y="33" font-family="system-ui,sans-serif" font-size="8" fill="#526b7d" text-anchor="end">台</text>
</svg>`;
  }
  function portConfig(width) {
    const circle = { r: 3.5, magnet: true, fill: '#317ba8', stroke: '#fff', strokeWidth: 1 };
    return {
      groups: { up: { position: 'top', attrs: { circle } }, down: { position: 'bottom', attrs: { circle: Object.assign({}, circle, { fill: '#b48138' }) } } },
      items: [{ id: 'up', group: 'up' }, { id: 'down', group: 'down' }]
    };
  }
  function b300LinkTotal(graph, edge) {
    const result = graph.baseResult || {}, c = result.compute || {}, cv = result.converged || {};
    if (edge.id === 'rack-leaf') return { count: c.nativeNodeLeafLinks == null ? c.trayLeafLinks : c.nativeNodeLeafLinks, speed: c.logicalRateGbps, label: 'HGX B300 Node / CX-8 → Compute Leaf' };
    if (edge.id === 'leaf-spine') return { count: c.nativeLeafSpineLinks == null ? c.leafSpineLinks : c.nativeLeafSpineLinks, speed: c.logicalRateGbps, label: 'Compute Leaf → Spine' };
    if (edge.id === 'spine-super') return { count: c.nativeSpineSuperLinks == null ? c.spineSuperLinks : c.nativeSpineSuperLinks, speed: c.logicalRateGbps, label: isB300IB(graph) ? 'Spine → Core' : 'Spine → SuperSpine' };
    if (edge.id === 'gpu-ci-leaf') return { count: cv.ciTrayLeaf, speed: 400, label: 'HGX B300 BF3240 · 双 400G CI → CI Leaf' };
    return null;
  }
  function linkLabel(graph, edge, prefix) {
    const pieces = [];
    const b300Total = isB300(graph) ? b300LinkTotal(graph, edge) : null;
    const count = Number(b300Total ? b300Total.count : edge.count);
    if (Number.isFinite(count)) {
      let countText = `${b300Total || edge.countMode === 'total' ? '全组' : '每源'} ${count}`;
      const media = resolveMedia(graph, edge);
      const speed = b300Total ? b300Total.speed : media && media.speed;
      if (Number.isFinite(Number(speed))) countText += `×${speed}G`;
      pieces.push(countText);
    }
    if (edge.kind === 'management') pieces.unshift('MGMT · 独立管理口');
    const b300Labels = {
      'oob-spine-core': 'B300 OOB Spine → Core',
      'oob-tor-spine': 'B300 OOB 管理 Leaf → Spine',
      'oob-eor-spine': 'B300 计算 / Fabric 管理 Leaf → OOB Spine',
      'oob-other-core': 'B300 Core Pod OOB'
    };
    const sourceLabel = b300Total ? b300Total.label : isB300(graph) && b300Labels[edge.id] ? b300Labels[edge.id] : edge.label;
    if (sourceLabel) pieces.push(text(sourceLabel));
    if (prefix && pieces.length) pieces.unshift(prefix);
    return trim(pieces.join(' · ') || text(edge.id), 86);
  }
  function cableLabel(graph, edge) {
    if (isB300(graph) && ['rack-leaf', 'leaf-spine', 'spine-super'].includes(edge.id)) {
      const c = graph.baseResult && graph.baseResult.compute || {};
      return trim(isB300IB(graph)
        ? '1.6T twin-port OSFP · 2×800G XDR · RHS / IHS 与 OPN 依 RD-12520-001-V4.1'
        : `${integer(c.moduleRateGbps, 800)}G OSFP · ${integer(c.linksPerModule, 0) || '多'}×${integer(c.logicalRateGbps, 0)}G · 具体 OPN / AVL 依 NVIS138-NCPRA-B300 v2`, 120);
    }
    const media = resolveMedia(graph, edge);
    const mediaText = media ? text(media.label || media.id) : '';
    const cableText = edge.cable == null ? '' : (typeof edge.cable === 'object' ? text(edge.cable.label || edge.cable.name || edge.cable.model) : text(edge.cable));
    return trim([mediaText, cableText].filter(Boolean).join(' · '), 74);
  }

  function Builder(graph, options, section) {
    this.graph = graph;
    this.options = options;
    this.section = section;
    this.nodes = [];
    this.edges = [];
    this.groups = new Map();
    this.serial = 0;
    this.width = clamp(integer(options.deviceWidth, 240), 160, 320);
    this.plain = options.plain === true; /* 简略展示：custom 分支打开；RA 分区不动 */
    this.compactWidth = clamp(Math.min(164, Math.round(this.width * 0.69)), 138, 180);
    this.compactHeight = Math.round(this.compactWidth * 148 / 240);
    this.defaultHeight = Math.round(this.width * 148 / 240);
  }
  Builder.prototype.uid = function (kind, sourceId, suffix) {
    this.serial += 1;
    return `x6f/${idPart(this.section)}/${idPart(kind)}/${idPart(sourceId)}/${idPart(suffix == null ? this.serial : suffix)}`;
  };
  Builder.prototype.register = function (sourceId, plan) {
    if (!this.groups.has(sourceId)) this.groups.set(sourceId, []);
    this.groups.get(sourceId).push(plan);
  };
  Builder.prototype.device = function (node, rawSettings) {
    if (!node) return null;
    const settings = rawSettings || {};
    const spec = resolveModel(this.graph, node);
    const compact = settings.compact === true;
    const plain = settings.plain !== undefined ? settings.plain === true : this.plain === true;
    const width = settings.width || (plain ? 170 : (compact ? this.compactWidth : this.width));
    const height = plain ? 44 : Math.round(width * 148 / 240);
    const originalX = finite(node.x, 0);
    const originalY = finite(node.y, 0);
    const sourceId = text(node.id);
    const clone = settings.clone === true || settings.shared === true;
    const plan = {
      id: settings.id || this.uid('device', sourceId, settings.unit == null ? 'single' : settings.unit),
      kind: 'device', sourceId, originalNodeId: sourceId,
      label: text(settings.label || node.label, sourceId || '未命名节点'),
      model: node.model, spec,
      originalQty: integer(node.qty, 0), displayQty: settings.displayQty == null ? integer(node.qty, 0) : integer(settings.displayQty, 0),
      role: settings.role || roleOf(node, spec, settings.role), note: text(settings.note == null ? node.note : settings.note),
      x: finite(settings.x, originalX), y: finite(settings.y, originalY),
      originX: originalX, originY: originalY, width, height,
      unit: settings.unit, shared: settings.shared === true, isClone: clone,
      selectable: settings.selectable !== false, movable: isB300(this.graph) ? false : settings.movable !== false,
      rail: Number.isInteger(settings.rail) ? settings.rail : null,
      zIndex: settings.shared ? 2 : 4
    };
    if (/GB300|NVL72/i.test(String(node.model || node.label || ''))) {
      const dual = this.graph.baseResult && this.graph.baseResult.arch && this.graph.baseResult.arch.plane === 'dual';
      const rdNote = this.graph.profile === 'ib'
        ? '每个 Tray 有 4 个单端口 CX-8，每个 800G OSFP，连接 4 个 Rail；不合并成双 MPO 的半模块计数。'
        : `每台 GB300 提供 72 个 800G OSFP 笼位；经双端口模块拆分为 144×400G，接入 ${dual ? 2 : 4} 个 Plane。`;
      plan.note = plan.note && plan.note !== rdNote ? `${rdNote} ${plan.note}` : rdNote;
    }
    if (isB300(this.graph)) plan.note = `${B300_READONLY} ${plan.note}`.trim();
    plan.plain = plain;
    plan.svg = plain ? plainDeviceSvg(plan, spec) : deviceSvg(plan, spec, this.graph.profile);
    plan.svgUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(plan.svg)}`;
    this.nodes.push(plan);
    if (settings.register !== false) this.register(sourceId, plan);
    return plan;
  };
  Builder.prototype.frame = function (sourceId, x, y, width, height, label, style) {
    const plan = {
      id: this.uid('frame', sourceId, this.serial), kind: 'frame', sourceId: text(sourceId),
      x, y, width, height, label: text(label), displayOnly: true, selectable: false, movable: false,
      fill: style && style.fill || '#fffaf0', stroke: style && style.stroke || '#b9925c', zIndex: 0,
      textColor: style && style.textColor, fontSize: style && style.fontSize, fontWeight: style && style.fontWeight,
      labelY: style && style.labelY
    };
    this.nodes.push(plan);
    return plan;
  };
  Builder.prototype.relation = function (edge, sourcePlans, targetPlans, index) {
    const a = bounds(sourcePlans), b = bounds(targetPlans);
    const width = 22;
    const height = 22;
    const x = ((a.x + a.width / 2) + (b.x + b.width / 2)) / 2 - width / 2;
    const y = ((a.y + a.height / 2) + (b.y + b.height / 2)) / 2 - height / 2 + (index % 3) * 14;
    const details = [linkLabel(this.graph, edge, '整组逻辑关系'), cableLabel(this.graph, edge), '不映射或推测具体实物端口号'].filter(Boolean);
    const plan = {
      id: this.uid('relation', edge.id, index), kind: 'relation', sourceId: edge.id,
      x, y, width, height, label: text(edge.label || edge.id), details,
      displayOnly: true, selectable: false, movable: false,
      zIndex: 3
    };
    this.nodes.push(plan);
    return plan;
  };
  Builder.prototype.wire = function (edgeList, allowSharedMissing) {
    edgeList.forEach((edge, edgeIndex) => {
      let sources = (this.groups.get(edge.source) || []).filter((plan) => plan.kind === 'device');
      let targets = (this.groups.get(edge.target) || []).filter((plan) => plan.kind === 'device');
      if ((!sources.length || !targets.length) && !allowSharedMissing) return;
      if (!sources.length || !targets.length) return;
      const direct = sources.length === 1 && targets.length === 1;
      if (direct) {
        this.addEdge(edge, sources[0], targets[0], edgeIndex, '');
        return;
      }
      const relation = this.relation(edge, sources, targets, edgeIndex);
      sources.forEach((plan, index) => this.addEdge(edge, plan, relation, `${edgeIndex}:s:${index}`, ''));
      targets.forEach((plan, index) => this.addEdge(edge, relation, plan, `${edgeIndex}:t:${index}`, ''));
    });
  };
  Builder.prototype.addEdge = function (edge, source, target, suffix, label) {
    if (!source || !target || source.id === target.id) return;
    const management = edge.kind === 'management' || Boolean(resolveMedia(this.graph, edge) || {}).management;
    this.edges.push({
      id: this.uid('edge', edge.id, suffix), kind: 'edge', sourceId: edge.id,
      originalSourceNodeId: edge.source, originalTargetNodeId: edge.target,
      source: source.id, target: target.id, sourcePlan: source, targetPlan: target,
      label: label || '', management, originalEdge: edge,
      stroke: management ? '#78968b' : '#8a9bab', zIndex: 1
    });
  };
  Builder.prototype.grid = function (node, settings) {
    const config = settings || {};
    const count = integer(config.count, integer(node && node.qty, 0));
    const output = [];
    if (!node || count <= 0) return output;
    const visibleCount = config.representative && count > 4 ? 4 : count;
    const columns = Math.max(1, Math.min(config.representative ? 4 : (integer(config.columns, 16) || 16), visibleCount));
    const width = config.width || (config.compact === false ? this.width : this.compactWidth);
    const height = Math.round(width * 148 / 240);
    const gapX = config.gapX == null ? 18 : config.gapX;
    const gapY = config.gapY == null ? 18 : config.gapY;
    const blockWidth = columns * width + (columns - 1) * gapX;
    const center = finite(config.center, finite(node.x, 0) + blockWidth / 2);
    const left = center - blockWidth / 2;
    const top = finite(config.y, finite(node.y, 0));
    for (let local = 0; local < visibleCount; local += 1) {
      const sourceUnit = integer(config.start, 0) + (config.representative && count > 4 && local === 3 ? count : local + 1);
      const unit = typeof config.unitKey === 'function' ? config.unitKey(sourceUnit, local) : sourceUnit;
      const row = Math.floor(local / columns);
      const col = local % columns;
      const label = typeof config.label === 'function'
        ? config.label(sourceUnit, local)
        : `${text(node.label, node.id)}-${String(sourceUnit).padStart(3, '0')}`;
      output.push(this.device(node, {
        clone: true, compact: config.compact !== false, width,
        x: left + col * (width + gapX), y: top + row * (height + gapY),
        label, displayQty: 1, unit, note: config.note == null ? node.note : config.note
      }));
    }
    if (config.representative && count > 4 && config.representativeNote !== false) {
      const third = output[2], last = output[3];
      this.frame(`${node.id}-ellipsis`, Math.round((third.x + third.width + last.x) / 2 - 10), third.y + third.height / 2 - 15, 20, 30, '⋮',
        { fill: '#ffffff', stroke: '#91a6b8', fontSize: 20, labelY: 15 });
      this.frame(`${node.id}-grouping-note`, left, Math.max(0, top - 40), Math.max(220, blockWidth), 28, `前3台 + 末1台 · 省略 ${count - 4} 台 · 共 ${count} 台 · 缩略展示不新增硬件`,
        { fill: '#f7faff', stroke: '#a4b4c3', textColor: '#29475f', fontSize: 10, labelY: 14 });
    }
    return output;
  };
  Builder.prototype.single = function (id, settings) {
    const node = findNode(this.graph, id);
    if (!node) return null;
    return this.device(node, Object.assign({ id: `x6f/${idPart(this.section)}/original/${idPart(id)}` }, settings || {}));
  };

  function bounds(items) {
    const devices = (items || []).filter(Boolean);
    if (!devices.length) return { x: 0, y: 0, width: 1, height: 1 };
    const x = Math.min(...devices.map((item) => finite(item.x, 0)));
    const y = Math.min(...devices.map((item) => finite(item.y, 0)));
    const right = Math.max(...devices.map((item) => finite(item.x, 0) + finite(item.width, 1)));
    const bottom = Math.max(...devices.map((item) => finite(item.y, 0) + finite(item.height, 1)));
    return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
  }
  function selectedSu(graph, options) {
    const a = graph.baseResult && graph.baseResult.arch || {};
    const count = Math.max(1, integer(a.su, 1) || 1);
    const requested = integer(options.selectedSu == null ? options.su : options.selectedSu, 1) || 1;
    return clamp(requested, 1, count);
  }
  function suSlice(total, su, suCount) {
    const start = Math.round(total * (su - 1) / suCount);
    const end = Math.round(total * su / suCount);
    return { start, count: Math.max(0, end - start) };
  }

  /* Two-Tier Spectrum-X: one Plane contains four Rails. In every SU and every Plane,
     a Rail has ONE leaf. Rail #x is the tray's GPU #x path; a rail is NOT a plane.
     The customer drawings (NCP 98 v0.2 and NCP 182 v0.5) use the same reading order. */
  function buildMultiplaneTwoTier(graph, options, planeCount) {
    const b = new Builder(graph, options, 'eastwest');
    const result = graph.baseResult || {};
    const a = result.arch || {};
    const isQuad = planeCount === 4;
    const suCount = Math.max(1, integer(a.su, 1) || 1);
    const su = selectedSu(graph, options);
    const spineSource = findNode(graph, 'compute-spine');
    const leafSource = findNode(graph, 'compute-leaf');
    const rackSource = findNode(graph, 'gpu-racks');
    const spineQty = integer(spineSource && spineSource.qty, 0);
    const perPlaneSpines = Math.floor(spineQty / planeCount);
    const allLeaves = integer(leafSource && leafSource.qty, integer(result.compute && result.compute.leaves, 0));
    const perRailLeaves = Math.max(1, Math.ceil(allLeaves / (planeCount * 4)));
    const allRacks = integer(rackSource && rackSource.qty, integer(a.racks, 0));
    const rackPerSu = Math.max(1, integer(a.racksPerSU, isQuad ? 7 : 2) || 1);
    const rackStart = (su - 1) * rackPerSu;
    const rackCount = Math.max(0, Math.min(rackPerSu, allRacks - rackStart));
    const mainLeft = 48;
    const mainWidth = 1080;
    const center = mainLeft + mainWidth / 2;
    const sideX = mainLeft + mainWidth + 34;
    const sideWidth = 294;
    const railGap = 18;
    const railWidth = (mainWidth - railGap * 3) / 4;
    const railColors = ['#7099cb', '#74b49b', '#8c87cf', '#bd9b63'];
    const railLeft = (rail) => mainLeft + rail * (railWidth + railGap);
    const railCenter = (rail) => railLeft(rail) + railWidth / 2;
    let y = 106;

    function heading(key, top, title, detail) {
      b.frame(key, mainLeft, top, mainWidth, 48, `${title}\n${detail}`,
        { fill: '#ffffff', stroke: '#8299ad', textColor: '#102f4b', fontSize: 13, fontWeight: 700, labelY: 8 });
    }

    const sourceTotals = `BOM 合计：${integer(result.stats && result.stats.totalSwitchCount, 0)} 台交换机 · `
      + `${integer(result.compute && result.compute.totalLinks, 0)} 条计算链路 · ${integer(result.stats && result.stats.totalOptics, 0)} 只光学；不代表逐端口施工图`;
    b.frame('bom-totals', mainLeft, y - 44, mainWidth, 28, sourceTotals,
      { fill: '#f4fbf7', stroke: '#7fbf9a', textColor: '#1d5b3a', fontSize: 11, labelY: 14 });
    b.frame('plane-rail-reading-guide', mainLeft, y, mainWidth, 60,
      `${isQuad ? 'QUAD-PLANE · 4 个网络平面' : 'DUAL-PLANE · 2 个网络平面'}：Plane 是独立网络面，Rail 是 GPU / NIC 的固定接入轨道 · Rail ≠ Plane\n`
      + `Rail x 对应每个 Tray 的第 x 张 GPU / CX-8；每 SU 固定 4 Rail；下图为单个 SU 跨 4 Rail 的工作方式；每 Rail 在本 Plane 有 ${perRailLeaves} Leaf / ${suCount} SU`,
      { fill: '#f2f7fb', stroke: '#789ab5', textColor: '#173b61', fontSize: 13, fontWeight: 700, labelY: 11 });
    y += 78;

    const planeCardWidth = (mainWidth - 18 * (planeCount - 1)) / planeCount;
    for (let plane = 0; plane < planeCount; plane += 1) {
      const primary = plane === 0;
      b.frame(`plane-summary-${plane + 1}`, mainLeft + plane * (planeCardWidth + 18), y, planeCardWidth, 62,
        `PLANE ${plane + 1} · ${perPlaneSpines} Spine${primary ? ' · 本图展开' : ' · 同构折叠'}\n每 Rail ${perRailLeaves} Leaf / 全部 ${suCount} SU；${primary ? '下方仅示 SU-' + su : '不重复计硬件'}`,
        { fill: primary ? '#e7f8ee' : '#f5f7fa', stroke: primary ? '#3d9764' : '#a7b7c5', textColor: primary ? '#196444' : '#526b7d', fontSize: 11, fontWeight: 700, labelY: 12 });
    }
    y += 82;

    heading('layer-spine', y, `2 Spine · PLANE 1 · ${perPlaneSpines} 台`,
      `${spineQty.toLocaleString()} 台分布式 Spine 独立配属于 ${planeCount} 个 Plane；本层不与其它 Plane 的 Spine 互联。Leaf × Spine 为本 Plane 内 Full-mesh · RD:399–403`);
    b.frame('plane-1-spine-pool', mainLeft, y + 43, mainWidth, 158,
      'PLANE 1 · 独立交换域 / CORE POD SPINE POOL · 下卡为本 Plane 代表性设备；真实 Leaf–Spine 为本平面内全互联',
      { fill: '#eef4fa', stroke: '#5b7fae', textColor: '#173b61', fontSize: 12, fontWeight: 700, labelY: 10 });
    const spinePlans = b.grid(spineSource, {
      count: perPlaneSpines, columns: 4, center, y: y + 94, width: 142,
      representative: true, representativeNote: false,
      label: (unit) => `P1 · Spine-${String(unit).padStart(3, '0')}`,
      note: `Plane 1 本地代表；${perPlaneSpines} Spine / Plane；源 compute-spine 总量 ${spineQty} 不变；Plane 同构但互不共享 Spine 堆叠`
    });
    y = bounds(spinePlans).y + bounds(spinePlans).height + 64;
    if (result.compute && result.compute.leafSpineShuffleRequired) {
      b.frame('leaf-spine-shuffle', mainLeft, y - 18, mainWidth, 72,
        `LEAF–SPINE SHUFFLE · 本规模 ${spineQty} Spine > 252（33–64 SU / 504 Spine）\n按 RA Table 4 footnote a 必须使用 Shuffle 保持 lane mapping；${result.compute.leafSpineLinks} 条 Leaf-Spine MPO 已在原计算中计数，不新增条数。\n本坐标为逻辑中间层，不新增交换机；具体 Shuffle 配线需深化，不与 Tray→Leaf 的 Shuffle 混为一段。`,
        { fill: '#fff4e6', stroke: '#c18640', textColor: '#6e451a', fontSize: 12, fontWeight: 700, labelY: 13 });
      y += 82;
    }

    heading('layer-rail-leaves', y, `1 Rail-Leaf · PLANE 1 · 当前 SU-${su}`,
      `Rail #x 接入每 Tray 第 x 个 GPU；每 Rail / 每 Plane / 每 SU 为 1 Leaf；当前每 Rail 共 ${perRailLeaves} Leaf（跨 ${suCount} SU）；不在同一 Rail 内虚构 Leaf Pair`);
    for (let rail = 0; rail < 4; rail += 1) {
      b.frame(`plane-1-rail-${rail + 1}`, railLeft(rail), y + 43, railWidth, 147,
        `RAIL ${rail + 1} · 1 Leaf / SU-${su} / Plane 1\n全 Rail ${perRailLeaves} Leaf = ${suCount} SU × 1；GPU ${rail + 1} 接入轨道`,
        { fill: '#f8fbfe', stroke: railColors[rail], textColor: '#173b61', fontSize: 11, fontWeight: 700, labelY: 11 });
      b.device(leafSource, {
        clone: true,
        id: `x6f/eastwest/device/compute-leaf/plane-1-rail-${rail + 1}-su-${su}`,
        unit: `plane-1-rail-${rail + 1}-su-${su}`,
        rail,
        width: 176, x: railCenter(rail) - 88, y: y + 95,
        label: `P1 · Rail ${rail + 1} · SU-${su} · Leaf`,
        displayQty: 1,
        note: `每个 Rail / Plane / SU 的 1 台 Leaf。Rail ${rail + 1} 在整个集群含 ${perRailLeaves} 台（跨 ${suCount} SU），本卡仅当前 SU-${su} / Plane 1 的角色映射；不伪称已分配具体 unit_ID；源 compute-leaf 总量 ${allLeaves} 不变`
      });
    }
    y += 233;

    if (rackSource && rackCount) {
      b.frame('shuffle-plane-map', mainLeft, y, mainWidth, 70,
        isQuad
          ? `SHUFFLE PLANE MAP · 每个 OSFP 2×MPO，4×100G lanes；同一 Rail 的 GPU 通过外部 Shuffle 分散到 Plane 1–4（每 Plane 200G）\nShuffle block 1: Tray x / x+1 MPO1 → Plane 1–2 · block 2: MPO2 → Plane 3–4；无新增交换机 · RD:1004–1016`
          : `DIRECT DUAL-PLANE · 同一 Rail 每 GPU 的两条 400G MPO 分别接入两个 Plane 的同轨 Leaf；无需 Shuffle · RD:365–368`,
        { fill: isQuad ? '#faf5e9' : '#f0f8f5', stroke: isQuad ? '#b9925c' : '#6a9e88', textColor: '#5c4827', fontSize: 11, fontWeight: 600, labelY: 12 });
      y += 89;
      heading('layer-gpu', y, `5 GPU Rack · SU-${su} · ${rackCount} 柜 / ${rackCount * 72} GPU`,
        `每柜 18 Tray × 4 Rail = 72 GPU；每个 Tray 的第 x 张 GPU 是 Rail x 的来源；各 Plane 共享同一机柜引用，不重复计物料`);
      const widths = 174;
      const count = Math.min(rackCount, 2);
      const blockWidth = count * widths + (count - 1) * 48;
      for (let local = 0; local < count; local += 1) {
        const sourceUnit = local === 0 && rackCount > 1 ? rackStart + 1 : rackStart + rackCount - local;
        b.device(rackSource, {
          clone: true, shared: true,
          unit: `su-${su}-rack-${sourceUnit}`,
          width: widths, x: center - blockWidth / 2 + local * (widths + 48), y: y + 62,
          label: `SU-${su} · Rack ${sourceUnit}`,
          displayQty: 1,
          note: `当前 SU-${su} ${rackCount} 台中的一个机柜；72×800G OSFP → 144×400G，每 Tray 第 x GPU 连接 Rail x；所有 Plane 共用这一真实机柜，不新增机柜。源机柜总量 ${allRacks}，此处只是首尾两张代表卡`
        });
      }
      y += 192;
    }
    b.wire((graph.links || []).filter((edge) => EW_LINKS.has(edge.id)));
    b.edges.forEach((edge) => {
      const rail = edge.targetPlan && edge.targetPlan.rail;
      if (Number.isInteger(rail) && railColors[rail]) edge.stroke = railColors[rail];
    });
    const ufm = b.single('ufm', { x: sideX + 42, y: 212, width: 206 });
    if (ufm) ufm.note = `${text(findNode(graph, 'ufm').note)}；UFM/FNM 为管理路径，不连到图中 Rail/Plane 业务平面`;
    b.note = 'Plane 为独立网络面；Rail 为 Tray 内 GPU/NIC 的轨道；本图代表单 SU 与各 Plane 的同构关系，不提供虚拟跨 Rail 或跨 Plane 路由器。';
    b.readout = `${allLeaves} Leaf / ${spineQty} Spine · ${planeCount} Plane × 4 Rail/SU · SU-${su}`;
    return b;
  }

  /* B300 uses the same Builder/source links as the other RA drawings. Only the
     * presentation branch differs: RD node pools and SU scopes replace the legacy
     * platform's rack/rail cards. Every quantity below is read from the result. */
  /* B300 NVL8: eight physical rails per node but four grouped rail groups.
     Rail-isolated connects one GPU/leaf, grouped connects two GPUs/leaf.
     IB is a distinct eight-rail optimized fabric; three-tier drawings use SLGs. */
  function buildB300Eastwest(graph, options) {
    const b = new Builder(graph, options, 'eastwest');
    const result = graph.baseResult || {};
    const a = result.arch || {}, c = result.compute || {};
    const ib = isB300IB(graph);
    const tier = a.computeTier || 'two';
    const planeCount = ib ? 1 : (a.plane === 'dual' ? 2 : 4);
    const grouped = !ib && a.railGrouping !== 'isolated';
    const groupCount = ib ? 8 : 4;
    const su = selectedSu(graph, options);
    const suCount = Math.max(1, integer(a.su, 1) || 1);
    const nodesPerSU = integer(a.nodesPerSU, 0);
    const leafSource = findNode(graph, 'compute-leaf');
    const spineSource = findNode(graph, 'compute-spine');
    const coreSource = findNode(graph, 'super-spine');
    const serverSource = findNode(graph, 'gpu-racks');
    const leafQty = integer(leafSource && leafSource.qty, 0);
    const spineQty = integer(spineSource && spineSource.qty, 0);
    const coreQty = integer(coreSource && coreSource.qty, 0);
    const servers = integer(a.servers, integer(serverSource && serverSource.qty, 0));
    const gpus = integer(a.gpus, 0);
    const sgSize = tier === 'three' ? (ib ? 4 : 8) : 0;
    const sgCount = tier === 'three' ? Math.max(1, Math.ceil(suCount / sgSize)) : 0;
    const sg = tier === 'three' ? Math.min(sgCount, Math.floor((su - 1) / sgSize) + 1) : 0;
    const sgFirstSu = tier === 'three' ? (sg - 1) * sgSize + 1 : 0;
    const sgLastSu = tier === 'three' ? Math.min(suCount, sgFirstSu + sgSize - 1) : 0;
    const sgNodes = tier === 'three' ? (sgLastSu - sgFirstSu + 1) * nodesPerSU : 0;
    const left = 50, mainWidth = 1080, center = left + mainWidth / 2;
    const sideX = left + mainWidth + 34;
    const railColors = ['#7099cb', '#74b49b', '#8c87cf', '#bd9b63'];
    const groupWidth = tier === 'three' ? 256 : 256;
    const groupGap = (mainWidth - groupWidth * 4) / 3;
    const style = { fill: '#f4f7fb', stroke: '#8ca4b8', textColor: '#173b61', fontSize: 12, fontWeight: 700, labelY: 13 };
    const label = (txt, color) => `${txt}${color ? ` · ${color}` : ''}`;
    function heading(id, y, text, detail) {
      b.frame(id, left, y, mainWidth, 52, `${text}
${detail}`, style);
    }
    function groupCenter(index) {
      return left + (index % 4) * (groupWidth + groupGap) + groupWidth / 2;
    }
    const sourceTotals = `B300 ${ib ? 'Quantum-3' : 'NVIS138 Spectrum-X'} · ${servers} Nodes / ${gpus} GPU · ${leafQty} Leaf / ${spineQty} Spine${coreQty ? ` / ${coreQty} Core` : ''} · ${integer(result.stats && result.stats.totalOptics, 0)} 只光学`;
    b.frame('bom-totals', left, 58, mainWidth, 32, sourceTotals,
      { fill: '#f4fbf7', stroke: '#7fbf9a', textColor: '#1d5b3a', fontSize: 11, labelY: 16 });
    b.frame('b300-rd-scope', left, 102, mainWidth, 76,
      `${ib ? 'QUANTUM-3 / 8 个 Rail（同-index HCA/GPU → 同轨 Leaf）' : `${a.plane === 'dual' ? 'DUAL-PLANE' : 'QUAD-PLANE'} / 节点内 8 GPU + 8 CX-8，4 个 Rail Group`}
${ib ? '8 个 rail group，不是 RoCE 的 Plane 分组；每 HCA 800G XDR，按源原语物理连接。' : `${grouped ? 'GROUPED：1 Leaf 连接每节点 2 GPU；每 Rail Group 合并相邻 2 Rails。' : 'RAIL-ISOLATED：1 Leaf 连接每节点 1 GPU，不与 Grouped 的节点接入密度混淆。'}`}
源：${b300Source(graph)}；${B300_READONLY}`,
      { fill: '#eef6f0', stroke: '#6b9c7d', textColor: '#1d5b3a', fontSize: 12, fontWeight: 600, labelY: 12 });

    b.frame('b300-plane-overview', left, 195, mainWidth, 44,
      ib ? `IB 为独立计算网络；当前 SG ${sg || '-'} · 8 Rail / SU
不变更 SU / SLG 的实际节点分配；Kernel/Spine 表值来自 BOMEngineB300IB`
        : `本图展开 PLANE 1 · ${Math.max(1, Math.floor(spineQty / planeCount))} Spine / Plane；其它 ${planeCount - 1} 个 Plane 同构折叠
每个 Rail Group 在每个 Plane 的 Leaf、每 SU 节点为引擎分组，不将所有 Rail 硬指派到全局 Leaf 池`,
      { fill: '#eef3fa', stroke: '#789ab5', textColor: '#173b61', fontSize: 11, fontWeight: 600, labelY: 15 });

    let y = 252;
    if (tier === 'three' && coreSource && coreQty) {
      heading('layer-core', y,
        `1 ${ib ? 'Compute Core' : 'SuperSpine'} · ${coreQty} 台`,
        `4 个 Core Groups；${Math.floor(coreQty / 4)} 台 / Core Group；按源原语上连本 Group 的各 SLG，不按旧全局共享池绘制`);
      b.grid(coreSource, { count: coreQty, columns: 4, center, y: y + 58, width: 136, representative: true,
        label: unit => `${ib ? 'Core' : 'SS'}-${String(unit).padStart(3, '0')}`,
        note: `B300 ${ib ? 'IB' : a.plane === 'quad' ? 'Quad' : ''} Core；原始 ${coreQty} 台，Core Group 集按源关系，不代表逐个真实 unit 的硬指派。` });
      y += 174;
    }
    if (tier !== 'three') {
      heading('layer-spine', y,
        `2 Compute Spine · ${spineQty} 台 · ${text(spineSource && spineSource.model, '型号未提供')}${ib ? '' : ` / ${Math.max(1, Math.floor(spineQty / planeCount))} / Plane`}`,
        ib ? '每 Rail 为完整 fat-tree；Leaf 上联到 Spine 的全 mesh 只读原 links' : '普通 Leaf ↔ Spine；此层为 Rail Group 共享，但节点接入仍区分 grouped / isolated，且 Plane 不可互换');
      b.grid(spineSource, { count: ib ? spineQty : Math.max(1, Math.floor(spineQty / planeCount)), columns: 4, center, y: y + 58, width: 142, representative: true,
        label: unit => `${ib ? 'IB' : 'P1'} · Spine-${String(unit).padStart(3, '0')}`,
        note: `${ib ? 'IB 全局非阻塞交换域' : 'Plane 1 对应交换域'}；全部 ${spineQty} 台来自引擎与输入，不由屏幕代表卡决定。` });
      y += 174;
    }

    if (c.leafSpineShuffleRequired) {
      b.frame('b300-leaf-spine-shuffle', left, y, mainWidth, 54,
        `额外 LEAF–SPINE SHUFFLE · ${a.servers} 节点（16,384 GPU）起必需
保持 lane mapping；${c.leafSpineLinks} 条 400G 等效连接保持源数量，额外配线深化以项目 AVL 为准`,
        { fill: '#fff4e6', stroke: '#c18640', textColor: '#6e451a', fontSize: 12, fontWeight: 700, labelY: 15 });
      y += 66;
    }

    const rgHeader = tier === 'three'
      ? `3 ${ib ? 'SLG' : 'Spine-Leaf Group'} · ${ib ? '4 Leaf + 4 Spine' : '8 Leaf + 8 Spine'} / Rail Group · ${text(leafSource && leafSource.model, '型号未提供')}`
      : `2 Compute Leaf · ${leafQty} 台 · ${text(leafSource && leafSource.model, '型号未提供')} · Rail Groups`;
    heading('layer-leaf', y, rgHeader,
      tier === 'three'
        ? `${ib ? 'IB' : 'RoCE Quad'} 第 ${sg}/${sgCount} SU Group · SU${sgFirstSu}–${sgLastSu} · ${sgNodes} Nodes；每 Rail Group 内含独立 SLG，不同组才经 Core 连接`
        : `本图 SU-${su}/${suCount} · ${nodesPerSU} Nodes；${groupCount} 个 Rail Group / SU；${ib ? '每 Rail Group 含 1 Leaf / SU，按 HCA 同-index连接' : `每 Rail Group 在 1 Plane / 1 SU 为 1 Leaf，${grouped ? '合并相邻 2 Rails' : 'rail-isolated 独立 Rails'}`}`);
    y += 60;
    const gridWidth = tier === 'three' ? 105 : 176;
    for (let group = 0; group < groupCount; group += 1) {
      const x = groupCenter(group) - groupWidth / 2;
      const row = Math.floor(group / 4);
      const top = y + row * 170;
      const range = ib ? `Rail ${group + 1}` : `Rail ${group * 2 + 1} + ${group * 2 + 2}`;
      const count = tier === 'three' ? (ib ? 4 : 8) : 1;
      const textTitle = tier === 'three'
        ? `${range} · 独立 SLG · ${count} Leaf + ${count} Spine`
        : `${ib ? `Rail Group ${group + 1}` : `RG ${group + 1} (${range})`} · 1 Leaf / SU-${su}`;
      b.frame(`b300-rl-group-${group + 1}`, x, top, groupWidth, 166,
        `${textTitle}
${tier === 'three' ? `SU Group ${sg} · ${sgNodes} nodes；包含下面两层代表` : `${ib ? `HCA #${group + 1} = Rail ${group + 1}` : grouped ? '每 Leaf 连接该 SU 每节点 2 GPU' : '每 Leaf 连接该 SU 每节点 1 GPU'}；其他 SU 不虚构为重复 Leaf Pool`}`,
        { fill: '#f8fbfe', stroke: railColors[group % 4], textColor: '#173b61', fontSize: 10, fontWeight: 700, labelY: 12 });
      const leafPlans = b.grid(leafSource, { count, columns: tier === 'three' ? 4 : 1, center: groupCenter(group), y: top + 49, width: gridWidth, gapX: 8, gapY: 6,
        unitKey: unit => `b300-${ib ? 'ib-' : ''}${tier}-rg-${group + 1}-sg-${sg || su}-leaf-${unit}`,
        label: unit => `${tier === 'three' ? `SG${sg}-RG${group + 1} · Leaf ${unit}` : `P1 · RG ${group + 1} · SU-${su} · Leaf`}`,
        note: `${tier === 'three' ? 'RD SLG 结构展示，不映射虚构 unit_ID' : `${ib ? 'IB 同一 rail index' : grouped ? 'Grouped 双 GPU/leaf' : 'Rail-isolated 单 GPU/leaf'}；源 compute-leaf 总量 ${leafQty}`}`,
        rail: group % 4 });
      if (tier === 'three') {
        b.grid(spineSource, { count, columns: 4, center: groupCenter(group), y: top + 111, width: 67, gapX: 8, gapY: 6,
          unitKey: unit => `b300-${ib ? 'ib-' : ''}${tier}-rg-${group + 1}-sg-${sg}-spine-${unit}`,
          label: unit => `SLG-Spine ${unit}`, representativeNote: false,
          note: `每条 Rail / Rail Group 内含 ${count} 个 Spine；全局 ${spineQty} 台，本图只代表当前 SU Group。` });
      }
    }
    y += groupCount > 4 ? 340 : 178;
    if (c.leafSpineShuffleRequired) y += 0;
    b.frame(tier === 'three' ? 'b300-slg-reading-note' : 'b300-railmap', left, y, mainWidth, 70,
      tier === 'three'
        ? `Node ↔ Leaf ↔ SLG Spine ↔ Core / SuperSpine
当前是 SU Group ${sg} / ${sgCount}；SU-${su} 定位到该 SG，不把 SU 与 4K /2.3K 的大组决算混同。`
        : ib
          ? `8×800G HCA / HGX Node · 同-index GPU 选择同_track Leaf；没有 RoCE Shuffle。`
          : a.plane === 'quad'
            ? `SHUFFLE · 每 GPU 的 CX-8 提供 8×100G lanes → 4 Plane，每 Plane 200G（2×100G）
Node → 所选 Rail Group Leaf；Leaf → 该 Plane Spine；GPU 与 CX-8 是 PCIe 连接，不是把 NVLink 当作外部网络链路。`
            : `DIRECT DUAL-PLANE · 每 GPU 分别接 2 个 Plane、每 Plane 400G
无 Node–Leaf Shuffle；Leaf-Spine 按原生源表值显示，不混用 Quad 比例。`,
      { fill: '#f2f7fb', stroke: '#789ab5', textColor: '#173b61', fontSize: 12, fontWeight: 600, labelY: 16 });
    y += 85;
    heading('layer-servers', y, `${tier === 'three' ? 4 : 3} HGX B300 NVL8 · SU-${su} / ${suCount}`,
      `当前 SU ${nodesPerSU} Nodes / ${nodesPerSU * 8} GPU；8 GPU / Node；每 Node 8×CX-8${ib ? '（1×800G / HCA）' : ''}${nodesPerSU ? `；本 SU 页节点数 ${nodesPerSU}，不是机柜数。` : ''}`);
    if (serverSource) {
      b.device(serverSource, {
        clone: true, shared: true, width: 264, x: center - 132, y: y + 57,
        label: `SU-${su} · HGX B300 NVL8 · ${nodesPerSU} Nodes`,
        displayQty: nodesPerSU,
        unit: `b300-${ib ? 'ib-' : 'roce-'}-su-${su}-servers`,
        note: `每 Node 8 GPU；与所有 Plane 共享同一个真实服务器；源总量 ${servers} Nodes / ${gpus} GPU，不能把一个节点按整柜系统重复计数。`
      });
      y += 171;
    }
    b.wire((graph.links || []).filter((edge) => EW_LINKS.has(edge.id)));
    const ufm = b.single('ufm', { x: sideX + 42, y: 279, width: 216 });
    if (ufm) ufm.note = 'UFM 管理 IB 独立计算网络；不参与 Rail / Node–Leaf 的物理业务接口分配。';
    b.note = `${B300_READONLY}
RD: b300-roce-rd.txt:280–306,343–369,390–400; IB: b300-ib-rd.txt:411–449,469–486。当前 ${tier} / ${groupCount} 个分组 / ${ib ? 'IB' : grouped ? 'grouped' : 'isolated'}。`;
    b.readout = `${servers} Nodes / ${gpus} GPU · ${leafQty} Leaf / ${spineQty} Spine${coreQty ? ` / ${coreQty} Core` : ''} · SU-${su}`;
    return b;
  }

  function buildEastwest(graph, options) {
    if (isB300(graph)) return buildB300Eastwest(graph, options || {});
    const result = graph.baseResult || {};
    const arch = result.arch || {};
    const isIbStart = graph.profile === 'ib' || arch.plane === 'ib';
    const isThreeTierStart = arch.computeTier === 'three' || Boolean(findNode(graph, 'super-spine'));
    if (!isIbStart && !isThreeTierStart) {
      return buildMultiplaneTwoTier(graph, options, arch.plane === 'dual' ? 2 : 4);
    }
    const b = new Builder(graph, options, 'eastwest');
    const a = result.arch || {};
    const isIb = graph.profile === 'ib' || a.plane === 'ib';
    const isQuad = !isIb && a.plane === 'quad';
    const isDual = !isIb && a.plane === 'dual';
    const threeTier = a.computeTier === 'three' || Boolean(findNode(graph, 'super-spine'));
    const planeCount = isIb ? 1 : (isDual ? 2 : 4);
    const suCount = Math.max(1, integer(a.su, 1) || 1);
    const su = selectedSu(graph, options);
    const spineSource = findNode(graph, 'compute-spine');
    const coreSource = findNode(graph, 'super-spine');
    const leafSource = findNode(graph, 'compute-leaf');
    const rackSource = findNode(graph, 'gpu-racks');
    const spineQty = integer(spineSource && spineSource.qty, 0);
    const coreQty = integer(coreSource && coreSource.qty, 0);
    const allLeaves = integer(leafSource && leafSource.qty, integer(result.compute && result.compute.leaves, 0));
    const allRacks = integer(rackSource && rackSource.qty, integer(a.racks, 0));
    const rackPerSu = Math.max(1, integer(a.racksPerSU, isIb ? 16 : (isDual ? 2 : 7)) || 1);
    const rackStart = (su - 1) * rackPerSu;
    const rackCount = Math.max(0, Math.min(rackPerSu, allRacks - rackStart));
    const leafSlice = suSlice(allLeaves, su, suCount);
    const mainLeft = 46;
    const mainWidth = threeTier ? 1400 : 944;
    const center = mainLeft + mainWidth / 2;
    const sideX = mainLeft + mainWidth + 34;
    const sideWidth = 290;
    const railGap = 14;
    const railWidth = (mainWidth - railGap * 3) / 4;
    const railColors = ['#7099cb', '#74b49b', '#8c87cf', '#bd9b63'];
    const headerStyle = { fill: '#ffffff', stroke: '#8299ad', textColor: '#102f4b', fontSize: 14, fontWeight: 700, labelY: 7 };
    const groupStyle = { fill: '#eef4fa', stroke: '#8ca4b8', textColor: '#173b61', fontSize: 11, fontWeight: 700, labelY: 9 };
    let y = 132;

    // Source totals come from the committed BOM, not from the representative cards:
    // the view shows a few representative units, so it must state both numbers
    // instead of implying the drawn cards add up to the purchase quantity.
    const sourceTotals = `BOM 合计：${integer(result.stats && result.stats.totalSwitchCount, 0)} 台交换机 · `
      + `${integer(result.compute && result.compute.totalLinks, 0)} 条计算链路 · `
      + `${integer(result.stats && result.stats.totalOptics, 0)} 只光学；本视图为代表卡，不逐台展开`;
    function header(key, top, title, detail) {
      b.frame(key, mainLeft, top, mainWidth, 46, `${title}\n${detail}`, headerStyle);
    }
    function railLeft(rail) { return mainLeft + rail * (railWidth + railGap); }
    function railCenter(rail) { return railLeft(rail) + railWidth / 2; }
    function displayCard(key, x, top, width, height, label) {
      b.frame(key, x, top, width, height, label, groupStyle);
    }
    // Other planes are folded into ONE summary strip instead of listing each plane.
    // The numbers still add up to the same BOM; the strip is display-only.
    function otherPlaneCards(top, perPlaneSpines, perPlaneLeafText) {
      if (isIb) return;
      const hidden = planeCount - 1;
      if (hidden <= 0) return;
      b.frame('planes-folded', sideX, top, sideWidth, 96,
        `Plane 2–${planeCount} · 已折叠 ${hidden} 个平面\n每 Plane ${perPlaneSpines} Spine；${perPlaneLeafText}\n合计 ${hidden * perPlaneSpines} Spine 同构，不新增硬件`);
    }

    // One strip is enough: the previous build rendered two near-identical total
    // rows (bom-totals + bom-totals-verify) one above the other.
    b.frame('bom-totals', mainLeft, y - 40, mainWidth, 30, sourceTotals,
      { fill: '#f4fbf7', stroke: '#7fbf9a', textColor: '#1d5b3a', fontSize: 11, labelY: 15 });

    if (!threeTier && spineSource && spineQty) {
      const perPlaneSpines = Math.floor(spineQty / planeCount);
      header('layer-spine', y, isIb ? '2 Spine · 四 Rail 共享 Spine Pool' : `2 Spine · Primary Plane 1 · ${perPlaneSpines} Spine / Plane`,
        isIb ? `原始 ${spineQty} Spine；全组 Full-mesh 逻辑关系，不按 Rail 猜配真实成员` : `Plane 1 使用本 Plane 的第1–${perPlaneSpines}台；代表首3/末1，不使用全局末 Spine`);
      otherPlaneCards(y, perPlaneSpines, isQuad ? '每 Plane 4 Rail × 1 Leaf / SU；全局每 Rail 4 Leaf / SU' : '每 Plane 4 Rail × 1 Leaf / SU');
      // RD places the two-tier compute spine (and the converged core/border) in the
      // central Core Pod, not inside the compute HAC. Wrap the spine cards in an
      // explicit Core Pod frame so the drawing matches that placement.
      const spineRows = Math.ceil(perPlaneSpines / 4);
      const spineHeight = Math.max(110, 62 + spineRows * (Math.round(142 * 148 / 240) + 18) + 20);
      b.frame('core-pod-two-tier', mainLeft, y - 12, mainWidth, spineHeight,
        'CORE POD · 两层设计：计算 Spine 与收敛 Core/Border 集中在 Core Pod（RA ib-rd:1629–1631 · RoCE App. F）',
        Object.assign({}, groupStyle, { fill: '#eef3fb', stroke: '#5b7fae' }));
      const spinePlans = b.grid(spineSource, {
        count: perPlaneSpines, columns: 4, center, y: y + 62, width: 142, representative: true, representativeNote: false,
        label: (unit) => isIb ? `Spine-${String(unit).padStart(3, '0')}` : `P1 · Spine-${String(unit).padStart(3, '0')}`,
        note: isIb ? `IB 共享 Spine Pool；源数量 ${spineQty} 台不变` : `Plane 1 本地范围 1–${perPlaneSpines}；源 compute-spine 总数量 ${spineQty} 不变`
      });
      y = bounds(spinePlans).y + bounds(spinePlans).height + 68;
    } else if (threeTier && coreSource && coreQty) {
      if (isIb) {
        const perCoreGroup = Math.floor(coreQty / 4);
        header('layer-core', y, '3 Core · InfiniBand 四个 Core Groups',
          `每组 ${perCoreGroup} Core；仅 group/relationship mapping，不把末位编号当真实 Spine ID`);
        b.frame('core-pod-three-tier', mainLeft, y - 12, mainWidth, 282,
          'CORE POD · 三层设计：SuperSpine/Core 集中在 Core Pod（RA ib-rd:1631–1633）',
          Object.assign({}, groupStyle, { fill: '#eef3fb', stroke: '#5b7fae' }));
        for (let group = 0; group < 4; group += 1) {
          const x = railLeft(group);
          b.frame(`core-group-${group + 1}`, x, y + 58, railWidth, 151,
            `Core Group ${group + 1} · ${perCoreGroup} 台\n代表首3/末1 · 不新增硬件`, groupStyle);
          b.grid(coreSource, {
            count: perCoreGroup, start: group * perCoreGroup, columns: 2, center: railCenter(group), y: y + 98,
            width: 72, gapX: 8, gapY: 8, representative: true, representativeNote: false,
            unitKey: (unit) => `core-group-${group + 1}-${unit}`,
            label: (unit) => `CG${group + 1} · Core-${String(unit).padStart(3, '0')}`,
            note: `Core Group ${group + 1} 组级关系；不代表与某 Rail 一一绑定；原始 Core 数量 ${coreQty} 不变`
          });
        }
        y += 269;
      } else {
        const perPlaneCores = Math.floor(coreQty / planeCount);
        const perCoreGroup = Math.floor(perPlaneCores / 8);
        header('layer-superspine', y, '3 SuperSpine · Primary Plane 1 · 8 SuperSpine Groups',
          `本 Plane ${perPlaneCores} SuperSpine，每组 ${perCoreGroup} 台；按 SLG 组级关联，非端口施工图`);
        otherPlaneCards(y, Math.floor(spineQty / planeCount), '每 Rail SLG = 8 Spine + 8 Leaf');
        b.frame('core-pod-three-tier', mainLeft, y - 12, mainWidth, 236,
          'CORE POD · 三层设计：SuperSpine 与收敛 Common Core/Border 集中在 Core Pod（RA roce App. F · ib-rd:1631–1633）',
          Object.assign({}, groupStyle, { fill: '#eef3fb', stroke: '#5b7fae' }));
        for (let group = 0; group < 8; group += 1) {
          const groupWidth = 160;
          const gap = (mainWidth - groupWidth * 8) / 7;
          b.device(coreSource, {
            clone: true, unit: `p1-super-group-${group + 1}`, width: 132,
            x: mainLeft + group * (groupWidth + gap) + (groupWidth - 132) / 2, y: y + 62,
            label: `P1 · SuperSpine G${group + 1} · ${perCoreGroup}/组`, displayQty: perCoreGroup,
            note: `SuperSpine Group ${group + 1} 的组级摘要，${perCoreGroup} 台；不映射具体板端口；原始 super-spine 数量 ${coreQty} 不变`
          });
        }
        y += 210;
      }
    }

    if (threeTier && spineSource && spineQty) {
      const suGroups = Math.max(1, Math.ceil(suCount / (isIb ? 1 : 8)));
      const groupNumber = isIb ? su : clamp(Math.floor((su - 1) / 8) + 1, 1, suGroups);
      const spinePerSlg = isIb ? 4 : 8;
      header('layer-slg-spine', y, isIb ? `2 Spine · SU Group ${groupNumber} · 四 Rail SLG` : `2 Spine · Primary Plane 1 · SU Group ${groupNumber}`,
        isIb ? '每 Rail SLG = 4 Spine；组内逻辑 Full-mesh，非真实 Spine 成员分配' : '每 Rail SLG = 8 Spine；每 SLG 同时包含下层的 8 Leaf');
      const railFrames = [];
      for (let rail = 0; rail < 4; rail += 1) {
        const x = railLeft(rail);
        const deviceWidth = isIb ? 142 : 72;
        const columns = isIb ? 2 : 4;
        const rows = spinePerSlg / columns;
        const deviceHeight = Math.round(deviceWidth * 148 / 240);
        const frameHeight = 38 + rows * deviceHeight + (rows - 1) * 8 + 12;
        b.frame(`slg-${groupNumber}-rail-${rail + 1}-spine`, x, y + 58, railWidth, frameHeight,
          `Rail ${rail + 1} · SLG · ${spinePerSlg} Spine`, Object.assign({}, groupStyle, { stroke: railColors[rail] }));
        const plans = b.grid(spineSource, {
          count: spinePerSlg, columns, center: railCenter(rail), y: y + 96,
          width: deviceWidth, gapX: 8, gapY: 8, representativeNote: false,
          unitKey: (unit) => `su-group-${groupNumber}-rail-${rail + 1}-slg-spine-${unit}`,
          label: (unit) => `R${rail + 1} · SLG Spine-${unit}`,
          note: `SU Group ${groupNumber} / Rail ${rail + 1} 的 SLG 逻辑代表；不把这台图卡硬指派为真实 Rail Spine 成员`
        });
        railFrames.push(bounds(plans));
      }
      y = Math.max(...railFrames.map((box) => box.y + box.height)) + 64;
    }

    if (leafSource && allLeaves) {
      const visibleLeaves = threeTier ? 4 * (isIb ? 4 : 8) : (isIb ? leafSlice.count : Math.floor(leafSlice.count / planeCount));
      const leafTitle = threeTier
        ? (isIb ? '1 Leaf / Rail · 每 Rail SLG 4 Leaf / SU' : '1 Leaf / Rail · 每 Rail SLG 8 Leaf / 8 SU')
        : (isIb ? `Leaf Pair · SU-${su} · 16 Leaf / 4 Rail` : `Leaf Pair · Primary Plane 1 · SU-${su}`);
      const leafDetail = threeTier
        ? '组为代表视图，非逐端口施工分配；省略 SU Group 不转换为硬件或 BOM'
        : (isIb
          ? `每对 2 Leaf；本 SU 16 Leaf → 8 对；无 RoCE Shuffling · 原始范围 #${leafSlice.start + 1}–${leafSlice.start + leafSlice.count}`
          : `本 Plane 的 SU 4 Leaf → 2 张 Leaf Pair 卡；全局 SU ${leafSlice.count} Leaf / 每 Rail ${leafSlice.count / 4} · 原始范围 #${leafSlice.start + 1}–${leafSlice.start + leafSlice.count}`);
      header('layer-leaf-rails', y, leafTitle, leafDetail);
      const railFrames = [];
      for (let rail = 0; rail < 4; rail += 1) {
        if (!threeTier && !isIb) {
          if (rail > 0) continue;
          const pairCount = Math.ceil(visibleLeaves / 2);
          const pairWidth = 150;
          for (let pair = 0; pair < pairCount; pair += 1) {
            const pairX = mainLeft + 24 + pair * (pairWidth + 22);
            b.frame(`leaf-pair-${su}-${pair + 1}`, pairX - 8, y + 58, pairWidth + 16, 108,
              `SU-${su} · Leaf Pair ${pair + 1} · 2 Leaf`, Object.assign({}, groupStyle, { fill: '#fff8ed' }));
            const plan = b.device(leafSource, {
              clone: true, width: pairWidth,
              x: pairX, y: y + 66,
              label: `SU-${su} · Leaf Pair ${pair + 1} · Plane 1`,
              displayQty: 2,
              unit: `plane-1-su-${su}-leaf-pair-${pair + 1}`,
              note: `每对 2 台 Leaf；本 Plane 的 SU-${su} 共 ${visibleLeaves} Leaf；源 compute-leaf 总数 ${allLeaves} 不变`
            });
            railFrames.push(bounds([plan]));
          }
          continue;
        }
        const railCount = Math.floor(visibleLeaves * rail / 4);
        const nextRailCount = Math.floor(visibleLeaves * (rail + 1) / 4);
        const count = nextRailCount - railCount;
        if (!count) continue;
        const x = railLeft(rail);
        const threeCompact = threeTier && !isIb;
        const deviceWidth = threeTier ? (isIb ? 142 : 72) : 92;
        const columns = threeTier ? (isIb ? 2 : 4) : 2;
        const rows = Math.ceil(count / columns);
        const deviceHeight = Math.round(deviceWidth * 148 / 240);
        const frameHeight = 38 + rows * deviceHeight + (rows - 1) * 8 + 12;
        b.frame(`rail-${rail + 1}-leaf`, x, y + 58, railWidth, Math.max(104, frameHeight),
          `Rail ${rail + 1} · ${count} Leaf${isIb ? ' / SU' : ''}`, Object.assign({}, groupStyle, { fill: '#fff8ed', stroke: railColors[rail] }));
        const first = leafSlice.start + railCount;
        const plans = b.grid(leafSource, {
          count, start: first, columns, center: railCenter(rail), y: y + 96,
          width: deviceWidth, gapX: 8, gapY: 8, representativeNote: false,
          unitKey: !isIb
            ? (unit) => threeTier
              ? `su-group-${clamp(Math.floor((su - 1) / 8) + 1, 1, Math.ceil(suCount / 8))}-rail-${rail + 1}-slg-leaf-${unit}`
              : `plane-1-su-${su}-rail-${rail + 1}-leaf-${unit}`
            : undefined,
          label: (unit) => threeTier && !isIb
            ? `SU${(clamp(Math.floor((su - 1) / 8) + 1, 1, Math.ceil(suCount / 8)) - 1) * 8 + unit} · R${rail + 1} Leaf`
            : (isIb ? `R${rail + 1} · Leaf-${String(unit).padStart(3, '0')}` : `P1 · R${rail + 1} · SU${su} Leaf`),
          note: threeTier && !threeCompact
            ? `IB SU Group ${su} / Rail ${rail + 1} 的4台 Leaf 同盒展示；原 compute-leaf 数量 ${allLeaves} 不变`
            : (threeTier
              ? `RoCE SU Group 的 SLG 组级 Leaf/Rail 视图；本地角色不映射真实 unit_ID；原始 compute-leaf 数量 ${allLeaves} 台不变；不构成逐端口施工分配`
              : `组级 Leaf/Rail 视图；源 SU 范围 #${leafSlice.start + 1}–${leafSlice.start + leafSlice.count}，本图本地角色不映射真实 unit_ID；原始 compute-leaf 数量 ${allLeaves} 台不变；不构成逐端口施工分配`)
        });
        railFrames.push(bounds(plans));
      }
      if (railFrames.length) y = Math.max(...railFrames.map((box) => box.y + box.height)) + 64;
    }

    if (rackSource && rackCount) {
      if (isQuad && result.compute && result.compute.shuffleRequired) {
        header('layer-shuffle', y, '4 Shuffle · External Shuffling / MPO Lane Mapping',
          'Compute Tray → Leaf / Rail 的100G Lane重映射；无新增交换机，不参与硬件或BOM计数');
        y += 104;
      } else if (!isIb && isDual) {
        b.frame('no-shuffle', mainLeft, y, mainWidth, 28, 'Dual-Plane 直连 · No Shuffling Layer', groupStyle);
        y += 54;
      }
      const gpuTier = isQuad ? 5 : 4;
      const rdGroupNumber = clamp(Math.floor((su - 1) / 8) + 1, 1, Math.ceil(suCount / 8));
      const rdFirstSu = (rdGroupNumber - 1) * 8 + 1;
      const rdLastSu = Math.min(suCount, rdFirstSu + 7);
      const gpuTitle = isIb
        ? `${gpuTier} GPU 机柜 · SU Group ${su} · 16 racks`
        : (threeTier ? `${gpuTier} GPU 机柜 · SU Group ${rdGroupNumber} · SU${rdFirstSu}–${rdLastSu}` : `${gpuTier} GPU 机柜 · SU-${su} · ${rackPerSu} racks`);
      const gpuDetail = isIb
        ? '288nodes,72×800G/rack,4 Rail · 每 Tray 4×CX-8 单端口@800G · 1,152 GPU/SU'
        : `${rackPerSu * 72} GPU/SU · 每柜 72×800G OSFP → 144×400G${threeTier ? ` · 仅代表 SU${rdFirstSu}–${rdLastSu}，省略组不生成硬件` : ''}`;
      header('layer-gpu', y, gpuTitle, gpuDetail);
      if (threeTier && !isIb) {
        const suGroups = Math.ceil(suCount / 8);
        const groupNumber = clamp(Math.floor((su - 1) / 8) + 1, 1, suGroups);
        const firstSu = (groupNumber - 1) * 8 + 1;
        for (let local = 0; local < Math.min(8, suCount - firstSu + 1); local += 1) {
          const actualSu = firstSu + local;
          const width = 148;
          const gapX = (mainWidth - width * 4 - 20 * 3) / 3;
          b.device(rackSource, {
            clone: true, shared: true, unit: `su-group-${groupNumber}-su-${actualSu}`, width,
            x: mainLeft + 10 + (local % 4) * (width + gapX), y: y + 62 + Math.floor(local / 4) * 111,
            label: `SU${actualSu} · 7 racks / 504 GPU`, displayQty: rackPerSu,
            note: `SU Group ${groupNumber} / SU${actualSu} 机柜组引用；7 racks，72×800G OSFP→144×400G；共享端点不重复计入 BOM`
          });
        }
        if (groupNumber < suGroups) {
          const lastFirst = (suGroups - 1) * 8 + 1;
          displayCard('last-su-group-display-only', sideX, y + 62, sideWidth, 116,
            `末组 SU Group ${suGroups} · SU${lastFirst}–${suCount}\n仅 displayOnly 缩略，省略中间 SU Group\n不生成节点、硬件、链路或 BOM`);
        }
        y += 62 + 2 * 111;
      } else if (!threeTier) {
        const rackGroup = b.device(rackSource, {
          clone: true, shared: true, width: 230,
          x: center - 115, y: y + 62, displayQty: rackCount,
          label: `SU-${su} · ${rackCount} 柜 · ${rackCount * 72} GPU`,
          unit: `su-${su}-rack-group`,
          note: `SU-${su} 机柜组汇总卡：${rackCount} 柜 × 72 GPU = ${rackCount * 72} GPU；额定/PDU 135 kW/柜，合计 ${rackCount * 135} kW；源机柜总数 ${allRacks} 不变，不重复计入 BOM`
        });
        y = rackGroup.y + rackGroup.height + 34;
      } else {
        if (threeTier && isIb && su < suCount) {
          displayCard('last-su-group-display-only', sideX, y + 62, sideWidth, 116,
            `末组 SU Group ${suCount} · 16 racks / 1,152 GPU\n仅 displayOnly 缩略，省略中间 SU Group\n不生成节点、硬件、链路或 BOM`);
        }
        const rackPlans = b.grid(rackSource, {
          count: rackCount, start: rackStart, columns: 4, center, y: y + 62, width: 180,
          gapX: 14, representative: true, representativeNote: false,
          label: (unit) => isIb ? `R${String(unit).padStart(3, '0')} · 4 Rail` : `GB300-R${String(unit).padStart(3, '0')}`,
          note: isIb
            ? `SU Group ${su}：288 nodes / 16 racks / 1152 GPU；72×800G/rack，4 Rail；每 Tray 4×CX-8 单端口@800G；源机柜总数 ${allRacks} 不变`
            : `SU-${su}：${rackCount} racks / ${rackCount * 72} GPU；72×800G OSFP→144×400G；源机柜总数 ${allRacks} 不变`
        });
        y = bounds(rackPlans).y + bounds(rackPlans).height + 30;
      }
    }

    const ufm = b.single('ufm', { x: sideX + 38, y: threeTier ? 444 : 132, width: 214 });
    if (ufm) ufm.note = `${text(findNode(graph, 'ufm').note)}；UFM/FNM 为源管理关系，非业务数据链路`;
    if (isIb) displayCard('representative-warning', sideX, threeTier ? 566 : 296, sideWidth, 98,
      '组为代表视图，非逐端口施工分配\nSLG / Full-mesh 仅为原 links 的逻辑关系\n真实端口与成员分配须以施工表为准');
    b.wire((graph.links || []).filter((edge) => EW_LINKS.has(edge.id)));
    b.note = '组为代表视图，非逐端口施工分配；共享/缩略图卡不新增硬件，原 nodes/links 与 BOM 不变。';
    b.readout = isIb
      ? `${allLeaves} Leaf / ${spineQty} Spine${coreQty ? ` / ${coreQty} Core` : ''} · 4 Rail · 无 RoCE Shuffle`
      : `${allLeaves} Leaf / ${spineQty} Spine${coreQty ? ` / ${coreQty} SuperSpine` : ''} · ${planeCount} Plane · SU-${su}`;
    return b;
  }

  function endpointGroups(graph, roleId) {
    const result = graph.baseResult || {};
    const cv = result.converged || {};
    if (roleId === 'ci') {
      const node = findNode(graph, 'gpu-racks');
      if (!node) return [];
      if (isB300(graph)) {
        const arch = result.arch || {};
        return [{ node, label: 'HGX B300 BF3240 · 双 400G CI', qty: integer(arch.servers, integer(node.qty, 0)), note: '每 Node 1×BF3240，2×400G CI；共享源端点，不重复采购', shared: true }];
      }
      return [{ node, label: 'GB300 BF3 接入（共享端点）', qty: integer(node.qty, 0), note: text(node.note), shared: true }];
    }
    if (roleId === 'hps') {
      const node = findNode(graph, 'hps-servers');
      return node ? [{ node, label: text(node.label, 'HPS 服务器'), qty: integer(node.qty, 0), note: text(cv.hpsSpec && cv.hpsSpec.label || node.note) }] : [];
    }
    const node = findNode(graph, 'app-servers');
    if (!node) return [];
    return (cv.appGroups || []).map((group, index) => ({
      node,
      label: text(group.label || `普通服务器 · 分组 ${index + 1}`),
      qty: integer(group.qty, 0),
      note: text(group.spec && group.spec.label || node.note),
      groupIndex: index
    }));
  }

  /* GB300 Converged network follows the user's NCP diagram: Internet + Lease
     borders at the top, one shared spine layer, then CI / HPS / Control lanes.
     Quantity, pair pages and server forms come only from the computed result. */
  function buildGb300ConvergedFabric(graph, options) {
    const b = new Builder(graph, options, 'converged');
    const a = graph.baseResult && graph.baseResult.arch || {};
    const cv = graph.baseResult && graph.baseResult.converged || {};
    const spine = findNode(graph, 'ci-spine');
    const core = findNode(graph, 'ci-core');
    const spineQty = integer(spine && spine.qty, 0);
    const coreQty = integer(core && core.qty, 0);
    const left = 60;
    const fullWidth = 1140;
    const laneWidth = 348;
    const laneGap = 24;
    const laneX = (index) => left + index * (laneWidth + laneGap);

    const borderInternet = b.single('border-internet', { width: 166, x: left + 98, y: 148, label: 'Internet Border · 2台' });
    const borderLease = b.single('border-lease', { width: 166, x: left + 590, y: 148, label: 'Lease Line Border · 2台' });
    b.frame('north-south-reading-guide', left, 92, fullWidth, 42,
      'Internet Border (SN4700 / QSFP-DD) · Lease Line (SN5610 / OSFP) → 共享融合 Spine → CI / HPS / Control；Firewall 为旁挂 HA，不画成串接设备',
      { fill: '#f4f7fb', stroke: '#8a9db0', textColor: '#173b61', fontSize: 12, fontWeight: 600, labelY: 13 });
    b.frame('north-south-export-caption', left, 144, fullWidth, 88,
      'EXPORT / EDGE · Internet 与 Lease Line 各自成组\n↙ 2×Internet Border        |        2×Lease Border ↘；每组 16×400G 上联，按源关系接入共享 Spine，不重复采购',
      { fill: '#f1e8f8', stroke: '#a27bbc', textColor: '#583471', fontSize: 11, fontWeight: 600, labelY: 18 });

    let spineY = 288;
    if (core && coreQty) {
      b.frame('shared-common-core', left, spineY - 40, fullWidth, 140,
        `SHARED COMMON CORE · ${coreQty} 台\n三层规模的上层共享 Core；CI / HPS / Control 跨域采用源关系，不混入 GPU 东西向计算网`,
        { fill: '#eef4fa', stroke: '#6389b2', textColor: '#173b61', fontSize: 13, fontWeight: 700, labelY: 15 });
      b.grid(core, { count: coreQty, columns: 4, center: left + fullWidth / 2, y: spineY + 16, width: 142, representative: true });
      spineY += 191;
    }
    b.frame('shared-converged-spine', left, spineY - 40, fullWidth, 140,
      `SHARED CONVERGED SPINE · ${spineQty} 台\n${a.convergedTier === 'two' ? '两层：TAN / HPS / OBJ&CP Leaf 的全部双上联只用这一套共享 Spine，不设 HPS Spine 或 Control Spine' : '三层（需要 Common Core）：才设置专属 HPS Spine / Control Spine，不在两层图例硬套'}`,
      { fill: '#e8f3ec', stroke: '#6b9c7d', textColor: '#1c5131', fontSize: 13, fontWeight: 700, labelY: 15 });
    b.grid(spine, { count: spineQty, columns: 4, center: left + fullWidth / 2, y: spineY + 16, width: 142, representative: true });
    const hasCore = a.convergedTier === 'three' && coreQty > 0;
    const quantityOf = (id) => { const source = findNode(graph, id); return source ? integer(source.qty, 0) : 0; };
    if (hasCore && quantityOf('hps-spine') > 0) {
      b.single('hps-spine', { width: 148, x: left + 280, y: spineY + 185, label: 'HPS Spine / 上联' });
      b.frame('hps-spine-contract', left + 340, spineY + 187, 600, 65, '三层 HPS 独立 Spine → 共享 Common Core，保持源图实际拓扑', { fill: '#f5f2f8', stroke: '#9a86b2' });
    }
    if (hasCore && quantityOf('control-spine') > 0) {
      b.single('control-spine', { width: 148, x: left + 654, y: spineY + 185, label: 'Control Spine / 上联' });
    }
    const lanesTop = spineY + 294;
    const roles = [
      { id: 'ci', nodeId: 'ci-leaf', label: 'Compute Fabric · TAN Leaf Pair', fill: '#eff8e5', stroke: '#83ab5c' },
      { id: 'hps', nodeId: 'hps-leaf', label: 'HPS Fabric · HPS Leaf Pair', fill: '#f4f0fa', stroke: '#a28abe' },
      { id: 'control', nodeId: 'control-leaf', label: 'Control / Data Lake · OBJ&CP Leaf Pair', fill: '#faf4ea', stroke: '#c3a06b' }
    ];
    const leafPerBlock = Math.max(1, integer(cv.ciLeaf, 0) / Math.max(1, integer(cv.blocks, integer(a.blocks, 1))));
    roles.forEach((role, roleIndex) => {
      const source = findNode(graph, role.nodeId);
      if (!source) return;
      const x = laneX(roleIndex);
      const quantity = integer(source.qty, 0);
      const pairTotal = Math.ceil(quantity / 2);
      const selected = clamp(integer(options.pairPages && options.pairPages[role.id], 0), 0, Math.max(0, pairTotal - 1));
      const block = role.id === 'ci' ? Math.min(Math.max(1, integer(a.blocks, 1)), Math.floor(selected * 2 / leafPerBlock) + 1) : 0;
      const blockRacks = role.id === 'ci' ? Math.max(0, Math.min(integer(a.blockRacks, 14), integer(a.racks, 0) - (block - 1) * integer(a.blockRacks, 14))) : 0;
      b.frame(`${role.id}-lane-background`, x - 16, lanesTop - 44, laneWidth + 16, 90,
        `${role.label}\n${quantity} 台 · ${Math.floor(quantity / 2)} 完整 Pair${quantity % 2 ? ' · 余 1 台待冗余' : ''}`,
        { fill: role.fill, stroke: role.stroke, textColor: '#173b61', fontSize: 11, fontWeight: 700, labelY: 16 });

      b.frame(`${role.id}-selected-pair`, x, lanesTop + 64, laneWidth, 156,
        `${role.id.toUpperCase()} Pair ${selected + 1}/${pairTotal} · 双上联${block ? ` · Compute Block ${block}` : ''}\n每个 Node/Server 的接入按源端口形态；Pair 选择不改变 BOM`,
        { fill: '#ffffff', stroke: role.stroke, textColor: '#173b61', fontSize: 11, fontWeight: 600, labelY: 18 });
      [selected * 2 + 1, selected * 2 + 2].forEach((unit, index) => {
        if (unit > quantity) return;
        b.device(source, {
          clone: true, compact: true, width: 106,
          x: x + 42 + index * 140, y: lanesTop + 111,
          label: `Leaf ${index === 0 ? 'A' : 'B'} · #${unit}`,
          unit, displayQty: 1,
          note: `${role.label}；实际序号 ${unit}/${quantity}；双上联共享融合 Spine；两台的型号与端口使用源模型`
        });
      });

      const groups = endpointGroups(graph, role.id);
      let endpointY = lanesTop + 253;
      if (role.id === 'ci') {
        b.device(graph.nodes.find(node => node.id === 'gpu-racks'), {
          clone: true, shared: true, compact: true, width: 240,
          x: x + 38, y: endpointY,
          label: `Block ${block} · ${blockRacks}柜 / ${blockRacks * 72} GPU`,
          unit: `converged-ci-block-${block}`,
          note: `SHARED Compute Block：${blockRacks}柜（与东西向同一机柜，不重复采购）· ${cv.ciTrayLeaf} 条400G BF3接入链路为全集群源数据；BF3双上联到 TAN Leaf A/B`
        });
      } else {
        groups.forEach((group, index) => {
          b.device(group.node, {
            id: b.uid('endpoint-group', group.node.id, `${role.id}-${index}`),
            clone: true, shared: group.shared === true, compact: true, width: 240,
            label: role.id === 'hps' ? `Storage · ${group.qty}台` : `${group.label} · ${group.qty}台`,
            displayQty: group.qty,
            unit: `group-${index + 1}`,
            x: x + 38, y: endpointY,
            note: `${group.note || '端口形态按当前输入'}；${group.shared ? 'SHARED 共享端点；' : ''}用户实际输入，不套用附录的固定节点数`,
          });
          endpointY += 122;
        });
      }
      if (role.id === 'control' && integer(cv.controlNodes, 0) > 0) {
        b.frame('control-reservation-note', x, endpointY, laneWidth, 56,
          `${integer(cv.controlNodes, 0)} RA 控制节点预留不额外生成服务器`, { fill: '#f5f7fa', stroke: '#93a6b7' });
      }
    });
    b.wire((graph.links || []).filter((edge) => CV_LINKS.has(edge.id)));
    if (borderInternet) borderInternet.note = 'Internet 边界：SN4700；按源数据使用 QSFP-DD 介质与 HA Firewall 旁挂关系。';
    if (borderLease) borderLease.note = 'Lease Line 边界：SN5610；按源数据使用 OSFP 介质，与 Internet 边界分组分别显示。';
    b.note = `NORTH–SOUTH / 当前 ${a.racks || 0} 柜 · ${integer(cv.ciLeaf, 0)} TAN Leaf · ${integer(cv.hpsQty, 0)} HPS服务器 · ${integer(cv.appQty, 0)}其他服务器\n两层所有双上联共用 ${spineQty} 台 Spine；只有三层且需要 Common Core 才设置 HPS Spine / Control Spine。端点数量、Leaf Pair 和端口规格均读自计算结果。`;
    b.readout = `${spineQty} Converged Spine${core && coreQty ? ` + ${coreQty} Common Core` : ''} · TAN/HPS/OBJ&CP 双上联`;
    return b;
  }

  function buildConverged(graph, options) {
    if (graph.profile === 'roce' || graph.profile === 'ib') return buildGb300ConvergedFabric(graph, options);
    const b = new Builder(graph, options, 'converged');
    const spine = findNode(graph, 'ci-spine');
    const core = findNode(graph, 'ci-core');
    const spineQty = integer(spine && spine.qty, 0);
    const coreQty = integer(core && core.qty, 0);
    const center = Math.max(420, (Math.min(Math.max(1, spineQty), 4) * b.compactWidth + (Math.min(Math.max(1, spineQty), 4) - 1) * 18) / 2 + 60);
    const borderLease = b.single('border-lease', { x: center - 190, y: 50, compact: true });
    const borderInternet = b.single('border-internet', { x: center + 55, y: 50, compact: true });
    let top = (borderLease || borderInternet) ? 50 + b.compactHeight + 80 : 90;
    if (core && coreQty) {
      b.grid(core, { count: coreQty, columns: 4, center, y: top, representative: true, label: (unit) => `Common-Core-${String(unit).padStart(3, '0')}` });
      top += Math.ceil(Math.min(4, coreQty) / 4) * (b.compactHeight + 18) + 100;
    }
    if (spine && spineQty) {
      b.grid(spine, { count: spineQty, columns: 4, center, y: top, representative: true, label: (unit) => `Converged-Spine-${String(unit).padStart(3, '0')}` });
      top += Math.ceil(Math.min(4, spineQty) / 4) * (b.compactHeight + 18) + 85;
    }
    const roles = [
      { id: 'ci', nodeId: 'ci-leaf', label: 'CI Leaf Pair · GPU / BF3' },
      { id: 'hps', nodeId: 'hps-leaf', label: 'HPS Leaf Pair · 存储网络' },
      { id: 'control', nodeId: 'control-leaf', label: 'Control Leaf Pair · 普通服务器' }
    ];
    const laneWidth = 260;
    roles.forEach((role, roleIndex) => {
      const source = findNode(graph, role.nodeId);
      if (!source) return;
      const quantity = integer(source && source.qty, 0);
      const totalPairs = Math.ceil(quantity / 2);
      const selectedPair = clamp(integer(options.pairPages && options.pairPages[role.id], 0), 0, Math.max(0, totalPairs - 1));
      const pairCount = totalPairs ? 1 : 0;
      const laneX = 70 + roleIndex * (laneWidth + 50);
      b.frame(`${role.id}-lane-background`, laneX - 22, top - 54, laneWidth + 34, 80,
        `${role.label} · ${quantity} 台 · ${Math.floor(quantity / 2)} 完整 Pair${quantity % 2 ? ' + 1 台待冗余' : ''}`,
        { fill: '#f8fafc', stroke: '#a4b4c3' });
      const pairY = top + 42;
      for (let pair = 0; pair < pairCount; pair += 1) {
        const x = laneX + (pair % 2) * 380;
        const y = pairY + Math.floor(pair / 2) * 164;
        const first = (selectedPair + pair) * 2 + 1;
        const second = first + 1;
        b.frame(source.id, x - 10, y - 26, laneWidth + 16, 151,
          `${role.id.toUpperCase()} Pair ${selectedPair + pair + 1} · 实际 #${first}${second <= quantity ? ` / #${second}` : ' / 待冗余'}`,
          { fill: '#fffaf0', stroke: second <= quantity ? '#b9925c' : '#c57b6d' });
        b.device(source, {
          clone: true, compact: true, width: 115, unit: first, label: `Leaf A · #${String(first).padStart(3, '0')}`, displayQty: 1,
          x, y, note: `实际 Leaf ${first}/${quantity}；模型与端口来自源型号`
        });
        if (second <= quantity) {
          b.device(source, {
            clone: true, compact: true, width: 115, unit: second, label: `Leaf B · #${String(second).padStart(3, '0')}`, displayQty: 1,
            x: x + 120, y, note: `实际 Leaf ${second}/${quantity}；与 Leaf A 成对展示`
          });
        } else {
          b.frame(`${source.id}-unpaired`, x + 179, y - 2, 174, b.compactHeight + 4,
            `Leaf B · 待冗余\n不自动补齐设备`,
            { fill: '#fff1ef', stroke: '#c57b6d' });
        }
      }
      const endpointsY = pairY + Math.max(1, Math.ceil(pairCount / 2)) * 164 + 55;
      const groups = endpointGroups(graph, role.id);
      groups.forEach((group, index) => {
        b.device(group.node, {
          id: b.uid('endpoint-group', group.node.id, `${role.id}-${index}`),
          clone: true, shared: group.shared === true, compact: false,
          label: group.label, displayQty: group.qty, unit: `group-${index + 1}`,
          x: laneX,
          y: endpointsY + index * (b.defaultHeight + 45),
          note: `${group.note || '端口形态未提供'}${group.shared ? ' · SHARED，不重复采购' : ' · 源数量按分组展示，不新增硬件'}`
        });
      });
      if (role.id === 'control') {
        const cv = graph.baseResult && graph.baseResult.converged || {};
        if (integer(cv.controlNodes, 0) > 0) {
          b.frame('control-reservation-note', laneX, endpointsY + Math.ceil(groups.length / 2) * (b.defaultHeight + 80), 600, 58,
            `RA 控制节点预留：${integer(cv.controlNodes, 0)} · 已包含于源 app-control 关系，不新增设备`,
            { fill: '#f4f7fa', stroke: '#aab8c4' });
        }
      }
    });
    const pairBottom = Math.max(1, ...b.nodes.filter(item => item.kind === 'device').map(item => item.y + item.height));
    const groupsBottom = pairBottom + 90;
        if (borderLease) borderLease.note = text((findNode(graph, 'border-lease') || {}).note);
    if (borderInternet) borderInternet.note = text((findNode(graph, 'border-internet') || {}).note);
    b.wire((graph.links || []).filter((edge) => CV_LINKS.has(edge.id)));
    b.note = isB300(graph)
      ? `${B300_READONLY}\n原文：${b300Source(graph)}；CI 每 Node BF3240 双 400G，Leaf A/B 与 HPS/appGroup 数量均承袭源结果。`
      : 'Leaf A/B 均来自实际 quantity；奇数只标“待冗余”。HPS 与每个 appGroup 独立展示实际 spec.label；连线仅承袭源关系。';
    b.readout = `${integer(spine && spine.qty, 0)} Converged Spine · CI / HPS / Control 按实际 Leaf Pair 展开`;
    return b;
  }

  function buildOob(graph, options) {
    const b = new Builder(graph, options, 'oob');
    const nodes = (graph.nodes || []).filter((node) => OOB_NODES.has(node.id));
    const positions = {
      'oob-border': [430, 60],
      'oob-core': [260, 220],
      'oob-spine': [680, 220],
      'oob-other-spine': [830, 400],
      'server-mgmt-leaf': [480, 400],
      firewall: [830, 585],
      'oob-tor': [270, 585],
      'oob-eor': [640, 585]
    };
    nodes.forEach((node, index) => {
      const [x, y] = positions[node.id] || [80 + (index % 3) * 310, 850];
      const b300Labels = {
        'oob-tor': 'SN2201 · 计算节点管理（源数量）',
        'oob-eor': 'SN2201 · Compute / Fabric 管理 Leaf',
        'oob-spine': 'OOB Spine · RD / 项目容量规划',
        'oob-other-spine': 'OOB Spine · Core Pod',
        'server-mgmt-leaf': 'SN2201 · 服务器/OBJ&CP管理Leaf（≤36管理端口/台）'
      };
      b.single(node.id, { x, y, compact: true, label: isB300(graph) && b300Labels[node.id] ? b300Labels[node.id] : node.label });
    });
    const relevant = (graph.links || []).filter((edge) => edge.category === 'N5' || edge.kind === 'management');
    const sharedSources = [];
    relevant.forEach((edge) => {
      [edge.source, edge.target].forEach((id) => {
        if (!OOB_NODES.has(id) && findNode(graph, id) && !sharedSources.includes(id)) sharedSources.push(id);
      });
    });
    const local = bounds(b.nodes.filter((plan) => plan.kind === 'device'));
    sharedSources.forEach((id, index) => {
      const node = findNode(graph, id);
      b.device(node, {
        id: b.uid('shared-management', id, index), clone: true, shared: true, compact: true,
        label: `${text(node.label, id)} · 管理对象`, displayQty: integer(node.qty, 0),
        x: 70 + (index % 8) * (b.compactWidth + 38),
        y: local.y + local.height + 130 + Math.floor(index / 8) * (b.compactHeight + 45),
        note: 'SHARED 管理对象；独立管理口连接，不重复计入此处设备/BOM'
      });
    });
    b.wire(relevant);
    b.note = isB300(graph)
      ? `${B300_READONLY}\n原文：${b300Source(graph)}；OOB Leaf/Spine 数量直接采用源 oob 输出，容量模板与未决端口须按 RD 深化。`
      : '绿色虚线为源图管理链路，使用独立管理口；蓝色实线为实际 OOB 设备关系。两种端口不混计，SHARED 不新增硬件。';
    b.readout = `${nodes.length} OOB 设备组 · ${relevant.length} 条实际管理/OOB 关系`;
    return b;
  }

  function buildCustom(graph, options) {
    const b = new Builder(graph, { deviceWidth: options.deviceWidth || 240, plain: options.plain !== false }, 'custom');
    (graph.nodes || []).forEach((node, index) => {
      const hasX = Number.isFinite(Number(node.x));
      const hasY = Number.isFinite(Number(node.y));
      b.device(node, {
        id: `x6f/custom/original/${idPart(node.id)}`,
        x: hasX ? Number(node.x) : 50 + (index % 4) * (b.width + 65),
        y: hasY ? Number(node.y) : 60 + Math.floor(index / 4) * (b.defaultHeight + 85)
      });
    });
    b.wire(graph.links || []);
    b.note = '自定义图使用实际 X/Y 与实际 nodes/links；未知型号只显示源 label/note，不猜端口。';
    b.readout = `${graph.nodes.length} 节点 / ${graph.links.length} 连接`;
    return b;
  }

  function translateBuilder(builder, dx, dy, name, english) {
    builder.nodes.forEach((plan) => { plan.x += dx; plan.y += dy; });
    const box = bounds(builder.nodes);
    const band = {
      id: builder.uid('domain-band', name, 'background'), kind: 'band',
      x: box.x - 40, y: box.y - 74, width: box.width + 80, height: box.height + 116,
      label: `${english} · ${name}`, note: `${builder.readout || ''}\n${builder.note || ''}`,
      displayOnly: true, selectable: false, movable: false, zIndex: -5
    };
    builder.nodes.push(band);
    return builder;
  }
  function buildPlan(graph, options) {
    const section = text(options.section || options.view || 'all').toLowerCase();
    if (graph.mode === 'custom') {
      const custom = buildCustom(graph, options);
      return { nodes: custom.nodes, edges: custom.edges, section: 'custom' };
    }
    if (!graph.baseResult && !Array.isArray(graph.nodes)) throw new Error('RA 图缺少 baseResult 或 nodes。');
    if (section === 'eastwest' || section === 'ew' || section === 'ra') {
      const builder = translateBuilder(buildEastwest(graph, options), 0, 0, '东西向计算网络', 'EAST–WEST');
      return { nodes: builder.nodes, edges: builder.edges, section: 'eastwest' };
    }
    if (section === 'converged' || section === 'cv') {
      const builder = translateBuilder(buildConverged(graph, options), 0, 0, '南北向融合网络', 'CONVERGED');
      return { nodes: builder.nodes, edges: builder.edges, section: 'converged' };
    }
    if (section === 'oob' || section === 'management') {
      const builder = translateBuilder(buildOob(graph, options), 0, 0, 'OOB 管理网络', 'OUT–OF–BAND');
      return { nodes: builder.nodes, edges: builder.edges, section: 'oob' };
    }
    if (section !== 'all') throw new Error(`未知 X6Fabric section：${section}`);
    const builders = [buildEastwest(graph, options), buildConverged(graph, options), buildOob(graph, options)];
    const titles = [
      ['东西向计算网络', 'EAST–WEST · COMPUTE FABRIC'],
      ['南北向融合网络', 'NORTH–SOUTH · CONVERGED FABRIC'],
      ['OOB 管理网络', 'OUT–OF–BAND · MANAGEMENT']
    ];
    const nodes = [], edges = [];
    let offsetY = 0;
    builders.forEach((builder, index) => {
      const box = bounds(builder.nodes);
      const dx = 45 - box.x;
      const dy = offsetY + 100 - box.y;
      const shifted = translateBuilder(builder, dx, dy, titles[index][0], titles[index][1]);
      nodes.push(...shifted.nodes);
      edges.push(...shifted.edges);
      offsetY = bounds(shifted.nodes).y + bounds(shifted.nodes).height + 100;
    });
    return { nodes, edges, section: 'all' };
  }

  function addPlanToGraph(graph, plan) {
    const lookup = new Map();
    plan.nodes.forEach((item) => {
      lookup.set(item.id, item);
      if (item.kind === 'device') {
        const visualNode = graph.addNode({
          id: item.id, sourceId: item.sourceId, shape: 'image', x: item.x, y: item.y, width: item.width, height: item.height,
          zIndex: item.zIndex, ports: portConfig(item.width),
          attrs: { image: { xlinkHref: item.svgUri, preserveAspectRatio: 'none' } },
          data: {
            sourceId: item.sourceId, originalNodeId: item.originalNodeId,
            originX: item.originX, originY: item.originY,
            baseX: item.x, baseY: item.y, unit: primitiveCopy(item.unit),
            originalQty: item.originalQty, displayQty: item.displayQty,
            isDisplayCopy: item.isClone === true, shared: item.shared === true,
            selectable: item.selectable, displayOnly: false, movable: item.movable
          }
        });
        /* X6 custom data remains authoritative; the direct marker also makes display
           clones auditable when inspecting cells without unpacking their data bag. */
        visualNode.sourceId = item.sourceId;
      } else if (item.kind === 'relation') {
        graph.addNode({
          id: item.id, shape: 'rect', x: item.x, y: item.y, width: item.width, height: item.height,
          zIndex: item.zIndex, movable: false,
          attrs: {
            body: { fill: '#ffffff', stroke: '#8a9bab', strokeWidth: 1.2, rx: 9, ry: 9 },
            label: { text: '◇', fill: '#526b7d', style: 'color:#526b7d;-webkit-text-fill-color:#526b7d;stroke:none;stroke-width:0;-webkit-text-stroke:0;', fontFamily: 'system-ui,sans-serif', fontSize: 13, fontWeight: 700 }
          },
          data: { sourceId: item.sourceId, displayOnly: true, selectable: false, movable: false }
        });
      } else {
        const isBand = item.kind === 'band';
        const labelColor = isBand ? '#29475f' : (item.textColor || '#173b61');
        graph.addNode({
          id: item.id, shape: 'rect', x: item.x, y: item.y, width: item.width, height: item.height,
          zIndex: item.zIndex, movable: false,
          attrs: {
            body: {
              fill: isBand ? '#fbfcfe' : item.fill, stroke: isBand ? '#b3c1ce' : item.stroke,
              strokeWidth: isBand ? 1 : 1.1, strokeDasharray: isBand ? '10 6' : '6 5', rx: isBand ? 14 : 10, ry: isBand ? 14 : 10
            },
            label: {
              text: `${item.label || ''}${isBand && item.note ? `\n${item.note}` : ''}`,
              refX: isBand ? 18 : item.width / 2, refY: isBand ? 22 : (item.labelY == null ? item.height / 2 : item.labelY),
              fill: labelColor, fontFamily: 'system-ui,sans-serif',
              style: `color:${labelColor};-webkit-text-fill-color:${labelColor};stroke:none;stroke-width:0;-webkit-text-stroke:0;`,
              fontSize: isBand ? 17 : (item.fontSize || 14), fontWeight: isBand ? 700 : (item.fontWeight || 700),
              textAnchor: isBand ? 'start' : 'middle', textVerticalAnchor: isBand || item.labelY != null ? 'top' : 'middle',
              textWrap: { width: -16, ellipsis: true }
            }
          },
          data: { sourceId: item.sourceId, displayOnly: true, selectable: false, movable: false }
        });
      }
    });
    plan.edges.forEach((item) => {
      const down = item.sourcePlan.y + item.sourcePlan.height / 2 <= item.targetPlan.y + item.targetPlan.height / 2;
      graph.addEdge({
        id: item.id,
        source: { cell: item.source, port: item.sourcePlan.kind === 'device' ? (down ? 'down' : 'up') : undefined },
        target: { cell: item.target, port: item.targetPlan.kind === 'device' ? (down ? 'up' : 'down') : undefined },
        zIndex: item.zIndex,
        attrs: { line: {
          stroke: item.stroke, strokeWidth: item.management ? 1.5 : 1.35,
          strokeDasharray: item.management ? '7 5' : null,
          targetMarker: { name: 'block', size: 4 },
          connection: true
        } },
        labels: [],
        data: {
          sourceId: item.sourceId, originalSourceNodeId: item.originalSourceNodeId,
          originalTargetNodeId: item.originalTargetNodeId,
          selectable: true, displayOnly: false,
          baseStroke: item.stroke, baseStrokeWidth: item.management ? 1.5 : 1.35,
          baseDash: item.management ? '7 5' : null
        }
      });
    });
    return lookup;
  }

  function selectionFrom(options) {
    let selected = options.selected;
    if (typeof selected === 'string') selected = { kind: 'node', id: selected };
    const result = selected && typeof selected === 'object' ? { kind: selected.kind, id: selected.id } : null;
    if (options.selectedNodeId != null) return { kind: 'node', id: options.selectedNodeId };
    if (options.selectedLinkId != null) return { kind: 'edge', id: options.selectedLinkId };
    return result;
  }

  function liveBounds(plan, graph) {
    const boxes = [];
    plan.nodes.forEach((item) => {
      const cell = graph.getCellById(item.id);
      const position = cell && typeof cell.position === 'function' ? cell.position() : item;
      boxes.push({ x: position.x, y: position.y, width: item.width, height: item.height });
    });
    return bounds(boxes);
  }
  function exportPath(source, target) {
    const sx = source.x + source.width / 2;
    const sy = source.y + source.height / 2;
    const tx = target.x + target.width / 2;
    const ty = target.y + target.height / 2;
    if (Math.abs(sy - ty) < 2) return `M ${sx} ${sy} L ${tx} ${ty}`;
    const down = sy <= ty;
    const startY = down ? source.y + source.height : source.y;
    const endY = down ? target.y : target.y + target.height;
    const middleY = (startY + endY) / 2;
    return `M ${sx} ${startY} L ${sx} ${middleY} L ${tx} ${middleY} L ${tx} ${endY}`;
  }
  function positionFor(item, graph) {
    const cell = graph.getCellById(item.id);
    const position = cell && typeof cell.position === 'function' ? cell.position() : item;
    return { x: position.x, y: position.y, width: item.width, height: item.height };
  }
  function exportText(value, x, y, size, color, anchor, weight) {
    const content = text(value).split('\n').map((line, index) => `<tspan x="${x}" dy="${index ? Math.round(size * 1.35) : 0}">${esc(line)}</tspan>`).join('');
    return `<text x="${x}" y="${y}" fill="${color}" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="${size}" font-weight="${weight || 400}" text-anchor="${anchor || 'start'}">${content}</text>`;
  }
  function exportSvg(plan, graph) {
    try {
      const box = liveBounds(plan, graph);
      const padding = 35;
      const ox = box.x - padding;
      const oy = box.y - padding;
      const width = Math.max(1, box.width + padding * 2);
      const height = Math.max(1, box.height + padding * 2);
      const marker = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="${color}"/></marker>`;
      let output = `<svg xmlns="${XMLNS}" xmlns:xlink="${XLINK}" width="${Math.ceil(width)}" height="${Math.ceil(height)}" viewBox="${ox} ${oy} ${width} ${height}"><defs>${marker('x6f-data-arrow', '#8a9bab')}${marker('x6f-mgmt-arrow', '#78968b')}</defs><rect x="${ox}" y="${oy}" width="${width}" height="${height}" fill="#f8fafc"/>`;
      plan.nodes.filter((item) => item.kind === 'band' || item.kind === 'frame').forEach((item) => {
        const p = positionFor(item, graph);
        const band = item.kind === 'band';
        output += `<rect x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" rx="${band ? 14 : 10}" fill="${band ? '#fbfcfe' : item.fill}" stroke="${band ? '#b3c1ce' : item.stroke}" stroke-dasharray="${band ? '10 6' : '6 5'}"/>`;
        const fontSize = band ? 17 : (item.fontSize || 14);
        const labelY = band ? 25 : (item.labelY == null ? p.height / 2 : item.labelY + fontSize);
        output += exportText(item.label, p.x + (band ? 18 : p.width / 2), p.y + labelY, fontSize, band ? '#29475f' : (item.textColor || '#173b61'), band ? 'start' : 'middle', band ? 700 : (item.fontWeight || 700));
        if (band && item.note) {
          item.note.split('\n').forEach((line, index) => { output += exportText(trim(line, 190), p.x + 18, p.y + 45 + index * 17, 10, '#526b7d', 'start', 400); });
        }
      });
      plan.edges.forEach((item) => {
        const source = positionFor(item.sourcePlan, graph);
        const target = positionFor(item.targetPlan, graph);
        const color = item.management ? '#78968b' : '#8a9bab';
        output += `<path d="${exportPath(source, target)}" fill="none" stroke="${color}" stroke-width="${item.management ? 1.5 : 1.35}"${item.management ? ' stroke-dasharray="7 5"' : ''} marker-end="url(#${item.management ? 'x6f-mgmt-arrow' : 'x6f-data-arrow'})"/>`;
        if (item.label) {
          const x = (source.x + source.width / 2 + target.x + target.width / 2) / 2;
          const y = (source.y + source.height / 2 + target.y + target.height / 2) / 2 - 7;
          output += exportText(trim(item.label, 65), x, y, 10, item.management ? '#306e60' : '#24567d', 'middle', 600);
        }
      });
      plan.nodes.filter((item) => item.kind === 'device' || item.kind === 'relation').forEach((item) => {
        const p = positionFor(item, graph);
        if (item.kind === 'device') {
          output += `<image x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" preserveAspectRatio="none" href="${esc(item.svgUri)}" xlink:href="${esc(item.svgUri)}"/>`;
        } else {
          output += `<rect x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" rx="9" fill="#ffffff" stroke="#8a9bab"/>`;
          output += exportText('◇', p.x + p.width / 2, p.y + p.height / 2 + 5, 13, '#526b7d', 'middle', 700);
        }
      });
      return `${output}</svg>`;
    } catch (cause) {
      return null;
    }
  }

  function render(container, graph, rawOptions) {
    const options = Object.assign({}, rawOptions || {});
    let view = null;
    let disposed = false;
    let miniFrame = 0;
    try {
      if (!container || container.nodeType !== 1) throw new Error('X6Fabric.render 需要 HTMLElement container。');
      if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.links)) throw new Error('X6Fabric.render 需要含 nodes/links 的只读源图。');
      const previous = instances.get(container);
      if (previous && typeof previous.destroy === 'function') previous.destroy();
      if (!global.X6 || typeof global.X6.Graph !== 'function') throw new Error('window.X6.Graph 不可用；请加载已验证的 AntV X6 2.x。');

      const height = clamp(integer(options.height, 720), 560, 2200);
      const width = Math.max(320, Math.round(finite(options.width, container.clientWidth || 960)));
      const plan = buildPlan(graph, options);
      const mount = document.createElement('div');
      mount.className = 'x6-fabric-mount';
      mount.style.cssText = `position:absolute;inset:0;width:${width}px;height:${height}px;overflow:hidden;background:#f8fafc;touch-action:none;`;
      const styles = document.createElement('style');
      styles.textContent = '.x6-fabric-mount .x6-fabric-selected > image{filter:drop-shadow(0 0 4px #ec8d32);}.x6-fabric-minimap{position:absolute;right:12px;bottom:12px;width:220px;height:132px;border:1px solid #9fb0bf;border-radius:7px;background:#f8fafc;box-shadow:0 2px 9px #16354a20;cursor:pointer;z-index:20;}';
      const mini = document.createElement('canvas');
      mini.className = 'x6-fabric-minimap';
      mini.setAttribute('aria-label', '拓扑小地图，点击居中');
      mini.title = '拓扑小地图 · 点击居中';
      container.style.height = `${height}px`;
      container.style.position = container.style.position || 'relative';
      container.style.overflow = 'hidden';
      container.replaceChildren(styles, mount, options.minimap === false ? document.createComment('minimap-disabled') : mini);

      const customSection = String(options.section || '').toLowerCase() === 'custom';
      const realDevice = (cell) => {
        const data = (cell && typeof cell.getData === 'function' && cell.getData()) || {};
        return !!data.sourceId && data.displayOnly !== true && data.selectable !== false;
      };
      const connecting = customSection
        ? {
            router: 'orth', connector: 'normal', snap: true, allowBlank: false, allowLoop: false, allowMulti: true,
            validateMagnet: ({ cell }) => realDevice(cell),
            validateConnection: ({ sourceCell, targetCell }) => {
              const sourceData = (sourceCell && typeof sourceCell.getData === 'function' && sourceCell.getData()) || {};
              const targetData = (targetCell && typeof targetCell.getData === 'function' && targetCell.getData()) || {};
              return realDevice(sourceCell) && realDevice(targetCell) && sourceData.sourceId !== targetData.sourceId;
            }
          }
        : {
            router: 'orth', connector: 'normal', snap: true, allowBlank: false, allowLoop: false,
            /* RA drawings rebuild from the engine: no free-hand edges may appear on the canvas. */
            validateConnection: () => false
          };
      view = new global.X6.Graph({
        container: mount, autoResize: false, width, height,
        background: { color: '#f8fafc' },
        grid: { visible: true, type: 'dot', args: { color: '#e1e8ee' } },
        panning: true,
        mousewheel: { enabled: true, minScale: 0.3, maxScale: 3, zoomAtMousePosition: true },
        connecting,
        interacting: {
          nodeMovable: (cellView) => {
            const data = cellView && cellView.cell && cellView.cell.getData() || {};
            return data.displayOnly !== true && data.movable !== false;
          }
        },
        highlighting: { embedding: { name: 'stroke', args: { padding: 8, attrs: { stroke: '#3e91c5', 'stroke-width': 2 } } } }
      });
      addPlanToGraph(view, plan);
      const planEdges = new Map(plan.edges.map((item) => [item.id, item]));
      let selected = selectionFrom(options);
      let selectedVisualEdgeId = null;

      /* ==== Editing support (applies only to custom design mode) ==== */
      const paletteNode = (function () {
        const paint = { fill: '#ffffff', strokeWidth: 1.4, rx: 8, ry: 8 };
        return {
          make(id, title, stroke, data) {
            return {
              id, shape: 'rect', x: 0, y: 0, width: 158, height: 44,
              attrs: {
                rect: Object.assign({}, paint, { stroke }),
                text: {
                  text: title, fill: '#173b61', fontSize: 12, fontWeight: 700,
                  fontFamily: 'system-ui,sans-serif',
                  style: 'color:#173b61;-webkit-text-fill-color:#173b61;stroke:none;stroke-width:0;-webkit-text-stroke:0;'
                }
              },
              data
            };
          }
        };
      })();
      let stencilInstance = null;
      if (customSection) {
        /* Snapline: drag-assisted touch-up line (official plugin, offline distribution) */
        if (global.X6PluginSnapline && global.X6PluginSnapline.Snapline) view.use(new global.X6PluginSnapline.Snapline());
        /* Selection: frame/rubber-band multi-selection, does not move on its own, still goes through the original node:moved callback */
        if (global.X6PluginSelection && global.X6PluginSelection.Selection) {
          view.use(new global.X6PluginSelection.Selection({
            enabled: true, multiple: true, rubberband: true, movable: false, showNodeSelectionBox: false,
            filter(cell) { return cell.isNode() && realDevice(cell); },
            rubberbandFilter(cell) { return cell.isNode() && realDevice(cell); }
          }));
        }
        /* Stencil shape panel: drag into the canvas to open the spec-completion dialog, does not directly inject nodes into the model */
        if (global.X6PluginStencil && global.X6PluginStencil.Stencil && options.paletteHost) {
          stencilInstance = new global.X6PluginStencil.Stencil({
            target: view,
            title: '设备模板',
            search: false,
            collapsable: false,
            /* 单列 + 明确行高：模板 158px 宽，面板内容区 170px。默认自动网格会在窄面板里
               排出两列并互相叠压，导致用户点到的是叠在上面的另一个模板（拖出的角色随之错位）。 */
            stencilGraphWidth: 170,
            stencilGraphHeight: 226,
            layoutOptions: { columns: 1, columnWidth: 158, rowHeight: 56, marginX: 6, marginY: 10, center: true },
            groups: [{ name: 'devices', title: '拖入画布 · 填写实际规格', collapsable: false }],
            validateNode(droppingNode) {
              const data = (droppingNode && typeof droppingNode.getData === 'function' && droppingNode.getData()) || {};
              const position = (droppingNode && typeof droppingNode.position === 'function' && droppingNode.position()) || {};
              try { if (droppingNode && typeof droppingNode.remove === 'function') droppingNode.remove(); } catch (_) { /* draft node */ }
              if (typeof options.onDropTemplate === 'function') {
                try {
                  options.onDropTemplate({
                    kind: data.kind || 'switch',
                    role: data.role || '',
                    x: Number(position.x) || 0,
                    y: Number(position.y) || 0
                  });
                } catch (cause) { error(options, cause); }
              }
              return false;
            }
          });
          options.paletteHost.replaceChildren(stencilInstance.container);
          stencilInstance.load([
            paletteNode.make('tpl-spine', '交换机 · Spine/Core', '#2f8f52', { kind: 'switch', role: 'spine' }),
            paletteNode.make('tpl-leaf', '交换机 · Leaf', '#317ba8', { kind: 'switch', role: 'leaf' }),
            paletteNode.make('tpl-server', '服务器 / 端点', '#8d6fd1', { kind: 'endpoint', role: 'server' })
          ], 'devices');
        }
      }
      /* ==== On-canvas drag-to-create-link: view layer only gestural, model layer created by onConnect ****/
      view.on('edge:connected', ({ edge }) => {
        if (!customSection || !edge) return;
        if (planEdges.has(edge.id)) return; /* already-built connections are not rewired from the canvas */
        const sourceCell = typeof edge.getSourceCell === 'function' ? edge.getSourceCell() : null;
        const targetCell = typeof edge.getTargetCell === 'function' ? edge.getTargetCell() : null;
        const sourceData = (sourceCell && typeof sourceCell.getData === 'function' && sourceCell.getData()) || {};
        const targetData = (targetCell && typeof targetCell.getData === 'function' && targetCell.getData()) || {};
        try { edge.remove({ deep: false }); } catch (_) { /* draft edge */ }
        if (!sourceData.sourceId || !targetData.sourceId || sourceData.sourceId === targetData.sourceId) return;
        if (typeof options.onConnect !== 'function') return;
        try { options.onConnect({ sourceId: sourceData.sourceId, targetId: targetData.sourceId }); }
        catch (cause) { error(options, cause); }
      });

      function emit(payload) {
        if (typeof options.onSelect !== 'function') return;
        try { options.onSelect(payload); } catch (cause) { error(options, cause); }
      }
      function applySelection() {
        view.getNodes().forEach((node) => {
          const data = node.getData() || {};
          const active = data.displayOnly !== true && selected && selected.kind === 'node' && data.sourceId === selected.id;
          if (typeof node.removeClass === 'function') node.removeClass('x6-fabric-selected');
          if (active && typeof node.addClass === 'function') node.addClass('x6-fabric-selected');
        });
        view.getEdges().forEach((edge) => {
          const data = edge.getData() || {};
          const active = selected && selected.kind === 'edge' && data.sourceId === selected.id;
          edge.attr('line/stroke', active ? '#d56a2d' : data.baseStroke || '#8a9bab');
          edge.attr('line/strokeWidth', active ? 3 : finite(data.baseStrokeWidth, 1.35));
          if (active && edge.id === selectedVisualEdgeId) {
            const item = planEdges.get(edge.id);
            const raw = item && item.originalEdge;
            const description = raw ? [linkLabel(graph, raw), cableLabel(graph, raw)].filter(Boolean).join(' · ') : '';
            edge.setLabels(description ? [{
              position: 0.5,
              attrs: {
                body: { fill: '#ffffff', stroke: '#d56a2d', strokeWidth: 1, rx: 4, ry: 4 },
                label: { text: trim(description, 110), fill: '#173b61', style: 'color:#173b61;-webkit-text-fill-color:#173b61;stroke:none;stroke-width:0;-webkit-text-stroke:0;', fontFamily: 'system-ui,sans-serif', fontSize: 10, fontWeight: 600, textWrap: { width: 300, height: 34, ellipsis: true } }
              }
            }] : []);
            edge.toFront();
          } else {
            edge.setLabels([]);
            edge.setZIndex(1);
          }
        });
      }
      view.on('node:click', ({ node }) => {
        const data = node.getData() || {};
        if (data.displayOnly === true || data.selectable === false || !data.sourceId) return;
        selected = { kind: 'node', id: data.sourceId };
        selectedVisualEdgeId = null;
        applySelection();
        const payload = { kind: 'node', id: data.sourceId };
        if (data.isDisplayCopy) payload.sourceId = data.sourceId;
        emit(payload);
      });
      view.on('edge:click', ({ edge }) => {
        const data = edge.getData() || {};
        if (data.displayOnly === true || data.selectable === false || !data.sourceId) return;
        selected = { kind: 'edge', id: data.sourceId };
        selectedVisualEdgeId = edge.id;
        applySelection();
        const payload = { kind: 'edge', id: data.sourceId };
        if (data.originalSourceNodeId) payload.sourceId = data.originalSourceNodeId;
        emit(payload);
      });
      view.on('node:moved', ({ node }) => {
        const data = node.getData() || {};
        if (data.displayOnly === true || data.selectable === false || !data.sourceId || typeof options.onMove !== 'function') return;
        const position = node.position();
        const originX = finite(data.originX, finite(data.baseX, position.x));
        const originY = finite(data.originY, finite(data.baseY, position.y));
        const dx = position.x - finite(data.baseX, originX);
        const dy = position.y - finite(data.baseY, originY);
        try {
          options.onMove({ sourceId: data.sourceId, x: originX, y: originY, dx, dy });
        } catch (cause) { error(options, cause); }
      });

      let miniProjection = null;
      function drawMinimap() {
        miniFrame = 0;
        if (disposed || options.minimap === false || !mini.isConnected) return;
        const box = liveBounds(plan, view);
        const miniWidth = 220, miniHeight = 132, margin = 6;
        mini.width = miniWidth;
        mini.height = miniHeight;
        const context = mini.getContext('2d');
        if (!context) return;
        context.clearRect(0, 0, miniWidth, miniHeight);
        context.fillStyle = '#f8fafc'; context.fillRect(0, 0, miniWidth, miniHeight);
        const scale = Math.min((miniWidth - margin * 2) / Math.max(1, box.width), (miniHeight - margin * 2) / Math.max(1, box.height));
        const offsetX = margin - box.x * scale + Math.max(0, miniWidth - margin * 2 - box.width * scale) / 2;
        const offsetY = margin - box.y * scale + Math.max(0, miniHeight - margin * 2 - box.height * scale) / 2;
        miniProjection = { scale, offsetX: offsetX - margin, offsetY: offsetY - margin };
        context.lineWidth = 0.55;
        plan.edges.forEach((edge) => {
          const source = positionFor(edge.sourcePlan, view), target = positionFor(edge.targetPlan, view);
          context.strokeStyle = edge.management ? '#78968b' : '#8a9bab';
          const sx = source.x + source.width / 2;
          const sy = source.y + source.height / 2;
          const tx = target.x + target.width / 2;
          const ty = target.y + target.height / 2;
          const down = sy <= ty;
          const startY = Math.abs(sy - ty) < 2 ? sy : (down ? source.y + source.height : source.y);
          const endY = Math.abs(sy - ty) < 2 ? ty : (down ? target.y : target.y + target.height);
          const middleY = (startY + endY) / 2;
          context.beginPath();
          context.moveTo(sx * scale + offsetX, startY * scale + offsetY);
          if (Math.abs(sy - ty) >= 2) {
            context.lineTo(sx * scale + offsetX, middleY * scale + offsetY);
            context.lineTo(tx * scale + offsetX, middleY * scale + offsetY);
          }
          context.lineTo(tx * scale + offsetX, endY * scale + offsetY);
          context.stroke();
        });
        plan.nodes.filter((node) => node.kind === 'device').forEach((node) => {
          const p = positionFor(node, view), colors = palette(node.role);
          context.fillStyle = colors.background; context.strokeStyle = colors.accent;
          context.fillRect(p.x * scale + offsetX, p.y * scale + offsetY, Math.max(1, p.width * scale), Math.max(1, p.height * scale));
          context.strokeRect(p.x * scale + offsetX, p.y * scale + offsetY, Math.max(1, p.width * scale), Math.max(1, p.height * scale));
        });
        if (typeof view.getGraphArea === 'function') {
          const area = view.getGraphArea();
          context.strokeStyle = '#315f91'; context.lineWidth = 1.6;
          context.strokeRect(area.x * scale + offsetX, area.y * scale + offsetY, area.width * scale, area.height * scale);
        }
      }
      function scheduleMinimap() {
        if (disposed || miniFrame || options.minimap === false) return;
        if (typeof requestAnimationFrame === 'function') miniFrame = requestAnimationFrame(drawMinimap);
        else drawMinimap();
      }
      const onMapClick = (event) => {
        if (!miniProjection || typeof view.centerPoint !== 'function') return;
        const rect = mini.getBoundingClientRect();
        const x = (event.clientX - rect.left) / miniProjection.scale - miniProjection.offsetX;
        const y = (event.clientY - rect.top) / miniProjection.scale - miniProjection.offsetY;
        view.centerPoint(x, y);
      };
      mini.addEventListener('click', onMapClick);
      view.on('scale', scheduleMinimap);
      view.on('translate', scheduleMinimap);
      view.on('node:moved', scheduleMinimap);

      const api = {
        fit() {
          if (disposed) return api;
          try {
            view.zoomToFit({ padding: 32, maxScale: 1.05, minScale: 0.3 });
            if (typeof view.centerContent === 'function') view.centerContent();
          } catch (cause) { error(options, cause); }
          scheduleMinimap();
          return api;
        },
        zoom(delta) {
          if (!disposed && Number.isFinite(Number(delta))) {
            try { view.zoom(Number(delta), { minScale: 0.3, maxScale: 3 }); }
            catch (cause) { error(options, cause); }
          }
          scheduleMinimap();
          return api.getScale();
        },
        getScale() { return disposed ? null : view.zoom(); },
        getGraph() { return view; },
        getAuditPlan() { return disposed ? null : { nodes: plan.nodes, edges: plan.edges, section: plan.section }; },
        exportSvg() { return disposed ? null : exportSvg(plan, view); },
        destroy() {
          if (disposed) return;
          disposed = true;
          if (miniFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(miniFrame);
          mini.removeEventListener('click', onMapClick);
          try { view.dispose(); } catch (_) { /* already disposed by host */ }
          if (instances.get(container) === api) instances.delete(container);
        }
      };
      instances.set(container, api);
      applySelection();
      drawMinimap();
      /* 自定义编辑画布要求稳定视口：自动 fit 会在连续拖放/编辑时把地板挪到鼠标下，
         造成“拖进来的设备叠在一起”的观感；custom 由集成层显式关闭（options.autoFit === false）。 */
      if (plan.nodes.length && options.autoFit !== false) api.fit();
      return api;
    } catch (cause) {
      if (view) { try { view.dispose(); } catch (_) { /* no-op */ } }
      error(options, cause);
      throw cause;
    }
  }

  global.X6Fabric = Object.freeze({
    version: '1.0.0',
    render,
    /* Diagnostic/test seam: render one model's front panel without a canvas.
       Used by tests/source-optics-style checks and by design review tooling. */
    _devicePreview: (modelId, profile) => deviceSvg(
      { label: String(modelId), model: String(modelId), role: 'switch', displayQty: 1, originalQty: 1 },
      global.TopologyCatalog && global.TopologyCatalog.device ? global.TopologyCatalog.device(String(modelId)) : null,
      profile || 'roce'
    ),
    /* Read-only diagnostic seam for DOM-free regression tests of source labels. */
    _buildPlan: (graph, options) => buildPlan(graph || {}, options || {})
  });
})(typeof window !== 'undefined' ? window : globalThis);
