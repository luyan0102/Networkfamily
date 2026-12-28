/* Custom topology authoring UI; deterministic calculation lives in custom-fabric.js. */
(function (global) {
  'use strict';
  const api = () => global.CustomFabric;
  const state = () => global.PhysicalTopology._state;
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const number = (el) => Number(el.value);
  const slug = (text) => String(text || '').trim().replace(/\s+/g, '-');
  let editorMode = null;
  let drag = null;
  let pendingDrop = null;
  /* 简略展示：画布只画角色色块 + 名称 + 台数；物料细节（端口/模块/管理口）去看属性面板与 BOM */
  let plainMode = true;
  function plainDisplay() { return plainMode; }
  function togglePlainDisplay() { plainMode = !plainMode; reRender(); }
  const STORE = 'aolani.physical-topology.v1';

  /* ==== 模型级撤销 / 重做：栈内保存"变更后"快照，栈底是进入当前图时的基线 ==== */
  const HISTORY_LIMIT = 60;
  const history = { stack: [], index: -1 };
  function canUndo() { return history.index > 0; }
  function canRedo() { return history.index >= 0 && history.index < history.stack.length - 1; }
  function pushHistory() {
    if (!isCustom(state().graph)) return;
    const snapshot = copy(state().graph);
    history.stack = history.stack.slice(0, history.index + 1);
    const top = history.stack[history.index];
    if (top && JSON.stringify(top) === JSON.stringify(snapshot)) return; /* 失败/无变化操作不入栈 */
    history.stack.push(snapshot);
    if (history.stack.length > HISTORY_LIMIT) history.stack.shift();
    history.index = history.stack.length - 1;
  }
  function resetHistory() {
    if (isCustom(state().graph)) { history.stack = [copy(state().graph)]; history.index = 0; }
    else { history.stack = []; history.index = -1; }
  }
  function undo() {
    if (!isCustom(state().graph) || !canUndo()) return false;
    history.index -= 1;
    state().graph = copy(history.stack[history.index]);
    state().selected = null;
    state().dirty = true;
    reRender();
    return true;
  }
  function redo() {
    if (!isCustom(state().graph) || !canRedo()) return false;
    history.index += 1;
    state().graph = copy(history.stack[history.index]);
    state().selected = null;
    state().dirty = true;
    reRender();
    return true;
  }

  function isCustom(graph) { return !!graph && graph.mode === 'custom' && !!api(); }
  /* initialization is event-driven, not network-dependent */
  function item(id) { return state().graph.nodes.find(n => n.id === id); }
  function link(id) { return state().graph.links.find(n => n.id === id); }
  function model(node) { return state().graph.models[node.model]; }
  function showError(error) {
    $('ptValidation').innerHTML = `<div class="pt-errors"><strong>自定义拓扑未通过校验，现有 BOM 未改变：</strong>${esc(error.message || String(error))}</div>`;
  }

  function selected(kind, id) {
    state().selected = { kind, id };
    $('ptInspector').innerHTML = customInspector();
  }
  function reRender() { global.PhysicalTopology._state.dirty = true; global.PhysicalTopology._redraw(); }
  function debugResult(result) {
    const base = global.BOMStudio.getResult();
    result.converged = Object.assign({
      appGroups: [], appSpec: { label: 'Custom interfaces' }, hpsSpec: { label: 'User supplied' },
      border: { lease: 0, internet: 0, firewall: 0, groups: 0, uplinksPerGroup: 0 },
      cpLeaf: 0, cpCapacity: 0, requiredCpPorts: 0, cpUtilization: 0, cpBreakouts: 0, hpsLeaf: 0, hpsCapacity: 0, hpsUplinks: 0, hpsBreakouts: 0, blocks: 0
    }, result.converged);
    result.hpsSpec = result.converged.hpsSpec;
    result.oob = Object.assign({}, base.oob, result.oob);
    result.stats = Object.assign({ totalBreakouts: 0 }, result.stats);
    result.stats.serverLines = result.bom.items.filter(i => i.category.startsWith('S')).length;
    result.stats.lines = result.bom.items.length;
    result.stats.networkLines = result.bom.items.filter(i => i.category.startsWith('N')).length;
    result.stats.serverCount = result.converged.hpsQty + result.converged.appQty;
    result.stats.appServers = result.converged.appQty;
    result.stats.hpsServers = result.converged.hpsQty;
    result.customDesign = true;
    result.notes = [{ title: '用户自定义物理拓扑', body: '根据输入设备及物理连接、端口预算和介质映射生成。未冒充 NVIDIA RA 认证配置。' }];
    return result;
  }

  function empty() {
    const current = state().graph;
    noteRaSnapshot(current); /* 从 RA 进入自定义时缓存最近一次计算快照，供「从计算结果生成」使用 */
    if (!isCustom(current)) {
      try {
        const packet = JSON.parse(localStorage.getItem(`${STORE}:custom`) || 'null');
        if (packet?.committed && packet.graph && window.confirm('检测到已保存的自定义拓扑。是否恢复？\n点击取消将开始新的空白设计。')) {
          const restored = api().normalizeGraph(packet.graph);
          const result = debugResult(api().buildBom(restored));
          state().graph = restored;
          state().selected = null;
          state().dirty = false;
          resetHistory();
          global.BOMStudio?.enterCustomDesign?.();
          global.BOMStudio.applyTopologyResult(result);
          global.PhysicalTopology._redraw();
          return;
        }
      } catch (error) { showError(`保存的自定义设计无法恢复：${error.message}`); return; }
    }
    if (state().dirty && !window.confirm('开始空白拓扑将放弃当前未保存草稿，是否继续？')) return;
    const base = global.BOMStudio.getResult();
    const graph = api().emptyGraph({ projectName: `${base.input.projectName} · 自定义设计`, includeOptics: base.input.includeOptics, includeCabling: base.input.includeCabling });
    state().graph = graph;
    state().selected = null;
    state().dirty = true;
    resetHistory();
    pendingDrop = null;
    global.BOMStudio?.enterCustomDesign?.();
    global.PhysicalTopology._redraw();
  }
  function fromWrapper() {
    return { schema: 'physical-topology-v1', mode: 'custom', graph: state().graph, validation: api().validateGraph(state().graph) };
  }
  function build() {
    const validation = api().validateGraph(state().graph);
    const source = validation.graph || state().graph;
    const result = debugResult(api().buildBom(source));
    return { valid: true, result, graph: source, validation };
  }
  function preview() {
    try {
      const built = build();
      const count = state().graph.nodes.length;
      const links = state().graph.links.length;
      $('ptPreview').innerHTML = `<h3>自定义拓扑 BOM 预览</h3><div class="pt-preview-grid"><div><span>设备节点</span><b>${count}</b></div><div><span>链路数量</span><b>${links}</b></div><div><span>BOM 物料行</span><b>${built.result.stats.lines}</b></div><div><span>交换机</span><b>${built.result.stats.totalSwitchCount} 台</b></div><div><span>服务器/端点</span><b>${built.result.stats.serverCount} 台</b></div><div><span>光模块</span><b>${built.result.stats.totalOptics} 个</b></div></div>`;
      $('ptPreview').hidden = false;
      return built;
    } catch (error) { showError(error); return null; }
  }
  function save() {
    if (!state().graph.nodes.length || !state().graph.links.length) {
      showError('请先添加至少一条设备连接，再保存 BOM。'); return null;
    }
    const candidate = api().validateGraph(state().graph);
    const prior = global.BOMStudio.getResult();
    if (prior.valid && prior.networkType === 'custom' && prior.topology?.graph && JSON.stringify(prior.topology.graph) === JSON.stringify(candidate.graph || state().graph)) {
      state().graph = candidate.graph || state().graph;
      state().dirty = false;
      return prior;
    }
    const built = preview();
    if (!built || !built.valid) return null;
    const source = built.result;
    const graph = copy(built.graph);
    state().graph = graph;
    state().dirty = false;
    state().restored = true;
    const data = { graph, committed: true, revision: source.revision || global.BOMStudio.getResult().revision + 1 };
    try { localStorage.setItem(`${STORE}:custom`, JSON.stringify(data)); } catch (error) { console.warn('custom storage', error); }
    global.BOMStudio.applyTopologyResult(source);
    const button = global.BOMStudio.toast;
    if (button) button(`已根据 ${data.graph.nodes.length} 个节点 / ${data.graph.links.length} 条连接生成并保存 BOM`);
    global.PhysicalTopology._redraw();
    return source;
  }

  function dialog(id, title, body, saveAction) {
    let element = $(id);
    if (element) element.remove();
    document.body.insertAdjacentHTML('beforeend', `<dialog class="pt-custom-dialog" id="${id}" aria-label="${esc(title)}"><form method="dialog" id="${id}Form"><div class="rl-dialog-head"><h3>${esc(title)}</h3><button class="icon-btn" type="submit" value="cancel" aria-label="关闭">×</button></div><div id="${id}Body">${body}</div><div class="custom-dialog-actions"><button class="btn btn-ghost" type="submit" value="cancel">取消</button><button class="btn btn-primary" type="submit" id="${id}Submit" value="default">保存</button></div></form></dialog>`);
    element = $(id);
    element.showModal();
    return element;
  }
  function controlsInput(label, field, value, extra) {
    return `<label class="pt-field"><span>${esc(label)}</span><input name="${field}" value="${esc(value)}" ${extra || ''}/></label>`;
  }
  function addDevice() {
    const preset = pendingDrop;
    const kindSelected = (kind) => (preset ? (preset.kind === kind ? 'selected' : '') : (kind === 'switch' ? 'selected' : ''));
    const body = `${controlsInput('设备显示名称', 'label', preset ? (preset.role === 'server' ? 'My Server 001' : `Acme ${preset.role === 'spine' ? 'Spine' : preset.role === 'leaf' ? 'Leaf' : 'Edge'} 001`) : 'Acme Edge 001', 'required')}${controlsInput('型号 ID（仅字母/数字/. _ -）', 'id', 'acme-32q', 'required')}
      <label class="pt-field"><span>设备角色</span><select name="kind"><option value="switch" ${kindSelected('switch')}>交换机</option><option value="endpoint" ${kindSelected('endpoint')}>服务器/端点</option></select></label>
      ${controlsInput('单机数据端口数量', 'dataCount', 16, 'required type="number" min="1" step="1"')}${controlsInput('端口原生速率 Gbps', 'nativeRate', 400, 'required type="number" min="1"')}${controlsInput('接口 / 封装', 'interface', 'OSFP', 'required')}${controlsInput('独立 OOB 管理口数量', 'mgmtCount', 1, 'required type="number" min="0" step="1"')}${controlsInput('管理接口', 'mgmtInterface', 'RJ45', 'required')}${controlsInput('每台电源线数量', 'powerCords', 2, 'required type="number" min="0" step="1"')}${controlsInput('项目节点数量', 'qty', 1, 'required type="number" min="1" step="1"')}${controlsInput('角色 / 分区', 'role', preset?.role || 'leaf')}
      ${preset ? '<p class="pt-help">来自模板拖放：保存后节点将落在画布拖放点，实际端口规格仍由你填写。</p>' : '<p class="pt-help">由你填写设备的实际规格，不会套用 NV RA 或自动生成未知厂家的准确部件。</p>'}`;
    const dialogElement = dialog('customDevice', '添加自定义设备', body);
    dialogElement.addEventListener('close', () => { pendingDrop = null; });
    $('customDeviceForm').addEventListener('submit', (event) => {
      if (event.submitter && event.submitter.value === 'cancel') return;
      event.preventDefault();
      const f = new FormData(event.currentTarget);
      const id = slug(f.get('id'));
      const kind = f.get('kind');
      const dataCount = Number(f.get('dataCount'));
      const mgmtCount = Number(f.get('mgmtCount'));
      const rate = Number(f.get('nativeRate'));
      try {
        const existing = state().graph.models[id];
        if (existing && (existing.data.count !== dataCount || existing.data.nativeRate !== rate || existing.data.interface !== f.get('interface'))) {
          throw new Error(`型号 ${id} 已有 ${existing.data.text}，不能用同一 ID 改成不同端口规格。请保留原规格或使用新的型号 ID。`);
        }
        const model = existing || {
          id, label: String(f.get('label')).trim(), kind,
          vendor: 'user-defined', family: 'custom',
          data: { count: dataCount, nativeRate: rate, interface: f.get('interface'), text: `${dataCount}×${rate}G ${f.get('interface')}` },
          management: { count: mgmtCount, interface: f.get('mgmtInterface'), text: `${mgmtCount}×独立 OOB 管理口` },
          powerCords: Number(f.get('powerCords')), source: 'User supplied custom device'
        };
        const role = f.get('role');
        const siblings = state().graph.nodes.filter(node => node.role === role).length;
        let nodeId = slug(role || 'node');
        let suffix = 1;
        if (siblings) nodeId = `${nodeId}-${siblings + 1}`;
        while (state().graph.nodes.some(node => node.id === nodeId)) { suffix += 1; nodeId = `${slug(role || 'node')}-${suffix}`; }
        const tier = role.toLowerCase();
        const y = /spine|core/.test(tier) ? 50 : /leaf/.test(tier) ? 280 : /oob|mgmt/.test(tier) ? 410 : 540;
        const x = y === 50 ? 520 + (siblings % 3) * 230
          : y === 280 ? 100 + (Math.floor(siblings / 2) % 4) * 520 + (siblings % 2) * 240
          : 120 + (siblings % 4) * 260;
        const level = Math.floor(siblings / (y === 280 ? 8 : 4));
        const drop = preset || null;
        const position = {
          x: drop ? Math.max(0, Math.round(drop.x)) : x,
          y: drop ? Math.max(0, Math.round(drop.y)) : y + level * 230
        };
        api().addNode(state().graph, { model, label: String(f.get('label')).trim(), qty: Number(f.get('qty')), role, id: nodeId, x: position.x, y: position.y });
        pushHistory();
        $('customDevice').close();
        pendingDrop = null;
        state().selected = { kind: 'custom-node', id: state().graph.nodes[state().graph.nodes.length - 1].id };
        reRender();
      } catch (error) { showError(error); }
    });
  }
  function mediaOptions(selected) {
    return Object.values(state().graph.media).map((m) => `<option value="${esc(m.id)}" ${m.id === selected ? 'selected' : ''}>${esc(m.label)}</option>`).join('') + aliases(selected);
  }
  function aliases(selected) {
    return Object.values(global.TopologyCatalog.MEDIA || {}).filter((m) => !state().graph.media[m.id]).map((m) => `<option value="${esc(m.id)}" ${m.id === selected ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  }
  function linkCableOptions(media, selected) {
    return (media.cables || []).map((c) => {
      const name = typeof c === 'string' ? c : (c.name || c.label || c.id || '');
      return `<option value="${esc(name)}" ${name === selected || (!selected && name === 'MPO-12/APC SMF' ? 'selected' : '')}>${esc(name)}</option>`;
    }).join('');
  }
  function addMedia() {
    const body = `${controlsInput('介质 ID', 'id', 'custom-800g-twin', 'required')}${controlsInput('模块名称', 'label', '800G OSFP · 2×400G', 'required')}${controlsInput('单一链路速率 Gbps', 'speed', 400, 'required type="number" min="1"')}
      <label class="pt-field"><span>一个模块支持链路数</span><select name="linksPerModule"><option value="2">2（双端口）</option><option value="1">1（单端口）</option></select></label>
      ${controlsInput('线缆及 MPO 规格（逗号分隔）', 'cables', 'MPO-8/APC SMF,MPO-12/APC SMF', 'required')}<p class="pt-help">按实际材料描述，仅用于自定义计算，不识别厂商官方选型。</p>`;
    dialog('customMedia', '添加自定义介质', body);
    $('customMediaForm').addEventListener('submit', (event) => {
      if (event.submitter && event.submitter.value === 'cancel') return;
      event.preventDefault(); const f = new FormData(event.currentTarget);
      const linksPerModule = Number(f.get('linksPerModule'));
      const medium = {
        id: slug(f.get('id')), label: f.get('label'), module: f.get('label'), family: 'custom',
        speed: Number(f.get('speed')), linksPerModule, ratio: 1 / linksPerModule,
        moduleRatio: 1 / linksPerModule, cagesPerLink: 1 / linksPerModule,
        cables: String(f.get('cables')).split(',').map(s => ({ name: s.trim() })).filter(s => s.name)
      };
      try {
        if (state().graph.media[medium.id]) throw new Error(`介质 ${medium.id} 已存在，不能默认替换已有规格；请另命名或在已有连接中选择。`);
        state().graph.media[medium.id] = medium;
        pushHistory();
        $('customMedia').close(); reRender();
      } catch (error) { showError(error); }
    });
  }
  function addLink(existing) {
    const nodes = state().graph.nodes;
    if (nodes.length < 2) { showError('建立链路前至少需要两个设备/端点节点。'); return; }
    const prior = existing ? link(existing) : null;
    const first = state().pendingSource || nodes[0].id;
    const bodies = [
      `<label class="pt-field"><span>源节点</span><select name="source">${nodes.map(n => `<option value="${esc(n.id)}" ${n.id === (prior?.source || first) ? 'selected' : ''}>${esc(n.label)}</option>`).join('')}</select></label>`,
      `<label class="pt-field"><span>目标节点（禁止自环）</span><select name="target">${nodes.map(n => `<option value="${esc(n.id)}" ${n.id === (prior?.target || nodes[1].id) ? 'selected' : ''}>${esc(n.label)}</option>`).join('')}</select></label>`,
      `<label class="pt-field"><span>介质 / 模块 <button class="pt-inline-link" type="button" id="customAddMedia">＋ 新增介质</button></span><select name="media" id="customMediaSelector">${mediaOptions(prior?.mediaId)}</select></label>`,
      controlsInput('每台源设备逻辑链路数', 'count', prior?.count || 1, 'required type="number" min="1" step="1"'),
      `<label class="pt-field"><span>匹配线缆</span><select name="cable" id="customCableSelector"></select></label>`
    ].join('');
    const id = existing ? 'customLinkEdit' : 'customLinkNew';
    dialog(id, existing ? '编辑物理连接 / 线缆' : '添加物理连接', bodies);
    const syncCable = () => {
      const m = state().graph.media[$('customMediaSelector').value] || global.TopologyCatalog.MEDIA[$('customMediaSelector').value];
      $('customCableSelector').innerHTML = linkCableOptions(m, prior?.cable);
    };
    $('customMediaSelector').addEventListener('change', syncCable); syncCable();
    $('customAddMedia').addEventListener('click', (event) => { event.preventDefault(); addMedia(); });
    $(id + 'Form').addEventListener('submit', (event) => {
      if (event.submitter && event.submitter.value === 'cancel') return;
      event.preventDefault(); const f = new FormData(event.currentTarget);
      const previous = existing ? copy(state().graph.links) : null;
      if (existing) state().graph.links = state().graph.links.filter(link => link.id !== existing);
      try {
        api().addLink(state().graph, { source: f.get('source'), target: f.get('target'), count: Number(f.get('count')), media: f.get('media'), cable: f.get('cable'), kind: (state().graph.media[f.get('media')] || global.TopologyCatalog.MEDIA[f.get('media')]).management ? 'management' : 'data' });
        pushHistory();
        $(id).close();
        selected('custom-link', state().graph.links[state().graph.links.length - 1].id);
        reRender();
      } catch (error) {
        if (previous) state().graph.links = previous;
        showError(error);
      }
    });
  }
  /* ==== 画布优先：模板托放 -> 预填规格对话框；端口拖线 -> 真实链路 ==== */
  function freeDropPoint(want) {
    const x = Math.max(0, Math.round(want.x));
    const y = Math.max(0, Math.round(want.y));
    const at = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
    const FOOTPRINT_X = 262; /* 设备卡宽 240 + 间隙；高度按卡面 ~150 + 上下端口余量 */
    const FOOTPRINT_Y = 172;
    const overlap = (px, py) => state().graph.nodes.some((node) => {
      const nx = at(node.x, 0), ny = at(node.y, 0);
      return Math.abs(px - nx) < FOOTPRINT_X && Math.abs(py - ny) < FOOTPRINT_Y;
    });
    if (!overlap(x, y)) return { x, y };
    for (let step = 1; step <= 48; step += 1) {
      const candidates = [
        { x: x + step * 34, y: y + step * 28 },
        { x: x - step * 34, y: y + step * 28 },
        { x: x + step * 34, y: y - step * 28 },
        { x: x - step * 34, y: y - step * 28 }
      ];
      const free = candidates.find((p) => p.x >= 0 && p.y >= 0 && !overlap(p.x, p.y));
      if (free) return { x: Math.round(free.x), y: Math.round(free.y) };
    }
    /* 让位失败也不阻断创建：放到下方展开的阶梯位，保证仍可见、不与现有节点同格 */
    return { x, y: y + 40 + state().graph.nodes.length * 40 };
  }
  function dropTemplate(payload) {
    if (!isCustom(state().graph)) return;
    const landed = freeDropPoint({ x: Number(payload && payload.x) || 0, y: Number(payload && payload.y) || 0 });
    pendingDrop = {
      kind: payload && payload.kind === 'endpoint' ? 'endpoint' : 'switch',
      role: String((payload && payload.role) || ''),
      x: landed.x,
      y: landed.y
    };
    addDevice();
  }
  function connectFromCanvas(sourceId, targetId) {
    if (!isCustom(state().graph)) return;
    const graph = state().graph;
    if (!sourceId || !targetId) { showError('画布拖线缺少有效的源或目标设备。'); return; }
    if (sourceId === targetId) { showError('画布拖线不能在同一个设备上自环。'); return; }
    const source = graph.nodes.find(node => node.id === sourceId);
    const target = graph.nodes.find(node => node.id === targetId);
    if (!source || !target) { showError('画布拖线端点对应的设备节点不存在。'); return; }
    state().pendingSource = sourceId;
    /* 同一节点对且同介质的连接已存在时，不允许重复建链，改为打开编辑以便核对数量 */
    const pair = (edge) => (edge.source === sourceId && edge.target === targetId) || (edge.source === targetId && edge.target === sourceId);
    const candidates = []
      .concat(Object.values(graph.media))
      .concat(Object.values(global.TopologyCatalog.MEDIA || {}));
    let accepted = null;
    for (const candidate of candidates) {
      if (!candidate || candidate.management) continue;
      const trial = copy(graph);
      try {
        api().addLink(trial, { source: sourceId, target: targetId, count: 1, media: candidate.id, kind: 'data' });
      } catch (error) { continue; }
      accepted = candidate;
      break;
    }
    if (!accepted) {
      /* 逐个介质都未能通过兼容校验：交回对话框由用户显式选择介质 */
      if (graph.links.some(pair)) addLink(graph.links.find(pair).id);
      else addLink();
      return;
    }
    const sameMedia = graph.links.find(edge => pair(edge) && edge.mediaId === accepted.id);
    if (sameMedia) {
      /* 两端之间已有同介质连接：打开编辑，避免画布拖线造成重复计数 */
      addLink(sameMedia.id);
      return;
    }
    const cables = (accepted.cables || []).map(item => typeof item === 'string' ? item : (item && (item.name || item.label || item.id)));
    const cable = cables.find(name => name === 'MPO-12/APC SMF') || cables[0];
    try {
      api().addLink(graph, { source: sourceId, target: targetId, count: 1, media: accepted.id, cable, kind: 'data' });
      pushHistory();
      const created = graph.links[graph.links.length - 1];
      selected('custom-link', created.id);
      reRender();
      if (global.BOMStudio && global.BOMStudio.toast) global.BOMStudio.toast('画布拖线已创建 1 条链路：点击连接可修改数量与介质');
    } catch (error) {
      showError(error);
      addLink();
    }
  }
  /* ==== 从“最近一次 RA 计算快照”生成可编辑自定义拓扑：设备规格与连接全部取自计算结果，不猜测 ==== */
  let raSnapshot = null;
  const RA_KIND_MAP = { appliance: 'switch' };
  function noteRaSnapshot(graph) {
    if (!graph || isCustom(graph)) return;
    try { raSnapshot = copy(graph); } catch (cause) { console.warn('RA 快照缓存失败', cause); }
  }
  function raSnapshotInfo() {
    if (!raSnapshot) return { captured: false };
    return {
      captured: true,
      projectName: raSnapshot.projectName || '',
      nodes: (raSnapshot.nodes || []).length,
      links: (raSnapshot.links || []).length,
      models: Array.from(new Set((raSnapshot.nodes || []).map((node) => node.model).filter(Boolean)))
    };
  }
  function fromRaSnapshot() {
    const snapshot = raSnapshot;
    if (!snapshot || isCustom(snapshot)) {
      showError('当前没有可用的 RA 计算快照：请先在 BOM 侧栏生成一次结果（或打开物理拓扑 RA 视图），再回到自定义设计使用此入口。');
      return null;
    }
    const catalogDevices = (global.TopologyCatalog && global.TopologyCatalog.DEVICES) || {};
    const catalogMedia = (global.TopologyCatalog && global.TopologyCatalog.MEDIA) || {};
    const base = global.BOMStudio.getResult();
    const graph = api().emptyGraph({
      projectName: `${(snapshot.projectName || base.input.projectName || '项目')} · RA 快照派生（可编辑）`,
      includeOptics: base.input.includeOptics,
      includeCabling: base.input.includeCabling
    });
    const idMap = new Map();
    const skipped = [];
    (snapshot.nodes || []).forEach((node) => {
      if (!node || !node.model || !catalogDevices[node.model]) {
        skipped.push(`${node ? node.id : '?'}（目录缺少 ${node && node.model} 的完整规格，不猜测）`);
        return;
      }
      const quantity = Number(node.qty);
      if (!Number.isFinite(quantity) || quantity < 1) {
        skipped.push(`${node.id}（台数为 ${node.qty}，本结果不含此段）`);
        return;
      }
      const device = catalogDevices[node.model];
      let modelInput = String(node.model); /* 目录型号按 ID 引用（catalog:true 自动 allowReplace），不复制规格 */
      if (!['switch', 'server', 'endpoint'].includes(device.kind)) {
        /* 防火墙等 appliance 不在自定义 kind 集合内：改记为独立 *-ra 型号（kind=switch，端口规格原样），
           不覆盖默认目录条目，来源字段披露原始类别。 */
        modelInput = copy(Object.assign({}, device, {
          id: `${device.id}-ra`,
          kind: 'switch',
          source: `RA 快照 · 原 ${device.id}（kind=${device.kind}，网络设备类）`
        }));
      }
      let id = String(node.id || node.model);
      while (graph.nodes.some((existing) => existing.id === id)) id = `${id}-x`;
      api().addNode(graph, { model: modelInput, label: String(node.label || id), qty: quantity, role: String(node.id), id, x: Number(node.x) || 40, y: Number(node.y) || 40 });
      idMap.set(node.id, id);
    });
    const skippedLinks = [];
    (snapshot.links || []).forEach((edge) => {
      const source = idMap.get(edge.source);
      const target = idMap.get(edge.target);
      if (!source || !target) {
        skippedLinks.push(`${edge.id || '?'}（端点未迁移，跳过）`);
        return;
      }
      const medium = graph.media[edge.mediaId] || catalogMedia[edge.mediaId];
      if (!medium) {
        skippedLinks.push(`${edge.id || '?'}（介质 ${edge.mediaId} 在介质目录中不可用）`);
        return;
      }
      const kind = medium.management ? 'management' : 'data';
      const attempt = (mediaInput) => api().addLink(graph, {
        source, target,
        id: edge.id || undefined,
        count: Number(edge.count) || 1,
        countMode: edge.countMode === 'total' ? 'total' : 'per-source',
        media: mediaInput,
        kind,
        label: edge.label || undefined
      });
      try {
        attempt(edge.mediaId);
      } catch (cause) {
        const message = String(cause.message || cause);
        if (message.indexOf('接口') >= 0) {
          /* 两端型号是快照给的事实：用派生介质显式声明每一端的接口/速率，仍不猜数值。
             任一端的原生速率与介质速率不一致（如 400G 介质对 10G SFP+ 端口）时拒绝迁移。 */
          const sourceModel = graph.models[(graph.nodes.find((node) => node.id === source) || {}).model];
          const targetModel = graph.models[(graph.nodes.find((node) => node.id === target) || {}).model];
          const sourceInterface = sourceModel && sourceModel.data && sourceModel.data.interface;
          const targetInterface = targetModel && targetModel.data && targetModel.data.interface;
          const sourceRate = sourceModel && sourceModel.data && Number(sourceModel.data.nativeRate);
          const targetRate = targetModel && targetModel.data && Number(targetModel.data.nativeRate);
          /* 端口原生速率须可整除为介质速率的整数倍（800G 端口承载 2×400G 模块合法）；
             非整倍（如 10G SFP+ 对 400G 介质）说明 RA 段是示意，拒绝迁移并披露。 */
          const foldable = (rate) => Number.isFinite(rate) && rate >= medium.speed && Math.abs(Math.round(rate / medium.speed) * medium.speed - rate) < 1e-6;
          if (sourceInterface && targetInterface && foldable(sourceRate) && foldable(targetRate)) {
            /* 介质 id 只允许字母/数字/._-：派生介质以“原介质-源接口-目标接口”命名，事实声明进 label */
            const iface = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
            const derivedId = `${medium.id}-${iface(sourceInterface)}-${iface(targetInterface)}`;
            /* 派生介质必须走 addLink 的“完整介质对象”通道，由引擎规范化 management 等默认值，
               绝不绕过 normalizeMedia 直接写入 graph.media。 */
            const derived = copy(Object.assign({}, medium, {
              id: derivedId,
              label: `${medium.label}（${sourceInterface} → ${targetInterface} · RA 快照端点声明）`,
              /* supported 白名单按快照命中的端点型号登记；原目录条目不动，声明出处留在 label */
              supported: Array.from(new Set([].concat(medium.supported || [], [sourceModel && sourceModel.id, targetModel && targetModel.id]).filter(Boolean))),
              source: { interface: sourceInterface },
              target: { interface: targetInterface }
            }));
            try {
              attempt(derived);
              return;
            } catch (innerCause) {
              skippedLinks.push(`${edge.id}（${String(innerCause.message || innerCause).slice(0, 80)}，已提供 ${derivedId}）`);
              return;
            }
          }
        }
        /* 自定义引擎的介质/接口/容量校验比 RA 视图更严：逐条披露拒绝原因，不整图失败 */
        skippedLinks.push(`${edge.id || `${source}→${target}`}（${message.slice(0, 80)}）`);
      }
    });
    const validation = api().validateGraph(graph);
    if (!validation.valid) {
      showError(new Error(`RA 快照转自定义未通过校验：${(validation.errors || []).slice(0, 3).join('；')}`));
      return null;
    }
    state().graph = graph;
    state().selected = null;
    state().dirty = true;
    resetHistory();
    global.PhysicalTopology._redraw();
    const skippedText = skipped.length
      ? `跳过 ${skipped.length} 个节点：${skipped.slice(0, 3).join('、')}${skipped.length > 3 ? '…' : ''}。`
      : '';
    /* 拒绝原因按类别聚合披露：端点未迁移 / 管理口预算 / 笼位预算 / 接口组合 / 速率 / 自环 */
    const categories = [
      ['端点未迁移', '端点'],
      ['管理口预算超限', '管理口需求'],
      ['笼位预算超限', '笼位需求'],
      ['接口或速率不兼容', ['接口', '介质速率']],
      ['RA 自环示意', '自环']
    ];
    const buckets = categories.map(([label, needles]) => {
      const hits = skippedLinks.filter((item) => (Array.isArray(needles) ? needles : [needles]).some((needle) => item.indexOf(needle) >= 0));
      return hits.length ? `${label} ${hits.length} 条` : '';
    }).filter(Boolean);
    const otherSkipped = skippedLinks.length - categories.reduce((sum, [, needles]) => sum + skippedLinks.filter((item) => (Array.isArray(needles) ? needles : [needles]).some((needle) => item.indexOf(needle) >= 0)).length, 0);
    if (otherSkipped > 0) buckets.push(`其他 ${otherSkipped} 条`);
    const skippedLinkText = buckets.length
      ? `连接未迁移 ${skippedLinks.length} 条——${buckets.join('；')}。示例：${skippedLinks.slice(0, 2).join('；')}。`
      : '全部可迁移连接均已迁移。';
    $('ptValidation').innerHTML = `<div class="pt-valid"><span>已从 RA 计算快照生成可编辑拓扑：${idMap.size} 设备 / ${graph.links.length} 连接。${skippedText}${skippedLinkText}<br>跳过即披露：不把 RA 的示意段、无目录真值或不合规组合写成物理事实。编辑后仍需「校验并保存到 BOM」；此后属于用户自定义拓扑，不再代表 RA 视图。</span><button class="pt-link-button" data-action="preview" type="button">预览 BOM</button></div>`;
    if (global.BOMStudio && global.BOMStudio.toast) global.BOMStudio.toast(`已导入 RA 快照：${idMap.size} 设备 / ${graph.links.length} 连接`);
    return graph;
  }
  function editNode(id) {
    const node = item(id); if (!node) return;
    const spec = model(node);
    const body = `${controlsInput('显示名称', 'label', node.label, 'required')}${controlsInput('节点数量', 'qty', node.qty, 'required type="number" min="1" step="1"')}${controlsInput('画布 x', 'x', node.x, 'required type="number" min="0"')}${controlsInput('画布 y', 'y', node.y, 'required type="number" min="0"')}
      <div class="pt-model-card"><b>${esc(spec.label)}</b><span>${esc(spec.data.text)}</span><span>${esc(spec.management.text)}</span><small>部件型号不可直接在此处替换；可以删除此节点的连接，再新建节点。</small></div>`;
    dialog('customNodeEdit', '编辑节点属性', body);
    $('customNodeEditForm').addEventListener('submit', (event) => {
      if (event.submitter && event.submitter.value === 'cancel') return;
      event.preventDefault(); const f = new FormData(event.currentTarget);
      try {
        const after = Object.assign({}, node, { label: String(f.get('label')).trim(), qty: Number(f.get('qty')), x: Number(f.get('x')), y: Number(f.get('y')) });
        state().graph.nodes = state().graph.nodes.map(n => n.id === id ? after : n);
        pushHistory();
        state().selected = { kind: 'custom-node', id };
        $('customNodeEdit').close(); reRender();
      } catch (error) { showError(error); }
    });
  }
  function removeNode(id) {
    if (!window.confirm('删除此节点及与其相关的所有连接？')) return;
    state().graph.nodes = state().graph.nodes.filter(n => n.id !== id);
    state().graph.links = state().graph.links.filter(l => l.source !== id && l.target !== id);
    state().selected = null;
    pushHistory();
    reRender();
  }
  function removeLink(id) {
    if (!window.confirm('删除这条连接及对应物料？')) return;
    state().graph.links = state().graph.links.filter(l => l.id !== id);
    state().selected = null;
    pushHistory();
    reRender();
  }
  function showDetails() {
    const s = state().selected;
    if (s.kind === 'custom-link') addLink(s.id); else if (s.kind === 'custom-node') editNode(s.id);
  }
  function graphModelPicker(name) {
    const options = state().graph.nodes.map(n => `<option value="${esc(n.id)}" ${state().pendingSource === n.id ? 'selected' : ''}>${esc(n.label)}</option>`).join('');
    return `<label class="pt-field"><span>${esc(name)}</span><select id="customLinkFrom">${options}</select></label>`;
  }
  function render() {
    $('ptInspector').innerHTML = '';
    const graph = state().graph;
    if (!$('customCanvas')) {
      $('ptNetworks').innerHTML = '<div class="pt-custom-canvas" id="customCanvas" tabindex="0" role="group" aria-label="自定义物理拓扑画布"></div>';
    }
    $('ptSubtitle').textContent = `${graph.projectName} · 用户自定义 · ${graph.nodes.length} 节点 / ${graph.links.length} 连接`;
    if (global.X6Integration) {
      const selected = state().selected;
      const api = global.X6Integration.render(graph, { selected: selected ? { kind: selected.kind === 'custom-link' || selected.kind === 'edge' ? 'edge' : 'node', id: selected.id } : null });
      if (api) return;
    }
    if (global.FabricCanvas) {
      const sheet = global.FabricCanvas.render(graph, { selected: state().selected, interactive: true, viewport: drag && drag.viewport });
      const canvas = $('customCanvas');
      canvas.className = 'fc-viewport';
      canvas.innerHTML = sheet.markup;
      const validation = api().validateGraph(graph);
      $('ptValidation').innerHTML = validation.valid
        ? `<div class="pt-valid"><span>自定义资源与连接已通过端口与介质校验，可保存生成 BOM。</span><button class="pt-link-button" data-action="preview" type="button">预览 BOM</button></div>`
        : `<div class="pt-errors"><strong>自定义草稿校验：</strong>${validation.errors.map(e => `<div>• ${esc(e)}</div>`).join('')}</div>`;
      document.querySelector('.pt-explain').innerHTML = '<b>自定义拓扑图纸</b><span>上层设备、Leaf Pair、服务器与实际链路。点击设备/连线编辑，拖动节点只改变图纸位置；保存时按真实端口和介质生成 BOM。</span>';
      document.querySelector('.pt-footer span:first-child').textContent = '设备前板与端口为示意，不是逐端口施工分配图；实际数量以图数据和 BOM 为准。';
      $('ptInspector').innerHTML = customInspector();
      bindCustomCanvas();
      return;
    }
    $('ptHeaderState').innerHTML = '<span class="pt-badge warning">用户自定义 · 非 NV RA</span>';
    document.querySelector('.pt-explain').innerHTML = '<b>自定义设计规则</b><span>填写真实设备端口与接口，再连接源/目标节点并选择模块与线缆。每台源/目的设备单独向上取整并校验笼位与管理口。拖动节点只改变位置；保存后同步 BOM。</span>';
    document.querySelector('.pt-footer span:first-child').textContent = '自定义拓扑 · 可新增/编辑/删除节点和连接、拖动节点与导入 JSON · NV RA 工具不参与自定义决策';
    let width = Math.max(940, ...graph.nodes.map(n => n.x + 246));
    let height = Math.max(500, ...graph.nodes.map(n => n.y + 140));
    const devices = graph.nodes.map((node) => {
      const dev = model(node), type = dev.kind === 'switch' ? 'switch' : 'endpoint';
      return `<article class="pt-custom-node ${type} ${state().selected?.id === node.id ? 'selected' : ''}" data-node-id="${esc(node.id)}" style="left:${node.x}px;top:${node.y}px" tabindex="0"><header><b>${esc(node.label)}</b><small>${node.qty} 台 · ${esc(node.role || type)}</small></header><strong>${esc(node.model)}</strong><footer>${esc(dev.data.text)}<br>${esc(dev.management.text)}</footer></article>`;
    }).join('');
    const lines = graph.links.map((edge) => {
      const source = item(edge.source), target = item(edge.target), x1 = source.x + 214, y1 = source.y + 53, x2 = target.x, y2 = target.y + 53;
      const bend = Math.max(35, Math.abs(x2 - x1) * .35);
      const d = `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
      const label = `${edge.count}×${state().graph.media[edge.mediaId].speed}G`;
      return `<g class="pt-custom-link ${edge.id === state().selected?.id ? 'selected' : ''}" data-link-id="${esc(edge.id)}" tabindex="0" role="button" aria-label="${esc(label)}，${esc(source.label)} 到 ${esc(target.label)}"><path class="pt-link-hit" d="${d}"/><path class="pt-link-line" d="${d}"/><text class="pt-link-label" x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 7}" text-anchor="middle">${label}</text></g>`;
    }).join('');
    const validation = api().validateGraph(graph);
    $('ptValidation').innerHTML = validation.valid
      ? `<div class="pt-valid"><span>自定义资源与连接已通过基础校验，可以保存生成 BOM。</span><button class="pt-link-button" data-action="preview" type="button">预览 BOM</button></div>`
      : `<div class="pt-errors"><strong>自定义草稿校验：</strong>${validation.errors.map(e => `<div>• ${esc(e)}</div>`).join('')}</div>`;

    $('ptRevision').textContent = `CUSTOM · ${state().dirty ? '未保存草稿' : '已保存'} · 源：用户输入`;
    $('customCanvas').style.width = `${width}px`; $('customCanvas').style.height = `${height}px`;
    $('customCanvas').innerHTML = `<svg class="pt-custom-links" width="${width}" height="${height}" role="group" aria-label="自定义拓扑连接">${lines}</svg>${devices}`;
    $('ptInspector').innerHTML = customInspector();
    bindCustomCanvas();
  }
  function customInspector() {
    const s = state().selected;
    if (!s || !['custom-node', 'custom-link'].includes(s.kind)) return `<div class="pt-inspector-eyebrow">CUSTOM DESIGN</div><h3>从设备生成 BOM</h3><p class="pt-help">① 添加带实际端口规格的设备<br>② 源节点 → 目标节点 → 选择模块与线缆<br>③ 校验后保存至项目 BOM<br><br>点击节点编辑属性或拖动位置；点击连接编辑、删除线缆或查看介质。</p>`;
    if ((s.kind === 'custom-node' && !item(s.id)) || (s.kind === 'custom-link' && !link(s.id))) return `<div class="pt-inspector-eyebrow">CUSTOM DESIGN</div><h3>选择节点或连接</h3><p class="pt-help">当前选择已不存在。请在图中选择一个节点或连接。</p>`;
    if (s.kind === 'custom-link') {
      const e = link(s.id), medium = state().graph.media[e.mediaId], d = api().validateGraph(state().graph).links.find(l => l.id === e.id);
      return `<div class="pt-inspector-eyebrow">LINK / 介质与线缆</div><h3>${esc(item(e.source).label)} → ${esc(item(e.target).label)}</h3><div class="pt-model-card"><b>${esc(medium.label)}</b><span>${medium.speed}G / ${medium.linksPerModule} 链路每模块</span><span>${esc(e.cable || '未声明线缆')}</span><small>源模块 ${d.source.modules} 个 / 目标模块 ${d.target.modules} 个<br>合计 ${d.linkTotal} 条链路</small></div><button class="btn btn-primary pt-full-button" data-action="edit-link">编辑连接</button><button class="btn btn-ghost pt-full-button" data-action="material">查看线缆 / 模块说明</button>`;
    }
    const node = item(s.id), spec = model(node);
    return `<div class="pt-inspector-eyebrow">CUSTOM DEVICE</div><h3>${esc(node.label)}</h3><p class="pt-help">${esc(node.role || node.kind)}</p><div class="pt-model-card"><b>${esc(spec.label)}</b><span>${esc(spec.data.text)}</span><span>${esc(spec.management.text)}</span><span>电源线 ${spec.powerCords} 根 / 台</span></div><button class="btn btn-primary pt-full-button" data-action="edit-node">编辑节点</button><button class="btn btn-ghost pt-full-button" data-action="delete-node">删除节点及连接</button>`;
  }
  function bindCustomCanvas() {
    const canvas = $('customCanvas');
    function point(event) {
      const svg = $('fcCanvas');
      if (!svg) return { x: event.clientX, y: event.clientY };
      const p = svg.createSVGPoint(); p.x = event.clientX; p.y = event.clientY;
      return p.matrixTransform(svg.getScreenCTM().inverse());
    }
    canvas.onpointerdown = (event) => {
      const target = event.target.closest('[data-node-id]'); if (!target) return;
      const node = item(target.dataset.nodeId); if (!node) return;
      const p = point(event);
      drag = { id: node.id, dx: p.x - node.x, dy: p.y - node.y, startX: p.x, startY: p.y, moved: false,
        viewport: { width: Number($('fcCanvas').getAttribute('width')), height: Number($('fcCanvas').getAttribute('height')), viewBox: $('fcCanvas').getAttribute('viewBox') } };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    canvas.onpointermove = (event) => {
      if (!drag || !item(drag.id)) return;
      const p = point(event);
      if (!drag.moved && Math.hypot(p.x - drag.startX, p.y - drag.startY) < 3) return;
      drag.moved = true;
      const node = item(drag.id);
      node.x = Math.max(0, Math.round((p.x - drag.dx) / 10) * 10);
      node.y = Math.max(0, Math.round((p.y - drag.dy) / 10) * 10);
      state().dirty = true;
      global.PhysicalTopology._redraw();
    };
    canvas.onpointerup = () => {
      const finished = drag; drag = null;
      if (finished && !finished.moved) selected('custom-node', finished.id);
      else if (finished && finished.moved) global.PhysicalTopology._redraw();
    };
    canvas.onpointercancel = () => { drag = null; global.PhysicalTopology._redraw(); };
  }
  function showCustomMaterial() {
    const selected = state().selected;
    if (!selected || selected.kind !== 'custom-link') return;
    const edge = link(selected.id), v = api().validateGraph(state().graph).links.find(entry => entry.id === edge.id);
    if (!v) return;
    $('ptMaterialBody').innerHTML = `<div class="pt-material-tag">${esc(v.media.label)}</div><p>用户自定义连接的物理介质与数量。</p><div class="pt-material-grid"><div><span>源 → 目的</span><b>${esc(item(edge.source).label)} → ${esc(item(edge.target).label)}</b></div><div><span>速率 / 双端口</span><b>${v.media.speed}G × ${v.media.linksPerModule} 链路/模块</b></div><div><span>当前线缆</span><b>${esc(edge.cable || '未声明')}</b></div><div><span>源模块</span><b>${v.source.modules} 个</b></div><div><span>目标模块</span><b>${v.target.modules} 个</b></div><div><span>链路合计</span><b>${v.linkTotal} 条</b></div></div><p class="pt-small-note">源、目的端分别按每台设备向上取整；结果以你提供的端口和介质规格为准，不自动替换厂商物料。</p>`;
    $('ptMaterialDialog').showModal();
  }
  async function importTopology(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return showError('导入文件超过 2MB，请按网络分区/域拆分后重试。');
    try {
      const raw = await file.text();
      const graph = api().normalizeGraph(JSON.parse(raw));
      state().graph = graph;
      state().selected = null;
      state().dirty = true;
      state().restored = false;
      pushHistory();
      global.PhysicalTopology._redraw();
    } catch (error) { showError(`拓扑 JSON 导入失败：${error.message}`); }
  }
  document.addEventListener('change', async (event) => { if (event.target.id === 'ptTopologyImport') await importTopology(event.target.files && event.target.files[0]); });

  function exportSvg() {
    if (global.FabricCanvas) return global.FabricCanvas.exportSvg(state().graph, { selected: state().selected });
    const graph = state().graph;
    const lines = $('customCanvas').querySelector('svg');
    const maxWidth = Math.max(950, ...graph.nodes.map(n => n.x + 245));
    const height = Math.max(500, ...graph.nodes.map(n => n.y + 145));
    const cards = graph.nodes.map((node) => {
      const spec = model(node);
      return `<g transform="translate(${node.x},${node.y})"><rect width="214" height="106" rx="11" fill="#17263a" stroke="${spec.kind === 'switch' ? '#54f0b8' : '#5ad7ff'}"/><text x="12" y="20" fill="#f2f4fd" font-size="11">${esc(node.label)}</text><text x="12" y="43" fill="#54f0b8" font-size="13">${esc(spec.label)}</text><text x="174" y="20" fill="#a77bff" font-size="11">${node.qty} 台</text><text x="12" y="71" fill="#b4c5e1" font-size="9">${esc(spec.data.text)}</text><text x="12" y="91" fill="#b4c5e1" font-size="8">${esc(spec.management.text)}</text></g>`;
    }).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${maxWidth}" height="${height + 95}" viewBox="0 0 ${maxWidth} ${height + 95}"><title>${esc(graph.projectName)}</title><style>text{font-family:sans-serif}.pt-link-hit{fill:none;stroke:transparent;stroke-width:16}.pt-link-line{fill:none;stroke:#90a9e0;stroke-width:1.3}.pt-link-label{fill:#5ad7ff;font-size:9px}</style><rect width="100%" height="100%" fill="#080f1c"/><text x="18" y="30" fill="#54f0b8" font-size="15">${esc(graph.projectName)} · 自定义物理拓扑</text><text x="18" y="53" fill="#b4c5e1" font-size="10">${graph.nodes.length} 节点 · ${graph.links.length} 连接 · 用户输入，不是 NV RA 自动配置</text><g transform="translate(0,70)">${lines ? lines.innerHTML : ''}${cards}</g></svg>`;
  }
  function exportResult() {
    const snapshot = { schema: 'physical-topology-v1', mode: 'custom', custom: true, graph: state().graph, validation: api().validateGraph(state().graph) };
    return snapshot;
  }
  function download(kind) {
    const content = kind === 'svg' ? exportSvg() : JSON.stringify(exportResult(), null, 2);
    const url = URL.createObjectURL(new Blob([content], { type: kind === 'svg' ? 'image/svg+xml;charset=utf-8' : 'application/json;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `custom-topology.${kind}`; document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function handleAction(event) {
    const action = event.target.closest('[data-action]');
    if (!action) {
      const nodeTarget = event.target.closest('[data-node-id]');
      const linkTarget = event.target.closest('[data-link-id]');
      if (nodeTarget) selected('custom-node', nodeTarget.dataset.nodeId);
      else if (linkTarget) selected('custom-link', linkTarget.dataset.linkId);
      return;
    }
    const id = action.dataset.action;
    if (id === 'export-json') return download('json');
    if (id === 'export-svg') return download('svg');
    if (id === 'add-node') return addDevice();
    if (id === 'add-link') return addLink();
    if (id === 'add-media') return addMedia();
    if (id === 'import-topology') return $('ptTopologyImport').click();
    if (id === 'material') return showCustomMaterial();
    if (id === 'edit-node') return state().selected && editNode(state().selected.id);
    if (id === 'edit-link') return state().selected && addLink(state().selected.id);
    if (id === 'delete-node') return state().selected && removeNode(state().selected.id);
    if (id === 'delete-link') return state().selected && removeLink(state().selected.id);
    if (id === 'preview') return preview();
    if (id === 'save') return save();
    if (id === 'undo') return undo();
    if (id === 'redo') return redo();
    if (id === 'seed-from-result') return fromRaSnapshot();
    if (id === 'toggle-plain-display') return togglePlainDisplay();
    if (id === 'drop-template' && event) {
      const node = event.target.closest ? event.target.closest('[data-template-kind]') : null;
      if (node) return dropTemplate({ kind: node.dataset.templateKind });
      return;
    }
    const node = event.target.closest('[data-node-id]');
    if (node) { selected('custom-node', node.dataset.nodeId); return; }
    const edge = event.target.closest('[data-link-id]');
    if (edge) { selected('custom-link', edge.dataset.linkId); }
  }
  document.addEventListener('keydown', (event) => {
    if (!isCustom(state().graph) || ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && ['z', 'Z'].includes(event.key)) {
      event.preventDefault();
      undo() || global.BOMStudio?.toast?.('没有可撤销的图模型变更');
      return;
    }
    if (((event.ctrlKey || event.metaKey) && event.shiftKey && ['z', 'Z'].includes(event.key)) || ((event.ctrlKey || event.metaKey) && ['y', 'Y'].includes(event.key))) {
      event.preventDefault();
      redo() || global.BOMStudio?.toast?.('没有可重做的图模型变更');
      return;
    }
    if (!['Enter', ' '].includes(event.key)) return;
    const target = event.target.closest('[data-node-id], [data-link-id]');
    if (target) { event.preventDefault(); selected(target.dataset.nodeId ? 'custom-node' : 'custom-link', target.dataset.nodeId || target.dataset.linkId); }
  });
  global.TopologyDesigner = { isCustom, empty, build, preview, save, render, renderInspector: customInspector, handleAction, exportResult, exportSvg, undo, redo, canUndo, canRedo, dropTemplate, connectFromCanvas, noteRaSnapshot, raSnapshotInfo, fromRaSnapshot, plainDisplay, togglePlainDisplay };
})(window);
