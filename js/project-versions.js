/* PART 2: cloud project versions + preliminary asset rack snapshot (six tables). */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const state = { panel: null, projectId: '', versions: [], loading: false, error: '', busy: '', request: 0, initialized: false };
  const esc = (value) => NF.escapeHtml ? NF.escapeHtml(value) : String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (value) => Number(value || 0).toLocaleString('en-US');

  function canAccess() {
    const auth = NF.auth;
    if (!auth || !auth.isAuthenticated?.() || auth.isOffline?.()) return false;
    return auth.hasPermission ? auth.hasPermission('design:access') : auth.can?.('admin') === true;
  }

  function projectId() {
    return NF.auth?.getProjectId?.() || '';
  }

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const workspace = document.getElementById('workspace-rack');
    if (!workspace) return null;
    let panel = document.getElementById('projectVersionsPanel');
    if (panel) { state.panel = panel; return panel; }
    panel = document.createElement('section');
    panel.id = 'projectVersionsPanel';
    panel.className = 'pv-panel';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'projectVersionsTitle');
    panel.innerHTML = `<header class="pv-head"><div><span class="eyebrow">PART 2 · CLOUD PROJECT VERSIONS</span><h2 id="projectVersionsTitle">云端项目版本 · 初步资产机架位快照</h2><p>保存项目时固化：布局 + 初步资产机架位六表（IDC / Building / Room / Row / Rack / RackSpace）+ BOM 来源 + Data Hall；离线仅保存本地草稿。</p></div><button class="btn btn-ghost btn-small" type="button" data-pv-action="refresh">刷新版本</button></header><div class="pv-body" data-pv-body></div>`;
    const studio = document.getElementById('layoutStudio');
    if (studio && studio.parentNode === workspace) workspace.insertBefore(panel, studio);
    else workspace.prepend(panel);
    state.panel = panel;
    return panel;
  }

  function formatDate(value) {
    if (!value) return '时间未知';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false });
  }

  function render() {
    const panel = ensurePanel();
    if (!panel) return;
    const visible = canAccess();
    panel.hidden = !visible;
    if (!visible) return;
    const host = panel.querySelector('[data-pv-body]');
    if (!host) return;
    const project = NF.auth?.getProject?.();
    if (!projectId()) {
      host.innerHTML = '<p class="pv-empty" role="status">请先在「项目」工作区选择云端项目；选择后保存项目会自动生成云端项目版本。</p>';
      return;
    }
    const errorBlock = state.error ? `<p class="pv-error" role="alert">${esc(state.error)}</p>` : '';
    if (state.loading && !state.versions.length) {
      host.innerHTML = `${errorBlock}<p class="pv-empty" role="status">正在读取云端项目版本…</p>`;
      return;
    }
    if (!state.versions.length) {
      host.innerHTML = `${errorBlock}<p class="pv-empty" role="status">当前云端项目「${esc(project?.name || state.projectId)}」还没有项目版本。请先在 Rack 布局完成机柜落位与 RackLayout 比对，然后点击“保存为项目（新版本）”，系统会自动生成云端项目版本与六表快照。</p>`;
      return;
    }
    const rows = state.versions.map((version) => {
      const counts = version.asset_counts || {};
      const hasSnapshot = Number(counts.rackSpaces || 0) > 0 || Number(counts.racks || 0) > 0;
      return `<article class="pv-version" data-pv-version="${esc(version.id)}">
        <div class="pv-version-main">
          <div><strong>v${esc(version.version_no)} · ${esc(version.name || '未命名项目')}</strong><span class="pv-badge">${esc(version.stage || 'planning')}</span></div>
          <p>${esc(version.notes || '无备注')}</p>
          <small>创建于 ${esc(formatDate(version.created_at))} · BOM 来源 ${esc(version.source_bom_id || '未记录')} · Data Hall ${esc(version.data_hall_id || '未记录')}</small>
        </div>
        <div class="pv-counts">
          <span>Building <b>${n(counts.buildings)}</b></span><span>Room <b>${n(counts.rooms)}</b></span><span>Row <b>${n(counts.rows)}</b></span><span>Rack <b>${n(counts.racks)}</b></span><span>RackSpace <b>${n(counts.rackSpaces)}</b></span>
        </div>
        <div class="pv-actions">
          <button class="btn btn-primary btn-small" type="button" data-pv-action="load-rack" data-pv-id="${esc(version.id)}"${state.busy ? ' disabled' : ''}>${state.busy === `load-${version.id}` ? '加载中…' : '加载到 Rack'}</button>
          <button class="btn btn-primary btn-small" type="button" data-pv-action="download-assets" data-pv-id="${esc(version.id)}"${hasSnapshot ? '' : ' disabled'}>下载六表资产机架位</button>
          <button class="btn btn-ghost btn-small" type="button" data-pv-action="download-json" data-pv-id="${esc(version.id)}">下载版本 JSON</button>
        </div>
      </article>`;
    }).join('');
    host.innerHTML = `${errorBlock}<p class="pv-meta">当前云端项目：<b>${esc(project?.name || state.projectId)}</b> · 共 ${state.versions.length} 个版本</p>${rows}`;
  }

  async function refresh() {
    const target = projectId();
    if (!canAccess() || !target) {
      state.projectId = target; state.versions = []; state.error = ''; render(); return;
    }
    state.projectId = target;
    const ticket = ++state.request;
    state.loading = true; state.error = ''; render();
    try {
      const result = await NF.api.get(`/projects/${encodeURIComponent(target)}/project-versions`);
      if (ticket !== state.request) return;
      state.versions = Array.isArray(result?.items) ? result.items : [];
    } catch (error) {
      if (ticket !== state.request) return;
      state.versions = [];
      state.error = error.message || '读取云端项目版本失败';
    } finally {
      if (ticket === state.request) { state.loading = false; render(); }
    }
  }

  async function downloadFrom(path, filename, type) {
    const response = await NF.api.raw(path, { headers: { Accept: '*/*' } });
    if (!response.ok) {
      let detail = response.statusText || `HTTP ${response.status}`;
      try { const data = await response.json(); detail = data?.detail?.message || data?.detail || detail; } catch (error) { /* keep status */ }
      throw new Error(String(detail));
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.hidden = true;
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    NF.toast?.(`已下载 ${filename}`);
  }

  async function runDownload(action, versionId) {
    if (state.busy) return;
    const version = state.versions.find((item) => String(item.id) === String(versionId));
    if (!version) return;
    state.busy = action;
    try {
      const base = `/projects/${encodeURIComponent(state.projectId)}/project-versions/${encodeURIComponent(version.id)}`;
      if (action === 'download-assets') {
        await downloadFrom(`${base}/assets.xlsx`, `project-${state.projectId}-v${version.version_no}-assets.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else {
        const detail = await NF.api.get(base);
        const blob = new Blob([JSON.stringify(detail, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a'); anchor.href = url; anchor.download = `project-version-v${version.version_no}.json`; anchor.hidden = true;
        document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        NF.toast?.(`已下载云端项目版本 v${version.version_no} JSON`);
      }
    } catch (error) {
      NF.toast?.(`下载失败：${error.message || '网络错误'}`, true);
    } finally { state.busy = ''; render(); }
  }

  async function runLoad(versionId) {
    if (state.busy) return;
    const version = state.versions.find((item) => String(item.id) === String(versionId));
    if (!version) return;
    state.busy = `load-${versionId}`; state.error = '';
    render();
    try {
      const detail = await NF.api.get(`/projects/${encodeURIComponent(state.projectId)}/project-versions/${encodeURIComponent(version.id)}`);
      const studio = global.RackLayoutStudio;
      if (!studio?.loadCloudVersion) throw new Error('Rack 布局模块尚未加载，无法加载云端版本');
      studio.loadCloudVersion(detail);
      NF.toast?.(`已把云端项目版本 v${version.version_no} 加载回 Rack（保存为新本地草稿；云端快照保持不变）`);
    } catch (error) {
      state.error = error.message || '加载云端项目版本失败';
      NF.toast?.(state.error, true);
    } finally {
      state.busy = ''; render();
    }
  }

  function onClick(event) {
    const target = event.target.closest('[data-pv-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.pvAction;
    if (action === 'refresh') refresh();
    else if (action === 'load-rack') runLoad(target.dataset.pvId);
    else if (action === 'download-assets' || action === 'download-json') runDownload(action, target.dataset.pvId);
  }

  function init() {
    if (state.initialized) return;
    if (!document.getElementById('workspace-rack')) return;
    state.initialized = true;
    const panel = ensurePanel();
    if (!panel) return;
    panel.addEventListener('click', onClick);
    document.addEventListener('nf:auth-changed', refresh);
    document.addEventListener('nf:project-changed', refresh);
    document.addEventListener('nf:workspace-changed', (event) => { if (event.detail?.name === 'rack') refresh(); });
    document.addEventListener('nf:project-version-synced', refresh);
    render();
  }

  global.ProjectVersions = { refresh, mount: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
