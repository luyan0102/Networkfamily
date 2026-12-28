/* ============================================================================
   NetworkFamily — UI controller
   ========================================================================== */
(function () {
  'use strict';

  const E = window.BOMEngine;
  const D = E.DEFAULTS;
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => (n === null || n === undefined || Number.isNaN(Number(n)))
    ? '—'
    : Number(n).toLocaleString('en-US');
  const esc = (v) => String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const TAG_LABEL = {
    doc: '文档表格',
    derived: '推导',
    input: '输入',
    assumption: '规划假设',
    optional: '可选',
    tbd: '待定',
    manual: '人工覆盖'
  };
  const TAG_EN = {
    doc: 'Doc Table',
    derived: 'Derived',
    input: 'Input',
    assumption: 'Planning Assumption',
    optional: 'Optional',
    tbd: 'TBD',
    manual: 'Manual override'
  };
  const UNIT_EN = {
    '台': 'units',
    '柜': 'racks',
    '个': 'pcs',
    '条': 'cables',
    '套': 'sets',
    '端口': 'ports',
    '批': 'lot',
    '待定': 'TBD'
  };
  const VIEW_EN = { network: 'Network BOM', server: 'Server BOM', all: 'All BOM' };

  const state = {
    form: null,
    result: null,
    appGroups: [{ form: '200Gx2', qty: 64 }],
    tab: 'studio',
    bomView: 'network',
    groupBy: 'type',
    search: '',
    category: 'all',
    collapsedAll: false,
    collapsed: new Set(),
    timer: null,
    toastTimer: null,
    revision: 0,
    physicalInputSignature: null,
    scaleMemory: {},
    bomOverrides: null,
    bomOverrideContext: null,
    bomFullscreen: { open: false, fallback: false, restoreFocus: null },
  };
  let topoMarkerPrefix = 'main-';

  // --------------------------------------------------------------------------
  // Form helpers
  // --------------------------------------------------------------------------
  function setSegmented(id, value) {
    const root = $(id);
    if (!root) return;
    root.querySelectorAll('button[data-value]').forEach((b) => {
      b.classList.toggle('active', b.dataset.value === value);
      b.setAttribute('aria-pressed', b.dataset.value === value ? 'true' : 'false');
    });
  }
  function getSegmented(id) {
    const root = $(id);
    if (!root) return '';
    const active = root.querySelector('button.active[data-value]');
    return active ? active.dataset.value : '';
  }
  function currentNetworkType() { return getSegmented('networkType') || 'roce'; }
  function currentPlatform() { return getSegmented('platform') || 'gb300'; }
  function isB300() { return currentPlatform() === 'b300'; }
  function currentProfile() {
    if (window.ReferenceProfiles) return window.ReferenceProfiles.get(currentPlatform(), currentNetworkType());
    const ib = currentNetworkType() === 'ib';
    return { id: 'gb300', name: 'GB300 NVL72', platform: 'gb300', scaleKind: 'racks', unit: '柜', gpusPerUnit: 72,
      source: null, engineName: ib ? 'BOMEngineIB' : 'BOMEngine', defaultScale: 112,
      inputRange: ib ? [16, 576] : [1, 1792], inputPresets: ib ? [16, 32, 64, 112, 144, 288, 576] : [14, 28, 56, 112, 224, 448, 896, 1792],
      networkDefaults: { projectName: D.projectName, planeMode: 'auto', tierMode: 'auto', shuffleMode: 'direct' } };
  }
  function profileForResult(result) { return window.ReferenceProfiles.ofResult(result); }
  function isB300Result(result) { return !!(result && result.input && result.input.platform === 'b300'); }
  function scaleText(result, includeGpu) {
    const p = profileForResult(result);
    const a = result.arch || {};
    const count = p.scaleKind === 'servers' ? a.servers : a.racks;
    return `${fmt(count)} ${p.unit}${includeGpu === false ? '' : ` · ${fmt(a.gpus)} GPU`}`;
  }
  function isCustomMode() { return currentNetworkType() === 'custom'; }
  function currentEngine() {
    const profile = currentProfile();
    const engine = window[profile.engineName];
    if (!engine || typeof engine.calculate !== 'function') throw new Error(`${profile.name} ${profile.networkType} 计算引擎尚未加载`);
    return engine;
  }
  function renderPresets() {
    const profile = currentProfile();
    const current = Number($('racks').value) || profile.defaultScale;
    $('presetRow').innerHTML = profile.inputPresets.map((v) =>
      `<button type="button" data-racks="${v}" class="${v === current ? 'active' : ''}">${v}</button>`
    ).join('');
  }

  function renderSwitchModelChoices() {
    const root = $('switchModel');
    const previous = getSegmented('switchModel');
    const choices = isB300() && currentNetworkType() === 'ib'
      ? [['Q3400-RA', 'Q3400-RA<span>风冷 / AC</span>'], ['Q3401-RD', 'Q3401-RD<span>DC 电源</span>']]
      : [['SN5610', 'SN5610<span>推荐</span>'], ['SN5600', 'SN5600']];
    root.innerHTML = choices.map(([value, label]) => `<button type="button" data-value="${value}">${label}</button>`).join('');
    setSegmented('switchModel', choices.some(([value]) => value === previous) ? previous : choices[0][0]);
  }

  function applyNetworkUI() {
    const type = currentNetworkType();
    const custom = type === 'custom';
    const ib = type === 'ib';
    const profile = currentProfile();
    $('platformNote').hidden = !isB300() || custom;
    $('coolingModeField').hidden = !isB300() || ib || custom;
    $('railGroupingField').hidden = !isB300() || ib || custom;
    document.querySelectorAll('#platform button').forEach((button) => { button.disabled = custom; });
    const saveSnapshot = $('saveBomSnapshot');
    if (saveSnapshot) {
      saveSnapshot.disabled = isB300() || custom;
      saveSnapshot.textContent = isB300() ? 'B300 落位 · 后续开放' : '冻结 BOM 版本 →';
      saveSnapshot.title = custom ? '请先保存自定义拓扑，再冻结用于机房规划的 BOM。' : isB300() ? '本期先提供 GB300 机房落位；B300 BOM 保留，规划将在后续开放。' : '冻结当前架构与数量，作为真实 Data Hall 落位规划输入。';
    }
    // RD 推导输入只服务两套 NVIDIA 参考设计；自定义设计的输入在拓扑画布。
    $('scaleGroup').hidden = custom;
    $('planeModeField').hidden = custom || ib;
    $('tierModeField').hidden = custom;
    $('convergedTierModeField').hidden = custom || ib;
    $('switchModelField').hidden = custom || (ib && !isB300());
    renderSwitchModelChoices();
    $('serverGroup').hidden = custom;
    $('shuffleGroup').hidden = custom || ib;
    $('customModeNote').hidden = !custom;
    const softwareCheck = $('includeSoftware');
    softwareCheck.disabled = custom;
    softwareCheck.title = custom ? '自定义拓扑按声明的设备与介质生成，暂无软件 / 服务行。' : '';
    const architectureControls = document.querySelector('.architecture-primary-controls');
    if (architectureControls) architectureControls.hidden = isB300() && !custom;
    const chip = document.querySelector('.source-chip');
    const pill = document.querySelector('.version-pill');
    const sourceFooter = document.querySelector('.main-footer span:last-child');
    if (custom) {
      chip.innerHTML = '<span class="dot"></span>用户自定义拓扑';
      chip.title = '基于输入设备、端口、介质与连接逻辑生成，不是 NVIDIA RA 认证配置';
      pill.textContent = 'CUSTOM · USER-DEFINED';
      sourceFooter.textContent = 'Source: user-defined physical topology · device/link schema validated locally';
      $('scaleHint').textContent = '用户自定义设计 · 非 NVIDIA 参考架构';
      publishNetworkType();
      return;
    }
    if (profile.source) {
      chip.innerHTML = `<span class="dot"></span>${profile.source.short}`;
      chip.title = `${profile.source.id} · ${profile.source.title}`;
      pill.textContent = `B300 · ${profile.source.versionLabel}`;
      sourceFooter.textContent = profile.source.footer;
    } else {
      chip.innerHTML = `<span class="dot"></span>${ib ? 'IB RD v5.1 · 2026-11' : 'Spectrum-X RD v3 · 2026-08'}`;
      chip.title = ib ? 'RD-12505-001-V5.1 · Quantum-3 InfiniBand' : 'NVIS139-NCPRA-GB300 v3 · Spectrum-X';
      pill.textContent = ib ? 'GB300 · Quantum-3 v5.1' : 'GB300 · SP-X v3';
      sourceFooter.textContent = ib ? 'Source: NVIDIA NCP RD GB300 NVL72 with Quantum-3 InfiniBand v5.1 · RD-12505-001-V5.1' : 'Source: NVIDIA NCP RD GB300 NVL72 with Spectrum-X v3 · NVIS139-NCPRA-GB300';
    }
    const [min, max] = profile.inputRange;
    $('racksRange').max = String(max);
    $('racksRange').min = String(min);
    $('racksRange').title = `滑块覆盖公开 RD 范围（${min}–${max} ${profile.unit}）；数字输入允许超范围工程估算`;
    $('scaleMin').textContent = fmt(min);
    $('scaleMax').textContent = fmt(max);
    // Number input is not artificially capped. The engine emits a marked
    // engineering BOM beyond the published RD instead of blanking the result.
    $('racks').removeAttribute('max');
    $('racks').min = '1';
    $('racks').value = String(Math.max(1, Number($('racks').value) || profile.defaultScale));
    if (ib) setSegmented('planeMode', 'auto');
    applyPlaneUI();
    renderPresets();
    updateScaleEcho();
    publishNetworkType();
  }

  function publishNetworkType() {
    // Let presentation layers (sidebar jump nav, mobile cues) track the active basis.
    document.dispatchEvent(new CustomEvent('bomstudio:network', { detail: { networkType: currentNetworkType() } }));
  }

  // --------------------------------------------------------------------------
  // Custom design mode (sidebar entry, parallel to the two NVIDIA RD plans)
  // --------------------------------------------------------------------------
  function showCustomDraftNotice() {
    const r = state.result;
    if (r && r.valid && r.networkType === 'custom') return; // committed custom BOM already owns the page
    const wrap = $('noticeWrap');
    if (!wrap) return;
    wrap.hidden = false;
    wrap.innerHTML = '<div class="notice warn"><span class="n-ico">i</span><div><strong>自定义设计模式：</strong>RD 参数已停用。请在拓扑画布中「校验并保存到 BOM」；保存前主区域仍显示上一份 RD BOM，仅供参考。</div></div>';
  }

  function enterCustomMode() {
    if (!window.PhysicalTopology || !window.TopologyDesigner) { toast('拓扑画布尚未就绪，请稍后再试'); return; }
    switchTab('studio');
    window.BOMStudio.openPhysicalEditor();
    const designer = window.TopologyDesigner;
    const graph = window.PhysicalTopology._state ? window.PhysicalTopology._state.graph : null;
    if (!designer.isCustom(graph)) designer.empty();
    showCustomDraftNotice();
  }

  function prepareNetworkTypeSwitch() {
    const ptState = window.PhysicalTopology ? window.PhysicalTopology._state : null;
    if (!ptState || !ptState.initialized) return true;
    const graph = ptState.graph;
    const hasUnsavedContent = ptState.dirty && graph
      && ((Array.isArray(graph.nodes) && graph.nodes.length) || (Array.isArray(graph.links) && graph.links.length));
    // 模式选择器是唯一的跨 RD / 自定义入口，只在这里确认一次。若用户取消，
    // 保留原模式和草稿；不能让 RD 结果与客户自定义画布并存为同一项目状态。
    if (hasUnsavedContent && !window.confirm('切换网络技术将放弃当前未保存的拓扑草稿，是否继续？')) return false;
    // 空白草稿直接退出。下一次 refresh 必须按新 networkType 加载/重建对应图纸，
    // 不得沿用上一份自定义图，也不得错误套用上一次 restore 的来源状态。
    ptState.dirty = false;
    ptState.restored = false;
    ptState.selected = null;
    return true;
  }

  function changeComputingContext(id, value) {
    const previousPlatform = currentPlatform();
    const previousNetwork = currentNetworkType();
    const previousProfile = currentProfile();
    if (!prepareNetworkTypeSwitch()) return false;
    state.scaleMemory[`${previousPlatform}:${previousNetwork}`] = readRackInput();
    setSegmented(id, value);
    if (previousPlatform !== currentPlatform() || previousNetwork !== currentNetworkType()) {
      state.bomOverrides = null;
      state.bomOverrideContext = null;
    }
    const profile = currentProfile();
    const key = `${currentPlatform()}:${currentNetworkType()}`;
    $('racks').value = state.scaleMemory[key] || profile.defaultScale;
    const previousProject = $('projectName').value.trim();
    if (!previousProject || previousProject === previousProfile.networkDefaults.projectName) {
      $('projectName').value = profile.networkDefaults.projectName;
    }
    if (id === 'platform' && window.BOMArchitectureEditor) window.BOMArchitectureEditor.reset();
    applyNetworkUI();
    if (value === 'custom') { enterCustomMode(); return true; }
    // Context switches are revision transactions, not presentation-only tabs.
    // Generate before switching views so result.profile and physical graph agree.
    generateNow();
    if (previousNetwork === 'custom') switchTab('bom');
    return true;
  }

  function applyCustomScopeToggle() {
    // BOM 范围开关在自定义模式下作用于拓扑图纸，而不是 RD 规模推导。
    const ptState = window.PhysicalTopology ? window.PhysicalTopology._state : null;
    const designer = window.TopologyDesigner;
    if (!ptState || !designer || !designer.isCustom(ptState.graph)) return false;
    const graph = ptState.graph;
    graph.sourceInput = Object.assign({}, graph.sourceInput || {}, {
      includeOptics: $('includeOptics').checked,
      includeCabling: $('includeCabling').checked
    });
    if (ptState.dirty || !graph.nodes.length || !graph.links.length) {
      // 草稿阶段：范围随下一次画布保存一起生效，不在此提交 BOM。
      return true;
    }
    designer.save();
    return true;
  }

  function setRadio(name, value) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((r) => {
      r.checked = r.value === value;
    });
  }
  function getRadio(name) {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : '';
  }
  function updateRangeFill() {
    const range = $('racksRange');
    const max = Number(range.max) || 1792;
    const min = Number(range.min) || 1;
    const val = Math.max(min, Math.min(max, Number(range.value) || min));
    range.style.setProperty('--fill', Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) + '%');
  }
  function readRackInput() {
    // racks is the legacy DOM id only. B300 reads this value as HGX compute
    // nodes, never as a fixed number of integrated NVL72 cabinets.
    const profile = currentProfile();
    return Math.max(1, Math.round(Number($('racks').value) || profile.defaultScale));
  }
  function updateScaleEcho() {
    const profile = currentProfile();
    const raw = readRackInput();
    const plane = getSegmented('planeMode');
    $('rackCountEcho').textContent = raw.toLocaleString('en-US');
    $('scaleLabel').textContent = profile.scaleKind === 'servers' ? 'HGX B300 节点数量（8 GPU/节点）' : 'GB300 NVL72 机柜数量';
    $('scaleUnit').textContent = profile.unit;
    $('racks').setAttribute('aria-label', profile.scaleKind === 'servers' ? 'HGX B300 计算节点数量' : 'GB300 NVL72 机柜数量');
    $('racksRange').setAttribute('aria-label', profile.scaleKind === 'servers' ? 'HGX B300 计算节点数量滑块' : 'GB300 NVL72 机柜数量滑块');
    $('scaleHint').textContent = `${raw.toLocaleString('en-US')} ${profile.unit} · ${(raw * profile.gpusPerUnit).toLocaleString('en-US')} GPU`;
    const help = $('scaleHelp');
    if (help) {
      help.textContent = profile.scaleKind === 'servers'
        ? (currentNetworkType() === 'ib'
          ? '按 72 节点 / SU 取整；GPU 数 = 节点数 × 8。公开设计支持 Two/Three-Tier，超出公开范围会标为需复核。'
          : `${plane === 'dual' ? '双平面按 32' : '四平面按 64'} 节点 / SU 取整；每节点 8 GPU。参考液冷布置不锁定真实机柜数量。`)
        : '按 7 柜 / SU 取整；GPU 数 = 柜数 × 72。三层设计点会自动取整到 896 或 1,792 柜。';
    }
    $('racksRange').value = Math.max(Number($('racksRange').min) || 1, Math.min(Number($('racksRange').max) || raw, raw));
    updateRangeFill();
    document.querySelectorAll('#presetRow button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.racks) === raw);
    });
  }
  function applyPlaneUI() {
    const plane = getSegmented('planeMode');
    const dual = plane === 'dual';
    document.querySelector('.sidebar').classList.toggle('is-dual', dual);
    const threeBtn = document.querySelector('#tierMode button[data-value="three"]');
    if (threeBtn) {
      threeBtn.disabled = dual;
      threeBtn.title = dual ? (isB300() ? 'B300 Dual-Plane RD 只提供 Two-Tier' : 'Dual-Plane 在 v3 中不提供三层组件表') : '';
    }
    if (dual && getSegmented('tierMode') === 'three') setSegmented('tierMode', 'two');
    document.querySelectorAll('#shuffleMode input').forEach((input) => { input.disabled = dual; });
    $('shuffleHelp').textContent = dual
      ? '双平面无需 Shuffle，已自动禁用该选项。'
      : '四平面必须使用 Shuffle；不同方案影响配线架、跳线与机柜布置。';
  }
  function portSpec(form) { return E.PORT_FORMS[form] || E.PORT_FORMS['200Gx2']; }
  function hpsPortSpec(form) {
    return {
      '400Gx2': { label: '2×400G', leafPorts: 2, breakout: 0 },
      '400Gx4': { label: '4×400G', leafPorts: 4, breakout: 0 },
      '200Gx4': { label: '4×200G', leafPorts: 2, breakout: 2 }
    }[form] || { label: '2×400G', leafPorts: 2, breakout: 0 };
  }
  function applyHpsUI() {
    const spec = hpsPortSpec($('hpsPortForm').value);
    $('hpsPortBadge').textContent = spec.label;
    $('hpsServerHint').textContent = spec.breakout
      ? `每台 ${spec.label}；HPS Leaf 侧 ${spec.leafPorts} 个 400G 端口 + ${spec.breakout} 个 1:2 分支。`
      : `每台 ${spec.label}；直连 HPS Leaf，占用 ${spec.leafPorts} 个 400G 端口。`;
  }

  function groupCalc(group) {
    const spec = portSpec(group.form);
    const ports = Math.max(0, Number(group.qty) || 0) * spec.ports;
    const leaf400 = Math.ceil(ports / (spec.speed === 100 ? 4 : 2));
    return { spec, ports, leaf400, breakouts: leaf400 };
  }

  function collectAppGroups() {
    const rows = [...document.querySelectorAll('#appGroupList .app-group')];
    if (!rows.length) return [{ form: '200Gx2', qty: 0 }];
    return rows.map((row) => ({
      form: row.querySelector('.app-form').value,
      qty: Math.max(0, Math.min(20000, Math.round(Number(row.querySelector('.app-qty').value) || 0)))
    }));
  }

  function appGroupRowHtml(group, index, total) {
    const { spec, leaf400 } = groupCalc(group);
    const options = Object.values(E.PORT_FORMS).map((p) =>
      `<option value="${p.id}" ${p.id === group.form ? 'selected' : ''}>${p.label}</option>`
    ).join('');
    return `<div class="app-group" data-index="${index}">
      <div class="app-group-main">
        <select class="app-form" aria-label="第 ${index + 1} 组服务器端口形态">${options}</select>
        <div class="input-with-suffix">
          <input class="app-qty" type="number" min="0" max="20000" step="1" value="${Math.max(0, Number(group.qty) || 0)}" aria-label="第 ${index + 1} 组服务器数量" />
          <span class="suffix">台</span>
        </div>
        <button class="app-remove" type="button" title="删除该类型" ${total <= 1 ? 'disabled' : ''}>×</button>
      </div>
      <div class="app-group-meta">
        <span>400G Leaf 端口 <b class="ag-leaf">${leaf400}</b></span>
        <span>${spec.breakout} 分支 <b class="ag-branch">${leaf400}</b> 套</span>
      </div>
    </div>`;
  }

  function renderAppGroups() {
    if (!state.appGroups.length) state.appGroups = [{ form: '200Gx2', qty: 0 }];
    $('appGroupList').innerHTML = state.appGroups
      .map((g, i) => appGroupRowHtml(g, i, state.appGroups.length)).join('');
    $('appGroupCount').textContent = `${state.appGroups.length} 类`;
  }

  function updateAppGroupRow(row) {
    const group = { form: row.querySelector('.app-form').value, qty: Number(row.querySelector('.app-qty').value) || 0 };
    const { leaf400, breakouts, spec } = groupCalc(group);
    row.querySelector('.ag-leaf').textContent = leaf400;
    row.querySelector('.ag-branch').textContent = breakouts;
    row.querySelector('.app-group-meta span:last-child').firstChild.textContent = `${spec.breakout} 分支 `;
  }

  function setFormFromDefaults() {
    setSegmented('platform', 'gb300');
    $('coolingMode').value = 'liquid';
    $('railGrouping').value = 'grouped';
    state.scaleMemory = {};
    $('projectName').value = D.projectName;
    $('racks').value = D.racks;
    $('racksRange').value = D.racks;
    setSegmented('networkType', 'roce');
    $('hpsServers').value = D.hpsServers;
    $('hpsPortForm').value = D.hpsPortForm;
    state.appGroups = (D.appServerGroups || [{ form: '200Gx2', qty: 64 }]).map((g) => ({ form: g.form, qty: g.qty }));
    renderAppGroups();
    setSegmented('planeMode', D.planeMode);
    setSegmented('tierMode', D.tierMode);
    setSegmented('convergedTierMode', D.convergedTierMode || 'auto');
    setSegmented('switchModel', D.switchModel);
    setRadio('shuffle', D.shuffleMode);
    $('includeOptics').checked = D.includeOptics !== false;
    $('includeCabling').checked = D.includeCabling !== false;
    $('includeSoftware').checked = D.includeSoftware === true;
    updateScaleEcho();
    applyPlaneUI();
    applyHpsUI();
    applyNetworkUI();
  }

  function readForm(commit) {
    const scaleValue = readRackInput();
    const b300 = isB300();
    const form = {
      projectName: $('projectName').value.trim() || currentProfile().networkDefaults.projectName,
      platform: currentPlatform(),
      networkType: currentNetworkType(),
      racks: b300 ? null : scaleValue,
      ...(b300 ? { servers: scaleValue, coolingMode: $('coolingMode').value, railGrouping: $('railGrouping').value } : {}),
      hpsServers: Math.max(0, Math.min(20000, Math.round(Number($('hpsServers').value) || 0))),
      hpsPortForm: $('hpsPortForm').value,
      appServerGroups: collectAppGroups(),
      planeMode: getSegmented('planeMode') || 'auto',
      tierMode: getSegmented('tierMode') || 'auto',
      convergedTierMode: getSegmented('convergedTierMode') || 'auto',
      switchModel: getSegmented('switchModel') || 'SN5610',
      shuffleMode: getRadio('shuffle') || 'box',
      includeOptics: $('includeOptics').checked,
      includeCabling: $('includeCabling').checked,
      includeSoftware: $('includeSoftware').checked
    };
    if (commit) {
      $('racks').value = scaleValue;
      if (b300) form.scaleValue = scaleValue;
      $('hpsServers').value = form.hpsServers;
      document.querySelectorAll('#appGroupList .app-group').forEach((row, i) => { if (form.appServerGroups[i]) row.querySelector('.app-qty').value = form.appServerGroups[i].qty; });
      updateScaleEcho();
    }
    return form;
  }

  // --------------------------------------------------------------------------
  // Generate
  // --------------------------------------------------------------------------
  function scheduleGenerate(delay) {
    clearTimeout(state.timer);
    state.timer = setTimeout(generateNow, delay === undefined ? 180 : delay);
  }
  function generateNow() {
    clearTimeout(state.timer);
    if (isCustomMode()) {
      // 自定义 BOM 只由拓扑会话提交（applyTopologyResult）。RD 表单输入或手动
      // 刷新不得触发 RoCE/IB 引擎，否则会以 RD 结果冒充“自定义设计”口径。
      return state.result;
    }
    state.form = readForm(true);
    const overrideContext = `${state.form.platform}:${state.form.networkType}`;
    if (state.bomOverrides && state.bomOverrideContext !== overrideContext) {
      state.bomOverrides = null;
      state.bomOverrideContext = null;
    }
    if (window.BOMArchitectureEditor && !isB300()) state.form = window.BOMArchitectureEditor.prepareInput(state.form);
    let result = currentEngine().calculate(state.form);
    result.networkType = state.form.networkType;
    if (state.bomOverrides && state.bomOverrideContext === overrideContext && result.valid && window.BOMListFormat?.applyOverrides) {
      result = window.BOMListFormat.applyOverrides(result, state.bomOverrides);
      result.networkType = result.networkType || state.form.networkType;
    }
    result.revision = ++state.revision;
    state.result = result;
    // Publish the computed artifact before any presentation coupling. No renderer
    // can change this packet or prevent downstream BOM and handoff generation.
    state.architectureHandoff = window.ArchitectureSync
      ? window.ArchitectureSync.build(result, viewGroups(result), bomViewLabel())
      : null;
    renderAll();
    return result;
  }

  function renderAll() {
    const r = state.result;
    renderNotices(r);
    renderHero(r);
    renderKpis(r);
    renderServerSummary(r);
    renderBomMeta(r);
    renderBomTable(r);
    renderCalc(r);
    renderAssumptions(r);
    updateTabCounts(r);
    state.presentationWarnings = [];
    for (const [name, callback] of [
      ['architecture-editor', () => window.BOMArchitectureEditor.refresh(r)],
      ['physical-topology', () => window.PhysicalTopology.refresh(r)]
    ]) {
      try {
        if (name === 'architecture-editor' && !window.BOMArchitectureEditor) continue;
        if (name === 'physical-topology' && !window.PhysicalTopology) continue;
        callback();
      } catch (error) {
        // The architecture session owns these renders. Keep its error explicit
        // while still allowing the single-source result and downloads to finish.
        console.warn(`Presentation refresh (${name}):`, error);
        state.presentationWarnings.push(`呈现会话 ${name} 刷新失败：${error.message}；计算结果与 BOM 未改变。`);
      }
    }
    if (window.RackLayoutStudio) window.RackLayoutStudio.sync(r);
  }
  // --------------------------------------------------------------------------
  function renderNotices(r) {
    const wrap = $('noticeWrap');
    if (!r) { wrap.hidden = true; return; }
    const items = [];
    if (!r.valid) {
      r.errors.forEach((msg) => items.push(`<div class="notice error"><span class="n-ico">!</span><div><strong>无法生成：</strong>${esc(msg)}</div></div>`));
    }
    (r.warnings || []).forEach((msg) => items.push(`<div class="notice warn"><span class="n-ico">i</span><div>${esc(msg)}</div></div>`));
    (state.presentationWarnings || []).forEach((msg) => items.push(`<div class="notice warn"><span class="n-ico">!</span><div>${esc(msg)}</div></div>`));
    if (r && r.bomOverrides) {
      items.push(`<div class="notice warn"><span class="n-ico">i</span><div><strong>已使用上传 BOMList 的实际设备数量：</strong>计算 / 汇聚 / OOB 交换机数量来自上传 BOMList（如 TAN Leaf ${Number(r.bomOverrides.converged?.ciLeaf ?? '—')} 台、HPS Leaf ${Number(r.bomOverrides.converged?.hpsLeaf ?? '—')} 台），BOM 清单、光学/线缆联动数量与 Rack 布局均按该数量重算，不套用引擎默认估算。</div></div>`);
    }
    if (!items.length) { wrap.hidden = true; wrap.innerHTML = ''; return; }
    wrap.hidden = false;
    wrap.innerHTML = items.join('');
  }

  function renderCustomAssumptions(r) {
    const links = r.topology?.validation?.links || [];
    $('assumptionsContent').innerHTML = `<div class="card panel-card"><div class="panel-title"><div class="eyebrow">USER-DEFINED</div><h3>用户自定义拓扑</h3><p>设备与介质由用户输入，不按 NV RA 自动套用默认配置。</p></div></div><div class="formula-list">${links.map((edge) => `<div class="formula"><code>${esc(edge.source.model)} → ${esc(edge.target.model)} · ${edge.linkTotal} links</code><p>源模块 ${edge.source.modules} · 目标模块 ${edge.target.modules} · ${esc(edge.cable || '线缆按项目确认')}。端口数逐台向上取整，不合并不同设备规格。</p></div>`).join('') || '<p class="pt-help">设备、端口和介质信息由您的项目输入。请以真实供应商规格校验并复核。</p>'}</div><div class="disclaimer">自定义设计不是 NVIDIA 认证配置。实际型号、端口兼容性、模块、线缆、长度和项目物料需由网络工程师和 AVL 复核。</div>`;
  }

  function renderHero(r) {
    if (!r) return;
    const a = r.arch;
    if (!r.valid) {
      $('heroTitle').innerHTML = '无法生成 BOM';
      $('heroSubtitle').textContent = r.errors[0] || '请检查输入规模与架构组合。';
      $('heroBadges').innerHTML = '';
      ['heroComputeTier', 'heroComputeDetail', 'heroConvergedTier', 'heroConvergedDetail', 'heroUtil', 'heroUtilDetail'].forEach((id) => { $(id).textContent = '—'; });
      $('scaleHint').textContent = '请输入有效规模';
      return;
    }
    if (r.networkType === 'custom') {
      const switches = r.stats.totalSwitchCount || 0;
      const endpoints = r.stats.serverCount || 0;
      const links = r.compute.totalLinks || 0;
      $('heroTitle').textContent = '用户自定义物理拓扑';
      $('heroSubtitle').textContent = `${fmt(switches)} 台网络设备 · ${fmt(endpoints)} 台端点 · ${fmt(links)} 条逻辑链路`;
      $('heroBadges').innerHTML = [
        '<span class="badge green">用户输入设备 / 端口 / 介质</span>',
        '<span class="badge blue">本地结构与容量校验</span>',
        '<span class="badge purple">非 NV RA 推导</span>'
      ].join('');
      $('heroComputeTier').textContent = 'USER-DEFINED';
      $('heroComputeDetail').textContent = '按实际设备与连接生成';
      $('heroConvergedTier').textContent = 'CUSTOM PROFILE';
      $('heroConvergedDetail').textContent = '不套用 Spectrum-X / IB 平面或层级';
      $('heroUtil').textContent = '已校验';
      $('heroUtilDetail').textContent = '设备、链路和接口按输入核验';
      $('scaleHint').textContent = '用户自定义设计 · 非 NVIDIA 参考架构';
      return;
    }
    const ib = r.networkType === 'ib';
    const b300 = isB300Result(r);
    const planeName = ib ? 'Quantum-3 InfiniBand' : a.plane === 'quad' ? 'Quad-Plane' : 'Dual-Plane';
    const tierName = a.computeTier === 'two' ? 'Two-Tier' : 'Three-Tier';
    $('heroTitle').innerHTML = `${planeName} <span>×</span> ${tierName}`;
    $('heroSubtitle').textContent = `${scaleText(r)} · ${fmt(a.su)} ${ib ? 'SU Group' : 'SU'} · HPS ${fmt(r.converged.hpsQty)} 台 · 普通服务器 ${fmt(r.converged.appQty)} 台`;

    const badges = [
      ...(b300 ? [`<span class="badge cyan">${ib ? 'HGX B300 · IB RD v4.1' : 'HGX B300 · Spectrum-X v2（文件名版本）'}</span>`] : []),
      `<span class="badge green">${a.planeLabel}${ib ? ' · 800G XDR' : ` · ${fmt(a.su)} SU`}</span>`,
      `<span class="badge blue">融合网 ${a.convergedTierLabel}</span>`,
      `<span class="badge purple">HPS ${fmt(r.converged.hpsQty)} 台 · ${r.converged.hpsSpec.label}</span>`,
      `<span class="badge amber">普通 ${fmt(r.converged.appQty)} 台 · ${fmt(r.converged.appGroups.length)} 类</span>`
    ];
    if (ib) badges.push(`<span class="badge">SU Group <b>${fmt(a.su)}</b></span>`);
    if (!ib && a.plane === 'quad') badges.push(`<span class="badge">Shuffle ${esc(E.helpers.shuffleLabel(r.input.shuffleMode))}</span>`);
    $('heroBadges').innerHTML = badges.join('');

    $('heroComputeTier').textContent = a.computeTierLabel;
    $('heroComputeDetail').textContent = ib
      ? `Q3400 ${fmt(r.compute.leaves)} Leaf / ${fmt(r.compute.spines)} Spine${r.compute.cores ? ` / ${fmt(r.compute.cores)} Core` : ''}`
      : `${fmt(r.compute.leaves)} Leaf / ${fmt(r.compute.spines)} Spine${r.compute.superspines ? ` / ${fmt(r.compute.superspines)} SuperSpine` : ''}`;
    $('heroConvergedTier').textContent = a.convergedTierLabel;
    $('heroConvergedDetail').textContent = `${fmt(r.converged.ciLeaf)} CI Leaf / ${fmt(r.converged.hpsLeaf)} HPS / ${fmt(r.converged.cpLeaf)} Control`;
    $('heroUtil').textContent = `${(r.converged.cpUtilization * 100).toFixed(1)}%`;
    $('heroUtilDetail').textContent = `Control ${fmt(r.converged.requiredCpPorts)} / ${fmt(r.converged.cpCapacity)} ports`;

    $('scaleHint').textContent = scaleText(r);
  }

  function renderKpis(r) {
    const grid = $('kpiGrid');
    if (!r || !r.valid) { grid.innerHTML = ''; return; }
    if (r.networkType === 'custom') {
      const cables = r.bom.items.filter((item) => item.typeKey === 'cable').reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
      const cards = [
        { label: '网络设备', value: fmt(r.stats.totalSwitchCount), suffix: '台', sub: '保留用户声明的型号与数量', accent: 'var(--mint)' },
        { label: '服务器 / 端点', value: fmt(r.stats.serverCount), suffix: '台', sub: '按用户自定义角色分类', accent: 'var(--purple)' },
        { label: '逻辑链路', value: fmt(r.compute.totalLinks), suffix: '条', sub: `${fmt(r.topology?.validation?.links?.length || 0)} 组连接 · 不擅自映射 NV RA`, accent: 'var(--cyan)' },
        { label: '光模块', value: fmt(r.stats.totalOptics), suffix: '个', sub: '源/目的端逐台向上取整', accent: 'var(--mint)' },
        { label: '已声明线缆', value: fmt(cables), suffix: '条', sub: '仅计用户明确声明的介质与线缆', accent: 'var(--amber)' },
        { label: '自定义 BOM', value: fmt(r.stats.lines), suffix: '行', sub: '用户自定义 · 非 NV RA', accent: 'var(--purple)' }
      ];
      grid.innerHTML = cards.map((c) => `
        <div class="kpi" style="--accent:${c.accent}"><div class="kpi-label">${esc(c.label)}</div><div class="kpi-value">${esc(c.value)}<small>${esc(c.suffix)}</small></div><div class="kpi-sub">${esc(c.sub)}</div></div>
      `).join('');
      return;
    }
    const a = r.arch;
    const cards = [
      { label: 'GPU 规模', value: fmt(a.gpus), suffix: 'GPU', sub: scaleText(r, false) + ` × ${profileForResult(r).gpusPerUnit}`, accent: 'var(--mint)' },
      { label: 'HPS / 普通服务器', value: `${fmt(r.converged.hpsQty)} / ${fmt(r.converged.appQty)}`, suffix: '台', sub: `HPS ${r.converged.hpsSpec.label} · 普通多类型`, accent: 'var(--purple)' },
      { label: '网络交换机', value: fmt(r.stats.totalSwitchCount), suffix: '台', sub: `计算${fmt(r.compute.switchCount)}/融合${fmt(r.converged.switchCount)}/OOB${fmt(r.oob.switchCount)}`, accent: 'var(--mint)' },
      { label: '光模块总量', value: fmt(r.stats.totalOptics), suffix: '个', sub: !r.input.includeOptics ? '未纳入本次 BOM' : isB300Result(r) && r.networkType === 'ib' ? '1.6T 双端口 OSFP · 节点 / 交换端分列' : isB300Result(r) ? `${r.compute.plane === 'dual' ? '400G' : '200G'} 逻辑端口 · 实际 AVL 复核` : '800G / 400G / 200G / 100G', accent: 'var(--cyan)' },
      { label: '分支模块/线缆', value: fmt(r.stats.totalBreakouts), suffix: '套', sub: `Control Leaf 侧 1:4 / 1:2 分支`, accent: 'var(--purple)' },
      { label: 'Control Leaf 端口', value: `${(r.converged.cpUtilization * 100).toFixed(1)}`, suffix: '%', sub: `${fmt(r.converged.requiredCpPorts)} / ${fmt(r.converged.cpCapacity)} ports`, accent: 'var(--amber)' }
    ];
    grid.innerHTML = cards.map((c) => `
      <div class="kpi" style="--kpi-accent:${c.accent}">
        <div class="kpi-label">${esc(c.label)}</div>
        <div class="kpi-value">${esc(c.value)}<small>${esc(c.suffix)}</small></div>
        <div class="kpi-sub" title="${esc(c.sub)}">${esc(c.sub)}</div>
      </div>`).join('');
  }

  function renderServerSummary(r) {
    const box = $('serverAccessSummary');
    if (!r || !r.valid) { box.innerHTML = ''; return; }
    const c = r.converged;
    box.innerHTML = `
      <div class="sas-item"><span>Control Leaf 下行</span><b>${fmt(c.requiredCpPorts)} / ${fmt(c.cpCapacity)}</b></div>
      <div class="sas-item purple"><span>分支模块/线缆</span><b>${fmt(c.cpBreakouts)} 套</b></div>
      <div class="sas-item cyan"><span>HPS Leaf 下行</span><b>${fmt(c.hpsLeafPorts)} / ${fmt(c.hpsCapacity)}</b></div>
      <div class="sas-item"><span>Control Leaf 数量</span><b>${fmt(c.cpLeaf)} 台</b></div>`;
  }

  // --------------------------------------------------------------------------
  // Topology SVG
  // --------------------------------------------------------------------------
  function topoNode(opts) {
    const { x, y, w, h, title, count, unit, sub, accent, compact, key, editable } = opts;
    const countY = compact ? 35 : h >= 70 ? 47 : h >= 60 ? 45 : h >= 52 ? 38 : 33;
    const hasSub = sub && h >= 52;
    const manual = key && state.result && state.result.architectureOverrides && state.result.architectureOverrides[key] !== undefined;
    const interaction = key && editable
      ? `data-node-key="${esc(key)}" tabindex="0" role="button" aria-label="编辑 ${esc(title)}，当前 ${esc(count)} ${esc(unit || '')}"`
      : 'role="group"';
    return `<g class="topo-node ${compact ? 'compact' : ''} ${accent || ''} ${editable ? 'editable' : ''} ${manual ? 'manual' : ''}" transform="translate(${x} ${y})" ${interaction}>
      <rect class="topo-node-box" width="${w}" height="${h}" rx="10"/>
      <text class="topo-node-title" x="12" y="${compact ? 15 : 18}">${esc(title)}</text>
      ${editable ? `<text class="topo-node-edit" x="${w - 12}" y="18" text-anchor="end">${manual ? '●' : '✎'}</text>` : ''}
      <text class="topo-node-count" x="12" y="${countY}">${esc(count)}<tspan class="topo-node-unit" dx="3">${esc(unit || '')}</tspan></text>
      ${hasSub ? `<text class="topo-node-sub" x="12" y="${h - 8}">${esc(sub)}</text>` : ''}
      ${manual ? `<text class="topo-manual-label" x="${w - 12}" y="${h - 8}" text-anchor="end">MANUAL</text>` : ''}
    </g>`;
  }

  function topoEdge(x1, y1, x2, y2, label, accent) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const color = accent || 'base';
    return `<path class="topo-link ${accent || ''}" d="M ${x1} ${y1} L ${x2} ${y2}" marker-end="url(#${topoMarkerPrefix}arrow-${color})"/>
      ${label ? `<text class="topo-link-label ${accent || ''}" x="${mx}" y="${my - 6}" text-anchor="middle">${esc(label)}</text>` : ''}`;
  }

  function topoBand(x, y, w, h, accent) {
    return `<rect class="topo-band ${accent || ''}" x="${x}" y="${y}" width="${w}" height="${h}" rx="12"/>`;
  }
  function topoTierLabel(x, y, text) {
    return `<text class="topo-tier-label" x="${x}" y="${y}">${esc(text)}</text>`;
  }



  // --------------------------------------------------------------------------
  // BOM meta / table
  // --------------------------------------------------------------------------
  function bomViewLabel(view) {
    return { network: '网络 BOM', server: '服务器 BOM', all: '全部 BOM' }[view || state.bomView] || '网络 BOM';
  }
  function bomViewLabelEn(view) {
    return VIEW_EN[view || state.bomView] || 'Network BOM';
  }
  function viewGroups(r) {
    if (!r || !r.valid) return [];
    const scoped = (state.bomView === 'all' ? r.bom.groups : r.bom.groups.filter((g) => g.domain === state.bomView))
      .filter(group => !/^N8(?:$|[-\s·])/.test(String(group.id)));
    const sparePlan = window.BOMSpares ? window.BOMSpares.makeGroup(r, scoped) : null;
    const groups = window.Materials.organizeLinkRows(sparePlan ? scoped.concat([sparePlan]) : scoped);
    const grouped = state.groupBy === 'type' ? window.Materials.groupByMaterial(groups) : groups;
    const ordinary = grouped.filter(group => !group.isSpareGroup);
    const spares = grouped.filter(group => group.isSpareGroup);
    return spares.length ? ordinary.concat(window.BOMSpares.groupSections(spares)) : ordinary;
  }
  function viewLineCount(r) {
    return viewGroups(r).reduce((n, g) => n + g.items.length, 0);
  }

  function renderBomMeta(r) {
    const meta = $('bomMeta');
    if (!r || !r.valid) { meta.innerHTML = ''; return; }
    const groups = viewGroups(r);
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    const chips = [
      `<button type="button" class="filter-chip ${state.category === 'all' ? 'active' : ''}" data-cat="all">全部 ${total}</button>`
    ].concat(groups.map((g) =>
      `<button type="button" class="filter-chip ${state.category === g.id ? 'active' : ''}" data-cat="${esc(g.id)}">${esc(g.id)} · ${esc(shortCat(g.name))} ${g.items.length}</button>`
    ));
    if (r.manualBomLines) chips.push(`<button type="button" class="filter-chip manual-filter ${state.category === 'manual' ? 'active' : ''}" data-cat="manual">✎ 人工覆盖 ${r.manualBomLines}</button>`);
    meta.innerHTML = chips.join('') +
      `<span class="meta-sep"></span><span class="meta-text">${bomViewLabel()} · ${fmt(total)} 行 · rev.${r.revision || 0} · 同源</span>`;
  }
  function shortCat(name) { return name.replace(/^[A-Z0-9]+ · /, ''); }
  function matchItem(item, q) {
    if (!q) return true;
    const classification = window.Materials.classify(item);
    return `${item.model} ${item.description} ${item.basis} ${item.unit} ${classification.cn} ${classification.en}`.toLowerCase().includes(q);
  }

  function renderBomTable(r) {
    const body = $('bomBody');
    const table = $('bomTable');
    const empty = $('bomEmpty');
    const foot = $('tableFootLeft');
    if (!r || !r.valid) {
      body.innerHTML = '';
      table.style.display = 'none';
      empty.hidden = false;
      empty.querySelector('h4').textContent = '无法生成 BOM';
      empty.querySelector('p').textContent = r && r.errors[0] ? r.errors[0] : '请检查输入参数。';
      foot.textContent = '';
      return;
    }
    const q = state.search.trim().toLowerCase();
    const groups = viewGroups(r)
      .filter((g) => state.category === 'all' || state.category === g.id)
      .map((g) => Object.assign({}, g, { items: g.items.filter((it) => matchItem(it, q) && (state.category !== 'manual' || it.tag === 'manual')) }))
      .filter((g) => g.items.length > 0);

    const total = viewLineCount(r);
    const shown = groups.reduce((n, g) => n + g.items.length, 0);

    if (!shown) {
      body.innerHTML = '';
      table.style.display = 'none';
      empty.hidden = false;
      empty.querySelector('h4').textContent = '没有匹配的物料';
      empty.querySelector('p').textContent = '尝试更换关键词、切换 BOM 视图或清除分类筛选。';
      foot.textContent = `显示 0 / ${fmt(total)} 行`;
      return;
    }
    table.style.display = '';
    empty.hidden = true;
    let idx = 0;
    const rows = [];
    groups.forEach((g) => {
      const collapsed = !q && (state.collapsedAll || state.collapsed.has(g.id));
      rows.push(`<tr class="group-row" data-group="${esc(g.id)}" data-color="${esc(g.color)}" role="button" tabindex="0" aria-expanded="${!collapsed}" aria-label="${esc(g.name)}${collapsed ? '，已折叠，激活展开' : '，已展开，激活折叠'}">
        <td colspan="6"><div class="group-inner">
          <span class="group-toggle" aria-hidden="true">${collapsed ? '+' : '−'}</span>
          <span class="group-dot"></span>
          <span class="group-name">${esc(g.name)}</span>
          <span class="group-count">${g.items.length} 项</span>
        </div></td></tr>`);
      g.items.forEach((item) => {
        idx += 1;
        const classification = window.Materials.classify(item);
        const qty = item.qty === null || item.qty === undefined
          ? `<span style="color:var(--muted)">—</span>`
          : fmt(item.qty);
        rows.push(`<tr class="item-row" data-group="${esc(g.id)}" ${collapsed ? 'style="display:none"' : ''}>
          <td class="col-no">${idx.toString().padStart(2, '0')}</td>
          <td class="col-model"><span class="model-name">${esc(item.model)}<small><span class="material-type" data-material="${classification.id}">${esc(classification.cn)}</span> · ${esc(item.itemUid || `${g.id}-${String(idx).padStart(3, '0')}`)}</small></span></td>
          <td class="col-desc"><span class="desc">${esc(item.description)}</span></td>
          <td class="col-qty">${qty}</td>
          <td class="col-unit">${esc(item.unit)}</td>
          <td class="col-basis">${esc(item.basis)}<span class="tag ${esc(item.tag)}" data-label="${esc(TAG_LABEL[item.tag] || item.tag)}">${esc(TAG_LABEL[item.tag] || item.tag)}</span></td>
        </tr>`);
      });
    });
    body.innerHTML = rows.join('');
    foot.textContent = `显示 ${fmt(shown)} / ${fmt(total)} 行 · ${groups.length} 个分类 · ${state.bomView === 'all' ? '网络 + 服务器' : bomViewLabel()}`;

    const allCollapsed = groups.length > 0 && groups.every((g) => state.collapsedAll || state.collapsed.has(g.id));
    $('collapseBtn').textContent = allCollapsed ? '全部展开' : '全部折叠';
  }

  function updateTabCounts(r) {
    $('bomCount').textContent = r && r.valid ? fmt(viewLineCount(r)) : '0';
  }

  // --------------------------------------------------------------------------
  // Calc tab
  // --------------------------------------------------------------------------
  function calcRow(label, value, accent) {
    return `<div class="calc-row"><span>${esc(label)}</span><b>${accent ? `<em>${esc(value)}</em>` : esc(value)}</b></div>`;
  }

  function renderCalcIB(r) {
    const box = $('calcContent');
    if (!r || !r.valid) {
      box.innerHTML = `<div class="card panel-card"><div class="warn-list">${(r ? r.errors : ['无法计算']).map((e) => `<div class="warn-item error"><span class="wi">!</span><span>${esc(e)}</span></div>`).join('')}</div></div>`;
      return;
    }
    const a = r.arch, c = r.compute, cv = r.converged, o = r.oob;
    const decisions = [
      { label: '计算网络', value: 'Quantum-3 IB', cls: 'green', note: '800G XDR · Q3400 · 4-rail' },
      { label: '计算网层级', value: a.computeTierLabel.split(' ')[0], cls: 'green', note: `Q3400 ${fmt(c.leaves)} Leaf / ${fmt(c.spines)} Spine${c.cores ? ` / ${fmt(c.cores)} Core` : ''}` },
      { label: '融合网层级', value: a.convergedTierLabel.split(' ')[0], cls: 'blue', note: `${fmt(cv.ciLeaf)} CI Leaf / ${fmt(cv.ciSpine)} CI Spine` },
      { label: 'Control Leaf 利用率', value: `${(cv.cpUtilization * 100).toFixed(1)}%`, cls: 'amber', note: `${fmt(cv.requiredCpPorts)} / ${fmt(cv.cpCapacity)} ports` }
    ];
    const computeList = [
      calcRow('NVL72 机柜 / SU Group', `${fmt(a.racks)} 柜 / ${fmt(a.su)} SU`, true),
      calcRow('GPU / Compute Tray', `${fmt(a.gpus)} / ${fmt(a.racks * 18)}`),
      calcRow('Q3400 Leaf / Spine / Core', `${fmt(c.leaves)} / ${fmt(c.spines)} / ${fmt(c.cores)}`),
      calcRow('Node-Leaf 链路（800G）', fmt(c.trayLeafLinks)),
      calcRow('Leaf-Spine 链路（800G）', fmt(c.leafSpineLinks)),
      c.spineSuperLinks ? calcRow('Spine-Core 链路（800G）', fmt(c.spineSuperLinks)) : '',
      calcRow('1.6T 双端口模块（两端 / 每模块 2 链）', `${fmt(c.optics)} 个`, true),
      calcRow('UFM Appliance', '2 台')
    ].join('');
    const serverList = [
      calcRow('HPS 服务器', `${fmt(cv.hpsQty)} 台 · ${cv.hpsSpec.label}`, true),
      calcRow('HPS Leaf', `${fmt(cv.hpsLeaf)} 台 · ${fmt(cv.hpsLeafPorts)} / ${fmt(cv.hpsCapacity)} ports`),
      calcRow('其他服务器', `${fmt(cv.appQty)} 台 · ${fmt(cv.appGroups.length)} 类`, true),
      ...cv.appGroups.map((g) => calcRow(`· ${g.spec.label}`, `${fmt(g.qty)} 台 · ${fmt(g.leaf400)} 个 400G 端口`)),
      calcRow('Control Leaf', `${fmt(cv.cpLeaf)} 台 · ${fmt(cv.requiredCpPorts)} / ${fmt(cv.cpCapacity)} ports`),
      calcRow('分支模块/线缆', `${fmt(cv.cpBreakouts)} 套`, true)
    ].join('');
    const convList = [
      calcRow('CI Leaf / Spine / Core', `${fmt(cv.ciLeaf)} / ${fmt(cv.ciSpine)} / ${fmt(cv.ciCore)}`, true),
      calcRow('CI Node-Leaf / Leaf-Spine', `${fmt(cv.ciTrayLeaf)} / ${fmt(cv.ciLeafSpine)}`),
      calcRow('HPS Leaf / Spine / Core', `${fmt(cv.hpsLeaf)} / ${fmt(cv.hpsSpine)} / ${fmt(cv.hpsCore)}`),
      calcRow('融合网链路（400G）', fmt(cv.totalLinks)),
      calcRow('光模块', `${fmt(cv.ciOptics + cv.hpsOptics + cv.cpOptics)} 个`, true)
    ].join('');
    const oobList = [
      calcRow('OOB 行（16 柜/行）', `${fmt(o.oobSU)} 行`, true),
      calcRow('SN2201 机架 TOR / 行末', `${fmt(o.inRackTor)} / ${fmt(o.suMgmtLeaf)}`),
      calcRow('OOB Spine 每行 / Core Pod', `${fmt(o.perSuSpine)} / ${fmt(o.otherSpine)}`),
      calcRow('OOB Core / 共享Internet Border(已计入南北向) / For OOB', `${fmt(o.oobCore)} / ${fmt(o.oobBorderLeaf)} / ${fmt(o.oobForOob)}`),
      calcRow('OOB 交换机合计', `${fmt(o.switchCount)} 台`),
      calcRow('100G / 400G OOB 链路', `${fmt(o.links100)} / ${fmt(o.links400)}`)
    ].join('');
    const formulas = [
      { code: 'SU Group = CEILING(racks / 16)；racks = SU Group × 16', note: 'IB SU Group 固定 16 柜、288 个 compute tray、1,152 GPU。' },
      { code: 'Q3400 Leaf = 16 × SU Group；Node-Leaf = 1,152 × SU Group', note: '每个 SU Group 16 台 Leaf，4 rails，144×800G XDR 端口。' },
      { code: 'Q3400 Spine = 8/18/36/72（2-Tier）或 288/576（3-Tier）', note: '按 Table 3 的 SU Group 分档；三层 Core = 144/288。' },
      { code: '1.6T 双端口模块 = 800G 总链路数 × 2 ends ÷ 2 ports/module = 总链路数', note: 'RA Table 11：ConnectX-8 / RHS 与 Q3400 / IHS 分别折算；不能用单端 800G 模块口径。' },
      { code: 'OOB：每 16 柜行 2×SN4700 Spine + 7×SN2201 行末；每柜 2×SN2201', note: 'OOB for OOB SN4700 直连 Firewall。' },
      { code: 'Border Leaf：每组 16×400G = 6.4T', note: '专线组 + 互联网组；Firewall 旁挂互联网组。' }
    ];
    box.innerHTML = `
      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">DECISION TRACE</div><h3>IB 架构判定</h3><p>SU Group → 2/3-Tier → Q3400 / UFM</p></div></div>
        <div class="decision-grid">${decisions.map((d) => `<div class="decision"><div class="d-label">${esc(d.label)}<span>✓</span></div><div class="d-value ${d.cls}">${esc(d.value)}</div><div class="d-note">${esc(d.note)}</div></div>`).join('')}</div>
      </div>
      <div class="calc-grid">
        <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">QUANTUM-3</div><h3>IB 计算网络</h3></div><span class="badge green">800G XDR</span></div><div class="calc-list">${computeList}</div></div>
        <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">SERVER ACCESS</div><h3>服务器接入</h3></div><span class="badge purple">HPS + Control</span></div><div class="calc-list">${serverList}</div></div>
      </div>
      <div class="calc-grid">
        <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">CONVERGED</div><h3>融合网络</h3></div><span class="badge blue">${esc(a.convergedTierLabel)}</span></div><div class="calc-list">${convList}</div></div>
        <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">OOB</div><h3>OOB 管理网络</h3></div><span class="badge amber">SN2201 / SN4700</span></div><div class="calc-list">${oobList}</div></div>
      </div>
      <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">FORMULAS</div><h3>计算规则</h3><p>IB 东西向与融合网、OOB 的规模推导</p></div></div><div class="formula-list">${formulas.map((f) => `<div class="formula"><code>${esc(f.code)}</code><p>${esc(f.note)}</p></div>`).join('')}</div></div>
      <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">NOTES</div><h3>生成说明</h3></div></div><div class="note-list">${(r.notes || []).map((n) => `<div class="note"><b>${esc(n.title)}</b><span>${esc(n.body)}</span></div>`).join('')}</div></div>`;
  }

  function renderB300Assumptions(r) {
    const ib = r.networkType === 'ib';
    const source = window.ReferenceProfiles.get('b300', r.networkType).source;
    const rows = [
      ['HGX 节点', `${fmt(r.arch.servers)} 节点 × 8 GPU，不能套用 GB300 NVL72 的机柜 / Tray 常量。`],
      ['SU / 拓扑', `${fmt(r.arch.su)} SU；${ib ? '72 节点/SU' : `${r.arch.nodesPerSU || (r.arch.plane === 'dual' ? 32 : 64)} 节点/SU`}；${r.compute.nativeLinkRateGbps || (ib ? 800 : r.arch.plane === 'dual' ? 400 : 200)}G 原生端口以 B300 profile 为准。`],
      ['光模块', ib ? 'CX-8 节点侧与 Q3400 交换侧分别计数；1.6T 双端口 OSFP 不改变 CX-8 的单端口 HCA 属性。参考 OPN 见 RD Table 10。' : 'RD 只给 DR4 光学类型、≤500m、OSFP / MPO / lane 规则，无确定物料 OPN；端点映射是条件式模块估算，需按项目 AVL 确认。'],
      ['Converged', `每节点 1×BF3240、2×400G；${fmt(r.converged.ciTrayLeaf)} 条节点–CI Leaf 链路。共享 Spine/Core 只计一次。`],
      ['Control 假设', `${ib ? '按每 32 节点一个租户' : '按每 64 节点一个租户'}；${fmt(r.converged.controlNodes)} 个样例管理节点（含 K8s 规划假设），不同于 Appendix E 的最小控制面策略。`],
      ['Rack 布局', 'B300 BOM 不将节点数换算成固定 NVIDIA 机柜数。RoCE 的液冷 8 / 风冷 4 节点/柜仅为密度参考；IB 由 OEM / 机房条件确定；当前 Rack 布局工作区仅支持 GB300。']
    ];
    return `<div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">HGX B300 · SOURCE</div><h3>${esc(source.short)}</h3><p>${esc(source.id)} · <a href="${esc(source.file)}" target="_blank" rel="noopener">${esc(source.file)}</a></p></div></div><div class="calc-list">${rows.map(([label, value]) => calcRow(label, value)).join('')}</div></div>`;
  }

  function renderB300Calc(r) {
    const a = r.arch, c = r.compute, cv = r.converged, source = window.ReferenceProfiles.get('b300', r.networkType).source;
    const rows = [
      ['平台 / 输入', `${fmt(a.servers)} HGX 节点 × 8 = ${fmt(a.gpus)} GPU`],
      ['SU', `${fmt(a.su)} × ${fmt(a.nodesPerSU || (r.networkType === 'ib' ? 72 : a.plane === 'dual' ? 32 : 64))} 节点`],
      ['Compute', `${fmt(c.leaves)} Leaf / ${fmt(c.spines)} Spine / ${fmt(c.superspines || 0)} Core`],
      ['Node–Leaf', `${fmt(c.trayLeafLinks)} ${r.networkType === 'ib' ? '×800G' : '×400G 等效'}`],
      ['Leaf–Spine', `${fmt(c.leafSpineLinks)} ${r.networkType === 'ib' ? '×800G' : '×400G 等效'}`],
      ['物理端口映射', r.networkType === 'ib' ? `${fmt(c.hostOptics)} 个 CX-8 侧 1.6T 双端口 OSFP；交换侧按设备 ceil(links / devices / 2)` : `${fmt(c.hostOptics)} 个 CX-8 OSFP；交换侧按 ${a.plane === 'dual' ? '2×400G' : '4×200G'} / OSFP 逐台取整`],
      ['CI 融合网', `${fmt(cv.ciLeaf)} Leaf / ${fmt(cv.ciSpine)} Spine / ${fmt(cv.ciCore || 0)} Core；${fmt(cv.ciTrayLeaf)} 节点链路`],
      ['HPS / Control', `${fmt(cv.hpsLeaf)} HPS Leaf；${fmt(cv.cpLeaf)} Control Leaf；${fmt(cv.controlNodes || 0)} 个样例管理节点`],
      ['来源', `${source.id} · ${source.file}`]
    ];
    return renderB300Assumptions(r) + `<div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">B300 CALCULATION</div><h3>平台专属计算</h3></div></div><div class="calc-list">${rows.map(([label, value]) => calcRow(label, value)).join('')}</div></div>`;
  }

  function renderCalc(r) {
    if (r && r.valid && r.networkType === 'custom') return renderCustomAssumptions(r);
    if (r && r.valid && isB300Result(r)) return ($('calcContent').innerHTML = renderB300Calc(r));
    if (r && r.valid && r.networkType === 'ib') return renderCalcIB(r);
    const box = $('calcContent');
    if (!r || !r.valid) {
      box.innerHTML = `<div class="card panel-card"><div class="warn-list">${(r ? r.errors : ['无法计算']).map((e) => `<div class="warn-item error"><span class="wi">!</span><span>${esc(e)}</span></div>`).join('')}</div></div>`;
      return;
    }
    const a = r.arch;
    const c = r.compute;
    const cv = r.converged;
    const o = r.oob;

    const decisions = [
      { label: '计算平面', value: a.plane === 'quad' ? 'Quad-Plane' : 'Dual-Plane', cls: 'green', note: a.plane === 'quad' ? '文档推荐；4×200G lane / GPU；需要 Shuffle' : '小规模/一次性部署可选；无需 Shuffle' },
      { label: '计算网层级', value: a.computeTierLabel.split(' ')[0], cls: 'green', note: `${fmt(c.leaves)} Leaf / ${fmt(c.spines)} Spine${c.superspines ? ` / ${fmt(c.superspines)} SuperSpine` : ''}` },
      { label: '融合网层级', value: a.convergedTierLabel.split(' ')[0], cls: 'blue', note: `${fmt(cv.blocks)} blocks · ${fmt(cv.ciLeaf)} CI Leaf / ${fmt(cv.ciSpine)} CI Spine` },
      { label: 'Control Leaf 利用率', value: `${(cv.cpUtilization * 100).toFixed(1)}%`, cls: 'amber', note: `${fmt(cv.requiredCpPorts)} / ${fmt(cv.cpCapacity)} 个 400G 下行端口` }
    ];

    const computeList = [
      calcRow('NVL72 机柜', `${fmt(a.racks)} 柜`),
      calcRow('GPU / Compute Tray', `${fmt(a.gpus)} / ${fmt(a.racks * 18)}`),
      calcRow('SU 数量', `${fmt(a.su)} × ${a.racksPerSU} 柜`, true),
      calcRow('Leaf / Spine', `${fmt(c.leaves)} / ${fmt(c.spines)}`),
      c.superspines ? calcRow('SuperSpine', `${fmt(c.superspines)} 台`) : '',
      calcRow('Tray-Leaf 链路（400G）', fmt(c.trayLeafLinks)),
      calcRow('Leaf-Spine 链路（400G）', fmt(c.leafSpineLinks)),
      c.spineSuperLinks ? calcRow('Spine-SuperSpine（400G）', fmt(c.spineSuperLinks)) : '',
      calcRow('800G 光模块', `${fmt(c.optics)} 个`, true)
    ].join('');

    const serverList = [
      calcRow('HPS 服务器', `${fmt(cv.hpsQty)} 台 · ${cv.hpsSpec.label}`, true),
      calcRow('HPS Leaf', `${fmt(cv.hpsLeaf)} 台 · ${fmt(cv.hpsLeafPorts)} / ${fmt(cv.hpsCapacity)} ports`),
      calcRow('普通服务器', `${fmt(cv.appQty)} 台 · ${fmt(cv.appGroups.length)} 类`, true),
      ...cv.appGroups.map((g) => calcRow(`· ${g.spec.label}`, `${fmt(g.qty)} 台 · ${fmt(g.leaf400)} 个 400G 端口`)),
      calcRow('普通服务器 400G Leaf 端口', fmt(cv.appLeaf400)),
      calcRow('Control Leaf', `${fmt(cv.cpLeaf)} 台 · ${fmt(cv.requiredCpPorts)} / ${fmt(cv.cpCapacity)} ports`),
      calcRow('分支模块/线缆', `${fmt(cv.cpBreakouts)} 套`, true)
    ].join('');

    const convList = [
      calcRow('Compute Block', `${fmt(cv.blocks)} × ${cv.blockRacks} 柜`, true),
      calcRow('CI Leaf / Spine', `${fmt(cv.ciLeaf)} / ${fmt(cv.ciSpine)}`),
      cv.ciCore ? calcRow('CI Core 交换机', `${fmt(cv.ciCore)} 台`) : '',
      calcRow('HPS Leaf', `${fmt(cv.hpsLeaf)} 台`),
      calcRow('Control Leaf / Spine', `${fmt(cv.cpLeaf)} / ${fmt(cv.cpSpine)}`),
      calcRow('融合网链路（400G）', fmt(cv.totalLinks)),
      calcRow('光模块', `${fmt(cv.ciOptics + cv.hpsOptics + cv.cpOptics)} 个`, true)
    ].join('');

    const oobList = [
      calcRow('OOB SU（14 柜/SU）', `${fmt(o.oobSU)} 个`, true),
      calcRow('SN2201 机架 TOR / 电源交换', `${fmt(o.inRackTor)} / ${fmt(o.suMgmtLeaf)}`),
      calcRow('SN2201 OOB(OOB) · 项目额外配置', `${fmt(o.oobForOobLeaf)} 台`),
      calcRow('OOB Spines 每 SU / 其他', `${fmt(o.perSuSpine)} / ${fmt(o.otherSpine)}`),
      calcRow('OOB Core / 共享Internet Border(已计入南北向) / For OOB', `${fmt(o.oobCore)} / ${fmt(o.oobBorderLeaf)} / ${fmt(o.oobForOob)}`),
      calcRow('OOB 交换机合计', `${fmt(o.switchCount)} 台`),
      calcRow('100G / 400G OOB 链路', `${fmt(o.links100)} / ${fmt(o.links400)}`)
    ].join('');

    const formulas = [
      { code: 'SU = ceil(racks / 7)；racks = SU × 7；GPU = racks × 72', note: 'Quad-Plane：7 柜/SU；Dual-Plane：2 柜/SU。输入柜数按 SU 向上取整。' },
      { code: 'Quad Leaf = 16 × SU；Tray-Leaf = 144 × racks', note: '每个 SU 4 rails × 4 planes = 16 台 Leaf；每柜 18 托盘 × 8 个 400G 等效端口。' },
      { code: 'Control Leaf 下行 = 120 × 400G ports', note: '100G×2/×4/×8/×16 用 1:4 分支，200G×2/×4 用 1:2 分支；结果向上取整。' },
      { code: '400G Leaf 端口 = 服务器端口数 / 分支比', note: '100G 形态按 4 口/400G，200G 形态按 2 口/400G；结果向上取整。' },
      { code: 'HPS Leaf = max(文档最小 Leaf, ceil(2 × HPS 服务器 / 64))', note: 'HPS 服务器每台双 400G，HPS Leaf 每台 64 个 400G 下行端口。' },
      { code: 'HAC = ceil(racks / 14 Quad；racks / 16 Dual)；行末 Leaf = 7 × HAC；Spine = 2 × HAC', note: '每柜另有 2×SN2201_M；Core Pod 另配 OOB Spine 对。DAC / 光模块介质为规划选择，不做双计。' }
    ];

    box.innerHTML = `
      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">DECISION TRACE</div><h3>架构判定</h3><p>规模 → 平面 → 层级 → 服务器接入 / SU / HAC / Block</p></div></div>
        <div class="decision-grid">
          ${decisions.map((d) => `<div class="decision"><div class="d-label">${esc(d.label)}<span>✓</span></div><div class="d-value ${d.cls}">${esc(d.value)}</div><div class="d-note">${esc(d.note)}</div></div>`).join('')}
        </div>
      </div>

      <div class="calc-grid">
        <div class="card panel-card">
          <div class="panel-title"><div><div class="eyebrow">COMPUTE FABRIC</div><h3>计算网络</h3></div><span class="badge green">${esc(a.planeLabel)}</span></div>
          <div class="calc-list">${computeList}</div>
        </div>
        <div class="card panel-card">
          <div class="panel-title"><div><div class="eyebrow">SERVER ACCESS</div><h3>服务器接入</h3></div><span class="badge purple">HPS + Control</span></div>
          <div class="calc-list">${serverList}</div>
        </div>
      </div>

      <div class="calc-grid">
        <div class="card panel-card">
          <div class="panel-title"><div><div class="eyebrow">CONVERGED FABRIC</div><h3>融合网络</h3></div><span class="badge blue">${esc(a.convergedTierLabel)}</span></div>
          <div class="calc-list">${convList}</div>
        </div>
        <div class="card panel-card">
          <div class="panel-title"><div><div class="eyebrow">OUT-OF-BAND</div><h3>OOB 管理网络</h3></div><span class="badge amber">SN2201 / SN4700</span></div>
          <div class="calc-list">${oobList}</div>
        </div>
      </div>

      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">CAPACITY</div><h3>端口容量与设计点</h3><p>服务器接入端口与设计规模</p></div></div>
        <div class="calc-list">
          ${calcRow('输入柜数', `${fmt(a.requestedRacks)} 柜`)}
          ${calcRow('设计柜数', `${fmt(a.racks)} 柜`)}
          ${calcRow('Control Leaf 下行利用率', `${(cv.cpUtilization * 100).toFixed(1)}%`)}
          ${calcRow('HPS Leaf 下行利用率', `${(cv.hpsUtilization * 100).toFixed(1)}%`)}
          ${a.du ? calcRow('Deployment Unit', `${fmt(a.du)} 个 DU / 4K Rail SU Group`) : ''}
        </div>
        <div class="util-bar"><i style="width:${Math.max(2, Math.min(100, cv.cpUtilization * 100))}%"></i></div>
        <div class="util-meta"><span>0%</span><span>Control ${fmt(cv.requiredCpPorts)} / ${fmt(cv.cpCapacity)}</span><span>100%</span></div>
        ${(r.warnings || []).length ? `<div class="warn-list" style="margin-top:12px">${r.warnings.map((w) => `<div class="warn-item"><span class="wi">i</span><span>${esc(w)}</span></div>`).join('')}</div>` : ''}
      </div>

      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">FORMULAS</div><h3>计算规则</h3><p>服务器数量与端口形态如何驱动网络 BOM</p></div></div>
        <div class="formula-list">${formulas.map((f) => `<div class="formula"><code>${esc(f.code)}</code><p>${esc(f.note)}</p></div>`).join('')}</div>
      </div>

      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">NOTES</div><h3>生成说明</h3></div></div>
        <div class="note-list">${(r.notes || []).map((n) => `<div class="note"><b>${esc(n.title)}</b><span>${esc(n.body)}</span></div>`).join('')}</div>
      </div>`;
  }

  // --------------------------------------------------------------------------
  // Assumptions tab
  // --------------------------------------------------------------------------
  function renderAssumptionsIB(r) {
    const box = $('assumptionsContent');
    box.innerHTML = `
      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">SOURCE</div><h3>IB 文档依据</h3><p>NVIDIA Cloud Partner GB300 NVL72 with Quantum-3 InfiniBand</p></div></div>
        <div class="doc-ref"><div class="doc-ico"></div><div><b>NVIDIA Cloud Partner Reference Design: GB300 NVL72 Systems with Quantum-3 InfiniBand</b><span>RD-12505-001-V5.1 · 2026-11 · Table 3 / 5 / 6 / 7 · Compute / Converged / OOB</span></div></div>
        <div class="scope-grid">
          <div class="scope-box"><h4>IB 计算网</h4><ul><li>Quantum-3 Q3400-RA Leaf / Spine / Core</li><li>ConnectX-8 800G XDR，4-rail</li><li>800G OSFP 光模块、MPO-12 APC</li><li>UFM 4.5 Cyber-AI Appliance</li></ul></div>
          <div class="scope-box"><h4>Converged / OOB</h4><ul><li>SN5610 Compute In-Band / HPS / Control</li><li>每 16 柜行：2×SN4700 OOB Spine、7×SN2201 行末</li><li>每柜 2×SN2201 TOR</li><li>Border Leaf 专线/互联网 + Firewall</li></ul></div>
        </div>
      </div>
      <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">ASSUMPTIONS</div><h3>IB 推导假设</h3></div></div><div class="assume-list">
        ${[
          ['SU Group', 'IB 以 16 柜为一个 SU Group：288 个 compute tray、1,152 GPU；规模按 1/2/4/7/8/9 SU（两层）或 18/36 SU（三层）取整。'],
          ['计算网', 'Q3400 Leaf=16×SU；Node-Leaf=1,152×SU；Leaf-Spine=1,152×SU；三层 Spine-Core=1,152×SU。模块按 RA Table 11 的 1.6T 双端口封装折算：总链路两端 ÷ 2，等于总链路数。'],
          ['UFM', '每个 IB 计算网配置 2 台 UFM Appliance；4 条 FNM 链路。'],
          ['Converged', 'CI Leaf=8×SU；两层 CI Spine 4/8/16；三层 CI Spine=4×SU、CI Core=2/3×SU；HPS 按 IB Table 7。'],
          ['OOB', '每 16 柜行 2×SN4700 OOB Spine、7×SN2201 行末；每 GB300 柜 2×SN2201 TOR；HPS 2 管理口，CPU/网络 1 口。'],
          ['Border Leaf', '专线组 2×SN5610 + 互联网组 2×SN4700；每组 16×400G=6.4T；Firewall 旁挂互联网组。'],
          ['范围', '只做网络 BOM 与服务器数量/端口 BOM；机柜排列、电力、CDU、机柜利用率放到下一个 Part。']
        ].map(([t,b],i)=>`<div class="assume-item"><span class="assume-num">${String(i+1).padStart(2,'0')}</span><div><b>${esc(t)}</b><p>${esc(b)}</p></div></div>`).join('')}
      </div></div>
      <div class="card panel-card"><div class="panel-title"><div><div class="eyebrow">TABLES</div><h3>关键表格</h3></div></div><div class="calc-grid index-list">
        <div class="calc-list">${calcRow('Table 3','IB Compute Fabric 2/3-Tier')}${calcRow('Table 5','IB Converged 2-Tier')}${calcRow('Table 6','IB Converged 3-Tier')}</div>
        <div class="calc-list">${calcRow('Table 7','HPS 3-Tier')}${calcRow('OOB','16-rack row / Core Pod')}${calcRow('UFM','Appendix G')}</div>
      </div></div>
      <div class="disclaimer"><b>说明：</b>IB 模式为概念设计 BOM；机柜/电力/落位不在本 Part；UFM 与 Border Leaf 按参考设计推荐值，正式项目需 NVIDIA 复核。</div>`;
  }

  function renderAssumptions(r) {
    if (r && r.valid && r.networkType === 'custom') return renderCustomAssumptions(r);
    if (r && r.valid && isB300Result(r)) return ($('assumptionsContent').innerHTML = renderB300Assumptions(r));
    if (r && r.valid && r.networkType === 'ib') return renderAssumptionsIB(r);
    const box = $('assumptionsContent');
    const assumptions = [
      ['BOM 分层', '网络 BOM 只计交换机、光模块、分支模块/线缆、OOB、Border/网络辅材；服务器 BOM 只计服务器数量与端口形态，不展开服务器内部 CPU/内存/硬盘。'],
      ['HPS 服务器', '支持 2×400G / 4×400G / 4×200G；HPS Leaf 每台 64 个 400G 下行端口，数量取“文档最小 Leaf”和“服务器端口需求”的较大值。'],
      ['其他服务器', '支持 100G×2、200G×2、100G×4、200G×4、100G×8、100G×16 六种端口形态，可添加多组不同类型；CPU/管理/存储服务器统一作为“其他服务器”按端口形态进入 BOM。Control Leaf 侧 100G 形态使用 1:4 分支，200G 形态使用 1:2 分支。'],
      ['Control Leaf', '每台按 120 个 400G 下行端口规划，4×400G 上联；数量取 max(自动最小值, ceil(服务器 400G 端口需求 / 120))。'],
      ['计算网链路', 'Quad-Plane / Dual-Plane 均为每柜 144 条 400G 等效链路（18 托盘 × 8 个 SuperNIC 端口）。Quad 的 200G 端口按 2×100G lane 折算。'],
      ['Spine 预置', '计算 Spine 按 Table 3/4 分档预置；小规模时 Spine 端口不会满载，目的是后续无停机扩容。'],
      ['融合网分层', '融合网两层最多 8 个 compute block；超过后按三层。Table 9 的最小设计点为 16 blocks，9–15 blocks 按线性规则外推。'],
      ['OOB 管理', 'Quad 每 14 柜、Dual 每 16 柜为 HAC；每 HAC 7×行末 SN2201 + 2×SN4700，每计算柜 2×SN2201_M。短距 TOR 上联按 DAC 规划，其他 100G 上联才计光模块；介质与端口预算需在布线深化阶段复核。'],
      ['光模块与分支', '计算网采用 800G 双端口 OSFP（2×400G）模块，按 1 个/400G 等效链路估算（参考 98/182 BOM：4 类 800G 模块约 72 个/柜）；100G/200G 服务器侧按端口数估算；1:4 / 1:2 分支模块或线缆按 Control Leaf 400G 下行端口数估算。'],
      ['范围说明', '机柜排列、电力、CDU、机柜利用率等设施规划放到下一个 Part；本 Part 只做网络 BOM、服务器数量/端口 BOM 和 OOB 关联拓扑。']
    ];

    box.innerHTML = `
      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">SOURCE</div><h3>文档依据</h3><p>以 NVIDIA NCP Reference Design v3 为基础</p></div></div>
        <div class="doc-ref">
          <div class="doc-ico"></div>
          <div><b>NVIDIA Cloud Partner Reference Design: GB300 NVL72 Systems with Spectrum-X</b><span>NVIS139-NCPRA-GB300 · v3 · 2026-08 · Tables 3–10、16，Appendix C/E/F，§Shuffling、§OOB、§Converged</span></div>
        </div>
        <div class="scope-grid">
          <div class="scope-box"><h4>网络 BOM</h4><ul>
            <li>Spectrum-X 计算网 Leaf / Spine / SuperSpine</li>
            <li>融合网 CI / HPS / Control Leaf / Spine / Core</li>
            <li>400G / 200G / 100G 光模块、MPO、分支模块</li>
            <li>OOB SN2201 / SN4700 / SN5610、OOB for OOB、Firewall</li>
            <li>Border Leaf、交换机电源线、布线辅材</li>
          </ul></div>
          <div class="scope-box"><h4>服务器 BOM</h4><ul>
            <li>GB300 NVL72 计算整机柜数量</li>
            <li>HPS 服务器：数量 + 2×400G</li>
            <li>其他服务器（CPU / 管理 / 存储）：数量 + 端口形态</li>
            <li>服务器内部 CPU/内存/硬盘不展开</li>
          </ul></div>
        </div>
      </div>

      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">ASSUMPTIONS</div><h3>推导假设</h3><p>标注“规划假设”的 BOM 行来自以下规则</p></div></div>
        <div class="assume-list">${assumptions.map(([t, b], i) => `<div class="assume-item"><span class="assume-num">${String(i + 1).padStart(2, '0')}</span><div><b>${esc(t)}</b><p>${esc(b)}</p></div></div>`).join('')}</div>
      </div>

      <div class="card panel-card">
        <div class="panel-title"><div><div class="eyebrow">DOCUMENT TABLES</div><h3>关键表格索引</h3></div></div>
        <div class="calc-grid index-list">
          <div class="calc-list">
            ${calcRow('Table 3', 'Two-Tier Dual-Plane 组件数')}
            ${calcRow('Table 4', 'Two-Tier Quad-Plane 组件数')}
            ${calcRow('Table 5', 'Three-Tier Quad-Plane 4K SU Group')}
            ${calcRow('Table 7 / 9', '融合网 Compute In-Band')}
          </div>
          <div class="calc-list">
            ${calcRow('Table 8 / 10', '融合网 HPS')}
            ${calcRow('Appendix D', 'Cabling Guidelines')}
            ${calcRow('98/182 BOM', '东西向网络 / 800G 模块 / 电源线')}
            ${calcRow('144 BOM', '南北向 / OOB / Border Leaf')}
          </div>
        </div>
      </div>

      <div class="disclaimer"><b>重要说明：</b>本工具输出为概念设计 BOM，用于规模评估、架构讨论与采购范围对齐，不替代 NVIDIA 官方配置报价、NCP RD 详细设计或现场结构化布线深化。服务器 BOM 仅表达数量与端口形态；网络 BOM 中的光模块/分支数量按链路与端口估算，实际型号、长度、极性需由布线深化确认。正式项目请由 NVIDIA NVIS / NCP 解决方案团队复核。</div>`;
  }

  // --------------------------------------------------------------------------
  // Export / toast
  // --------------------------------------------------------------------------
  function csvCell(v) {
    const original = v === null || v === undefined ? '' : String(v);
    const s = typeof v !== 'number' && /^\s*[=+\-@]/.test(original) ? `'${original}` : original;
    return `"${s.replace(/"/g, '""')}"`;
  }
  function inputSignature(input) {
    const canonical = Object.assign({}, D, input);
    delete canonical.architectureOverrides;
    return JSON.stringify(canonical);
  }
  function exportResult() {
    // Passive export must never re-interpret custom input using the active RA profile.
    if (state.result && state.result.valid && state.result.networkType === 'custom' && state.result.bom) return state.result;
    // Preserve a committed physical graph's updated BOM when inputs are unchanged.
    if (state.result && state.result.valid && state.result.topology && state.physicalInputSignature === inputSignature(readForm(true))) return state.result;
    return generateNow();
  }
  function downloadBlob(content, mime, filename) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }
  function safeName(s) {
    return String(s || 'GB300_BOM').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_').slice(0, 80);
  }
  function exportScaleSuffix(r) {
    return isB300Result(r) ? `_B300_${r.arch.servers}nodes` : `_GB300_${r.arch.racks}racks`;
  }
  function exportCsv(lang) {
    const r = exportResult();
    if (!r || !r.valid) { toast('当前没有可导出的 BOM'); return; }
    const en = lang === 'en';
    const groups = viewGroups(r);
    const csv = window.CsvBomExport.buildCsv(r, groups, {
      lang: en ? 'en' : 'zh', viewZh: bomViewLabel(), viewEn: bomViewLabelEn()
    });
    downloadBlob(csv, 'text/csv;charset=utf-8', safeName(r.input.projectName) + (en ? '_BOM_EN' : '_BOM_CN') + exportScaleSuffix(r) + '.csv');
    toast(en ? 'English CSV 已导出' : '中文 CSV 已导出');
  }
  let legacyExcelPromise = null;
  function ensureXLSX() {
    if (window.XLSX && typeof window.XLSX.read === 'function' && window.XLSX.utils) return Promise.resolve(window.XLSX);
    if (!legacyExcelPromise) {
      legacyExcelPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'js/xlsx.full.min.js';
        script.onload = () => {
          if (window.XLSX && typeof window.XLSX.read === 'function' && window.XLSX.utils) resolve(window.XLSX);
          else {
            legacyExcelPromise = null;
            reject(new Error('Excel 组件已下载但未正确初始化'));
          }
        };
        script.onerror = () => {
          legacyExcelPromise = null;
          reject(new Error('无法加载 Excel 组件，请检查本地文件是否完整或网络连接后重试'));
        };
        document.head.appendChild(script);
      });
    }
    return legacyExcelPromise;
  }

  /* A failed lazy-load used to leave only a transient toast, so the user had no
   * visible state and no way back. Keep an actionable banner until it succeeds. */
  function showExcelRetryBanner(message, retry) {
    let box = document.getElementById('excelRetryBanner');
    if (!box) {
      box = document.createElement('div');
      box.id = 'excelRetryBanner';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:60;display:flex;gap:10px;align-items:center;'
        + 'padding:10px 14px;border-radius:10px;background:#3a1d1d;color:#ffe6e6;border:1px solid #a94442;font-size:13px;';
      document.body.appendChild(box);
    }
    box.textContent = '';
    const text = document.createElement('span');
    text.style.flex = '1';
    text.textContent = message;
    const retryButton = document.createElement('button');
    retryButton.type = 'button';
    retryButton.className = 'btn btn-primary btn-small';
    retryButton.id = 'excelRetryBtn';
    retryButton.textContent = '重试';
    retryButton.addEventListener('click', () => {
      box.remove();
      Promise.resolve()
        .then(retry)
        .catch((error) => showExcelRetryBanner(error && error.message ? error.message : '重试失败', retry));
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn btn-ghost btn-small';
    close.textContent = '关闭';
    close.addEventListener('click', () => box.remove());
    box.append(text, retryButton, close);
    retryButton.focus();
  }

  async function exportExcel(lang, pricing = 'none') {
    try {
      if (!window.XLSX) toast('首次读取 Excel 组件，请稍候…');
      await ensureXLSX();
      const r = exportResult();
      if (!r || !r.valid) { toast('当前没有可导出的 BOM'); return; }
      const localizedView = lang === 'en' ? bomViewLabelEn() : bomViewLabel();
      const data = window.BomDocument.build(r, viewGroups(r), lang || 'zh', localizedView, { pricing });
      const mode = pricing === 'reference' ? (lang === 'en' ? '_reference_estimate' : '_参考报价') : '_BOM';
      downloadBlob(data, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${safeName(r.input.projectName)}${mode}_${lang === 'en' ? 'EN' : 'CN'}${exportScaleSuffix(r)}.xlsx`);
      toast(pricing === 'reference' ? (lang === 'en' ? 'Static reference estimate exported: USD ex tax, missing prices disclosed' : '已导出静态报价清单（单BOM sheet，USD不含税，缺价项单独标明）') : (lang === 'en' ? 'Static BOM exported: one sheet, numeric quantities, no Excel formulas' : '已导出静态BOM（单sheet，数值数量，无Excel公式）'));
    } catch (error) {
      const message = error && error.message ? error.message : 'Excel 组件加载失败';
      toast(message);
      showExcelRetryBanner(`${message}（未导出任何文件）`, () => exportExcel(lang, pricing));
    }
  }

  // Excel XML export has been replaced by native XLSX with Summary/BOM/Calc/Inputs.

  function exportArchitectureJson() {
    const r = exportResult();
    if (!r || !r.valid) { toast('当前没有可导出的架构 JSON'); return; }
    const payload = window.ArchitectureSync.architectureInputFile(r, viewGroups(r), bomViewLabel());
    downloadBlob(payload, 'application/json;charset=utf-8', 'latest-architecture.json');
    toast(`架构 JSON 已导出 · rev.${r.revision}，可供架构会话读取`);
  }

  function exportJson() {
    const r = exportResult();
    if (!r || !r.valid) { toast('当前没有可导出的 BOM'); return; }
    const profile = r.networkType === 'custom' ? {
      id: 'aolani-user-defined-physical-topology-v1',
      vendor: 'User-defined',
      title: '用户自定义物理网络拓扑',
      version: 'v1',
      sourceDoc: 'User-supplied device, port, media and link definitions; not an NVIDIA RD derivation'
    } : isB300Result(r) ? window[window.ReferenceProfiles.ofResult(r).engineName].PROFILE
      : r.networkType === 'ib' ? window.BOMEngineIB.PROFILE : E.PROFILE;
    const payload = {
      tool: 'NetworkFamily',
      profile,
      generatedAt: new Date().toISOString(),
      revision: r.revision,
      exportScope: 'current-bom-view',
      bomView: state.bomView,
      handoff: {
        schema: window.ArchitectureSync.SCHEMA,
        schemaVersion: window.ArchitectureSync.VERSION,
        revisionKey: `${isB300Result(r) ? window.ReferenceProfiles.resultKey(r) : r.networkType}:${r.revision}`,
        presentationSession: window.ArchitectureSync.PRESENTATION_SESSION,
        sourceIsAuthoritative: true
      },
      materialGroups: window.ArchitectureSync.buildBomPackage(r, viewGroups(r), bomViewLabel()).groups,
      input: r.input,
      architecture: r.arch,
      computeNetwork: r.compute,
      convergedNetwork: r.converged,
      oobNetwork: r.oob,
      stats: r.stats,
      notes: r.notes,
      warnings: r.warnings,
      bom: viewGroups(r).flatMap((group) => group.items),
      totalBomLines: r.bom.items.length,
      architectureOverrides: r.architectureOverrides || {},
      capacityChecks: r.capacityChecks || []
    };
    downloadBlob(JSON.stringify(payload, null, 2), 'application/json;charset=utf-8', `${safeName(r.input.projectName)}${exportScaleSuffix(r)}.json`);
    toast('JSON 已导出');
  }
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  // --------------------------------------------------------------------------
  // Bindings
  // --------------------------------------------------------------------------
  function bind() {
    $('racks').addEventListener('input', () => { updateScaleEcho(); scheduleGenerate(); });
    $('racks').addEventListener('blur', () => {
      const v = readRackInput();
      $('racks').value = v;
      updateScaleEcho();
      scheduleGenerate(40);
    });
    $('racksRange').addEventListener('input', () => {
      $('racks').value = $('racksRange').value;
      updateScaleEcho();
      scheduleGenerate(40);
    });
    $('presetRow').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-racks]');
      if (!btn) return;
      $('racks').value = btn.dataset.racks;
      updateScaleEcho();
      scheduleGenerate(40);
    });

    ['networkType', 'planeMode', 'tierMode', 'convergedTierMode', 'switchModel'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-value]');
        if (!btn || btn.disabled) return;
        if (id === 'networkType') { changeComputingContext(id, btn.dataset.value); return; }
        setSegmented(id, btn.dataset.value);
        if (id === 'planeMode') applyPlaneUI();
        if (id === 'tierMode' && btn.dataset.value === 'three' && getSegmented('planeMode') === 'dual') setSegmented('tierMode', 'two');
        scheduleGenerate(60);
      });
    });
    const openCustomCanvas = $('openCustomCanvas');
    if (openCustomCanvas) openCustomCanvas.addEventListener('click', () => enterCustomMode());
    $('platform').addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button || button.disabled || button.dataset.value === currentPlatform()) return;
      changeComputingContext('platform', button.dataset.value);
    });
    ['coolingMode', 'railGrouping'].forEach((id) => $(id).addEventListener('change', () => scheduleGenerate(60)));

    $('projectName').addEventListener('input', () => scheduleGenerate());
    $('hpsServers').addEventListener('input', () => scheduleGenerate());
    $('hpsServers').addEventListener('blur', () => { $('hpsServers').value = readForm(false).hpsServers; scheduleGenerate(40); });
    $('hpsPortForm').addEventListener('change', () => { applyHpsUI(); scheduleGenerate(60); });
    $('appGroupList').addEventListener('input', (e) => {
      const row = e.target.closest('.app-group');
      if (!row) return;
      updateAppGroupRow(row);
      state.appGroups = collectAppGroups();
      scheduleGenerate();
    });
    $('appGroupList').addEventListener('change', (e) => {
      const row = e.target.closest('.app-group');
      if (!row) return;
      updateAppGroupRow(row);
      state.appGroups = collectAppGroups();
      scheduleGenerate(60);
    });
    $('appGroupList').addEventListener('click', (e) => {
      const btn = e.target.closest('.app-remove');
      if (!btn) return;
      const row = btn.closest('.app-group');
      const index = Number(row.dataset.index);
      if (state.appGroups.length <= 1) return;
      state.appGroups.splice(index, 1);
      renderAppGroups();
      generateNow();
    });
    $('addAppGroup').addEventListener('click', () => {
      state.appGroups.push({ form: '100Gx2', qty: 32 });
      renderAppGroups();
      generateNow();
    });

    document.querySelectorAll('input[name="shuffle"]').forEach((r) => r.addEventListener('change', () => scheduleGenerate(60)));
    ['includeOptics', 'includeCabling', 'includeSoftware'].forEach((id) => {
      $(id).addEventListener('change', () => {
        if (applyCustomScopeToggle()) return;
        scheduleGenerate(60);
      });
    });

    $('designForm').addEventListener('submit', (e) => {
      e.preventDefault();
      clearTimeout(state.timer);
      generateNow();
      toast('已刷新当前实时结果');
    });
    $('generateBtn').addEventListener('click', () => { clearTimeout(state.timer); generateNow(); toast('已刷新当前实时结果'); });
    $('resetBtn').addEventListener('click', () => {
      if (window.BOMArchitectureEditor) window.BOMArchitectureEditor.reset();
      setFormFromDefaults();
      applyNetworkUI();
      state.search = '';
      state.bomView = 'network';
      setBomView('network');
      $('bomSearch').value = '';
      generateNow();
      toast('已恢复默认输入');
    });

    $('bomSearch').addEventListener('input', () => { state.search = $('bomSearch').value; renderBomTable(state.result); });
    $('bomMeta').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cat]');
      if (!chip) return;
      state.category = chip.dataset.cat;
      renderBomMeta(state.result);
      renderBomTable(state.result);
    });
    $('bomView').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-view]');
      if (!btn) return;
      setBomView(btn.dataset.view);
    });
    $('bomGroupBy').addEventListener('click', (e) => {
      const button = e.target.closest('button[data-mode]');
      if (!button) return;
      state.groupBy = button.dataset.mode;
      state.category = 'all';
      state.collapsed.clear();
      state.collapsedAll = false;
      document.querySelectorAll('#bomGroupBy button').forEach((b) => b.classList.toggle('active', b === button));
      renderBomMeta(state.result);
      renderBomTable(state.result);
    });
    $('collapseBtn').addEventListener('click', () => {
      if (!state.result || !state.result.valid) return;
      const groups = viewGroups(state.result);
      const allCollapsed = groups.every((g) => state.collapsedAll || state.collapsed.has(g.id));
      if (allCollapsed) { state.collapsedAll = false; state.collapsed.clear(); }
      else { state.collapsedAll = true; groups.forEach((g) => state.collapsed.add(g.id)); }
      renderBomTable(state.result);
    });
    $('bomFullscreenBtn').addEventListener('click', () => {
      if (state.bomFullscreen.open) closeBomFullscreen();
      else openBomFullscreen();
    });
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement !== $('bomCard')) state.bomFullscreen.open = false;
      syncBomFullscreenState();
    });
    document.addEventListener('keydown', (event) => {
      if (state.bomFullscreen.open && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        event.stopPropagation();
        closeBomFullscreen();
        return;
      }
      trapBomFullscreenFocus(event);
    }, true);

    $('bomBody').addEventListener('click', (e) => {
      const row = e.target.closest('.group-row');
      if (!row) return;
      const id = row.dataset.group;
      if (state.collapsedAll) {
        state.collapsedAll = false;
        viewGroups(state.result).forEach((g) => { if (g.id !== id) state.collapsed.add(g.id); });
        state.collapsed.delete(id);
      } else if (state.collapsed.has(id)) state.collapsed.delete(id);
      else state.collapsed.add(id);
      renderBomTable(state.result);
    });
    $('bomBody').addEventListener('keydown', (event) => {
      const row = event.target.closest('.group-row[role="button"]');
      if (!row || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      row.click();
    });

    document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
    $('exportCsvBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = $('exportCsvMenu');
      menu.hidden = !menu.hidden;
      $('exportCsvBtn').setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
    });
    $('exportCsvMenu').addEventListener('click', (e) => {
      const langBtn = e.target.closest('button[data-lang]');
      const excelBtn = e.target.closest('button[data-format="excel"]');
      const architectureBtn = e.target.closest('button[data-format="architecture"]');
      if (!langBtn && !excelBtn && !architectureBtn) return;
      $('exportCsvMenu').hidden = true;
      $('exportCsvBtn').setAttribute('aria-expanded', 'false');
      if (excelBtn) exportExcel(excelBtn.dataset.excelLang || 'zh', excelBtn.dataset.pricing || 'none');
      else if (architectureBtn) exportArchitectureJson();
      else exportCsv(langBtn.dataset.lang || 'zh');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#exportMenuWrap')) {
        $('exportCsvMenu').hidden = true;
        $('exportCsvBtn').setAttribute('aria-expanded', 'false');
      }
    });
    $('exportJsonBtn').addEventListener('click', exportJson);
  }


  function setBomView(view) {
    state.bomView = view;
    state.category = 'all';
    document.querySelectorAll('#bomView button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    renderBomMeta(state.result);
    renderBomTable(state.result);
    updateTabCounts(state.result);
  }

  function syncBomFullscreenState() {
    const card = $('bomCard');
    const button = $('bomFullscreenBtn');
    if (!card || !button) return;
    const open = state.bomFullscreen.open || document.fullscreenElement === card;
    const fallback = open && document.fullscreenElement !== card;
    state.bomFullscreen.fallback = fallback;
    card.classList.toggle('bom-fullscreen', open);
    document.body.classList.toggle('bom-fullscreen-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.title = open ? '退出全屏（Esc）' : '全屏查看 BOM；按 Esc 退出';
    $('bomFullscreenLabel').textContent = open ? '退出全屏（Esc）' : '全屏查看';
    // Native fullscreen owns focus. Only an in-page fallback needs modal semantics.
    if (fallback) {
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', '全屏查看网络 BOM');
    } else {
      card.removeAttribute('role');
      card.removeAttribute('aria-modal');
      card.removeAttribute('aria-label');
    }
  }

  async function openBomFullscreen() {
    if (state.bomFullscreen.open) return;
    state.bomFullscreen.restoreFocus = document.activeElement;
    state.bomFullscreen.open = true;
    switchTab('bom');
    syncBomFullscreenState();
    $('bomSearch').focus({ preventScroll: true });
    const card = $('bomCard');
    try {
      if (!card.requestFullscreen) throw new Error('FULLSCREEN_API_UNAVAILABLE');
      await card.requestFullscreen();
    } catch (_) {
      // Permission policy, iframe embedding or older WebKit still receive the
      // same read-only workspace with keyboard handling instead of a normal tab.
      state.bomFullscreen.fallback = true;
      syncBomFullscreenState();
    }
  }

  async function closeBomFullscreen(restoreFocus = true) {
    const returnTarget = state.bomFullscreen.restoreFocus;
    state.bomFullscreen.open = false;
    state.bomFullscreen.restoreFocus = null;
    syncBomFullscreenState();
    if (document.fullscreenElement === $('bomCard') && document.exitFullscreen) {
      try { await document.exitFullscreen(); } catch (_) { /* synchronous fallback has already been restored */ }
    }
    syncBomFullscreenState();
    if (restoreFocus && returnTarget && returnTarget.isConnected && returnTarget.focus) {
      returnTarget.focus({ preventScroll: true });
    }
  }

  function trapBomFullscreenFocus(event) {
    if (!state.bomFullscreen.open || !state.bomFullscreen.fallback || event.key !== 'Tab') return;
    const card = $('bomCard');
    const controls = [...card.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]')]
      .filter((element) => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
    if (!controls.length) { event.preventDefault(); return; }
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  function switchTab(tab) {
    if (tab !== 'bom' && state.bomFullscreen.open) closeBomFullscreen(false);
    state.tab = tab;
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t.dataset.tab === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['bom', 'studio', 'layout', 'calc', 'assumptions'].forEach((id) => { const panel = $('tab-' + id); if (panel) panel.hidden = id !== tab; });
  }

  window.BOMStudio = {
    ensureXLSX,
    getResult: () => state.result,
    getForm: () => readForm(false),
    getAppGroups: () => state.appGroups.map((group) => ({ ...group })),
    refresh: () => generateNow(),
    // 侧栏“自定义设计”与画布工具栏共用同一入口口径：仅记录技术基础，不触发任何 RD 重算。
    enterCustomDesign: () => {
      if (!isCustomMode()) {
        setSegmented('networkType', 'custom');
        applyNetworkUI();
      }
    },
    exportArchitectureJson,
    getHandoff: () => state.architectureHandoff || null,
    applyTopologyResult: (result, expectedRevision) => {
      if (!result || !result.valid) return result;
      // Optional last backstop for editor commits. This check must happen before
      // any revision, input, packed BOM or frontend state changes occur.
      if (expectedRevision !== undefined && Number(expectedRevision) !== Number(state.revision)) {
        return { ...result, valid: false, code: 'STALE_SOURCE_REVISION', errors: [...(result.errors || []), `拓扑源版本 ${expectedRevision} 与当前项目 ${state.revision} 不一致；提交已拒绝。`] };
      }
      result.networkType = result.networkType || currentNetworkType();
      result.input = Object.assign({}, result.input, { networkType: result.networkType });
      result.revision = ++state.revision;
      // 侧边栏“网络技术”始终指向当前生效 BOM 的技术口径（RoCE / IB / 自定义设计）。
      setSegmented('networkType', result.networkType);
      applyNetworkUI();
      state.form = result.input;
      state.physicalInputSignature = inputSignature(result.input);
      state.bomOverrides = result.bomOverrides || null;
      state.bomOverrideContext = result.bomOverrides ? `${currentPlatform()}:${currentNetworkType()}` : null;
      state.result = result;
      if (window.BOMArchitectureEditor?.hydrate) window.BOMArchitectureEditor.hydrate(result);
      state.architectureHandoff = window.ArchitectureSync
        ? window.ArchitectureSync.build(result, viewGroups(result), bomViewLabel())
        : null;
      renderAll();
      return result;
    },
    openPhysicalEditor: () => {
      switchTab('studio');
      if (!window.PhysicalTopology) return;
      window.PhysicalTopology.init();
      // init() is a one-off; without this the canvas keeps the graph built from the
      // first result (e.g. still Two-Tier after the input grew to Three-Tier).
      window.PhysicalTopology.refresh(BOMStudio.getResult());
    },
    applySource: (changes) => {
      const next = changes || {};
      if (window.BOMArchitectureEditor) {
        if (next.architectureOverrides && typeof next.architectureOverrides === 'object') {
          window.BOMArchitectureEditor.hydrate({ networkType: next.networkType || currentNetworkType(), architectureOverrides: next.architectureOverrides });
        } else if (Object.prototype.hasOwnProperty.call(next, 'projectName')) {
          window.BOMArchitectureEditor.reset();
        }
      }
      if (next.projectName) $('projectName').value = next.projectName;
      if (next.platform && ['gb300', 'b300'].includes(next.platform)) setSegmented('platform', next.platform);
      if (next.networkType && ['roce', 'ib'].includes(next.networkType)) setSegmented('networkType', next.networkType);
      applyNetworkUI();
      if (next.planeMode) setSegmented('planeMode', next.planeMode);
      if (next.tierMode) setSegmented('tierMode', next.tierMode);
      if (next.convergedTierMode) setSegmented('convergedTierMode', next.convergedTierMode);
      if (next.switchModel) setSegmented('switchModel', next.switchModel);
      if (next.racks !== undefined && !isB300()) $('racks').value = next.racks;
      if (next.servers !== undefined && isB300()) $('racks').value = next.servers;
      if (next.hpsServers !== undefined) $('hpsServers').value = next.hpsServers;
      if (next.hpsPortForm) $('hpsPortForm').value = next.hpsPortForm;
      if (Array.isArray(next.appServerGroups)) {
        state.appGroups = next.appServerGroups.map((group) => ({ form: group.form, qty: group.qty }));
        renderAppGroups();
      }
      applyPlaneUI();
      applyHpsUI();
      updateScaleEcho();
      state.bomOverrides = next.bomOverrides || null;
      state.bomOverrideContext = next.bomOverrides ? `${next.platform || currentPlatform()}:${next.networkType || currentNetworkType()}` : null;
      const result = generateNow();
      return result;
    },
    toast,
    switchTab
  };

  function init() {
    setFormFromDefaults();
    bind();
    generateNow();
    switchTab(state.tab);
    updateRangeFill();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
