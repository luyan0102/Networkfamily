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
  function localBomCount() {
    if (online() && state.projectId) return 0;
    try { return global.BomVersions?.list?.().versions?.length || 0; } catch (error) { return 0; }
  }
  function localProjectCount() { try { return global.ProjectStore?.list?.().records?.length || 0; } catch (error) { return 0; } }

  const STAGE_LABELS = { planning: '规划中', implementation: '实施中', delivery: '实施交付', operations: '运维中' };
  function stageLabel(value) { return STAGE_LABELS[value] || value || ''; }

  async function refresh() {
    if (!online() || !NF.api?.get) {
      state.projects = []; state.projectId = ''; state.projectStage = ''; state.versions = []; state.plans = []; render(); return;
    }
    const authProject = NF.auth.getProject?.();
    state.loading = true; state.error = '';
    state.versions = []; state.plans = []; state.projects = []; state.projectStage = '';
    try {
      const list = await NF.api.get('/ops/projects');
      state.projects = Array.isArray(list?.items) ? list.items : [];
      const project = authProject || NF.auth.getProject?.();
      state.projectId = project?.id || '';
      const row = state.projects.find((p) => String(p.id) === String(state.projectId));
      state.projectStage = row?.stage || '';
      const tasks = [];
      if (project?.id) {
        if (hasPerm('design:access')) tasks.push(NF.api.get(`/projects/${encodeURIComponent(project.id)}/project-versions`).then((r) => { state.versions = Array.isArray(r?.items) ? r.items : []; }));
        if (hasPerm('delivery:access')) tasks.push(NF.api.get(`/projects/${encodeURIComponent(project.id)}/connection-plans`).then((r) => { state.plans = Array.isArray(r?.items) ? r.items : []; }));
      }
      const results = await Promise.allSettled(tasks);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) state.error = `读取项目进度失败：${failure.reason?.message || '项目版本或连接计划暂时不可用'}。`;
    } catch (error) {
      const project = authProject || NF.auth.getProject?.();
      state.projectId = project?.id || '';
      state.projects = project ? [{ id: project.id, name: project.name || project.code || project.id, code: project.code || '' }] : [];
      state.error = `项目列表暂时无法加载：${error.message || '网络错误'}。${project ? `项目「${project.name || project.code || project.id}」仍保留，可继续操作。` : '请检查网络后刷新。'}`;
    } finally { state.loading = false; render(); }
  }

  function buildSteps() {
    const bomCount = localBomCount();
    const localProjects = localProjectCount();
    const designDone = state.versions.length > 0 || (!online() && localProjects > 0);
    const operations = state.projectStage === 'operations';
    const deliveryStarted = state.plans.length > 0;
    const canDelivery = hasPerm('delivery:access');
    const steps = [
      { key: 'bom', index: '1', title: 'BOM 测算', desc: '确认网络方案和设备数量，冻结 BOM 版本', done: bomCount > 0, available: hasPerm('bom:access'), action: 'bom', hint: bomCount > 0 ? `已有 ${bomCount} 个 BOM 版本` : '默认参数已可用，直接查看结果并冻结即可' },
      { key: 'rack', index: '2', title: '设计规划', desc: '选择 BOM 来源 → 生成推荐落位 → 保存项目 / 六表快照', done: designDone, available: hasPerm('design:access'), action: 'rack', hint: designDone ? (state.versions.length ? `已有 ${state.versions.length} 个云端项目版本` : (localProjects > 0 ? `已有 ${localProjects} 个本机草稿` : '已有可用的本地设计草稿')) : '选择 BOM 来源后生成推荐落位并保存' },
      { key: 'delivery', index: '3', title: '实施交付', desc: '端接表发布与确认 → 部署实施 → SN / 登录检查', done: operations, available: canDelivery, action: 'delivery', hint: operations ? '项目已进入运维阶段' : (deliveryStarted ? `已有 ${state.plans.length} 个连接计划待继续` : '需要管理员先授予实施交付权限') },
      { key: 'ops', index: '4', title: '项目运维', desc: '监控大屏、告警处置、拓扑视图指引', done: operations, available: hasPerm('ops:access'), action: 'ops', hint: operations ? '运维入口已开放' : '所有登录用户可用；建议完成实施交付后再正式使用' }
    ];
    return steps.filter((step) => step.available);
  }

  function nextStep(steps) {
    return steps.find((step) => !step.done && step.key !== 'ops') || steps.find((step) => step.key === 'ops') || steps[0] || null;
  }

  function openImport() {
    if (!hasPerm('design:access')) { toast('当前账号只有项目运维权限，请让管理员开通设计权限', true); return; }
    go('rack');
    let attempts = 0;
    const openThird = () => {
      const button = document.querySelector('#bomSourceHub [data-bsh-action="open-third"]');
      if (button) { button.click(); return; }
      attempts += 1;
      if (attempts < 40) global.setTimeout(openThird, 50);
    };
    global.setTimeout(openThird, 50);
  }

  function openLibrary() { state.showLibrary = !state.showLibrary; render(); }

  function chooseCloudProject(id) {
    const project = state.projects.find((item) => String(item.id) === String(id));
    if (!project) return;
    NF.auth?.setProject?.(project);
    state.projectId = project.id; state.projectStage = project.stage || ''; state.showLibrary = false;
    state.notice = `已切换到项目「${project.name || project.code || project.id}」`;
    refresh();
  }

  function openLocalProject(id) {
    if (!id) return;
    try {
      go('rack');
      global.RackLayoutStudio?.loadProject?.(id);
    } catch (error) { state.error = error.message || '打开本地草稿失败'; render(); }
  }

  function render() {
    const root = document.getElementById('homeRoot'); if (!root) return;
    const steps = buildSteps();
    const next = nextStep(steps);
    const project = state.projects.find((p) => String(p.id) === String(state.projectId)) || NF.auth?.getProject?.();
    const projectOptions = ['<option value="">未选择云端项目</option>', ...state.projects.map((p) => `<option value="${esc(p.id)}"${String(p.id) === String(state.projectId) ? ' selected' : ''}>${esc(p.name || p.code || p.id)}${p.stage ? ` · ${esc(stageLabel(p.stage))}` : ''}</option>`)].join('');
    const canDesign = hasPerm('design:access');
    const localProjects = global.ProjectStore?.list?.().records || [];
    const libraryRows = [
      ...state.projects.map((p) => `<button class="hw-library-row" type="button" data-hw-cloud-project="${esc(p.id)}"><strong>${esc(p.name || p.code || p.id)}</strong><span>云端项目${p.stage ? ` · ${esc(stageLabel(p.stage))}` : ''}</span><small>切换到这个项目</small></button>`),
      ...localProjects.map((p) => `<button class="hw-library-row hw-library-row--local" type="button" data-hw-local-project="${esc(p.id)}"><strong>${esc(p.name || p.id)}</strong><span>本机草稿 · v${esc(p.versionNo || 1)}</span><small>机柜 ${esc(p.totalRacks || '—')} · 打开设计规划</small></button>`)
    ].join('');
    const nextButton = next ? `<div class="hw-hero-actions"><button class="btn btn-primary" type="button" data-hw-go="${esc(next.action)}">继续下一步：${esc(next.title)} →</button><button class="hw-quiet-link" type="button" data-hw-action="demo">先用示例数据体验一下</button></div>` : '';
    const actionCards = canDesign ? `<div class="hw-action-grid">
      <button class="hw-action-card hw-action-card--primary" type="button" data-hw-action="wizard">
        <span class="hw-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>
        <strong>新建项目</strong><p>少量参数，两步确认 BOM 后进入机柜设计</p><span class="hw-action-link">开始配置 <span aria-hidden="true">→</span></span>
      </button>
      <button class="hw-action-card hw-action-card--import" type="button" data-hw-action="import">
        <span class="hw-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg></span>
        <strong>导入 BOM</strong><p>上传自有清单，匹配字段后直接继续设计</p><span class="hw-action-link">第三方 Excel / CSV <span aria-hidden="true">→</span></span>
      </button>
      <button class="hw-action-card" type="button" data-hw-action="library">
        <span class="hw-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6h6l2 2h8v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg></span>
        <strong>打开已有项目</strong><p>${state.projects.length || localProjects.length ? `找到 ${state.projects.length} 个云端项目和 ${localProjects.length} 个本机草稿` : '查看云端项目或本机浏览器保存的草稿'}</p><span class="hw-action-link">继续之前的项目 <span aria-hidden="true">→</span></span>
      </button>
    </div>` : (hasPerm('ops:access') ? `<div class="hw-action-grid"><button class="hw-action-card" type="button" data-hw-go="ops"><span class="hw-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 4h16v12H4zM8 20h8M12 16v4M7 8l3 3-3 3m6-3 3 3-3 3"/></svg></span><strong>进入项目运维</strong><p>打开运维大屏、告警处置和拓扑指引</p><span class="hw-action-link">前往运维中心 →</span></button></div>` : next ? `<div class="hw-action-grid"><button class="hw-action-card" type="button" data-hw-go="${esc(next.action)}"><strong>${esc(next.title)}</strong><p>继续当前账号可执行的下一步</p><span class="hw-action-link">继续下一步 →</span></button></div>` : '<p class="hw-empty">当前账号暂无可执行的工作入口。</p>');
    const progress = steps.map((step) => `<button class="hw-step${step.done ? ' is-done' : ''}" type="button" data-hw-step="${esc(step.key)}" data-hw-go="${esc(step.action)}">
      <span class="hw-step-no">${esc(step.index)}</span><span class="hw-step-copy"><strong>${esc(step.title)}</strong><small>${step.done ? '已完成' : '待完成'}</small></span><span class="hw-badge${step.done ? ' ok' : ''}">${step.done ? '已完成' : '进入 →'}</span>
    </button>`).join('');
    root.innerHTML = `<section class="hw-intro"><span class="eyebrow">WORKBENCH · 项目工作台</span><h1>从什么方式开始？</h1><p>创建项目、导入现有清单，或者继续之前的工作。不需要先读完所有模块。</p></section>
    ${state.error ? `<p class="hw-error" role="alert">${esc(state.error)}</p>` : ''}
    ${state.notice ? `<p class="hw-notice" role="status">${esc(state.notice)}</p>` : ''}
    ${actionCards}
    <section class="hw-current" aria-label="当前项目">
      <div class="hw-current-meta"><span>当前项目</span><strong>${esc(project?.name || project?.code || '尚未选择项目')}</strong><small>${state.projectStage ? `阶段：${esc(stageLabel(state.projectStage))}` : (online() ? '新建或选择已有项目后，这里会显示进度' : '本机离线工作；可创建或导入 BOM')}</small></div>
      ${online() ? `<label><span>快速切换项目</span><select data-hw-project aria-label="快速切换项目">${projectOptions}</select></label>` : '<span class="hw-offline">本机离线</span>'}
    </section>
    ${state.showLibrary ? `<section class="hw-library" aria-label="已有项目列表">${libraryRows || '<p class="hw-empty">还没有云端项目或本机草稿。请先新建一个项目或导入一份 BOM。</p>'}</section>` : ''}
    <section class="hw-continue" aria-label="当前进度"><div><h2>项目进度</h2><small>按以下四步推进；每一步都可以单独返回。</small></div>${nextButton}</section>
    <section class="hw-progress" aria-label="四步流程">${progress}</section>
    ${hasPerm('ops:access') ? `<a class="hw-quiet-link" data-hw-go="ops" href="#" onclick="return false">只做项目运维？直接进入运维中心 →</a>` : ''}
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
    if (goButton) { event.preventDefault(); state.error = ''; go(goButton.dataset.hwGo); return; }
    const cloud = event.target.closest('[data-hw-cloud-project]');
    if (cloud) { event.preventDefault(); return chooseCloudProject(cloud.dataset.hwCloudProject); }
    const local = event.target.closest('[data-hw-local-project]');
    if (local) { event.preventDefault(); return openLocalProject(local.dataset.hwLocalProject); }
    const actionButton = event.target.closest('[data-hw-action]');
    if (!actionButton) return;
    event.preventDefault();
    const action = actionButton.dataset.hwAction;
    if (action === 'wizard') return openWizard();
    if (action === 'wizard-close') { state.wizard = null; render(); return; }
    if (action === 'demo') return runDemo();
    if (action === 'import') return openImport();
    if (action === 'library') return openLibrary();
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
