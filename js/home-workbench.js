/* Simplified workbench: four-step guided flow + new-project wizard + UI mode toggle. */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const state = { initialized: false, projects: [], projectId: '', projectStage: '', versions: [], plans: [], loading: false, error: '', notice: '', wizard: null };
  const esc = (v) => NF.escapeHtml ? NF.escapeHtml(v) : String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (msg, err) => NF.toast?.(msg, err);
  const MODE_KEY = 'nf_ui_mode';

  function online() { try { return Boolean(NF.auth?.isAuthenticated?.() && !NF.auth?.isOffline?.()); } catch (error) { return false; } }
  function hasPerm(name) {
    try {
      const auth = NF.auth;
      if (!auth || auth.mode === 'offline' || auth.mode === 'unknown' || !auth.isAuthenticated?.()) return true;
      return auth.hasPermission ? auth.hasPermission(name) : false;
    } catch (error) { return false; }
  }
  function go(name) { global.WorkspaceNavigation?.switchTo?.(name); }
  function fmtTime(value) { if (!value) return ''; const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false }); }

  // ---- Simple / Expert mode ----
  function applyMode(mode) {
    const value = mode || localStorage.getItem(MODE_KEY) || (online() ? 'simple' : 'expert');
    document.body.classList.toggle('nf-simple-mode', value === 'simple');
    const button = document.getElementById('nfUiModeBtn');
    if (button) button.textContent = value === 'simple' ? '切换专家模式' : '切换简洁模式';
    const banner = document.getElementById('nfSimpleBanner');
    if (banner) banner.hidden = value !== 'simple';
  }
  function toggleMode() {
    const next = document.body.classList.contains('nf-simple-mode') ? 'expert' : 'simple';
    try { localStorage.setItem(MODE_KEY, next); } catch (error) {}
    applyMode(next);
    toast(next === 'simple' ? '已切换简洁模式：隐藏部分高级参数' : '已切换专家模式：显示全部参数', false);
  }

  // ---- Progress data ----
  function localBomCount() { try { return global.BomVersions?.list?.().versions?.length || 0; } catch (error) { return 0; } }
  function localProjectCount() { try { return global.ProjectStore?.list?.().records?.length || 0; } catch (error) { return 0; } }

  async function refresh() {
    if (!online() || !NF.api?.get) {
      state.projects = []; state.projectId = ''; state.projectStage = ''; state.versions = []; state.plans = []; render(); return;
    }
    state.loading = true; state.error = '';
    try {
      const list = await NF.api.get('/ops/projects').catch(() => ({ items: [] }));
      state.projects = Array.isArray(list?.items) ? list.items : [];
      const project = NF.auth.getProject?.();
      state.projectId = project?.id || '';
      const row = state.projects.find((p) => String(p.id) === String(state.projectId));
      state.projectStage = row?.stage || '';
      const tasks = [];
      if (project?.id) {
        if (hasPerm('design:access')) tasks.push(NF.api.get(`/projects/${encodeURIComponent(project.id)}/project-versions`).then((r) => { state.versions = Array.isArray(r?.items) ? r.items : []; }).catch(() => { state.versions = []; }));
        if (hasPerm('delivery:access')) tasks.push(NF.api.get(`/projects/${encodeURIComponent(project.id)}/connection-plans`).then((r) => { state.plans = Array.isArray(r?.items) ? r.items : []; }).catch(() => { state.plans = []; }));
      }
      await Promise.all(tasks);
    } catch (error) { state.error = error.message || '读取项目进度失败'; }
    finally { state.loading = false; render(); }
  }

  function buildSteps() {
    const bomCount = localBomCount();
    const localProjects = localProjectCount();
    const designDone = state.versions.length > 0 || localProjects > 0;
    const operations = state.projectStage === 'operations';
    const deliveryStarted = state.plans.length > 0;
    const canDelivery = hasPerm('delivery:access');
    const steps = [
      { key: 'bom', index: '1', title: 'BOM 测算', desc: '确认网络方案和设备数量，冻结 BOM 版本', done: bomCount > 0, available: hasPerm('bom:access'), action: 'bom', hint: bomCount > 0 ? `已有 ${bomCount} 个 BOM 版本` : '默认参数已可用，直接查看结果并冻结即可' },
      { key: 'rack', index: '2', title: '设计规划', desc: '选择 BOM 来源 → 生成推荐落位 → 保存项目 / 六表快照', done: designDone, available: hasPerm('design:access'), action: 'rack', hint: designDone ? `已有 ${state.versions.length} 个云端项目版本` : '选择 BOM 来源后生成推荐落位并保存' },
      { key: 'delivery', index: '3', title: '实施交付', desc: '端接表发布与确认 → 部署实施 → SN / 登录检查', done: operations, available: canDelivery, action: 'delivery', hint: operations ? '项目已进入运维阶段' : (deliveryStarted ? `已有 ${state.plans.length} 个连接计划待继续` : '需要管理员先授予实施交付权限') },
      { key: 'ops', index: '4', title: '项目运维', desc: '监控大屏、告警处置、拓扑视图指引', done: operations, available: hasPerm('ops:access'), action: 'ops', hint: operations ? '运维入口已开放' : '所有登录用户可用；建议完成实施交付后再正式使用' }
    ];
    return steps.filter((step) => step.available);
  }

  function nextStep(steps) {
    return steps.find((step) => !step.done && step.key !== 'ops') || steps.find((step) => step.key === 'ops') || steps[0] || null;
  }

  function render() {
    const root = document.getElementById('homeRoot'); if (!root) return;
    const steps = buildSteps();
    const next = nextStep(steps);
    const project = state.projects.find((p) => String(p.id) === String(state.projectId)) || NF.auth?.getProject?.();
    const projectOptions = ['<option value="">未选择云端项目</option>', ...state.projects.map((p) => `<option value="${esc(p.id)}"${String(p.id) === String(state.projectId) ? ' selected' : ''}>${esc(p.name || p.code || p.id)}${p.stage ? ` · ${esc(p.stage)}` : ''}</option>`)].join('');
    const cards = steps.map((step) => `<article class="hw-step${step.done ? ' is-done' : ''}" data-hw-step="${esc(step.key)}">
      <div class="hw-step-head"><span class="hw-step-no">${esc(step.index)}</span><span class="hw-badge${step.done ? ' ok' : ''}">${step.done ? '已完成' : '待完成'}</span></div>
      <h3>${esc(step.title)}</h3><p>${esc(step.desc)}</p><small>${esc(step.hint || '')}</small>
      <button class="btn ${step.done ? '' : 'btn-primary'} btn-small" type="button" data-hw-go="${esc(step.action)}">${step.done ? '查看' : '进入这一步'}</button>
    </article>`).join('');
    root.innerHTML = `<section class="hw-hero">
      <div><span class="eyebrow">WORKBENCH · 四步项目流程</span><h2>工作台</h2><p>不用研究全部菜单：按下面四步走。每一步页面都会给出当前状态和下一步；默认只显示必要参数，需要细节时再切到专家模式。</p></div>
      <div class="hw-hero-actions">
        ${next ? `<button class="btn btn-primary" type="button" data-hw-go="${esc(next.action)}">继续下一步：${esc(next.title)} →</button>` : ''}
        <button class="btn btn-small" type="button" data-hw-action="wizard">新建项目向导</button>
        <button class="btn btn-ghost btn-small" type="button" data-hw-action="demo">一键体验示例项目</button>
      </div>
    </section>
    ${state.error ? `<p class="hw-error" role="alert">${esc(state.error)}</p>` : ''}
    ${state.notice ? `<p class="hw-notice" role="status">${esc(state.notice)}</p>` : ''}
    <section class="hw-project-bar">
      <div><span>当前云端项目</span><strong>${esc(project?.name || project?.code || '未选择')}</strong>${state.projectStage ? `<small>阶段：${esc(state.projectStage)}</small>` : ''}</div>
      ${online() ? `<label><span>切换项目</span><select data-hw-project>${projectOptions}</select></label>` : '<small>离线模式：可先体验 BOM / 设计规划；登录后可保存云端项目版本。</small>'}
      ${online() && !hasPerm('design:access') ? '<small>当前账号无 BOM/设计规划权限，可直接进入项目运维。</small>' : ''}
    </section>
    <section class="hw-steps" aria-label="四步流程">${cards || '<p class="hw-empty">当前账号暂无可用的流程入口。</p>'}</section>
    <p class="hw-tip">提示：顶部导航仍保留各模块入口；新手建议从工作台的“继续下一步”开始。状态会自动根据当前项目进度刷新。</p>
    <div data-hw-dialog-host></div>`;
    renderWizard();
  }

  // ---- New project wizard ----
  function openWizard() {
    const result = global.BOMStudio?.getResult?.();
    const def = result?.input || {};
    state.wizard = { step: 1, name: def.projectName || '新建项目', platform: 'gb300', networkType: result?.networkType || 'roce', racks: result?.arch?.racks || 112, hpsServers: 0, appServers: 0, generated: null, error: '', busy: false };
    render();
  }

  function renderWizard() {
    const host = document.getElementById('homeRoot')?.querySelector('[data-hw-dialog-host]'); if (!host) return;
    if (!state.wizard) { host.innerHTML = ''; return; }
    const w = state.wizard;
    const body = w.step === 1 ? `<div class="hw-wizard-grid">
        <label><span>项目 / 集群名称</span><input name="name" value="${esc(w.name)}" maxlength="100" /></label>
        <label><span>网络技术</span><select name="networkType"><option value="roce"${w.networkType === 'roce' ? ' selected' : ''}>RoCE · Spectrum-X</option><option value="ib"${w.networkType === 'ib' ? ' selected' : ''}>InfiniBand · Quantum-3</option></select></label>
        <label><span>GPU 机柜数量（柜）</span><input name="racks" type="number" min="1" step="1" value="${esc(w.racks)}" /></label>
        <label><span>HPS 服务器数量（台）</span><input name="hpsServers" type="number" min="0" step="1" value="${esc(w.hpsServers)}" /></label>
        <label><span>普通服务器数量（台）</span><input name="appServers" type="number" min="0" step="1" value="${esc(w.appServers)}" /></label>
      </div><p class="hw-hint">当前先开放 GB300 网络方案；其余高级参数使用默认值，后续可在专家模式或 Rack 页面调整。</p>`
      : `<div class="hw-wizard-result"><span class="hw-badge ok">BOM 已生成</span><h4>${esc(w.name)}</h4>
          <ul><li>网络方案：${esc(String(w.generated?.networkType || w.networkType).toUpperCase())} · ${esc(w.generated?.arch?.racks ?? w.racks)} GPU 柜</li>
          <li>GPU 总数：${esc(w.generated?.arch?.gpus ?? '—')} · BOM 行数：${esc(w.generated?.bom?.items?.length ?? '—')}</li>
          <li>下一步：冻结 BOM 并进入设计规划（Rack 推荐落位）</li></ul></div>`;
    host.innerHTML = `<dialog class="hw-dialog" data-hw-wizard-dialog aria-labelledby="hwWizardTitle">
      <form data-hw-wizard-form>
        <header class="hw-dialog-head"><div><span class="eyebrow">NEW PROJECT WIZARD</span><h3 id="hwWizardTitle">新建项目向导 · 第 ${w.step} / 2 步</h3><p>只填最少信息，系统自动套用默认高级参数并生成 BOM。</p></div><button class="btn btn-small" type="button" data-hw-action="wizard-close">关闭</button></header>
        <div class="hw-dialog-body">${w.error ? `<p class="hw-error" role="alert">${esc(w.error)}</p>` : ''}${body}</div>
        <footer class="hw-dialog-actions"><span>${w.step === 1 ? '生成后可预览摘要，再决定是否冻结 BOM。' : '冻结后自动打开 Rack 设计规划页面。'}</span>
          ${w.step === 1 ? `<button class="btn btn-primary btn-small" type="submit"${w.busy ? ' disabled' : ''}>下一步：生成 BOM →</button>` : `<button class="btn btn-primary btn-small" type="submit"${w.busy ? ' disabled' : ''}>冻结 BOM 并进入设计规划 →</button>`}</footer>
      </form>
    </dialog>`;
    const dialog = host.querySelector('[data-hw-wizard-dialog]');
    if (dialog && !dialog.open) { dialog.addEventListener('close', () => { state.wizard = null; render(); }, { once: true }); dialog.showModal(); }
  }

  function submitWizard(form) {
    const w = state.wizard; if (!w || w.busy) return;
    if (w.step === 1) {
      try {
        const data = new FormData(form);
        const name = String(data.get('name') || '').trim() || '新建项目';
        const networkType = String(data.get('networkType') || 'roce');
        const racks = Number(data.get('racks') || 0);
        const hps = Number(data.get('hpsServers') || 0);
        const app = Number(data.get('appServers') || 0);
        if (!Number.isInteger(racks) || racks < 1) throw new Error('GPU 机柜数量必须是正整数');
        if (!Number.isInteger(hps) || hps < 0 || !Number.isInteger(app) || app < 0) throw new Error('服务器数量必须是非负整数');
        const result = global.BOMStudio?.applySource?.({
          platform: 'gb300', networkType, projectName: name, racks, hpsServers: hps,
          hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: app }], switchModel: 'SN5610'
        });
        if (!result?.valid) throw new Error('BOM 生成失败：' + (Array.isArray(result?.errors) && result.errors.length ? result.errors.slice(0, 2).join('；') : '请检查输入'));
        state.wizard = Object.assign({}, w, { step: 2, name, networkType, racks, hpsServers: hps, appServers: app, generated: result, error: '' });
      } catch (error) { state.wizard.error = error.message || '生成 BOM 失败'; }
      render(); return;
    }
    try {
      const result = w.generated; if (!result?.valid) throw new Error('当前没有可冻结的有效 BOM');
      const snapshot = global.BomVersions.create(result, `${w.name} · 默认 BOM`, null, { origin: 'studio' });
      if (global.BOMStudio?.openPhysicalEditor) {}
      global.RackLayoutStudio?.onBomFrozen?.(snapshot);
      state.wizard = null;
      state.notice = `已创建项目「${w.name}」并冻结 BOM；已进入设计规划页面。`;
      render();
      go('rack');
      toast('项目 BOM 已冻结，已进入设计规划', false);
    } catch (error) { state.wizard.error = error.message || '冻结 BOM 失败'; render(); }
  }

  function runDemo() {
    try {
      const result = global.BOMStudio?.getResult?.();
      if (!result?.valid) throw new Error('当前没有可用的 BOM 结果，请刷新页面重试');
      const snapshot = global.BomVersions.create(result, '示例项目 · 默认 BOM', null, { origin: 'studio' });
      global.RackLayoutStudio?.onBomFrozen?.(snapshot);
      state.notice = '已用默认参数生成示例项目 BOM，并进入设计规划页面；可继续生成推荐落位和保存项目。';
      render();
      go('rack');
      toast('已生成示例项目并进入设计规划', false);
    } catch (error) { state.error = error.message || '创建示例项目失败'; render(); }
  }

  function onClick(event) {
    const goButton = event.target.closest('[data-hw-go]');
    if (goButton) { state.error = ''; go(goButton.dataset.hwGo); return; }
    const actionButton = event.target.closest('[data-hw-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.hwAction;
    if (action === 'wizard') return openWizard();
    if (action === 'wizard-close') { state.wizard = null; render(); return; }
    if (action === 'demo') return runDemo();
  }

  function onChange(event) {
    if (event.target.matches('[data-hw-project]')) {
      const project = state.projects.find((item) => String(item.id) === String(event.target.value));
      if (project) { NF.auth?.setProject?.(project); state.projectId = project.id; state.projectStage = project.stage || ''; refresh(); }
      else { NF.auth?.clearProject?.(); state.projectId = ''; state.projectStage = ''; refresh(); }
    }
  }

  function onSubmit(event) {
    const form = event.target.closest('[data-hw-wizard-form]');
    if (!form) return;
    event.preventDefault();
    submitWizard(form);
  }

  function onShow() { refresh(); applyMode(); }
  function init() {
    if (state.initialized || !document.getElementById('homeRoot')) return;
    state.initialized = true;
    const root = document.getElementById('homeRoot');
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('submit', onSubmit);
    const toggle = document.getElementById('nfUiModeBtn');
    if (toggle) toggle.addEventListener('click', toggleMode);
    const expert = document.getElementById('nfSimpleExpertBtn');
    if (expert) expert.addEventListener('click', toggleMode);
    document.addEventListener('nf:workspace-changed', (event) => { if (event.detail?.name === 'home') onShow(); });
    document.addEventListener('nf:auth-changed', () => { applyMode(); refresh(); });
    document.addEventListener('nf:project-changed', () => refresh());
    document.addEventListener('nf:bom-source-changed', () => { if (document.getElementById('workspace-home')?.hidden === false) refresh(); });
    applyMode(); render();
  }

  global.HomeWorkbench = { refresh, onShow, applyMode, buildSteps };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
