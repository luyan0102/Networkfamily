/* Peer-level tool shell and project navigation. No new GUI server or isolated app. */
(function (global) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const labels = {
    home: ['工作台', '四步项目流程向导'],
    bom: ['1 · BOM 测算', '确认网络方案 → 冻结 BOM'],
    rack: ['2 · 设计规划', '推荐落位 → 项目版本 / 六表'],
    projects: ['项目与版本', '项目库 / 版本 / 授权'],
    delivery: ['3 · 实施交付', '端接表 → 部署实施 → 登录检查'],
    assets: ['资产台账', '资产编号 / 资产表'],
    ops: ['4 · 项目运维', '监控大屏 / 告警 / 拓扑']
  };
  let defaultHomeApplied = false;
  let current = 'bom';
  let currentView = 'bom';
  let initialized = false;
  let lastTab = 'bom';
  let deliveryProjects = [];

  function permissionAllows(name) {
    const auth = global.NF?.auth;
    if (!auth) return false;
    if (name === 'home') return true;
    if (auth.mode === 'offline' || auth.mode === 'unknown') return ['bom', 'rack', 'projects', 'assets', 'ops'].includes(name);
    if (!auth.isAuthenticated || !auth.isAuthenticated()) return name === 'ops';
    const check = (permission) => auth.hasPermission ? auth.hasPermission(permission) : false;
    if (name === 'bom') return check('bom:access');
    if (name === 'rack' || name === 'projects') return check('design:access');
    if (name === 'delivery') return check('delivery:access');
    if (name === 'assets') return check('assets:access');
    if (name === 'ops') return check('ops:access');
    return false;
  }

  function switchWorkspace(name, opts) {
    if (!labels[name]) return;
    if (!$('workspace-shell')) return;
    const ids = { home: 'workspace-home', bom: 'workspace-bom', rack: 'workspace-rack', projects: 'workspace-projects', delivery: 'workspace-delivery', assets: 'workspace-assets', ops: 'workspace-ops' };
    if (!$(ids[name])) return;
    if (!permissionAllows(name)) return;
    current = name;
    for (const [key, id] of Object.entries(ids)) {
      const panel = $(id);
      if (panel) panel.hidden = key !== name;
    }
    document.querySelectorAll('[data-workspace]').forEach((button) => {
      const active = button.dataset.workspace === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('workspaceName').textContent = labels[name][0];
    $('workspaceDescription').textContent = labels[name][1];
    if (name === 'rack' && global.RackLayoutStudio) {
      global.RackLayoutStudio.init();
      global.RackLayoutStudio.sync(global.BOMStudio.getResult(), opts || {});
    }
    if (name === 'bom' && global.BOMStudio && lastTab) global.BOMStudio.switchTab(lastTab);
    if (name === 'projects') { orderProjectPanels(); renderLibrary(); }
    if (name === 'delivery') { refreshDeliveryProjects(); global.ProjectConnection?.onShow?.(); }
    if (name === 'assets') global.AssetCenter?.onShow?.();
    if (name === 'ops') global.OpsCenter?.onShow?.();
    document.dispatchEvent(new CustomEvent('nf:workspace-changed', { detail: { name } }));
  }

  function wrapSwitch() {
    if (!global.BOMStudio) return;
    const orig = global.BOMStudio.switchTab;
    if (orig.__workspaceWrapped) return;
    const wrapped = (...args) => { lastTab = args[0]; return orig(...args); };
    wrapped.__workspaceWrapped = true;
    global.BOMStudio.switchTab = wrapped;
  }

  function onSaveBom() {
    try {
      if (!global.BomVersions || !global.BOMStudio?.getResult().valid) throw new Error('当前没有有效 BOM');
      const name = $('savedBomName').value.trim() || $('projectName').value.trim() || 'GB300-BOM';
      const snapshot = global.BomVersions.create(global.BOMStudio.getResult(), name, null, { origin: 'studio' });
      const origin = global.BomVersions.originLabel(snapshot);
      $('savedBomStatus').textContent = `已冻结 ${snapshot.name} · ${origin} · rev.${snapshot.generatorRevision}`;
      if (global.RackLayoutStudio?.onBomFrozen) global.RackLayoutStudio.onBomFrozen(snapshot);
      else if (global.RackLayoutStudio?.refreshSourceVersions) global.RackLayoutStudio.refreshSourceVersions(snapshot.id);
      global.BOMStudio.toast(`已保存冻结 BOM：${snapshot.name}（${origin}）；Rack 布局推荐落位已同步到该版本`);
      return snapshot;
    } catch (error) { $('savedBomStatus').textContent = error.message; }
  }

  function orderProjectPanels() {
    const workspace = $('workspace-projects');
    if (!workspace) return;
    const overview = workspace.querySelector(':scope > .project-overview');
    const panel = $('cloudProjectsPanel');
    if (panel && overview && panel.nextElementSibling !== overview) workspace.insertBefore(panel, overview);
  }

  function renderLibrary() {
    const target = $('projectList'); if (!target) return;
    const records = global.ProjectStore?.list().records || [];
    if (!records.length) {
      target.innerHTML = '<div class="empty-library">还没有项目。先在 BOM Studio 保存一个 BOM，再输入 Data Hall 并完成 Rack Layout。</div>';
      return;
    }
    target.innerHTML = records.map((r) => `<article class="library-project"><h3>${esc(r.name)}</h3><span>${esc(r.networkType)} · v${esc(r.versionNo || 1)} · ${r.totalRacks} 机柜 · rev.${r.revision}</span><p>${new Date(r.updatedAt).toLocaleString('zh-CN')}</p><button class="btn btn-primary btn-small library-open" type="button" data-open-project="${esc(r.id)}">打开 Rack</button></article>`).join('');
    target.querySelectorAll('[data-open-project]').forEach((btn) => btn.addEventListener('click', () => {
      switchWorkspace('rack'); global.RackLayoutStudio.loadProject(btn.dataset.openProject);
    }));
  }

  async function refreshDeliveryProjects() {
    const select = $('deliveryProjectSelect');
    if (!select) return;
    const auth = global.NF?.auth;
    if (!auth?.isAuthenticated?.() || !global.NF?.api?.get) {
      deliveryProjects = [];
      select.innerHTML = '<option value="">请先登录云端并选择项目</option>';
      select.disabled = true;
      return;
    }
    try {
      const response = await global.NF.api.get('/projects?limit=200');
      deliveryProjects = Array.isArray(response?.items) ? response.items : [];
      const currentId = auth.getProjectId() || '';
      select.disabled = false;
      select.innerHTML = '<option value="">请选择云端项目…</option>' + deliveryProjects.map((project) =>
        `<option value="${esc(project.id)}"${String(project.id) === String(currentId) ? ' selected' : ''}>${esc(project.name || project.code || project.id)}${project.code ? ` (${esc(project.code)})` : ''}</option>`
      ).join('');
      if (currentId && deliveryProjects.some((project) => String(project.id) === String(currentId))) select.value = currentId;
    } catch (error) {
      deliveryProjects = [];
      select.disabled = false;
      select.innerHTML = `<option value="">项目列表不可用：${esc(error.message || '加载失败')}</option>`;
    }
  }

  function syncDeliveryProjectSelect() {
    const select = $('deliveryProjectSelect');
    if (!select) return;
    const currentId = global.NF?.auth?.getProjectId?.() || '';
    if (deliveryProjects.some((project) => String(project.id) === String(currentId))) select.value = currentId;
  }

  function applyPermissions() {
    const auth = global.NF?.auth;
    const allowed = Object.keys(labels).filter((name) => permissionAllows(name));
    document.querySelectorAll('[data-workspace]').forEach((button) => {
      const name = button.dataset.workspace;
      const visible = allowed.includes(name);
      button.hidden = !visible;
      button.disabled = !visible;
      button.setAttribute('aria-hidden', String(!visible));
    });
    if (!allowed.includes(current) && allowed.length) {
      const target = allowed[0];
      switchWorkspace(target);
    } else if (current === 'delivery') {
      refreshDeliveryProjects();
    }
    if (auth?.mode === 'online' && auth.isAuthenticated?.() && !defaultHomeApplied && current === 'bom') {
      defaultHomeApplied = true;
      switchWorkspace('home');
    }
    if (!allowOpsWorkspace()) {
      const opsPanel = $('workspace-ops');
      if (opsPanel && current === 'ops') switchWorkspace(allowed[0] || 'bom');
    }
  }

  function allowOpsWorkspace() {
    return permissionAllows('ops');
  }

  function init() {
    if (initialized) return;
    initialized = true;
    document.querySelectorAll('[data-workspace]').forEach((button) => button.addEventListener('click', () => switchWorkspace(button.dataset.workspace)));
    if ($('saveBomSnapshot')) $('saveBomSnapshot').addEventListener('click', onSaveBom);
    const deliverySelect = $('deliveryProjectSelect');
    if (deliverySelect) {
      deliverySelect.addEventListener('change', () => {
        const project = deliveryProjects.find((item) => String(item.id) === String(deliverySelect.value));
        if (project) global.NF?.auth?.setProject?.(project);
        else global.NF?.auth?.clearProject?.();
      });
    }
    document.addEventListener('nf:auth-changed', () => {
      applyPermissions();
      refreshDeliveryProjects();
    });
    document.addEventListener('nf:project-changed', () => {
      syncDeliveryProjectSelect();
      if (current === 'delivery') global.ProjectConnection?.onShow?.();
    });
    wrapSwitch();
    orderProjectPanels();
    applyPermissions();
    if (global.NF?.auth?.init) global.NF.auth.init();
  }

  global.WorkspaceNavigation = {
    init, switchTo: switchWorkspace, getCurrent: () => current, renderLibrary,
    refreshPermissions: applyPermissions, refreshDeliveryProjects,
    allowedWorkspaces: () => Object.keys(labels).filter((name) => permissionAllows(name))
  };
  document.addEventListener('DOMContentLoaded', init);
})(typeof window !== 'undefined' ? window : globalThis);
