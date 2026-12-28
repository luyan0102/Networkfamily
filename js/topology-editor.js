/* Physical topology canvas and inspector. Only primary Leaf-Spine is mutable in v1. */
(function (global) {
  'use strict';
  const C = global.TopologyCatalog;
  const E = global.TopologyEngine;
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const fmt = (n) => Number.isFinite(Number(n)) ? Math.round(Number(n) * 100) / 100 : n;
  const state = {
    graph: null, result: null, selected: null, dirty: false,
    zoom: 1, drag: null, initialized: false, restored: false,
    layout: 'networks', viewPositions: {}, selectedSu: 1,
  };
  const STORE = 'aolani.physical-topology.v1';

  function node(id) { return E.nodeById(state.graph, id); }
  function primary() { return E.primaryLink(state.graph); }
  function build() { return E.buildResult(state.graph); }
  function badge(text, type) { return `<span class="pt-badge ${type || ''}">${esc(text)}</span>`; }

  function initialize() {
    if (!$('physicalTopology')) return;
    if (!state.initialized) {
    state.initialized = true;
    $('physicalTopology').innerHTML = `
      <div class="pt-shell">
        <header class="pt-header">
          <div><div class="eyebrow">PHYSICAL NETWORK STUDIO · V2</div><h2>网络拓扑搭建</h2><p id="ptSubtitle">RA 初始化 · 物理端口与介质联动</p></div>
          <div class="pt-header-state" id="ptHeaderState"></div>
        </header>
        <div class="pt-invalid-notice" id="ptInvalidNotice" role="alert" hidden></div>
        <div class="pt-toolbar" role="toolbar" aria-label="拓扑编辑工具">
          <button class="btn btn-ghost btn-small" data-action="fit" type="button">适配画布</button>
          <button class="btn btn-ghost btn-small" data-action="zoom-out" type="button" aria-label="缩小拓扑">−</button>
          <span class="pt-zoom" id="ptZoomText">100%</span>
          <button class="btn btn-ghost btn-small" data-action="zoom-in" type="button" aria-label="放大拓扑">＋</button>
                   <button class="btn btn-ghost btn-small" data-action="toggle-inspector" type="button" id="ptInspectorToggle" aria-expanded="true">收起属性</button>
          <button class="btn btn-ghost btn-small" data-action="fullscreen" type="button" id="ptFullscreenBtn" aria-expanded="false" aria-controls="physicalTopology">⛶ 全屏工作台</button>
          <button class="btn btn-ghost btn-small" data-action="layout-networks" type="button" id="ptNetworkLayout">三域视图</button>
          <span class="pt-toolbar-space"></span>
          <button class="btn btn-ghost btn-small" data-action="export-json" type="button">拓扑 JSON</button>
          <button class="btn btn-ghost btn-small" data-action="export-svg" type="button">拓扑 SVG</button>
          <button class="btn btn-primary btn-small" data-action="save" type="button">校验并保存到 BOM</button>
          <button class="btn btn-ghost btn-small" data-action="add-node" type="button" id="ptAddNode">＋设备</button>
          <button class="btn btn-ghost btn-small" data-action="add-link" type="button" id="ptAddLink">＋连线</button>
          <button class="btn btn-ghost btn-small" data-action="undo" type="button" id="ptUndo" title="撤销上一次设备 / 连接 / 导入操作（Ctrl+Z）" aria-keyshortcuts="Control+Z" hidden>撤销</button>
          <button class="btn btn-ghost btn-small" data-action="redo" type="button" id="ptRedo" title="恢复被撤销的操作（Ctrl+Shift+Z）" aria-keyshortcuts="Control+Shift+Z" hidden>重做</button>
          <button class="btn btn-ghost btn-small" data-action="seed-from-result" type="button" id="ptCfgFromResult" title="用最近一次 RA 计算结果的设备规格与连接生成可编辑的自定义拓扑" hidden>从计算结果生成</button>
          <button class="btn btn-ghost btn-small" data-action="import-topology" type="button">导入拓扑</button>
        </div>
        <div class="pt-explain"><b>编辑规则</b><span>先编辑节点与 Leaf–Spine，再统一保存。SN5610 为 <strong>64×800G OSFP</strong>；一个双端口模块可承载 2×400G，但每个光学笼位和独立 OOB 管理口都不能超额。</span></div>
        <div class="pt-workspace">
          <div class="pt-networks" id="ptNetworks"></div>
          <div class="pt-canvas-wrap" id="ptCanvasWrap" hidden>
            <svg id="ptCanvas" viewBox="0 0 1240 1110" aria-label="可编辑的物理网络拓扑"></svg>
          </div>
          <aside class="pt-inspector" aria-label="节点与链路属性">
            <div id="ptInspector"></div>
          </aside>
        </div>
        <div class="pt-validation" id="ptValidation" role="status" aria-live="polite"></div>
        <section class="pt-preview" id="ptPreview" hidden aria-label="BOM 更新预览"></section>
        <footer class="pt-footer"><span>V1 可编辑计算 Leaf、Spine 和 Leaf–Spine；其他 RA 链路按原始图进行只读展示。节点位置可拖动调整。</span><span id="ptRevision"></span></footer>
      </div>`;
    $('physicalTopology').addEventListener('click', onAction);
    $('physicalTopology').addEventListener('change', (event) => {
      if (event.target.id === 'ptSuSelector') {
        state.selectedSu = Number(event.target.value) || 1;
        renderCanvas();
      }
    });
    bindCanvas($('ptCanvas'));
    $('ptNetworks').addEventListener('keydown', (event) => {
      if (!['Enter', ' '].includes(event.key)) return;
      const target = event.target.closest('.pt-fabric-detail [data-node-id]');
      if (target && target.tagName !== 'BUTTON') { event.preventDefault(); select(target.dataset.nodeId, false); }
    });
    document.body.insertAdjacentHTML('beforeend', `<dialog class="pt-material-dialog" id="ptMaterialDialog" aria-labelledby="ptMaterialTitle"><div class="pt-material-dialog-head"><h2 id="ptMaterialTitle">模块 / 线缆详情</h2><button class="icon-btn" id="ptMaterialClose" type="button" aria-label="关闭线缆详情">×</button></div><div id="ptMaterialBody"></div></dialog>`);
    $('ptMaterialClose').addEventListener('click', () => $('ptMaterialDialog').close());
    $('ptMaterialDialog').addEventListener('click', (event) => { if (event.target === $('ptMaterialDialog')) $('ptMaterialDialog').close(); });
    $('ptInvalidNotice').addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-notice-action]');
      if (!trigger) return;
      if (trigger.dataset.noticeAction === 'inputs') {
        global.BOMStudio?.switchTab('bom');
        const racks = $('racks');
        if (racks) { racks.focus(); if (racks.select) racks.select(); }
      } else {
        clearInvalidNotice();
        const back = document.querySelector('#physicalTopology .pt-toolbar [data-action="fit"]');
        if (back) back.focus();
      }
    });
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && (state.fullscreenFallback || document.fullscreenElement === $('physicalTopology')) && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        toggleFullscreen();
      }
    });
    refresh(global.BOMStudio && global.BOMStudio.getResult());
    }
    if (!state.graph) refresh(global.BOMStudio && global.BOMStudio.getResult());
  }

  function bindCanvas(canvas) {
    if (canvas.dataset.bound) return;
    canvas.dataset.bound = 'true';
    canvas.addEventListener('pointerdown', pointerDown);
    canvas.addEventListener('pointermove', pointerMove);
    canvas.addEventListener('pointerup', pointerUp);
    canvas.addEventListener('pointercancel', pointerUp);
    canvas.addEventListener('keydown', (event) => {
      const target = event.target.closest('[data-node-id], [data-link-id]');
      if (target && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        if (target.dataset.shared) selectShared(target.dataset.network, target.dataset.nodeId);
        else select(target.dataset.nodeId || target.dataset.linkId, Boolean(target.dataset.linkId));
      }
    });
  }

  function showInvalidNotice(result) {
    const box = $('ptInvalidNotice');
    if (!box) return;
    const first = (result.errors && result.errors[0]) || (result.warnings && result.warnings[0]) || '当前输入未通过校验';
    // A message alone leaves the user hunting for where to fix it: offer the way back.
    box.innerHTML = `<span class="pt-invalid-text">当前输入校验未通过，画布保持上一版：${esc(first)}</span>`
      + '<button class="btn btn-ghost btn-small" type="button" data-notice-action="inputs">返回输入修改</button>'
      + '<button class="btn btn-ghost btn-small" type="button" data-notice-action="dismiss">知道了</button>';
    box.hidden = false;
  }
  function clearInvalidNotice() {
    const box = $('ptInvalidNotice');
    if (!box || box.hidden) return;
    box.hidden = true;
    box.textContent = '';
  }

  function refresh(result) {
    if (!state.initialized || !result || state.committing) return;
    // An invalid result (e.g. shared Common Core over cage budget) used to return
    // silently, leaving the previous graph on screen with no explanation.
    if (!result.valid) {
      showInvalidNotice(result);
      return;
    }
    clearInvalidNotice();
    if (state.dirty && state.graph && result.revision === state.graph.sourceRevision) return;
    if (state.graph && state.dirty && !window.confirm('RA 输入或设计版本已变化，放弃未保存的拓扑草稿？')) return;
    const saved = load(result);
    if (saved && saved.committed && !state.restored && global.BOMStudio) {
      const built = global.TopologyDesigner && global.TopologyDesigner.isCustom(saved) ? global.TopologyDesigner.build() : E.buildResult(saved);
      if (built.valid) {
        state.graph = saved;
        state.result = result;
        state.restored = true;
        state.dirty = false;
        global.BOMStudio.applyTopologyResult(built.result);
        state.result = built.result;
        if (!state.selected) state.selected = { kind: 'edge', id: 'leaf-spine' };
        render();
        return;
      }
    }
    state.graph = saved || E.fromResult(result);
    state.viewPositions = state.graph.viewPositions || {};
    state.result = result;
    state.selected = { kind: 'edge', id: 'leaf-spine' };
    state.dirty = false;
    render();
  }

  function load(result) {
    try {
      const draftKey = global.ReferenceProfiles ? global.ReferenceProfiles.draftKey(result) : result.networkType;
      const raw = localStorage.getItem(`${STORE}:${draftKey}`);
      if (!raw) return null;
      const packet = JSON.parse(raw);
      const graph = packet.graph || packet;
      if (graph.schema !== C.schemaVersion || !Array.isArray(graph.nodes) || !Array.isArray(graph.links)) return null;
      if (graph.mode === 'custom' && global.CustomFabric) {
        /* Restore marker stays outside the serializable graph contract. */
        Object.defineProperty(graph, 'committed', { value: packet.committed === true, writable: true, configurable: true, enumerable: false });
        return graph;
      }
      const source = graph.sourceInput || {};
      if (result.input.platform === 'b300') {
        if (graph.profile !== draftKey || source.platform !== 'b300') return null;
        if (source.servers !== result.input.servers || source.tierMode !== result.input.tierMode
          || source.planeMode !== result.input.planeMode || source.railGrouping !== result.input.railGrouping
          || source.coolingMode !== result.input.coolingMode) return null;
      } else if (source.racks !== result.input.racks || source.tierMode !== result.input.tierMode || source.planeMode !== result.input.planeMode) return null;
      graph.baseResult = result;
      graph.sourceRevision = result.revision;
      return graph;
    } catch (error) { return null; }
  }

  function render() {
    if (!state.graph) return;
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      global.TopologyDesigner.render();
      renderHeader();
      return;
    }
    renderCanvas();
    renderInspector();
    renderHeader();
  }

  function renderHeader() {
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      $('ptSubtitle').textContent = `${state.graph.projectName} · 用户自定义 · ${state.graph.nodes.length} 节点 / ${state.graph.links.length} 连接`;
      $('ptHeaderState').innerHTML = state.dirty ? badge('自定义草稿未保存', 'warning') : badge('自定义图纸', 'ok');
      $('ptRevision').textContent = `CUSTOM · ${state.dirty ? '未保存草稿' : '已保存'}`;
      return;
    }
    const b300 = /^b300:/.test(state.graph.profile || '');
    const r = E.validation(state.graph);
    if (b300) {
      $('ptSubtitle').textContent = `${state.graph.title} · ${state.graph.nodes.length} 个设备组 · ${state.graph.links.length} 条逻辑连接`;
      $('ptHeaderState').innerHTML = badge('B300 RD 图谱 · 只读', 'ok');
      $('ptZoomText').textContent = `${Math.round(state.zoom * 100)}%`;
      $('ptRevision').textContent = `B300 rev.${state.graph.sourceRevision} · 参数修改请使用左侧表单`;
      const footnote = document.querySelector('#physicalTopology .pt-footer span:first-child');
      if (footnote) footnote.textContent = 'B300 物理拓扑为 RD 只读快照；数量修改使用左侧输入，不执行 GB300 草稿覆盖。';
      const explain = document.querySelector('#physicalTopology .pt-explain span');
      if (explain) explain.textContent = 'B300 每个 HGX 节点 8 GPU；按实际 200G / 400G / 800G 原生链路与专属 RD 表推导，不套用 GB300 Tray 与机柜规则。';
      $('ptValidation').innerHTML = '<div class="pt-valid"><span>B300 按独立 Spectrum-X v2 / Quantum-3 v4.1 计算。画布为 RD 快照，不套用 GB300 数量覆盖或保存算法。</span></div>';
      return;
    }
    $('ptSubtitle').textContent = `${state.graph.title} · ${state.graph.nodes.length} 个设备组 · ${state.graph.links.length} 条逻辑连接`;
    $('ptHeaderState').innerHTML = state.dirty ? badge('草稿未保存', 'warning') : badge(r.valid ? '端口规则已加载' : '存在端口错误', r.valid ? 'ok' : 'error');
    $('ptZoomText').textContent = `${Math.round(state.zoom * 100)}%`;
    $('ptRevision').textContent = `Source rev.${state.graph.sourceRevision} · 保存后项目 BOM revision +1`;
    $('ptValidation').innerHTML = r.errors.length
      ? `<div class="pt-errors"><strong>未通过端口校验，当前草稿不会写入 BOM：</strong>${r.errors.map((error) => `<div>• ${esc(error)}</div>`).join('')}</div>`
      : `<div class="pt-valid"><span>✓ Leaf–Spine 的物理端口与介质可保存；保存时会重新计算设备、波长模块和线缆。</span><button type="button" class="pt-link-button" data-action="preview">预览 BOM 变更</button></div>`;
  }

  const VIEW_COORDS = {
    eastwest: {
      'super-spine': [35, 55], 'compute-spine': [130, 75], 'compute-leaf': [470, 350], 'gpu-racks': [800, 350], 'ufm': [730, 55]
    },
    converged: {
      'ci-core': [40, 45], 'ci-spine': [400, 75], 'ci-leaf': [55, 240], 'hps-leaf': [400, 285], 'hps-servers': [740, 400], 'control-leaf': [730, 240], 'app-servers': [990, 400], 'border-lease': [65, 460], 'border-internet': [860, 460]
    },
    oob: {
      'oob-border': [50, 45], 'oob-core': [355, 45], 'oob-spine': [60, 230], 'oob-other-spine': [735, 65], 'oob-tor': [170, 370], 'oob-eor': [505, 370], 'oob-for-oob': [775, 235], 'firewall': [980, 380]
    }
  };

  function renderCanvas() {
    // B300 有独立 RD 计算规则，画布数量编辑不能套回 GB300 引擎。
    const saveButton = document.querySelector('#physicalTopology [data-action="save"]');
    if (saveButton) saveButton.hidden = /^b300:/.test(state.graph?.profile || '');
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      state.layout = 'custom';
      $('ptNetworkLayout').hidden = true;
      $('ptCanvasWrap').hidden = true;
      $('ptNetworks').hidden = false;
      $('ptAddNode').hidden = false;
      $('ptAddLink').hidden = false;
      if ($('ptUndo')) $('ptUndo').hidden = false;
      if ($('ptRedo')) $('ptRedo').hidden = false;
      if ($('ptCfgFromResult')) $('ptCfgFromResult').hidden = false;
      return global.TopologyDesigner.render();
    }
    if (global.TopologyDesigner && global.TopologyDesigner.noteRaSnapshot) global.TopologyDesigner.noteRaSnapshot(state.graph);
    $('ptAddNode').hidden = true;
    $('ptAddLink').hidden = true;
    if ($('ptUndo')) $('ptUndo').hidden = true;
    if ($('ptRedo')) $('ptRedo').hidden = true;
    if ($('ptCfgFromResult')) $('ptCfgFromResult').hidden = true;
    $('ptNetworkLayout').hidden = false;
    $('ptNetworkLayout').textContent = state.layout === 'networks' ? '分组卡片' : '物理图纸';
    if (state.layout === 'flat') {
      $('ptNetworks').hidden = true;
      $('ptCanvasWrap').hidden = false;
      return renderFlatCanvas();
    }
    $('ptCanvasWrap').hidden = true;
    $('ptNetworks').hidden = false;
    if (state.layout === 'networks' && global.X6Integration) {
      const fabricApi = global.X6Integration.render(state.graph, { selected: state.selected, selectedSu: state.selectedSu });
      if (fabricApi) return;
    }
    global.X6Integration?.destroy();
    $('ptNetworks').innerHTML = E.networkSections(state.graph).map((view) => renderRegion(view)).join('');

    document.querySelectorAll('#ptNetworks [data-canvas-view]').forEach(bindCanvas);
  }

  function position(view, id, index, ghost) {
    const custom = (state.viewPositions[view.id] || {})[id];
    if (custom) return custom;
    if (!ghost && VIEW_COORDS[view.id] && VIEW_COORDS[view.id][id]) {
      const [x, y] = VIEW_COORDS[view.id][id];
      return { x, y };
    }
    const ghostBase = Math.max(490, ...view.nodes.map((entry) => {
      const coords = VIEW_COORDS[view.id] && VIEW_COORDS[view.id][entry.id];
      return (coords ? coords[1] : 0) + 145;
    }));
    return { x: 20 + (index % 4) * 302, y: ghostBase + Math.floor(index / 4) * 128 };
  }

  function regionLink(view, source, target, edge, index) {
    if (!source || !target) return '';
    const kind = edge.kind === 'management' ? 'mgmt' : edge.editable ? 'compute' : 'readonly';
    const selected = state.selected && state.selected.kind === 'edge' && state.selected.id === edge.id;
    const x1 = source.x + 214, y1 = source.y + 53, x2 = target.x, y2 = target.y + 53;
    const sx = x1 < x2 ? x1 : source.x, tx = x1 < x2 ? target.x + 214 : target.x;
    const bend = Math.max(35, Math.abs(tx - sx) * 0.42);
    const d = `M${sx},${y1} C${sx + bend},${y1} ${tx - bend},${y2} ${tx},${y2}`;
    const media = C.media(edge.mediaId);
    const label = `${edge.count}×${media.speed}G${edge.editable ? ' · 2×400G' : ''}`;
    return `<g class="pt-link ${kind} ${selected ? 'selected' : ''}" data-link-id="${esc(edge.id)}" tabindex="0" role="button" aria-label="${esc(edge.label || edge.id)}">
      <path class="pt-link-hit" d="${d}"/><path class="pt-link-line" d="${d}" marker-end="url(#pt-${view.id}-arrow-${kind})"/>
      ${edge.editable || edge.kind === 'management' ? `<text class="pt-link-label ${kind}" x="${(sx + tx) / 2}" y="${(y1 + y2) / 2 - 7}" text-anchor="middle">${esc(label)}</text>` : ''}
    </g>`;
  }

  function sharedRefMarkup(view) {
    if (!view.shared.length) return '';
    return `<div class="pt-shared-strip" aria-label="跨域共享引用">${view.shared.map((ref) => `<button type="button" class="pt-shared-inline" data-shared="true" data-network="${esc(view.id)}" data-node-id="${esc(ref.id)}"><b>SHARED · ${esc(ref.node.label)}</b><span>${esc(ref.from)} · 不重复计入 BOM</span></button>`).join('')}</div>`;
  }

  function renderRegion(view) {
    if (global.DetailTopology && (view.id === 'eastwest' || view.id === 'converged')) {
      const detail = view.id === 'eastwest'
        ? global.DetailTopology.renderEastwest(state.graph, { su: state.selectedSu })
        : global.DetailTopology.renderConverged(state.graph);
      return `<section class="pt-region ${view.id}" data-region="${view.id}">
        <header class="pt-region-head"><div><span class="pt-region-eyebrow">${esc(view.english)}</span><h3>${esc(view.title)}</h3></div>${badge(`${view.nodes.length} 个实体设备组${view.shared.length ? ` · ${view.shared.length} 个共享引用` : ''}`, 'section')}</header>
        <div class="pt-region-canvas pt-detail-canvas">${detail}${sharedRefMarkup(view)}</div>
        <footer class="pt-region-note">${esc(view.note)}${view.shared.length ? `<span class="pt-shared-note">跨域 SHARED 引用不重复计数。</span>` : ''}</footer>
      </section>`;
    }
    const refs = view.shared.map((ref, i) => ({ ...ref, x: position(view, ref.id, i, true).x, y: position(view, ref.id, i, true).y }));
    const bottom = Math.max(655, ...refs.map((ref) => ref.y + 128), ...view.nodes.map((entry) => position(view, entry.id, 0, false).y + 132));
    const markers = ['compute', 'readonly', 'mgmt'].map((key) => `<marker id="pt-${view.id}-arrow-${key}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z" class="pt-arrow-fill ${key}"/></marker>`).join('');
    const lines = view.links.map((edge, i) => regionLink(view, position(view, edge.source, i, false), position(view, edge.target, i, false), edge, i)).join('');
    const nodes = view.nodes.map((entry) => {
      const pos = position(view, entry.id, 0, false), device = C.device(entry.model);
      const shown = E.nodePresentation(entry);
      const selected = state.selected && state.selected.kind === 'node' && state.selected.id === entry.id;
      return `<g class="pt-node ${entry.editable ? 'editable' : 'readonly'} ${shown.paired ? 'paired' : ''} ${selected ? 'selected' : ''}" data-node-id="${esc(entry.id)}" transform="translate(${pos.x} ${pos.y})" tabindex="0" role="button" aria-label="${esc(entry.label)} ${esc(entry.model)} ${entry.qty}台">
        <rect width="214" height="106" rx="11" class="pt-node-box"/>
        <text x="14" y="23" class="pt-node-title">${esc(shown.title)}</text>
        <text x="14" y="47" class="pt-node-model${device ? '' : ' endpoint'}">${esc(entry.model)}</text>
        <text x="198" y="30" text-anchor="end" class="pt-node-qty">${shown.count}<tspan> ${esc(shown.unit)}</tspan></text>
        ${shown.pairText ? `<text x="14" y="67" class="pt-node-pair">${esc(shown.pairText)}</text>` : ''}
        <text x="14" y="${shown.paired ? 80 : 70}" class="pt-node-port">${esc(device ? device.data.text : 'RA endpoint')}</text>
        <text x="14" y="${shown.paired ? 97 : 90}" class="pt-node-mgmt">${esc(device ? `OOB 管理口 ×${device.management.count}` : (entry.note || '按 RA 汇总'))}</text>
        ${entry.editable ? '<path class="pt-edit-pencil" d="m188 85 5-5 6 6-5 5-6-6z"/>' : ''}
      </g>`;
    }).join('');
    const shared = refs.map((ref) => `<g class="pt-node shared readonly" data-node-id="${esc(ref.id)}" data-network="${esc(view.id)}" data-shared="true" transform="translate(${ref.x} ${ref.y})" tabindex="0" role="button" aria-label="共享引用 ${esc(ref.node.label)}，来自 ${esc(ref.from)}，不重复计入 BOM">
      <rect width="214" height="106" rx="11" class="pt-node-box"/>
      <text x="14" y="23" class="pt-node-title">${esc(ref.node.label)}</text>
      <text x="14" y="46" class="pt-node-model endpoint">${esc(ref.node.model)}</text>
      <text x="198" y="27" text-anchor="end" class="pt-shared-tag">SHARED</text>
      <text x="14" y="69" class="pt-node-mgmt">来自 ${esc(ref.from)} · 虚线引用</text>
      <text x="14" y="90" class="pt-node-port">不重复计入 BOM</text>
    </g>`).join('');
    return `<section class="pt-region ${view.id}" data-region="${view.id}">
      <header class="pt-region-head"><div><span class="pt-region-eyebrow">${esc(view.english)}</span><h3>${esc(view.title)}</h3></div>${badge(`${view.nodes.length} 个实体设备组${refs.length ? ` · ${refs.length} 个共享引用` : ''}`, 'section')}</header>
      <div class="pt-region-canvas"><svg viewBox="0 0 1240 ${bottom}" data-canvas-view="${view.id}" aria-label="${esc(view.title)}"><defs>${markers}</defs><rect width="1240" height="${bottom}" class="pt-canvas-bg"/>${lines}${nodes}${shared}</svg></div>
      <footer class="pt-region-note">${esc(view.note)}${refs.length ? '<span class="pt-shared-note">虚线 SHARED 仅作跨域关联，不计入本域新设备。</span>' : ''}</footer>
    </section>`;
  }

  function selectShared(viewId, nodeId) {
    state.selected = { kind: 'shared', id: nodeId, view: viewId };
    renderInspector();
  }

  function renderFlatCanvas() {
    const graph = state.graph;
    const vbWidth = 1240 / state.zoom, vbHeight = 1110 / state.zoom;
    const markers = ['compute', 'spectrum', 'oob', 'mgmt', 'readonly'].map((key) => `<marker id="pt-arrow-${key}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z" class="pt-arrow-fill ${key}"/></marker>`).join('');
    const links = graph.links.map((edge) => {
      const s = node(edge.source), t = node(edge.target);
      if (!s || !t) return '';
      const x1 = s.x + 214, y1 = s.y + 53, x2 = t.x, y2 = t.y + 53;
      const sx = x1 < x2 ? x1 : s.x, tx = x1 < x2 ? t.x + 214 : t.x;
      const bend = Math.max(40, Math.abs(tx - sx) * 0.42);
      const d = `M${sx},${y1} C${sx + bend},${y1} ${tx - bend},${y2} ${tx},${y2}`;
      const media = C.media(edge.mediaId);
      const key = edge.kind === 'management' ? 'mgmt' : edge.editable ? 'compute' : 'readonly';
      const selected = state.selected && state.selected.kind === 'edge' && state.selected.id === edge.id;
      const textX = (sx + tx) / 2, textY = (y1 + y2) / 2 - 8;
      const label = `${edge.count}×${media.speed}G${edge.editable ? ' · 2×400G' : ''}`;
      return `<g class="pt-link ${key} ${selected ? 'selected' : ''}" data-link-id="${esc(edge.id)}" tabindex="0" role="button" aria-label="${esc(edge.label || edge.id)} ${esc(String(edge.count))} links">
        <path class="pt-link-hit" d="${d}"/>
        <path class="pt-link-line" d="${d}" marker-end="url(#pt-arrow-${key})"/>
        ${edge.editable || edge.kind === 'management' ? `<text class="pt-link-label ${key}" x="${textX}" y="${textY}" text-anchor="middle">${esc(label)}</text>` : ''}
      </g>`;
    }).join('');
    const nodes = graph.nodes.map((entry) => {
      const selected = state.selected && state.selected.kind === 'node' && state.selected.id === entry.id;
      const device = C.device(entry.model);
      const shown = E.nodePresentation(entry);
      const impact = device ? device.data.text : 'RA endpoint';
      const management = device ? `OOB 管理口 ×${device.management.count}` : (entry.note || '按当前 RA 汇总');
      return `<g class="pt-node ${entry.editable ? 'editable' : 'readonly'} ${shown.paired ? 'paired' : ''}" transform="translate(${entry.x} ${entry.y})" data-node-id="${esc(entry.id)}" tabindex="0" role="button" aria-label="${esc(entry.label)} ${esc(entry.model)} ${entry.qty}台，按 Enter 查看或编辑">
        <rect width="214" height="106" rx="11" class="pt-node-box"/>
        <text x="14" y="23" class="pt-node-title">${esc(shown.title)}</text>
        <text x="14" y="47" class="pt-node-model${device ? '' : ' endpoint'}">${esc(entry.model)}</text>
        <text x="198" y="30" text-anchor="end" class="pt-node-qty">${shown.count}<tspan> ${shown.unit}</tspan></text>
        <text x="14" y="69" class="pt-node-port">${esc(shown.paired ? shown.pairCount + '组双Leaf · ' : '')}${esc(impact)}</text>
        <text x="14" y="90" class="pt-node-mgmt">${esc(management)}</text>
        ${entry.editable ? '<path class="pt-edit-pencil" d="m188 85 5-5 6 6-5 5-6-6z"/>' : ''}
      </g>`;
    }).join('');
    $('ptCanvas').setAttribute('viewBox', `0 0 ${vbWidth} ${vbHeight}`);
    $('ptCanvas').innerHTML = `<defs>${markers}</defs>
      <rect width="${vbWidth}" height="${vbHeight}" class="pt-canvas-bg"/>
      <g class="pt-area-labels"><text x="28" y="21">COMPUTE FABRIC · 计算网络</text><text x="28" y="366">CONVERGED · 融合 Ethernet</text><text x="28" y="802">OUT-OF-BAND · 管理网络（独立管理口）</text></g>
      <path d="M22 350h1160M22 786h1160" class="pt-section-line"/>
      <g>${links}</g><g>${nodes}</g>`;
  }

  function renderInspector() {
    const selection = state.selected || { kind: 'edge', id: 'leaf-spine' };
    if (selection.kind === 'shared') {
      const view = E.networkSections(state.graph).find((item) => item.id === selection.view);
      const ref = view && view.shared.find((item) => item.id === selection.id);
      if (ref) {
        const device = C.device(ref.node.model);
        $('ptInspector').innerHTML = `<div class="pt-inspector-eyebrow">SHARED REFERENCE / 跨域共享引用</div><h3>${esc(ref.node.label)}</h3><p class="pt-help">${esc(ref.role)}</p><div class="pt-model-card"><b>${esc(ref.node.model)}</b><span>${esc(device ? device.data.text : 'RA endpoint')}</span><span>${esc(device ? device.management.text : '')}</span><small>归属网络：${esc(ref.from)}<br>${esc(ref.relation)}<br>此节点只表达跨域关系，不会生成新的设备或重复计数。</small></div><p class="pt-small-note">如需编辑，请在归属网络中的实体节点进行。虚线共享节点不是新的采购设备。</p>`;
      }
      return;
    }
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      $('ptInspector').innerHTML = global.TopologyDesigner.renderInspector();
      return;
    }
    if (selection.kind === 'edge') return renderEdgeInspector(selection.id);
    return renderNodeInspector(selection.id);
  }

  function renderNodeInspector(id) {
    const entry = node(id);
    if (!entry) return;
    const device = C.device(entry.model);
    const shown = E.nodePresentation(entry);
    const editableModels = entry.model === 'Q3400' ? ['Q3400'] : ['SN5610', 'SN5600'];
    const typeOptions = editableModels.map((model) => `<option value="${model}" ${entry.model === model ? 'selected' : ''}>${model}</option>`).join('');
    const primaryBudgets = E.validation(state.graph).budgets.filter((budget) => budget.nodeId === id);
    const budgets = primaryBudgets.length ? primaryBudgets : [E.nodeBudget(state.graph, id)].filter(Boolean);
    const b300Source = /^b300:/.test(state.graph.profile || '') && device
      ? `${state.graph.profile === 'b300:ib' ? 'HGX B300 RD-12520-001-V4.1' : 'HGX B300 NVIS138-NCPRA-B300（文件名 version2）'} · ${entry.model === 'Q3400' || entry.model === 'Q3401-RD' ? 'Quantum-X800 计算交换侧' : 'Ethernet / OOB / Converged 侧'}`
      : device && device.source;
    $('ptInspector').innerHTML = `
      <div class="pt-inspector-eyebrow">DEVICE / 设备节点</div>
      <h3>${esc(entry.label)}</h3>
      <p class="pt-help">${entry.editable ? '可编辑设备型号与数量。保存时按此节点重新生成对应设备行。' : '当前 RA 设备组；本版只读，后续可在新版本中编辑。'}</p>
      ${device ? `<div class="pt-model-card"><b>${esc(device.label)}</b><span>${esc(device.data.text)}</span><span>${esc(device.management.text)}</span><small>来源：${esc(b300Source)}</small></div>` : ''}
      ${shown.paired ? `<div class="pt-pair-callout"><b>${esc(shown.pairText)}</b><span>${esc(shown.note)}</span></div>` : ''}
      <label class="pt-field"><span>交换机型号</span><select id="ptNodeModel" ${entry.editable ? '' : 'disabled'}>${typeOptions}</select></label>
      <label class="pt-field"><span>设备数量（本组）</span><input id="ptNodeQty" type="number" min="1" step="1" value="${entry.qty}" ${entry.editable ? '' : 'disabled'} /></label>
      <div class="pt-port-table"><div><span>业务端口</span><b>${esc(device ? device.data.text : '按 RA')}</b></div><div><span>OOB 管理口</span><b>${device ? `1 / ${device.management.count}（独立保留）` : '按 RA'}</b></div><div><span>电源线</span><b>${device ? `${device.powerCords} 根 / 台` : '—'}</b></div></div>
      ${entry.editable ? `<button class="btn btn-primary pt-full-button" type="button" data-action="apply-node">应用到拓扑草稿</button>` : ''}
            ${renderBudget(budgets)}
      ${!entry.editable ? '<p class="pt-small-note">该预算按聚合链路估算，用于检查设备端口与接口，不替代逐台端口分配图。</p>' : ''}`;
  }

  function renderEdgeInspector(id) {
    const edge = state.graph.links.find((item) => item.id === id);
    if (!edge) return;
    const source = node(edge.source), target = node(edge.target), media = C.media(edge.mediaId);
    if (/^b300:/.test(state.graph.profile || '')) {
      const result = state.graph.baseResult || {};
      const rate = result.compute && result.compute.logicalRateGbps ? result.compute.logicalRateGbps : media.speed;
      const nativeCount = edge.id === 'leaf-spine' ? result.compute.nativeLeafSpineLinks
        : edge.id === 'rack-leaf' ? result.compute.nativeNodeLeafLinks
          : edge.id === 'spine-super' ? result.compute.nativeSpineSuperLinks : edge.count * source.qty;
      const nativePerSource = source.qty ? nativeCount / source.qty : 0;
      const equivalentText = rate === 200 && Number.isFinite(result.compute.leafSpineLinks)
        ? `；表值 ${edge.count} 条 400G 等效/Leaf` : '';
      $('ptInspector').innerHTML = `<div class="pt-inspector-eyebrow">B300 RD LINK / 参考连接</div><h3>${esc(source.label)} → ${esc(target.label)}</h3><p class="pt-help">当前连接按 HGX B300 NVL8 节点与专属 RD 计算，不提供 GB300 草稿覆盖。</p><div class="pt-model-card"><b>${rate}G 原生端口</b><span>源 ${esc(source.label)}：每台 ${nativePerSource} 条 ${rate}G${!source.qty ? '' : `；本段 ${nativeCount} 条 ${rate}G`}${equivalentText}</span><span>目的 ${esc(target.label)}：${target.qty} 台</span><small>${result.networkType === 'ib' ? 'HGX B300 RD v4.1 · 单端口 CX-8；交换侧 1.6T 双端口模块逐设备取整。' : `HGX B300 RD Spectrum-X · ${result.arch && result.arch.plane === 'quad' ? '每 Plane 200G' : '每 Plane 400G'}；具体模块与物理段由项目 AVL 确认。`}</small></div><p class="pt-small-note">B300 参数请从左侧输入修改。此面板只读，避免套用 GB300 的编辑、保存与物料关系。</p>`;
      return;
    }
    if (!edge.editable) {
      const totalLinks = edge.count * source.qty;
      const perSource = source.qty ? totalLinks / source.qty : 0;
      $('ptInspector').innerHTML = `<div class="pt-inspector-eyebrow">RA LINK / 继承连接</div><h3>${esc(edge.label || edge.id)}</h3><p class="pt-help">${esc(source.label)} → ${esc(target.label)}</p><div class="pt-model-card"><b>${esc(media.label)}</b><span>目标 ${esc(target.label)}：${edge.count} 条/台</span><span>源 ${esc(source.label)}：${fmt(perSource)} 条/台（聚合平均；非源端口分配）</span><span>${esc(media.description)}</span><small>此连接为当前 RA 的参考数据；V1 暂不修改。</small></div>`;
      return;
    }
    const detailSource = E.endDetail(state.graph, edge, 'source');
    const detailTarget = E.endDetail(state.graph, edge, 'target');
    const targetPerUnit = detailSource.links / target.qty;
    const cables = media.cables.map((cable) => `<option ${edge.cable === cable ? 'selected' : ''}>${esc(cable)}</option>`).join('');
    $('ptInspector').innerHTML = `
      <div class="pt-inspector-eyebrow">EDIT LINK / 可编辑链路</div>
      <h3>${esc(source.label)} → ${esc(target.label)}</h3>
      <p class="pt-help">每台源 Leaf 的上联数量决定总链路数，两端分别折算模块与笼位。</p>
      <div class="pt-endpoints"><div><small>源端</small><b>${esc(source.model)} × ${source.qty}</b><span>${esc(media.label)}</span></div><div><small>目的端</small><b>${esc(target.model)} × ${target.qty}</b><span>${esc(media.label)}</span></div></div>
      <div class="pt-interface-meta"><span>源接口：${esc(C.device(source.model).data.interface)}</span><span>目的接口：${esc(C.device(target.model).data.interface)}</span><span>模块：${esc(media.label)}</span><span>线缆：${esc(edge.cable || media.cables[0])}</span></div>
      <button type="button" class="pt-material-hint" data-action="material">ⓘ 查看此链路的线缆 / 模块说明</button>
      <label class="pt-field"><span>模块 / 介质</span><input type="text" value="${esc(media.label)}" readonly /></label>
      <label class="pt-field"><span>每台源 Leaf 的链路数</span><input id="ptLinkCount" type="number" min="1" step="1" value="${edge.count}" /></label>
      <label class="pt-field"><span>MPO 线缆</span><select id="ptLinkCable">${cables}</select></label>
      <div class="pt-endpoint-math"><div>源端模块<b>ceil(${edge.count} / ${media.linksPerModule}) × ${source.qty} = ${detailSource.modules}</b><span>${detailSource.cages} 个笼位</span></div><div>目的端模块<b>ceil(${targetPerUnit.toFixed(4)} / ${media.linksPerModule}) × ${target.qty} = ${detailTarget.modules}</b><span>${detailTarget.cages} 个笼位</span></div></div>
      <button class="btn btn-primary pt-full-button" type="button" data-action="apply-link">应用到拓扑草稿</button>
      <p class="pt-small-note">注意：两个 400G 链路可以共享一个 800G 双端口模块与光学笼位；但源、目的端独立向上取整。</p>
      ${renderBudget(E.validation(state.graph).budgets)}`;
  }

  function renderBudget(budgets) {
    return `<div class="pt-budget"><h4>端口预算与使用</h4>${budgets.map((budget) => {
      const usedRatio = Math.min(100, budget.dataUsed / budget.dataCapacity * 100);
      const over = budget.dataUsed > budget.dataCapacity;
      const remaining = budget.dataCapacity - budget.dataUsed;
      return `<div class="pt-budget-row"><span>${esc(budget.model)} · ${esc(budget.dataText)}</span><b class="${over ? 'error' : ''}">已用 ${budget.dataUsed} / ${budget.dataCapacity} cages</b><span class="pt-port-remaining">${over ? `超额 ${fmt(-remaining)}` : `剩余 ${fmt(remaining)}`} cages</span><div class="pt-port-meter ${over ? 'over' : ''}" role="img" aria-label="端口使用率 ${fmt(usedRatio)}%"><span style="width:${usedRatio}%"></span></div><small>接口：${esc(budget.interface)} · 独立 OOB 管理口 ${budget.mgmtUsed} / ${budget.mgmtCapacity}（不占业务笼位）</small></div>`;
    }).join('') || '<p class="pt-help">成员节点的端口按 RA 继承；业务编辑范围见节点标识。</p>'}</div>`;
  }

  async function toggleFullscreen() {
    const container = $('physicalTopology');
    try {
      if (document.fullscreenElement === container || state.fullscreenFallback) {
        state.fullscreenFallback = false;
        if (document.fullscreenElement) await document.exitFullscreen();
      } else if (container.requestFullscreen && document.fullscreenEnabled) {
        try { await container.requestFullscreen(); }
        catch (_) { state.fullscreenFallback = true; }
      } else {
        state.fullscreenFallback = true;
      }
    } catch (_) { state.fullscreenFallback = true; }
    syncFullscreen();
  }

  function syncFullscreen() {
    const container = $('physicalTopology');
    const expanded = document.fullscreenElement === container || !!state.fullscreenFallback;
    container.classList.toggle('topology-fullscreen', expanded);
    const trigger = $('ptFullscreenBtn');
    if (trigger) {
      trigger.textContent = expanded ? '退出全屏' : '⛶ 全屏工作台';
      trigger.setAttribute('aria-expanded', String(expanded));
      trigger.title = expanded ? '退出全工作台，或按 Esc' : '展开为全屏工作台，保留图纸和编辑能力';
    }
    requestAnimationFrame(() => global.X6Integration?.resize());
  }

  function onAction(event) {
    const entryAction = event.target.closest('[data-action]')?.dataset.action;
    if (entryAction === 'import-topology') { $('ptTopologyImport').click(); return; }
    if (entryAction === 'fullscreen') { toggleFullscreen(); return; }
    if (entryAction === 'toggle-inspector') {
      const workspace = document.querySelector('.pt-workspace');
      const collapsed = workspace.classList.toggle('panel-collapsed');
      const toggle = $('ptInspectorToggle');
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.textContent = collapsed ? '属性面板' : '收起属性';
      global.X6Integration?.resize();
      return;
    }
    if (['fit', 'zoom-in', 'zoom-out'].includes(entryAction) && $('x6MainCanvas') && !$('ptNetworks').hidden) {
      if (entryAction === 'fit') global.X6Integration.fit();
      else {
        global.X6Integration.zoom(entryAction === 'zoom-in' ? 0.15 : -0.15);
        $('ptZoomText').textContent = `${Math.round(global.X6Integration.getScale() * 100)}%`;
      }
      return;
    }
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) return global.TopologyDesigner.handleAction(event);
    const cableTrigger = event.target.closest('[data-cable-detail="true"]');
    if (cableTrigger) { select(cableTrigger.dataset.linkId, true); showCableDetails(); return; }
    const nodeTarget = event.target.closest('[data-node-id]');
    if (nodeTarget && !state.drag) {
      if (nodeTarget.dataset.shared) selectShared(nodeTarget.dataset.network, nodeTarget.dataset.nodeId);
      else select(nodeTarget.dataset.nodeId, false);
      return;
    }
    const linkTarget = event.target.closest('[data-link-id]');
    if (linkTarget) { select(linkTarget.dataset.linkId, true); return; }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'fit') { state.zoom = 1; render(); }
    if (action === 'zoom-in') { state.zoom = Math.min(1.8, state.zoom + 0.15); render(); }
    if (action === 'zoom-out') { state.zoom = Math.max(0.6, state.zoom - 0.15); render(); }
    if (action === 'layout-flat') { state.layout = 'flat'; render(); }
    if (action === 'layout-networks') { state.layout = state.layout === 'networks' ? 'cards' : 'networks'; render(); }
    if (action === 'apply-node') applyNode();
    if (action === 'apply-link') applyLink();
    if (action === 'material') showCableDetails();
    if (action === 'preview') preview();
    if (action === 'save') save();
    if (action === 'export-svg') exportSvg();
    if (action === 'export-json') exportJson();
    if (action === 'goto-bom' && global.BOMStudio) global.BOMStudio.switchTab('bom');
    if (action === 'reset') { state.dirty = false; refresh(state.result); }
  }

  function select(id, edge) {
    state.selected = { kind: edge ? 'edge' : 'node', id };
    render();
  }

  function applyNode() {
    const id = state.selected.id, entry = node(id);
    if (!entry || !entry.editable) return;
    entry.model = $('ptNodeModel').value;
    entry.qty = Number($('ptNodeQty').value);
    if (!Number.isInteger(entry.qty) || entry.qty < 1) {
      $('ptValidation').innerHTML = '<div class="pt-errors">设备数量必须是大于 0 的整数。</div>';
      return;
    }
    state.dirty = true;
    state.graph.sourceRevision = state.result.revision;
    render();
    preview();
  }

  function applyLink() {
    const edge = primary();
    edge.count = Number($('ptLinkCount').value);
    edge.cable = $('ptLinkCable').value;
    state.dirty = true;
    render();
    preview();
  }

  function showCableDetails() {
    const selection = state.selected || { kind: 'edge', id: 'leaf-spine' };
    const edge = state.graph.links.find((item) => item.id === (selection.kind === 'edge' ? selection.id : 'leaf-spine')) || primary();
    const media = C.media(edge.mediaId) || {};
    const sourceNode = node(edge.source), targetNode = node(edge.target);
    const totalLinks = edge.count * sourceNode.qty;
    const sourceModules = E.endDetail(state.graph, edge, 'source').modules;
    const targetModules = E.endDetail(state.graph, edge, 'target').modules;
    $('ptMaterialBody').innerHTML = `
      <div class="pt-material-tag">${esc(media.label || edge.mediaId)}</div>
      <p>${esc(media.description || '用户定义的网络介质')}</p>
      <div class="pt-material-grid">
        <div><span>链路</span><b>${esc(sourceNode.label)} → ${esc(targetNode.label)}</b></div>
        <div><span>速率 / 端口关系</span><b>${esc(String(media.speed))}G · ${media.linksPerModule || 1} 链路/模块</b></div>
        <div><span>当前线缆</span><b>${esc(edge.cable || (media.cables || ['按布线深化'])[0])}</b></div>
        <div><span>源侧模块（${esc(sourceNode.model)}）</span><b>${sourceModules} 个</b></div>
        <div><span>目的侧模块（${esc(targetNode.model)}）</span><b>${targetModules} 个</b></div>
        <div><span>逻辑链路合计</span><b>${totalLinks} 条</b></div>
      </div>
      <div class="pt-material-note"><b>计算口径</b><p>源、目的两侧分别按每台设备向上取整；同一光学笼位可容纳 ${media.linksPerModule || 1} 条 ${media.speed}G 链路，不是每个笼子只能接一条同带宽链。独立 OOB 管理口不占用业务端口。线缆颜色/类别仅是辅助展示，不代表介质性能或已确认长度。</p><p>长度、极性、订单料号与阻燃等级须按实际布线深化和 AVL 确认；单模草案参考上限 500m，不代表本项目已完成长度测量。</p></div>
      <p class="pt-small-note">该说明来自当前拓扑和设备/介质目录，修改 Leaf、Spine、链路数量或线缆类型后，会同步调整。</p>`;
    $('ptMaterialDialog').showModal();
  }

  function preview() {
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) return global.TopologyDesigner.preview();
    const built = build();
    $('ptPreview').hidden = false;
    if (!built.valid) {
      $('ptPreview').innerHTML = `<h3>不能保存此草稿</h3><p class="pt-error-text">${esc(built.errors.join('；'))}</p>`;
      return null;
    }
    const v = built.validation;
    $('ptPreview').innerHTML = `<h3>BOM 更新预览</h3><div class="pt-preview-grid"><div><span>计算 Leaf</span><b>${node('compute-leaf').qty} 台</b></div><div><span>计算 Spine</span><b>${node('compute-spine').qty} 台</b></div><div><span>Leaf–Spine</span><b>${v.source.links} × ${v.source.media.speed}G</b></div><div><span>两端模块</span><b>${v.source.modules + v.target.modules} 个</b></div><div><span>${esc(primary().cable || v.source.media.cables[0])}</span><b>${v.source.links} 条</b></div><div><span>管理口</span><b>独立 OOB，未占用业务笼位</b></div></div>`;
    return built;
  }

  function blockCommit(message) {
    const full = `${message} 当前草稿保留；请先以当前输入重新核定，或明确选择替换当前输入。`;
    state.dirty = true;
    $('ptPreview').hidden = false;
    $('ptPreview').innerHTML = `<h3>保存被阻止：源版本冲突</h3><p class="pt-error-text">${esc(full)}</p>`;
    if (global.BOMStudio.toast) global.BOMStudio.toast(full);
    return false;
  }

  function save() {
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) return global.TopologyDesigner.save();
    const expectedRevision = Number(state.graph ? state.graph.sourceRevision : state.result?.revision);
    const currentRevision = Number(global.BOMStudio?.getResult()?.revision);
    const expectedProfile = global.ReferenceProfiles ? global.ReferenceProfiles.draftKey(global.BOMStudio.getResult()) : global.BOMStudio.getResult().networkType;
    if (expectedRevision !== currentRevision || state.graph?.profile !== expectedProfile) {
      return blockCommit(`本草稿源版本 ${expectedRevision} 与当前项目 rev.${currentRevision} 不一致。`);
    }
    const built = build();
    if (!built.valid) { preview(); return; }
    const graph = built.graph;
    const committed = built.result;
    // Apply the currentSource transaction before publishing editable "committed"
    // data. Refresh must only read the consistent base after that transaction.
    state.committing = true;
    let applied;
    try {
      if (!global.BOMStudio || typeof global.BOMStudio.applyTopologyResult !== 'function') {
        return blockCommit('BOM Studio 尚未接收到本次拓扑提交的来源。');
      }
      applied = global.BOMStudio.applyTopologyResult(committed, expectedRevision);
    } catch (error) {
      return blockCommit(error.message || String(error));
    } finally {
      state.committing = false;
    }
    if (!applied || applied.valid !== true) {
      return blockCommit(applied?.errors?.join('; ') || '当前项目拒绝了这次旧源提交。');
    }
    const cleanBase = JSON.parse(JSON.stringify(applied));
    delete cleanBase.topology;
    graph.baseResult = cleanBase;
    graph.sourceRevision = applied.revision;
    graph.committed = true;
    // viewPositions belongs to the editor's region representation, not to BOM quantity.
    graph.viewPositions = JSON.parse(JSON.stringify(state.viewPositions));
    state.graph = graph;
    state.restored = true;
    state.dirty = false;
    try { localStorage.setItem(`${STORE}:${graph.profile}`, JSON.stringify(graph)); }
    catch (error) { console.warn('Topology transaction could not be persisted', error); }
    render();
    $('ptPreview').hidden = false;
    $('ptPreview').innerHTML = `<div class="pt-saved">✓ 已保存并同步到项目 BOM List。<button type="button" class="pt-link-button" data-action="goto-bom">查看更新后的 BOM</button></div>`;
    if (global.BOMStudio.toast) global.BOMStudio.toast('物理拓扑已保存，BOM List 已更新');
    return true;
  }

  function blob(content, mime, filename) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportSvg() {
    if (state.layout !== 'flat' && global.X6Integration) {
      const current = global.X6Integration.exportSvg();
      if (current) {
        blob(current, 'image/svg+xml;charset=utf-8', global.TopologyDesigner?.isCustom(state.graph) ? 'custom-topology.svg' : 'physical-topology.svg');
        return;
      }
    }
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      blob(global.TopologyDesigner.exportSvg(), 'image/svg+xml;charset=utf-8', 'custom-topology.svg');
      return;
    }
    let markup;
    if (state.layout === 'networks') {
      const parts = [];
      let offset = 0;
      const serializer = new XMLSerializer();
      const detailCss = [...document.styleSheets].flatMap((sheet) => {
        try { return [...sheet.cssRules].map((rule) => rule.cssText).filter((text) => text.includes('.pt-') || text.startsWith(':root')); }
        catch (error) { return []; }
      }).join('\n');
      E.networkSections(state.graph).forEach((view) => {
        const svg = document.querySelector(`[data-region="${view.id}"] [data-canvas-view]`);
        const detail = document.querySelector(`[data-region="${view.id}"] .pt-detail-canvas`);
        let content = '', height = 0;
        if (detail) {
          height = Math.max(300, detail.scrollHeight);
          content = `<foreignObject x="0" y="0" width="1240" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="height:${height}px;overflow:auto">${serializer.serializeToString(detail)}</div></foreignObject>`;
        } else {
          height = Number(svg.getAttribute('viewBox').split(' ')[3]);
          content = `<foreignObject x="0" y="0" width="1240" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="height:${height}px">${serializer.serializeToString(svg)}</div></foreignObject>`;
        }
        const color = view.accent === 'amber' ? '#ffc46b' : view.accent === 'purple' ? '#a77bff' : '#54f0b8';
        parts.push(`<text x="20" y="${offset + 28}" fill="${color}" font-family="sans-serif" font-size="17" font-weight="700">${esc(view.title)}</text><g transform="translate(0 ${offset + 42})">${content}</g>`);
        offset += height + 58;
      });
      parts.unshift(`<defs><style>${detailCss.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</style></defs>`);
      markup = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1240 ${offset}" width="1240" height="${offset}"><style>${svgStyles()} .pt-shared-tag{fill:#a5b1c8;font:8px monospace}.pt-node.shared .pt-node-box{fill:#19213a;stroke:#a58aca;stroke-dasharray:5 4} .pt-node.shared{opacity:.72}</style>${parts.join('')}</svg>`;
    } else {
      markup = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="${$('ptCanvas').getAttribute('viewBox')}" width="1240" height="1110"><style>${svgStyles()}</style>${$('ptCanvas').innerHTML}</svg>`;
    }
    blob(markup, 'image/svg+xml;charset=utf-8', `${state.graph.profile}-physical-topology.svg`);
  }
  function exportJson() {
    if (global.TopologyDesigner && global.TopologyDesigner.isCustom(state.graph)) {
      blob(JSON.stringify(global.TopologyDesigner.exportResult(), null, 2), 'application/json;charset=utf-8', 'custom-topology.json');
      return;
    }
    const graph = JSON.parse(JSON.stringify(state.graph));
    // Carry provenance with the export: without the matched sample and the per-line
    // tag, an external reader cannot tell an RA-mandated quantity from a project one.
    const result = state.result || (global.BOMStudio && global.BOMStudio.getResult && global.BOMStudio.getResult()) || null;
    const materialLines = result && result.bom ? result.bom.items.map((item) => ({
      category: item.category,
      model: item.model,
      qty: item.qty,
      unit: item.unit,
      tag: item.tag || null,
      templateRef: item.templateRef || null,
      basis: item.basis
    })) : [];
    // Provenance must be self-describing and must declare whether it belongs to the
    // graph in the same file: a saved draft can outlive the BOM it was drawn from.
    const graphRevision = Number.isFinite(Number(graph.sourceRevision)) ? Number(graph.sourceRevision) : null;
    const resultRevision = result && Number.isFinite(Number(result.revision)) ? Number(result.revision) : null;
    const stale = graphRevision !== null && resultRevision !== null && graphRevision !== resultRevision;
    const output = {
      schema: 'aolani.physical-topology-export/v1',
      graphSchema: graph.schema,
      layout: state.layout,
      graph,
      validation: E.validation(graph),
      scope: 'Leaf-Spine editable in v1',
      sharedNodesAreReferences: true,
      templateRef: (result && result.templateRef) || null,
      provenance: {
        graphSourceRevision: graphRevision,
        bomSourceRevision: resultRevision,
        consistent: !stale,
        stale,
        note: stale ? '图与 BOM 的 revision 不一致：materialLines 来自更新的 BOM，不能当作本图的采购清单' : '图与 materialLines 来自同一 revision'
      },
      materialLines
    };
    blob(JSON.stringify(output, null, 2), 'application/json;charset=utf-8', `${graph.profile}-physical-topology.json`);
  }
  function svgStyles() {
    return `.pt-canvas-bg{fill:#080f1c}.pt-link-line{fill:none;stroke:#5eeab9;stroke-width:2;opacity:.65}.pt-link-hit{fill:none;stroke:transparent;stroke-width:15}.pt-link.readonly .pt-link-line{stroke:#687790;stroke-width:1.1;opacity:.55}.pt-link.mgmt .pt-link-line{stroke:#e2ae6d;stroke-width:1;stroke-dasharray:5 4;opacity:.4}.pt-link-label{fill:#9eeed2;font:11px monospace}.pt-arrow-fill{fill:#5eeab9}.pt-arrow-fill.readonly{fill:#687790}.pt-arrow-fill.mgmt{fill:#e2ae6d}.pt-node-box{fill:#111c2d;stroke:#6884af;stroke-width:1.15}.pt-node.editable .pt-node-box{stroke:#59e9ba}.pt-node.selected .pt-node-box{stroke:#a581ff;stroke-width:2}.pt-link.selected .pt-link-line{stroke:#a581ff;stroke-width:3}.pt-node-title{fill:#e5eefb;font:600 12px sans-serif}.pt-node-model{fill:#6bf0c4;font:700 17px monospace}.pt-node-model.endpoint{fill:#c1ccdd;font:600 14px sans-serif}.pt-node-qty{fill:#a581ff;font:700 17px monospace}.pt-node-qty tspan{font-size:9px}.pt-node-port,.pt-node-mgmt{fill:#b4c5dc;font:9px monospace}.pt-node-mgmt{fill:#d8b277}.pt-edit-pencil{fill:none;stroke:#5eeab9;stroke-width:1.5}.pt-area-labels text{font:600 11px monospace;fill:#5eeab9;letter-spacing:1.5px}.pt-section-line{fill:none;stroke:#2a3d59;stroke-width:1;stroke-dasharray:4 8}`;
  }

  function svgPoint(event) {
    const svg = event.currentTarget, point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    return point.matrixTransform(svg.getScreenCTM().inverse());
  }
  function pointerDown(event) {
    if (!event.target.closest('svg')) return;
    const target = event.target.closest('[data-node-id]');
    if (!target) return;
    if (target.dataset.shared) return;
    const view = target.closest('[data-canvas-view]');
    const viewId = view ? view.dataset.canvasView : 'flat';
    const entry = node(target.dataset.nodeId);
    const layout = E.networkSections(state.graph).find((item) => item.id === viewId);
    const originalPosition = viewId === 'flat' ? { x: entry.x, y: entry.y } : position(layout, entry.id, 0, false);
    const point = svgPoint(event);
    state.drag = { id: entry.id, viewId, dx: point.x - originalPosition.x, dy: point.y - originalPosition.y, startX: point.x, startY: point.y, moved: false };
  }
  function pointerMove(event) {
    if (!state.drag) return;
    const entry = node(state.drag.id), point = svgPoint(event);
    const distance = Math.hypot(point.x - state.drag.startX, point.y - state.drag.startY);
    if (!state.drag.moved && distance < 6) return;
    if (!state.drag.moved) event.currentTarget.setPointerCapture(event.pointerId);
    state.drag.moved = true;
    const x = Math.max(12, Math.round((point.x - state.drag.dx) / 10) * 10);
    const y = Math.max(24, Math.round((point.y - state.drag.dy) / 10) * 10);
    if (state.drag.viewId === 'flat') { entry.x = x; entry.y = y; }
    else {
      state.viewPositions[state.drag.viewId] = state.viewPositions[state.drag.viewId] || {};
      state.viewPositions[state.drag.viewId][entry.id] = { x, y };
    }
    renderCanvas();
  }
  function pointerUp() {
    if (state.drag && !state.drag.moved) select(state.drag.id, false);
    state.drag = null;
  }

  global.PhysicalTopology = { init: initialize, refresh, renderInspector, _redraw: () => { if (state.initialized) renderCanvas(); }, _state: state };
  initialize();
})(window);
