(function (global) {
  'use strict';

  const NF = global.NF = global.NF || {};
  let initialized = false;
  let requestVersion = 0;
  let createBusy = false;
  let records = [];

  const $ = (id) => document.getElementById(id);
  const esc = (value) => NF.escapeHtml(value);

  function ensurePanel() {
    const workspace = $('workspace-projects');
    if (!workspace) return null;
    let panel = $('cloudProjectsPanel');
    if (panel) return panel;
    panel = document.createElement('section');
    panel.id = 'cloudProjectsPanel';
    panel.className = 'nf-cloud-projects';
    panel.setAttribute('aria-labelledby', 'cloudProjectsTitle');
    panel.innerHTML = `
      <header class="nf-cloud-head">
        <div class="nf-cloud-heading">
          <span class="eyebrow">CLOUD PROJECTS</span>
          <h2 id="cloudProjectsTitle">云端项目</h2>
          <p>选择当前项目，为云端 BOM、落位、资产与运维提供统一上下文。</p>
        </div>
        <button class="btn btn-ghost btn-small" type="button" data-cloud-refresh hidden>刷新</button>
      </header>
      <div class="nf-cloud-body" data-cloud-projects-body></div>`;
    const overview = workspace.querySelector(':scope > .project-overview');
    if (overview) workspace.insertBefore(panel, overview);
    else workspace.prepend(panel);
    return panel;
  }

  function bodyElement() {
    return ensurePanel()?.querySelector('[data-cloud-projects-body]') || null;
  }

  function setRefreshVisible(visible) {
    const button = $('cloudProjectsPanel')?.querySelector('[data-cloud-refresh]');
    if (button) button.hidden = !visible;
  }

  function renderNote(text, isError) {
    const body = bodyElement();
    if (!body) return;
    body.dataset.mode = isError ? 'error' : 'note';
    body.innerHTML = `<p class="nf-cloud-note${isError ? ' is-error' : ''}" role="status">${esc(text)}</p>`;
  }

  function statusLabel(status) {
    if (status === 'active') return '进行中';
    if (status === 'archived') return '已归档';
    return status || '未知状态';
  }

  function formatDate(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return '更新时间未知';
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  const archived = (project) => project?.status === 'archived';

  function projectRow(project) {
    const selected = String(project.id) === String(NF.auth.getProjectId());
    const readOnly = archived(project);
    const active = selected && !readOnly;
    const customer = project.customer || '未填写客户';
    const site = project.site || '未填写站点';
    const code = project.code || '未设置编号';
    const suffix = selected ? (readOnly ? ' · 当前保留（只读）' : ' · 当前') : '';
    return `<li>
      <button class="nf-cloud-project${active ? ' is-active' : ''}${readOnly ? ' is-read-only' : ''}" type="button" data-cloud-project="${esc(project.id)}" aria-pressed="${active}"${readOnly ? ' disabled aria-disabled="true"' : ''}>
        <span class="nf-cloud-project-main"><strong>${esc(project.name)}</strong><span class="nf-cloud-project-code">${esc(code)}</span></span>
        <span class="nf-cloud-project-meta">${esc(customer)}<br />${esc(site)}</span>
        <span class="nf-cloud-project-state"><span class="nf-cloud-project-status">${esc(statusLabel(project.status))}${suffix}</span><time class="nf-cloud-project-date" datetime="${esc(project.updated_at || '')}" title="更新时间：${esc(project.updated_at || '未知')}">${esc(formatDate(project.updated_at))}</time></span>
      </button>
    </li>`;
  }

  function currentSummary(project) {
    const record = project && records.find((item) => String(item.id) === String(project.id));
    const status = project?.status || record?.status;
    const state = !project ? 'none' : status === 'archived' ? 'archived' : status === 'active' ? 'active' : 'preserved';
    const title = project?.name || '未选择云端项目';
    const metadata = project
      ? `${project.code || record?.code || '未设置编号'} · ${project.customer || record?.customer || '未填写客户'} · ${project.site || record?.site || '未填写站点'}`
      : '选择项目后，连线源、规划与实施共享当前上下文。';
    let note = '';
    if (state === 'archived') note = '当前项目已归档，仅保留只读上下文；请选择可选项目继续，或明确清除选择。';
    if (state === 'preserved') note = `已保留当前上下文；云端状态为 ${statusLabel(status)}，不将其标记为进行中。`;
    if (state === 'none') note = '本地 Rack 项目不会自动成为云端当前项目。';
    return `<section class="nf-cloud-current" data-cloud-current-state="${state}" aria-live="polite">
      <div class="nf-cloud-current-copy"><span class="nf-cloud-selection" id="nfCloudSelection">当前项目</span><h3>${esc(title)}</h3><p>${esc(metadata)}</p>${note ? `<p class="nf-cloud-current-note">${esc(note)}</p>` : ''}</div>
      <div class="nf-cloud-current-side"><span class="nf-cloud-project-status">${esc(project ? statusLabel(status) : '未选择')}</span><button class="btn btn-ghost btn-small" type="button" data-cloud-clear${project ? '' : ' disabled'}>清除选择</button></div>
    </section>`;
  }

  function createForm() {
    if (NF.auth.can('planner') || NF.auth.can('admin')) {
      return `<details class="nf-cloud-create-fold">
        <summary><span>新建云端项目</span><span>按需展开</span></summary>
        <form class="nf-cloud-create" id="nfCloudProjectForm">
          <div class="nf-cloud-form-grid">
            <label class="nf-cloud-field" for="nfCloudProjectName"><span>项目名称 *</span><input id="nfCloudProjectName" name="name" type="text" required maxlength="200" /></label>
            <label class="nf-cloud-field" for="nfCloudProjectCode"><span>项目编号</span><input id="nfCloudProjectCode" name="code" type="text" maxlength="100" /></label>
            <label class="nf-cloud-field" for="nfCloudProjectCustomer"><span>客户</span><input id="nfCloudProjectCustomer" name="customer" type="text" maxlength="200" /></label>
            <label class="nf-cloud-field" for="nfCloudProjectSite"><span>站点</span><input id="nfCloudProjectSite" name="site" type="text" maxlength="200" /></label>
          </div>
          <div class="nf-cloud-form-actions"><p class="nf-cloud-error" id="nfCloudProjectError" role="alert" hidden></p><span>名称为必填项，其余可稍后补充</span><button class="btn btn-primary btn-small" type="submit">创建并选择</button></div>
        </form>
      </details>`;
    }
    return '<p class="nf-cloud-note">当前角色无项目创建权限</p>';
  }

  function refreshSelection() {
    if (bodyElement()?.dataset.mode === 'online') renderOnline();
  }

  function renderOnline() {
    const body = bodyElement();
    if (!body) return;
    setRefreshVisible(true);
    body.dataset.mode = 'online';
    const project = NF.auth.getProject();
    const currentId = project?.id;
    const hasCurrent = currentId !== undefined && currentId !== null && currentId !== '';
    const sameCurrent = (item) => hasCurrent && String(item.id) === String(currentId);
    const currentIsSelectable = records.some((item) => sameCurrent(item) && !archived(item));
    const selectable = records.filter((item) => !archived(item) && !sameCurrent(item)).sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
    const archivedRecords = records.filter(archived);
    const list = selectable.length
      ? `<section class="nf-cloud-active" data-cloud-other-projects data-cloud-other-count="${selectable.length}" aria-label="其他可选云端项目"><div class="nf-cloud-toolbar"><span class="nf-cloud-selection">其他可选项目 · ${selectable.length} 个</span><span class="nf-cloud-selection">云端共 ${records.length} 个项目</span></div><ul class="nf-cloud-list">${selectable.map(projectRow).join('')}</ul></section>`
      : `<div class="nf-cloud-empty nf-cloud-empty--compact" data-cloud-other-empty>${currentIsSelectable ? '当前项目已是唯一可选记录；可清除选择或新建其他项目。' : '暂无可选云端项目，可按需展开下方新建表单。'}</div>`;
    const archiveList = archivedRecords.length
      ? `<details class="nf-cloud-archived"><summary><span>已归档项目 · 只读</span><span>${archivedRecords.length} 个项目</span></summary><p class="nf-cloud-note">归档记录仅供查看，不能选为当前编辑项目，也不会被删除或自动更改。</p><ul class="nf-cloud-list">${archivedRecords.map(projectRow).join('')}</ul></details>`
      : '';
    body.innerHTML = `${currentSummary(project)}${list}${archiveList}${createForm()}`;
  }

  async function refresh() {
    const version = ++requestVersion;
    if (!ensurePanel()) return;
    const auth = NF.auth;
    if (auth.isOffline() || auth.mode === 'offline') {
      setRefreshVisible(false);
      renderNote('当前离线/未连接后端：使用下方本地项目库', false);
      return;
    }
    if (auth.mode === 'unknown') {
      setRefreshVisible(false);
      renderNote('正在检测云端连接…', false);
      return;
    }
    if (auth.mode === 'auth' || !auth.isAuthenticated()) {
      setRefreshVisible(false);
      renderNote('请先登录使用云端项目', false);
      return;
    }

    setRefreshVisible(true);
    const body = bodyElement();
    if (body?.dataset.mode !== 'online') renderNote('正在加载云端项目…', false);
    try {
      const result = await NF.api.get('/projects?limit=100');
      if (version !== requestVersion || !auth.isAuthenticated()) return;
      records = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : [];
      renderOnline();
    } catch (error) {
      if (version !== requestVersion || !auth.isAuthenticated()) return;
      setRefreshVisible(true);
      renderNote(`云端项目加载失败：${error.message || '请稍后重试'}`, true);
    }
  }

  function selectProject(id) {
    const project = records.find((item) => String(item.id) === String(id));
    if (!project || archived(project)) return;
    if (String(NF.auth.getProjectId()) === String(project.id)) return;
    NF.auth.setProject(project);
  }

  async function createProject(form) {
    if (createBusy) return;
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const errorElement = form.querySelector('#nfCloudProjectError');
    const showError = (message) => {
      if (!errorElement) return;
      errorElement.textContent = message;
      errorElement.hidden = false;
    };
    if (!name) {
      showError('请输入项目名称');
      form.querySelector('[name="name"]')?.focus();
      return;
    }
    createBusy = true;
    if (errorElement) errorElement.hidden = true;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.textContent = '创建中…';
    try {
      const code = String(data.get('code') || '').trim();
      const created = await NF.api.post('/projects', {
        name,
        code: code || null,
        customer: String(data.get('customer') || '').trim(),
        site: String(data.get('site') || '').trim()
      });
      NF.auth.setProject(created);
      form.reset();
      NF.toast('项目已创建并选中');
      await refresh();
    } catch (error) {
      showError(error.status === 409 ? '项目编号已存在，请更换编号' : error.message || '项目创建失败');
    } finally {
      createBusy = false;
      if (form.isConnected) {
        submit.disabled = false;
        submit.textContent = '创建并选择';
      }
    }
  }

  function onClick(event) {
    if (event.target.closest('[data-cloud-refresh]')) {
      refresh();
      return;
    }
    if (event.target.closest('[data-cloud-clear]')) {
      NF.auth.clearProject();
      return;
    }
    const projectButton = event.target.closest('[data-cloud-project]');
    if (projectButton && !projectButton.disabled) selectProject(projectButton.dataset.cloudProject);
  }

  function onShow() {
    return refresh();
  }

  function init() {
    if (initialized || !ensurePanel()) return;
    initialized = true;
    const panel = $('cloudProjectsPanel');
    panel.addEventListener('click', onClick);
    panel.addEventListener('submit', (event) => {
      if (event.target.id !== 'nfCloudProjectForm') return;
      event.preventDefault();
      createProject(event.target);
    });
    document.addEventListener('nf:auth-changed', refresh);
    document.addEventListener('nf:project-changed', refreshSelection);
    document.addEventListener('nf:workspace-changed', (event) => {
      if (event.detail?.name === 'projects') onShow();
    });
    refresh();
  }

  const api = { refresh, onShow };
  NF.projects = api;
  global.ProjectCloud = api;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
