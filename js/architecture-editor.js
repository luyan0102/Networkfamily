/* Architecture editor: source inputs or explicit device overrides -> engine -> BOM. */
(function (global) {
  'use strict';
  const A = global.BOMArchitecture;
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const state = {
    initialized: false,
    editing: true,
    overrides: { roce: {}, ib: {} },
    key: null,
    previewTimer: null,
    preview: null,
    changes: [],
    appGroups: []
  };

  function scope(type) { return type || global.BOMStudio.getForm().networkType || 'roce'; }
  function count(type) { return Object.keys(state.overrides[scope(type)] || {}).length; }
  function prepareInput(form) {
    return { ...form, architectureOverrides: { ...(state.overrides[scope(form.networkType)] || {}) } };
  }
  function sourceKey(key) { return ['racks', 'hpsServers', 'appServers'].includes(key); }
  function currentValue(result, key) {
    if (key === 'racks') return result.input.racks;
    if (key === 'hpsServers') return result.converged.hpsQty;
    if (key === 'appServers') return result.converged.appQty;
    return A.readPath(result, A.NODES[key].path);
  }
  function title(key) {
    return ({ racks: 'GB300 NVL72 机柜', hpsServers: 'HPS 服务器', appServers: '普通服务器接入' })[key] || A.NODES[key].label;
  }
  function autoValue(result, key) {
    if (sourceKey(key)) return currentValue(result, key);
    return result.architectureAuto[key];
  }
  function numeric(field) {
    if (!field || field.value.trim() === '') return null;
    const value = Number(field.value);
    return Number.isFinite(value) ? value : null;
  }
  function validNumber(value, min, max) { return Number.isInteger(value) && value >= min && value <= max; }

  function init() {
    if (state.initialized || !global.BOMStudio) return;
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) sidebar.insertAdjacentHTML('beforeend', '<a class="mobile-results-jump" href="#main">查看架构与 BOM 结果 ↓</a>');
    // The logical diagram that used to host these controls was retired. Everything
    // below must work without it: guard each legacy anchor and always create the
    // dialog, otherwise open() has no dialog to fill.
    const actions = document.querySelector('.architecture-primary-controls') || document.querySelector('.diagram-actions');
    if (actions) {
      actions.insertAdjacentHTML('afterbegin', `
        <button class="btn btn-edit-topology" id="editTopologyBtn" type="button" aria-pressed="true">✎ 完成编辑</button>
        <button class="btn btn-ghost btn-small reset-architecture" id="resetArchitectureBtn" type="button" hidden>恢复 RA 自动</button>`);
    }
    const diagram = $('diagram');
    if (diagram && diagram.parentElement) diagram.parentElement.insertAdjacentHTML('beforebegin', `
      <div class="architecture-status" id="architectureStatus" role="status">
        <span class="arch-mode-icon">✎</span>
        <span id="architectureStatusText">点击带 ✎ 的节点，编辑后同步重算 BOM；人工覆盖与 RA 标准行分开标记。</span>
        <span class="arch-status-badges" id="architectureBadges"></span>
      </div>`);
    if (!$('architectureDialog')) document.body.insertAdjacentHTML('beforeend', `
      <dialog class="architecture-dialog" id="architectureDialog" aria-labelledby="architectureDialogTitle">
        <form method="dialog" id="architectureForm">
          <div class="arch-dialog-head">
            <div><span class="eyebrow">ARCHITECTURE EDITOR</span><h2 id="architectureDialogTitle"></h2><p id="architectureDialogSubtitle"></p></div>
            <button class="icon-btn" type="button" data-close aria-label="关闭编辑器">×</button>
          </div>
          <div class="arch-edit-fields" id="architectureFields"></div>
          <div class="arch-validation" id="architectureValidation" role="alert" hidden></div>
          <div class="arch-preview" aria-live="polite">
            <div class="arch-preview-title"><span>BOM 影响预览</span><b id="architectureChangeCount"></b></div>
            <div id="architecturePreviewList"></div>
            <div id="architecturePreviewWarnings"></div>
          </div>
          <div class="arch-dialog-foot">
            <button class="btn btn-ghost" id="architectureRestoreBtn" type="button" hidden>恢复此节点自动值</button>
            <span class="arch-revision" id="architectureRevision"></span>
            <button class="btn btn-ghost" type="button" data-close>取消</button>
            <button class="btn btn-primary" id="architectureApplyBtn" type="submit">应用并更新 BOM</button>
          </div>
        </form>
      </dialog>`);

    $('editTopologyBtn')?.addEventListener('click', () => {
      state.editing = !state.editing;
      refresh(global.BOMStudio.getResult());
    });
    $('resetArchitectureBtn')?.addEventListener('click', () => {
      state.overrides[scope()] = {};
      global.BOMStudio.refresh();
      global.BOMStudio.toast('当前网络方案已恢复 RA 自动计算');
    });
    document.addEventListener('click', (event) => {
      const node = event.target.closest('.topo-node[data-node-key]');
      if (node && state.editing) { event.preventDefault(); open(node.dataset.nodeKey); }
    });
    document.addEventListener('keydown', (event) => {
      const node = event.target.closest && event.target.closest('.topo-node[data-node-key]');
      if (node && state.editing && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault(); event.stopPropagation(); open(node.dataset.nodeKey);
      }
    });
    $('architectureDialog').addEventListener('click', (event) => {
      if (event.target.closest('[data-close]')) close();
    });
    $('architectureForm').addEventListener('submit', (event) => {
      event.preventDefault(); apply();
    });
    $('architectureRestoreBtn').addEventListener('click', restoreCurrent);
    $('architectureFields').addEventListener('input', (event) => {
      if (event.target.matches('.app-remove')) return;
      schedulePreview();
    });
    $('architectureFields').addEventListener('change', (event) => {
      // Numeric input already triggers preview on input; its blur/change must
      // not disable the Apply button between pointer-down and pointer-up.
      if (event.target.matches('select')) schedulePreview();
    });
    $('architectureFields').addEventListener('click', (event) => {
      const remove = event.target.closest('.app-remove');
      if (remove && state.appGroups.length > 1) {
        state.appGroups.splice(Number(remove.dataset.index), 1);
        renderAppFields(); schedulePreview();
      }
      if (event.target.closest('#architectureAddApp')) {
        readAppFields(); state.appGroups.push({ form: '100Gx2', qty: 32 });
        renderAppFields(); schedulePreview();
      }
    });
    state.initialized = true;
    refresh(global.BOMStudio.getResult());
  }

  function refresh(result) {
    if (!state.initialized || !result) return;
    hydrate(result);
    const type = scope(result.networkType);
    const total = count(type);
    document.querySelector('.architecture-primary-controls')?.classList.toggle('architecture-editing', state.editing);
    if ($('editTopologyBtn')) {
      $('editTopologyBtn').textContent = state.editing ? '✎ 完成编辑' : '✎ 编辑架构';
      $('editTopologyBtn').setAttribute('aria-pressed', state.editing ? 'true' : 'false');
    }
    if ($('resetArchitectureBtn')) $('resetArchitectureBtn').hidden = total === 0;
    if ($('resetArchitectureBtn')) $('resetArchitectureBtn').textContent = `恢复 RA 自动${total ? `（${total}）` : ''}`;
    if ($('architectureBadges')) $('architectureBadges').innerHTML = total
      ? `<span class="arch-manual-chip">${total} 项人工覆盖</span><span class="arch-sync-chip">↻ BOM 已联动</span>`
      : '<span class="arch-auto-chip">RA 自动</span>';
    document.querySelectorAll('.topo-node[data-node-key]').forEach((node) => {
      node.setAttribute('tabindex', state.editing ? '0' : '-1');
      node.setAttribute('aria-hidden', state.editing ? 'false' : 'true');
    });
    document.querySelectorAll('.topology-svg').forEach((svg) => {
      svg.setAttribute('aria-label', `网络架构拓扑，revision ${result.revision}，${total} 项人工覆盖`);
    });
  }

  function open(key) {
    const result = global.BOMStudio.getResult();
    if (!result || !result.valid) return;
    if (!A.NODES[key] && !sourceKey(key)) return;
    state.key = key;
    const isSource = sourceKey(key);
    const pinned = !isSource && state.overrides[scope(result.networkType)][key] !== undefined;
    $('architectureDialogTitle').textContent = title(key);
    $('architectureDialogSubtitle').textContent = isSource
      ? '修改设计输入，自动推导相关网络容量与 BOM。'
      : `RA 自动 ${fmt(autoValue(result, key))} 台 · ${pinned ? '当前已固定为人工覆盖' : '当前跟随架构规则'}`;
    $('architectureRestoreBtn').hidden = !pinned;
    $('architectureRestoreBtn').textContent = `恢复自动 ${fmt(autoValue(result, key))} 台`;
    if (key === 'appServers') {
      state.appGroups = global.BOMStudio.getAppGroups();
      renderAppFields();
    } else {
      const current = currentValue(result, key);
      const max = key === 'racks' ? (result.networkType === 'ib' ? 576 : 1792) : (key === 'hpsServers' ? 20000 : 100000);
      const min = key === 'racks' && result.networkType === 'ib' ? 16 : (key === 'racks' ? 1 : 0);
      $('architectureFields').innerHTML = `
        <label class="arch-number-field"><span>${isSource ? '设计数量' : '人工固定数量'}<small>${key === 'racks' ? '柜' : '台'} · 0 至 ${fmt(max)} 的整数</small></span>
          <input id="architectureNumber" type="number" min="${min}" max="${max}" step="1" value="${current}" required />
        </label>
        ${key === 'racks' ? '<p class="arch-field-note">设计点仍按当前网络方案取整；上层设备可另行人工固定。</p>' : ''}
        ${key === 'hpsServers' ? portFormField(result.input.hpsPortForm) : ''}`;
    }
    if (!$('architectureDialog').open) $('architectureDialog').showModal();
    schedulePreview(0);
  }

  function portFormField(current) {
    return `<label class="arch-select-field"><span>端口形态</span><select id="architectureHpsForm">
      <option value="400Gx2" ${current === '400Gx2' ? 'selected' : ''}>2×400G</option>
      <option value="400Gx4" ${current === '400Gx4' ? 'selected' : ''}>4×400G</option>
      <option value="200Gx4" ${current === '200Gx4' ? 'selected' : ''}>4×200G</option>
      </select></label>`;
  }

  function renderAppFields() {
    const options = Object.values(global.BOMEngine.PORT_FORMS).map((port) => `<option value="${port.id}">${port.label}</option>`).join('');
    $('architectureFields').innerHTML = `<div class="arch-app-groups">${state.appGroups.map((group, index) => `
      <div class="arch-app-row">
        <select class="app-form" aria-label="第 ${index + 1} 组端口形态">${options.replace(`value="${group.form}"`, `value="${group.form}" selected`)}</select>
        <label><input class="app-qty" type="number" min="0" max="20000" step="1" value="${group.qty}" aria-label="第 ${index + 1} 组服务器数量" /><span>台</span></label>
        <button class="btn btn-ghost app-remove" type="button" data-index="${index}" ${state.appGroups.length <= 1 ? 'disabled' : ''} aria-label="删除第 ${index + 1} 组">×</button>
      </div>`).join('')}</div>
      <button class="arch-add-group" type="button" id="architectureAddApp">＋ 添加服务器类型</button>
      <p class="arch-field-note">RA 控制节点仍单独预留容量；这里的普通服务器组为额外接入需求。</p>`;
  }

  function readAppFields() {
    state.appGroups = [...$('architectureFields').querySelectorAll('.arch-app-row')].map((row) => ({
      form: row.querySelector('.app-form').value,
      qty: Math.max(0, Math.min(20000, numeric(row.querySelector('.app-qty')) || 0))
    }));
    return state.appGroups;
  }

  function close() {
    clearTimeout(state.previewTimer);
    if ($('architectureDialog').open) $('architectureDialog').close();
  }

  function schedulePreview(delay) {
    clearTimeout(state.previewTimer);
    $('architectureApplyBtn').disabled = true;
    $('architectureChangeCount').textContent = '计算中…';
    state.previewTimer = setTimeout(preview, delay === undefined ? 80 : delay);
  }

  function preview() {
    const result = global.BOMStudio.getResult();
    const key = state.key;
    if (!result || !key) return;
    let input = prepareInput(global.BOMStudio.getForm());
    let fieldError = '';
    if (key === 'appServers') {
      const groups = readAppFields();
      if (groups.some((group) => group.qty < 0 || group.qty > 20000)) fieldError = '每组数量应为 0–20,000 的整数。';
      input.appServerGroups = groups;
    } else {
      const value = numeric($('architectureNumber'));
      const min = Number($('architectureNumber').min), max = Number($('architectureNumber').max);
      if (!validNumber(value, min, max)) fieldError = `请输入 ${fmt(min)}–${fmt(max)} 范围内的整数。`;
      if (key === 'racks') input.racks = value;
      else if (key === 'hpsServers') {
        input.hpsServers = value;
        input.hpsPortForm = $('architectureHpsForm').value;
      } else input.architectureOverrides[key] = value;
    }
    const validation = $('architectureValidation');
    validation.hidden = !fieldError;
    validation.textContent = fieldError;
    const engine = result.networkType === 'ib' ? global.BOMEngineIB : global.BOMEngine;
    state.preview = fieldError ? null : engine.calculate(input);
    if (state.preview && !state.preview.valid) {
      validation.hidden = false;
      validation.textContent = state.preview.errors.join('；');
    }
    state.changes = state.preview && state.preview.valid ? A.diffBom(result, state.preview) : [];
    const applyBtn = $('architectureApplyBtn');
    applyBtn.disabled = !state.preview || !state.preview.valid || Boolean(fieldError);
    renderPreview(result);
  }

  function renderPreview(before) {
    const result = state.preview;
    $('architectureChangeCount').textContent = result && result.valid ? `${state.changes.length} 行变化` : '未提交';
    $('architectureRevision').textContent = `Current design rev.${before.revision}`;
    if (!result || !result.valid) {
      $('architecturePreviewList').innerHTML = '<p class="arch-empty">修正输入后可预览变更；上一个有效 BOM 不会被覆盖。</p>';
      $('architecturePreviewWarnings').innerHTML = '';
      return;
    }
    const visible = state.changes.slice(0, 6);
    $('architecturePreviewList').innerHTML = visible.length ? visible.map((change) => `
      <div class="arch-diff-row"><span><small>${esc(change.category)}</small>${esc(change.model)}</span>
      <b>${change.before === null ? '—' : fmt(change.before)} <i>→</i> ${change.after === null ? '—' : fmt(change.after)} <small>${esc(change.unit)}</small></b></div>`).join('')
      : '<p class="arch-empty">数量未变化；可将此节点固定为人工值，或取消编辑。</p>';
    if (state.changes.length > visible.length) $('architecturePreviewList').innerHTML += `<p class="arch-field-note">另有 ${state.changes.length - visible.length} 行变化，应用后可在 BOM 清单中查看。</p>`;
    const warnings = (result.warnings || []).filter((warning) => /人工|容量|端口|Common Core|外推/.test(warning)).slice(0, 3);
    $('architecturePreviewWarnings').innerHTML = warnings.map((warning) => `<p class="arch-preview-warning">⚠ ${esc(warning)}</p>`).join('');
  }

  function apply() {
    if (!state.preview || !state.preview.valid) return;
    const key = state.key;
    const source = {};
    if (key === 'appServers') source.appServerGroups = readAppFields();
    else if (sourceKey(key)) {
      const value = numeric($('architectureNumber'));
      source[key] = value;
      if (key === 'hpsServers') source.hpsPortForm = $('architectureHpsForm').value;
    } else state.overrides[scope(state.preview.networkType)][key] = numeric($('architectureNumber'));
    const changes = state.changes.length;
    close();
    const result = sourceKey(key) ? global.BOMStudio.applySource(source) : global.BOMStudio.refresh();
    global.BOMStudio.toast(`${title(key)}已更新，${changes} 行 BOM 已同步重算${result.valid ? '' : '；当前架构无效'}`);
  }

  function restoreCurrent() {
    if (!state.key || sourceKey(state.key)) return;
    delete state.overrides[scope()][state.key];
    close();
    global.BOMStudio.refresh();
    global.BOMStudio.toast(`${title(state.key)}已恢复 RA 自动计算`);
  }

  function hydrate(result) {
    if (!result || typeof result !== 'object') return;
    const type = result.networkType || scope();
    const raw = result.architectureOverrides !== undefined
      ? result.architectureOverrides
      : (result.input && result.input.architectureOverrides);
    if (raw === undefined || raw === null) return;
    state.overrides[type] = A.normalize ? A.normalize(raw) : Object.assign({}, raw);
  }

  function reset() { state.overrides = { roce: {}, ib: {} }; close(); }
  // `open(key)` keeps architecture-node editing reachable now that the retired
  // logical diagram no longer hosts the clickable nodes.
  global.BOMArchitectureEditor = { init, refresh, prepareInput, reset, hydrate, open, _state: state };
  init();
})(window);
