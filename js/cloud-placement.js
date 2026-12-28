(function (global) {
  'use strict';

  const state = {
    initialized: false,
    panel: null,
    request: 0,
    detailRequest: 0,
    projectId: '',
    plans: [],
    dataHalls: [],
    bomVersions: [],
    selectedDataHallId: '',
    selectedBomVersionId: '',
    selectedPlanId: null,
    planDetail: null,
    selectedVersionId: null,
    loading: false,
    detailLoading: false,
    busy: '',
    error: '',
    notice: '',
    detailError: '',
    errorDetails: [],
    newPlanName: '',
    versionNotes: '',
    syncResult: null,
    uploadWarnings: []
  };

  function escapeHtml(value) {
    if (typeof global.NF?.escapeHtml === 'function') return global.NF.escapeHtml(value);
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }

  function context() {
    const nf = global.NF;
    if (!nf?.auth || !nf.api) return { available: false, offline: true, authenticated: false, projectId: null, project: null };
    let offline = false;
    let authenticated = false;
    try {
      offline = typeof nf.auth.isOffline === 'function' ? nf.auth.isOffline() : nf.auth.mode === 'offline';
      authenticated = typeof nf.auth.isAuthenticated === 'function' ? nf.auth.isAuthenticated() : false;
    } catch (error) {
      return { available: false, offline: true, authenticated: false, projectId: null, project: null };
    }
    let project = null;
    let projectId = null;
    try {
      project = typeof nf.auth.getProject === 'function' ? nf.auth.getProject() : null;
      projectId = typeof nf.auth.getProjectId === 'function' ? nf.auth.getProjectId() : project?.id || null;
    } catch (error) {}
    return { available: true, offline, authenticated, projectId, project };
  }

  function canWrite() {
    const auth = global.NF?.auth;
    if (!auth || typeof auth.can !== 'function') return false;
    try { return Boolean(auth.hasPermission ? auth.hasPermission('design:access') : auth.can('admin')); } catch (error) { return false; }
  }

  function canSyncAssets() {
    const auth = global.NF?.auth;
    if (!auth || typeof auth.can !== 'function') return false;
    try { return Boolean(auth.hasPermission ? auth.hasPermission('assets:access') : auth.can('admin')); } catch (error) { return false; }
  }

  function toast(message, isError) {
    if (typeof global.NF?.toast === 'function') global.NF.toast(String(message), Boolean(isError));
    else if (typeof global.BOMStudio?.toast === 'function') global.BOMStudio.toast(String(message));
  }

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const workspace = document.getElementById('workspace-rack');
    if (!workspace) return null;
    let panel = document.getElementById('cloudPlacementPanel');
    if (panel) {
      state.panel = panel;
      return panel;
    }
    panel = document.createElement('section');
    panel.id = 'cloudPlacementPanel';
    panel.className = 'cpl-panel';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'cloudPlacementTitle');
    panel.innerHTML = `
      <header class="cpl-head">
        <div class="cpl-heading">
          <span class="eyebrow">CLOUD PLACEMENT</span>
          <h2 id="cloudPlacementTitle">云端落位方案 · 多方案 / 版本 / Excel</h2>
          <p data-cpl-project>未选择云端项目</p>
        </div>
        <button class="btn btn-ghost btn-small" type="button" data-cpl-action="refresh" hidden>刷新</button>
      </header>
      <p class="cpl-gate" data-cpl-gate role="status" hidden></p>
      <details class="cpl-fold" data-cpl-fold hidden>
        <summary><span>展开方案、版本与 Excel 操作</span><span data-cpl-fold-meta>同步云端方案</span></summary>
        <div class="cpl-body" data-cpl-body></div>
      </details>`;
    const studio = document.getElementById('layoutStudio');
    if (studio && studio.parentNode === workspace) workspace.insertBefore(panel, studio);
    else workspace.prepend(panel);
    state.panel = panel;
    return panel;
  }

  function statusLabel(status) {
    return ({ draft: '草稿', confirmed: '已确认', archived: '已归档' })[status] || status || '未知';
  }

  function statusClass(status) {
    return ['draft', 'confirmed', 'archived'].includes(status) ? status : 'draft';
  }

  function formatDate(value) {
    if (!value) return '时间未知';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false });
  }

  function formatNumber(value) {
    if (value === null || value === undefined || value === '') return '—';
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString('zh-CN') : '—';
  }

  function pathId(value) {
    return encodeURIComponent(String(value ?? ''));
  }

  function errorMessage(error) {
    const detail = error?.data?.detail ?? error?.detail;
    if (typeof detail === 'string' && detail) return detail;
    if (detail && typeof detail.message === 'string' && detail.message) return detail.message;
    return error?.message || '云端请求失败，请稍后重试';
  }

  function messageItems(value) {
    if (value === null || value === undefined || value === '') return [];
    if (Array.isArray(value)) return value.flatMap(messageItems);
    if (typeof value === 'string') return [value];
    if (typeof value === 'object') {
      if (value.message || value.text || value.detail) return messageItems(value.message || value.text || value.detail);
      return Object.entries(value).flatMap(([key, item]) => messageItems(item).map((text) => `${key}：${text}`));
    }
    return [String(value)];
  }

  function errorDetails(error) {
    const detail = error?.data?.detail ?? error?.detail;
    return detail && typeof detail === 'object' ? messageItems(detail.errors) : [];
  }

  function nullableNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function componentQty(value) {
    if (value === null || value === undefined || value === '') return 1;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 1;
  }

  function componentLabel(component) {
    if (Array.isArray(component)) return String(component[0] ?? '');
    if (!component || typeof component !== 'object') return '';
    return String(component.label || component.name || component.model || '');
  }

  function modelFromLabel(label) {
    const match = String(label || '').match(/\bSN\d{3,}[A-Za-z0-9_-]*\b/);
    return match ? match[0] : '';
  }

  function mapAssetComponent(component) {
    if (Array.isArray(component)) {
      const label = String(component[0] ?? '').trim();
      if (!label) return null;
      return { role: label, model: modelFromLabel(label) || label, qty: componentQty(component[1]) };
    }
    if (!component || typeof component !== 'object') return null;
    const label = componentLabel(component).trim();
    if (!label) return null;
    if (/^HPS 服务器/.test(label)) {
      const output = { role: 'HPS 服务器', model: label, qty: componentQty(component.qty ?? component.count) };
      const uHeight = nullableNumber(component.uHeight ?? component.u_height);
      if (uHeight !== null) output.u_height = uHeight;
      return output;
    }
    if (/^普通服务器/.test(label)) {
      const output = { role: '普通服务器', model: label, qty: componentQty(component.qty ?? component.count) };
      const uHeight = nullableNumber(component.uHeight ?? component.u_height);
      if (uHeight !== null) output.u_height = uHeight;
      return output;
    }
    if (/compute trays|OSFP|计算网络接口|预留扩容位|In-Row CDU/i.test(label)) return null;
    if (/随柜附带/.test(label) && !/SN2201/i.test(label)) return null;
    const model = modelFromLabel(label) || (/Firewall/i.test(label) ? 'Firewall' : (component.model && String(component.model).trim()) || label);
    const roleText = String(component.role || component.name || '').trim() || (modelFromLabel(label) ? 'switch' : label);
    const roleCode = String(component.roleCode || component.role_code || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(label, roleText) : '') || '');
    const output = {
      role: roleText,
      model,
      qty: componentQty(component.qty ?? component.count)
    };
    if (roleCode) output.role_code = roleCode;
    const uHeight = nullableNumber(component.uHeight ?? component.u_height);
    if (uHeight !== null) output.u_height = uHeight;
    return output;
  }

  function mapRackComponents(source, rackType) {
    const originals = Array.isArray(source.components) ? source.components : [];
    if (rackType === 'gpu') {
      let model = '';
      for (const item of originals) {
        const match = componentLabel(item).match(/GPU[（(]([^）)]+)[）)]/);
        if (match && match[1].trim()) { model = match[1].trim(); break; }
      }
      if (!model) model = String(source.model || source.modelSummary || 'GB300 NVL72');
      const gpu = [{ role: 'GPU', model, qty: 1, u_height: 48 }];
      const accessories = originals
        .filter(item => /^SN2201(?:\s*随柜附带管理口|_M)/.test(componentLabel(item)))
        .map(mapAssetComponent)
        .filter(Boolean);
      return gpu.concat(accessories);
    }
    if (rackType === 'cdu' || rackType === 'spare') return [];
    if (originals.length) return originals.map(mapAssetComponent).filter(Boolean);
    return [];
  }

  function mapRack(rack) {
    const source = rack && typeof rack === 'object' ? rack : {};
    const rackType = String(source.type || source.rackType || 'rack');
    let components = mapRackComponents(source, rackType);
    if (!components.length && rackType !== 'cdu' && rackType !== 'spare') {
      const model = source.modelSummary || source.model || source.rackModel || source.id;
      if (model) components = [{
        role: rackType,
        model: String(model),
        qty: Number(source.member) > 0 ? Number(source.member) : 1
      }];
    }
    const output = {
      rack_uid: String(source.id || source.rack_uid || source.rackCode || source.code || ''),
      hall_code: String(source.hall_code || source.hallCode || source.siteHallCode || ''),
      rack_code: String(source.code || source.rackCode || source.id || ''),
      rack_type: rackType,
      row_id: String(source.rowId ?? source.row ?? ''),
      position: nullableNumber(source.position),
      ru: nullableNumber(source.ru),
      power_kw: nullableNumber(source.power_kw ?? source.powerKw ?? source.power),
      pdu_kw: nullableNumber(source.pdu_kw ?? source.pduCapacityKw ?? source.pduPowerKw),
      su: String(source.su || source.suLabel || source.suSpan || ''),
      components
    };
    if (rackType === 'cdu' || rackType === 'spare') output.asset_eligible = false;
    return output;
  }

  function cloneJson(value, fallback) {
    if (value === undefined || value === null) return fallback;
    try { return JSON.parse(JSON.stringify(value)); } catch (error) { return fallback; }
  }

  function captureCurrentLayout() {
    try {
      const studio = global.RackLayoutStudio;
      if (!studio || typeof studio.getState !== 'function') throw new Error('当前页面尚无可保存的布局，请先生成推荐落位或录入 Data Hall');
      const raw = studio.getState();
      const current = raw?.current && !Array.isArray(raw?.racks) ? raw.current : raw;
      if (!current || !Array.isArray(current.racks) || !current.racks.length) throw new Error('当前页面尚无可保存的布局，请先生成推荐落位或录入 Data Hall');
      const dataHall = raw?.hall ?? current.hall ?? current.dataHall ?? current.data_hall ?? current.settings?.dataHall ?? raw?.current?.settings?.dataHall ?? null;
      const selectedHall = state.dataHalls.find((item) => String(item.id) === String(state.selectedDataHallId)) || null;
      const selectedHallCode = String(selectedHall?.hall_code || selectedHall?.data?.identity?.hallId || dataHall?.hall_code || dataHall?.identity?.hallId || current.settings?.roomId || '').trim();
      const rows = current.rows || current.rack_rows || raw?.rows || raw?.current?.rows || [];
      const mappedRacks = current.racks.map((rack, index) => {
        const item = mapRack(rack);
        const multiHall = Array.isArray(current.siteCheck?.distribution) && current.siteCheck.distribution.length > 1;
        const localHallCode = String(rack?.siteHallCode || rack?.hallCode || rack?.hall_code || '').trim();
        item.hall_code = (multiHall ? (localHallCode || selectedHallCode) : (selectedHallCode || localHallCode || item.hall_code || '')).trim();
        if (multiHall && item.hall_code && item.rack_code && !String(item.rack_code).startsWith(`${item.hall_code}-`)) item.rack_code = `${item.hall_code}-${item.rack_code}`;
        return item;
      });
      const hallMap = new Map();
      mappedRacks.forEach((item) => {
        const code = String(item.hall_code || selectedHallCode || '').trim();
        if (code && !hallMap.has(code)) hallMap.set(code, { hall_code: code, name: (selectedHall && selectedHall.hall_code === code ? selectedHall.name : '') || dataHall?.identity?.name || dataHall?.name || code });
      });
      if (selectedHallCode && !hallMap.has(selectedHallCode)) hallMap.set(selectedHallCode, { hall_code: selectedHallCode, name: selectedHall?.name || dataHall?.identity?.name || selectedHallCode });
      const hallRecord = cloneJson(dataHall, null) || {};
      if (selectedHallCode) hallRecord.hall_code = selectedHallCode;
      if (selectedHall?.name && !hallRecord.name) hallRecord.name = selectedHall.name;
      return {
        schema: 'nf.placement/v1',
        data_hall: Object.keys(hallRecord).length ? hallRecord : null,
        data_halls: [...hallMap.values()],
        data_hall_id: state.selectedDataHallId || null,
        bom_version_id: state.selectedBomVersionId || null,
        rack_rows: cloneJson(Array.isArray(rows) ? rows : [], []),
        racks: mappedRacks,
        meta: {
          source: 'browser-current-layout',
          captured_at: new Date().toISOString(),
          server_layout: Boolean(global.RackLayoutStudio)
        }
      };
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('当前页面尚无可保存的布局，请先生成推荐落位或录入 Data Hall');
      toast(failure.message, true);
      throw failure;
    }
  }

  function resetForProject(projectId) {
    const key = String(projectId || '');
    if (state.projectId === key) return;
    state.projectId = key;
    state.plans = [];
    state.dataHalls = [];
    state.bomVersions = [];
    state.selectedDataHallId = '';
    state.selectedBomVersionId = '';
    state.selectedPlanId = null;
    state.planDetail = null;
    state.selectedVersionId = null;
    state.error = '';
    state.notice = '';
    state.detailError = '';
    state.errorDetails = [];
    state.syncResult = null;
    state.uploadWarnings = [];
    state.detailRequest += 1;
  }

  function currentPlan() {
    if (state.planDetail && String(state.planDetail.id) === String(state.selectedPlanId)) return state.planDetail;
    return state.plans.find((plan) => String(plan.id) === String(state.selectedPlanId)) || null;
  }

  function versions() {
    const list = Array.isArray(state.planDetail?.versions) ? state.planDetail.versions : [];
    return list.slice().sort((a, b) => Number(b.version_no || 0) - Number(a.version_no || 0) || new Date(b.created_at || 0) - new Date(a.created_at || 0));
  }

  function currentVersion() {
    return versions().find((version) => String(version.id) === String(state.selectedVersionId)) || null;
  }

  function planOptions() {
    if (state.loading) return '<option>正在加载方案…</option>';
    if (!state.plans.length) return '<option value="">暂无云端落位方案</option>';
    return state.plans.map((plan) => `<option value="${escapeHtml(plan.id)}"${String(plan.id) === String(state.selectedPlanId) ? ' selected' : ''}>${escapeHtml(plan.name || '未命名方案')} · ${escapeHtml(plan.kind || 'custom')} · ${escapeHtml(formatNumber(plan.version_count ?? 0))} 版</option>`).join('');
  }

  function versionRows() {
    if (state.detailLoading) return '<p class="cpl-empty" role="status">正在加载方案版本…</p>';
    if (!state.selectedPlanId) return '<p class="cpl-empty">新建或选择一个方案后管理版本。</p>';
    const list = versions();
    if (!list.length) return '<p class="cpl-empty">该方案还没有版本，可保存当前页面布局或上传 Excel。</p>';
    return `<div class="cpl-version-list" role="radiogroup" aria-label="落位方案版本">${list.map((version) => {
      const selected = String(version.id) === String(state.selectedVersionId);
      return `<label class="cpl-version${selected ? ' is-selected' : ''}">
        <input type="radio" name="cpl-version" value="${escapeHtml(version.id)}" data-cpl-version="${escapeHtml(version.id)}"${selected ? ' checked' : ''} />
        <span class="cpl-version-main"><strong>v${escapeHtml(version.version_no ?? '—')}</strong><small>${escapeHtml(version.notes || '无版本备注')}</small></span>
        <span class="cpl-version-side"><span class="cpl-badge ${statusClass(version.status)}">${escapeHtml(statusLabel(version.status))}</span><time datetime="${escapeHtml(version.created_at || '')}">${escapeHtml(formatDate(version.created_at))}</time></span>
      </label>`;
    }).join('')}</div>`;
  }

  function validationBlock(validation) {
    if (!validation || typeof validation !== 'object') return '<p class="cpl-hint">当前版本尚未提供服务端校验详情。</p>';
    const errors = messageItems(validation.errors);
    const warnings = messageItems(validation.warnings);
    if (!errors.length && !warnings.length) return `<p class="cpl-valid">${validation.valid === true ? '服务端校验通过。' : '服务端未返回校验错误或警告。'}</p>`;
    return `${errors.length ? `<div class="cpl-validation is-error"><strong>校验错误</strong><ul>${errors.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>` : ''}
      ${warnings.length ? `<div class="cpl-validation is-warning"><strong>校验警告</strong><ul>${warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>` : ''}`;
  }

  function actionErrorBlock() {
    if (!state.errorDetails.length) return '';
    return `<div class="cpl-validation is-error" role="alert"><strong>操作未能完成，请处理以下问题</strong><ul>${state.errorDetails.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`;
  }

  function assetResultBlock() {
    if (!state.syncResult) return '';
    const result = state.syncResult;
    return `<section class="cpl-asset-result" aria-label="资产同步结果">
      <h4>资产已同步</h4>
      <p>新增 ${escapeHtml(formatNumber(result.created ?? 0))} · 更新 ${escapeHtml(formatNumber(result.updated ?? 0))} · 移除 ${escapeHtml(formatNumber(result.removed ?? 0))} · 总计 ${escapeHtml(formatNumber(result.total ?? 0))}</p>
      <button class="btn btn-ghost btn-small" type="button" data-cpl-action="open-assets">前往资产管理查看</button>
    </section>`;
  }

  function warningsBlock() {
    if (!state.uploadWarnings.length) return '';
    return `<div class="cpl-validation is-warning"><strong>Excel 导入警告</strong><ul>${state.uploadWarnings.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`;
  }

  function renderVersionDetail() {
    if (state.detailLoading) return '<p class="cpl-empty" role="status">正在读取版本详情…</p>';
    if (state.detailError) return `<p class="cpl-notice is-error" role="alert">${escapeHtml(state.detailError)}</p>`;
    if (!state.selectedPlanId) return '<p class="cpl-empty">请选择云端落位方案。</p>';
    const version = currentVersion();
    if (!version) return '<p class="cpl-empty">当前方案还没有可查看的版本。</p>';
    const layout = version.layout_json && typeof version.layout_json === 'object' ? version.layout_json : {};
    const rackCount = Array.isArray(layout.racks) ? layout.racks.length : 0;
    const halls = Array.isArray(layout.data_halls) ? layout.data_halls.filter((item) => item && typeof item === 'object') : [];
    const hall = halls[0] || (layout.data_hall && typeof layout.data_hall === 'object' ? layout.data_hall : {});
    const hallName = halls.length > 1
      ? `${halls.length} 个 Data Hall：${halls.map((item) => item.hall_code || item.name || item.hallId || item.hall_id || '未命名').join('、')}`
      : (hall.identity?.name || hall.name || hall.hallId || hall.hall_id || layout.data_hall_id || version.data_hall_id || '未关联 Data Hall');
    const confirmed = version.status === 'confirmed';
    const writable = canWrite();
    return `<div class="cpl-detail-title">
        <div><h3>版本 v${escapeHtml(version.version_no ?? '—')}</h3><p>${escapeHtml(version.notes || '无版本备注')} · ${escapeHtml(formatDate(version.created_at))}</p></div>
        <span class="cpl-badge ${statusClass(version.status)}">${escapeHtml(statusLabel(version.status))}</span>
      </div>
      <div class="cpl-metrics">
        <div><span>机柜</span><strong>${escapeHtml(formatNumber(rackCount))}</strong></div>
        <div><span>Data Hall</span><strong class="cpl-metric-text">${escapeHtml(hallName)}</strong></div>
        <div><span>BOM 版本</span><strong class="cpl-metric-text">${escapeHtml(version.bom_version_id || '未关联')}</strong></div>
      </div>
      ${validationBlock(version.validation_json)}
      <div class="cpl-actions">
        <button class="btn btn-primary btn-small" type="button" data-cpl-action="confirm-version"${state.busy || confirmed || !writable ? ' disabled' : ''}>${state.busy === 'confirm-version' ? '确认中…' : confirmed ? '当前版本已确认' : '确认当前版本'}</button>
        <button class="btn btn-ghost btn-small" type="button" data-cpl-action="sync-assets"${state.busy || !confirmed || !canSyncAssets() ? ' disabled' : ''} title="${confirmed ? '根据已确认落位生成或更新资产' : '请先确认当前版本'}">${state.busy === 'sync-assets' ? '生成资产中…' : '确认落位并生成资产'}</button>
      </div>
      ${!confirmed ? '<p class="cpl-hint">生成资产仅在当前版本确认后可用；切换版本会重新按所选版本判断。</p>' : ''}
      ${!writable ? '<p class="cpl-hint">确认版本、修改方案与上传新版本需要 planner 或 admin 角色。</p>' : ''}
      ${confirmed && !canSyncAssets() ? '<p class="cpl-hint">生成资产需要 planner、admin 或 asset 角色。</p>' : ''}
      ${assetResultBlock()}`;
  }

  function renderOnline() {
    const plan = currentPlan();
    const writable = canWrite();
    const latest = plan?.latest_version || versions()[0] || null;
    return `${state.error ? `<p class="cpl-notice is-error" role="alert">${escapeHtml(state.error)}</p>` : ''}
      ${state.notice ? `<p class="cpl-notice" role="status">${escapeHtml(state.notice)}</p>` : ''}
      ${actionErrorBlock()}
      <div class="cpl-plan-grid">
        <section class="cpl-card" aria-labelledby="cplPlansTitle">
          <div class="cpl-card-head"><div><span class="eyebrow">PLANS</span><h3 id="cplPlansTitle">方案管理</h3></div><span class="cpl-count">${state.loading ? '加载中' : `${state.plans.length} 个方案`}</span></div>
          <label class="cpl-field" for="cplPlanSelect"><span>当前方案</span><select id="cplPlanSelect" data-cpl-plan-select${state.busy || state.loading || !state.plans.length ? ' disabled' : ''}>${planOptions()}</select></label>
          ${plan ? `<div class="cpl-plan-summary"><strong>${escapeHtml(plan.name || '未命名方案')}</strong><p>${escapeHtml(plan.description || '暂无方案说明')}</p><small>${latest ? `最新 v${escapeHtml(latest.version_no ?? '—')} · ${escapeHtml(statusLabel(latest.status))} · ${escapeHtml(formatDate(latest.created_at))}` : '尚无版本'}${plan.bom_version_id ? ` · BOM ${escapeHtml(plan.bom_version_id)}` : ''}</small></div>` : ''}
          <div class="cpl-actions">
            <button class="btn btn-ghost btn-small" type="button" data-cpl-action="copy-plan"${state.busy || !plan || !writable ? ' disabled' : ''}>${state.busy === 'copy-plan' ? '复制中…' : '复制方案'}</button>
            <button class="btn btn-ghost btn-small" type="button" data-cpl-action="refresh"${state.busy ? ' disabled' : ''}>刷新</button>
          </div>
          ${writable ? `<form class="cpl-create" data-cpl-create>
            <label class="cpl-field" for="cplNewPlanName"><span>新建方案名称</span><input id="cplNewPlanName" name="name" type="text" required maxlength="200" value="${escapeHtml(state.newPlanName)}" placeholder="例如：DC1 · 候选方案 B"${state.busy ? ' disabled' : ''} /></label>
            <button class="btn btn-primary btn-small" type="submit"${state.busy ? ' disabled' : ''}>${state.busy === 'create-plan' ? '创建中…' : '新建方案'}</button>
          </form>` : '<p class="cpl-hint">当前角色只读；新建、复制和版本写入需要 planner 或 admin 角色。</p>'}
        </section>
        <section class="cpl-card" aria-labelledby="cplVersionsTitle">
          <div class="cpl-card-head"><div><span class="eyebrow">VERSIONS</span><h3 id="cplVersionsTitle">版本列表</h3></div><span class="cpl-count">${versions().length} 个版本</span></div>
          ${versionRows()}
        </section>
      </div>
      <section class="cpl-card cpl-detail" aria-label="落位版本详情">${renderVersionDetail()}</section>
      <section class="cpl-card" aria-labelledby="cplVersionInputTitle">
        <div class="cpl-card-head"><div><span class="eyebrow">VERSION INPUT</span><h3 id="cplVersionInputTitle">Excel 与当前页面布局</h3></div><button class="btn btn-ghost btn-small" type="button" data-cpl-action="template"${state.busy ? ' disabled' : ''}>${state.busy === 'template' ? '准备模板…' : '下载落位 Excel 模板'}</button></div>
        <p class="cpl-hint">多 Data Hall：一个 Excel 可在 DataHall 表写多行机房（hall_code 唯一），RackRows/Placement 每行填写对应 hall_code；模板「说明」页有完整示例与填写规则。只用一个机房时保留一行即可。</p>
        <div class="cpl-input-grid">
          <label class="cpl-field" for="cplDataHallSelect"><span>关联 Data Hall（确认门禁）</span><select id="cplDataHallSelect" data-cpl-datahall${state.busy || !writable ? ' disabled' : ''}><option value="">未选择 Data Hall…</option>${state.dataHalls.map((hall) => `<option value="${escapeHtml(hall.id)}"${String(hall.id) === String(state.selectedDataHallId) ? ' selected' : ''}>${escapeHtml(`${hall.name || '未命名'}${hall.hall_code ? ` (${hall.hall_code})` : ''}${hall.status ? ` · ${hall.status}` : ''}`)}</option>`).join('')}</select></label>
          <label class="cpl-field" for="cplBomVersionSelect"><span>关联 BOM 版本（需已确认）</span><select id="cplBomVersionSelect" data-cpl-bomversion${state.busy || !writable ? ' disabled' : ''}><option value="">未选择 BOM 版本…</option>${state.bomVersions.map((bom) => `<option value="${escapeHtml(bom.id)}"${String(bom.id) === String(state.selectedBomVersionId) ? ' selected' : ''}>${escapeHtml(`${bom.name || '未命名'} · v${bom.version_no ?? '—'}${bom.status ? ` · ${bom.status}` : ''}`)}</option>`).join('')}</select></label>
        </div>
        ${!state.dataHalls.length || !state.bomVersions.length ? '<p class="cpl-hint">请先在项目工作区创建 Data Hall，并在 BOM 工作区上传/确认 BOM 版本；确认落位版本前必须关联并核对 BOM 与 Data Hall。</p>' : ''}
        <label class="cpl-field" for="cplVersionNotes"><span>新版本备注（可选）</span><input id="cplVersionNotes" type="text" maxlength="4000" value="${escapeHtml(state.versionNotes)}" placeholder="将同时用于 Excel 上传和页面布局保存"${state.busy || !writable ? ' disabled' : ''} /></label>
        <div class="cpl-input-grid">
          <div class="cpl-input-action"><label class="cpl-field" for="cplExcelFile"><span>上传修改后的 Excel</span><input id="cplExcelFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-cpl-excel${state.busy || !state.selectedPlanId || !writable ? ' disabled' : ''} /></label><small>选择 .xlsx 后自动上传到当前方案并生成新版本</small></div>
          <div class="cpl-input-action"><span class="cpl-field-label">浏览器当前布局</span><button class="btn btn-primary btn-small" type="button" data-cpl-action="capture"${state.busy || !state.selectedPlanId || !writable ? ' disabled' : ''}>${state.busy === 'capture' ? '保存中…' : '把当前页面布局存为新版本'}</button><small>只读取 RackLayoutStudio.getState()，不会改动当前布局</small></div>
        </div>
        ${warningsBlock()}
      </section>`;
  }

  function render() {
    const panel = ensurePanel();
    if (!panel) return;
    const current = context();
    if (!current.available || current.offline) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const projectName = panel.querySelector('[data-cpl-project]');
    if (projectName) projectName.textContent = current.project?.name ? `当前项目：${current.project.name}` : '当前项目：未选择';
    const active = current.authenticated && Boolean(current.projectId);
    const gate = panel.querySelector('[data-cpl-gate]');
    const fold = panel.querySelector('[data-cpl-fold]');
    const refreshButton = panel.querySelector('[data-cpl-action="refresh"]');
    if (refreshButton) {
      refreshButton.hidden = !active;
      refreshButton.disabled = Boolean(state.busy);
      refreshButton.textContent = state.loading ? '刷新中…' : '刷新';
    }
    if (gate) {
      gate.hidden = active;
      gate.textContent = current.authenticated ? '请先在「项目」工作区选择云端项目，再使用云端落位方案。' : '登录并选择云端项目后可使用云端落位方案';
    }
    if (fold) fold.hidden = !active;
    if (!active) return;
    const meta = panel.querySelector('[data-cpl-fold-meta]');
    if (meta) meta.textContent = state.loading ? '正在同步' : `${state.plans.length} 个方案 · ${currentVersion() ? '已选择 v' + (currentVersion().version_no ?? '—') : '请选择版本'}`;
    const body = panel.querySelector('[data-cpl-body]');
    if (body) body.innerHTML = renderOnline();
  }

  async function loadReferenceOptions(projectId) {
    try {
      const [hallsResult, bomsResult] = await Promise.all([
        global.NF.api.get(`/projects/${pathId(projectId)}/data-halls`).catch(() => null),
        global.NF.api.get(`/projects/${pathId(projectId)}/boms`).catch(() => null)
      ]);
      const halls = Array.isArray(hallsResult?.items) ? hallsResult.items : Array.isArray(hallsResult) ? hallsResult : [];
      const boms = Array.isArray(bomsResult?.items) ? bomsResult.items : Array.isArray(bomsResult) ? bomsResult : [];
      state.dataHalls = halls.filter((item) => item && item.id);
      state.bomVersions = boms.filter((item) => item && item.id);
      if (!state.dataHalls.some((item) => String(item.id) === String(state.selectedDataHallId))) {
        const active = state.dataHalls.find((item) => item.status !== 'archived') || state.dataHalls[0];
        state.selectedDataHallId = active ? active.id : '';
      }
      if (!state.bomVersions.some((item) => String(item.id) === String(state.selectedBomVersionId))) {
        const confirmed = state.bomVersions.find((item) => item.status === 'confirmed');
        const active = confirmed || state.bomVersions[0];
        state.selectedBomVersionId = active ? active.id : '';
      }
    } catch (error) {
      state.dataHalls = [];
      state.bomVersions = [];
    }
  }

  async function loadPlan(planId) {
    const request = state.request;
    const detailRequest = ++state.detailRequest;
    state.detailLoading = true;
    state.detailError = '';
    state.planDetail = null;
    state.syncResult = null;
    state.uploadWarnings = [];
    render();
    if (!planId) {
      state.detailLoading = false;
      render();
      return;
    }
    try {
      const detail = await global.NF.api.get(`/placement-plans/${pathId(planId)}`);
      if (request !== state.request || detailRequest !== state.detailRequest || String(state.selectedPlanId) !== String(planId)) return;
      state.planDetail = detail;
      const list = versions();
      if (!list.some((version) => String(version.id) === String(state.selectedVersionId))) {
        const latestId = detail.latest_version?.id;
        state.selectedVersionId = list.find((version) => String(version.id) === String(latestId))?.id ?? list[0]?.id ?? null;
      }
      const selectedVersion = list.find((version) => String(version.id) === String(state.selectedVersionId));
      if (selectedVersion?.data_hall_id && state.dataHalls.some((item) => String(item.id) === String(selectedVersion.data_hall_id))) state.selectedDataHallId = selectedVersion.data_hall_id;
      if (selectedVersion?.bom_version_id && state.bomVersions.some((item) => String(item.id) === String(selectedVersion.bom_version_id))) state.selectedBomVersionId = selectedVersion.bom_version_id;
      state.detailLoading = false;
      render();
    } catch (error) {
      if (request !== state.request || detailRequest !== state.detailRequest) return;
      state.planDetail = null;
      state.selectedVersionId = null;
      state.detailLoading = false;
      state.detailError = `方案详情加载失败：${errorMessage(error)}`;
      render();
    }
  }

  async function refresh() {
    const panel = ensurePanel();
    if (!panel) return;
    const ticket = ++state.request;
    const current = context();
    if (!current.available || current.offline || !current.authenticated || !current.projectId) {
      state.loading = false;
      state.detailLoading = false;
      resetForProject('');
      render();
      return;
    }
    resetForProject(current.projectId);
    state.loading = true;
    state.error = '';
    render();
    try {
      const result = await global.NF.api.get(`/projects/${pathId(current.projectId)}/placement-plans`);
      if (ticket !== state.request) return;
      state.plans = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : [];
      if (!state.plans.some((plan) => String(plan.id) === String(state.selectedPlanId))) {
        state.selectedPlanId = state.plans[0]?.id ?? null;
        state.selectedVersionId = null;
      }
      await loadReferenceOptions(current.projectId);
      state.loading = false;
      render();
      await loadPlan(state.selectedPlanId);
    } catch (error) {
      if (ticket !== state.request) return;
      state.loading = false;
      state.detailLoading = false;
      state.error = `云端落位方案加载失败：${errorMessage(error)}`;
      render();
    }
  }

  async function perform(name, work) {
    if (state.busy) return;
    state.busy = name;
    state.error = '';
    state.notice = '';
    state.detailError = '';
    state.errorDetails = [];
    render();
    try {
      await work();
    } catch (error) {
      state.error = errorMessage(error);
      state.errorDetails = errorDetails(error);
      render();
    } finally {
      state.busy = '';
      render();
    }
  }

  function createPlan(form) {
    const projectId = context().projectId;
    const name = String(form.elements.name?.value || '').trim();
    state.newPlanName = name;
    if (!name) {
      state.error = '请输入方案名称';
      render();
      form.elements.name?.focus();
      return;
    }
    if (!projectId) return;
    perform('create-plan', async () => {
      const created = await global.NF.api.post(`/projects/${pathId(projectId)}/placement-plans`, { name, kind: 'custom' });
      if (!created?.id) throw new Error('创建接口未返回有效方案');
      state.selectedPlanId = created.id;
      state.selectedVersionId = null;
      state.newPlanName = '';
      state.notice = `方案「${created.name || name}」已创建`;
      toast('云端落位方案已创建');
      await refresh();
    });
  }

  function copyPlan() {
    const plan = currentPlan();
    if (!plan?.id) return;
    perform('copy-plan', async () => {
      const created = await global.NF.api.post(`/placement-plans/${pathId(plan.id)}/copy`, { name: `${plan.name || '未命名方案'} · 副本` });
      if (!created?.id) throw new Error('复制接口未返回有效方案');
      state.selectedPlanId = created.id;
      state.selectedVersionId = created.latest_version?.id ?? null;
      state.notice = `已复制为「${created.name || plan.name}」`;
      toast('方案已复制');
      await refresh();
    });
  }

  function saveCurrentLayout() {
    const planId = state.selectedPlanId;
    if (!planId) return;
    let layout;
    try { layout = captureCurrentLayout(); } catch (error) { return; }
    perform('capture', async () => {
      const body = { layout_json: layout };
      if (state.selectedDataHallId) body.data_hall_id = state.selectedDataHallId;
      if (state.selectedBomVersionId) body.bom_version_id = state.selectedBomVersionId;
      if (state.versionNotes.trim()) body.notes = state.versionNotes.trim();
      const version = await global.NF.api.post(`/placement-plans/${pathId(planId)}/versions`, body);
      if (!version?.id) throw new Error('保存接口未返回有效版本');
      state.selectedVersionId = version.id;
      state.versionNotes = '';
      state.notice = `当前页面布局已保存为 v${version.version_no ?? '—'}，共 ${layout.racks.length} 个机柜`;
      toast('当前页面布局已保存为云端新版本');
      await refresh();
    });
  }

  function uploadExcel(input) {
    const file = input.files?.[0];
    const planId = state.selectedPlanId;
    if (!file || !planId) return;
    if (!/\.xlsx$/i.test(file.name)) {
      state.error = '落位回传仅支持 .xlsx 文件';
      render();
      return;
    }
    const data = new FormData();
    data.append('file', file);
    if (state.selectedDataHallId) data.append('data_hall_id', state.selectedDataHallId);
    if (state.selectedBomVersionId) data.append('bom_version_id', state.selectedBomVersionId);
    if (state.versionNotes.trim()) data.append('notes', state.versionNotes.trim());
    perform('upload-excel', async () => {
      const result = await global.NF.api.upload(`/placement-plans/${pathId(planId)}/versions/upload`, data);
      const version = result?.version || result;
      if (!version?.id) throw new Error('Excel 上传接口未返回有效版本');
      state.selectedVersionId = version.id;
      state.versionNotes = '';
      state.uploadWarnings = messageItems(result?.warnings);
      state.notice = `Excel 已上传并生成 v${version.version_no ?? '—'}${state.uploadWarnings.length ? `，有 ${state.uploadWarnings.length} 条警告` : ''}`;
      toast('落位 Excel 已上传为新版本');
      await refresh();
      state.uploadWarnings = messageItems(result?.warnings);
      render();
    });
  }

  function confirmVersion() {
    const version = currentVersion();
    if (!version?.id) return;
    perform('confirm-version', async () => {
      await global.NF.api.post(`/placement-versions/${pathId(version.id)}/confirm`, {});
      state.notice = `版本 v${version.version_no ?? '—'} 已确认，现在可以生成资产`;
      toast('落位版本已确认');
      await refresh();
    });
  }

  function syncAssets() {
    const version = currentVersion();
    if (!version?.id || version.status !== 'confirmed') return;
    perform('sync-assets', async () => {
      const result = await global.NF.api.post(`/placement-versions/${pathId(version.id)}/assets:sync`, {});
      state.syncResult = result || { created: 0, updated: 0, removed: 0, total: 0, version_id: version.id };
      state.notice = '已根据确认的落位版本同步资产，可前往资产管理查看';
      toast('资产同步完成');
      render();
    });
  }

  async function responseBlob(response) {
    if (response.ok) return response.blob();
    const text = await response.text();
    let message = text;
    try {
      const data = JSON.parse(text);
      message = typeof data.detail === 'string' ? data.detail : data.detail?.message || text;
    } catch (error) {}
    const failure = new Error(message || `下载失败（HTTP ${response.status}）`);
    failure.status = response.status;
    throw failure;
  }

  function downloadTemplate() {
    perform('template', async () => {
      const path = '/placement/template.xlsx';
      const response = typeof global.NF.api.raw === 'function'
        ? await global.NF.api.raw(path)
        : await global.fetch(`/api/v1${path}`, { credentials: 'same-origin' });
      const blob = await responseBlob(response);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'placement-template.xlsx';
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      global.setTimeout(() => URL.revokeObjectURL(url), 1000);
      state.notice = '落位 Excel 模板已开始下载';
      render();
    });
  }

  function onClick(event) {
    const button = event.target.closest('[data-cpl-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.cplAction;
    if (action === 'refresh') refresh();
    else if (action === 'copy-plan') copyPlan();
    else if (action === 'capture') saveCurrentLayout();
    else if (action === 'confirm-version') confirmVersion();
    else if (action === 'sync-assets') syncAssets();
    else if (action === 'template') downloadTemplate();
    else if (action === 'open-assets') global.WorkspaceNavigation?.switchTo?.('assets');
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches('[data-cpl-plan-select]')) {
      state.selectedPlanId = target.value || null;
      state.selectedVersionId = null;
      state.planDetail = null;
      state.syncResult = null;
      loadPlan(state.selectedPlanId);
    } else if (target.matches('[data-cpl-datahall]')) {
      state.selectedDataHallId = target.value || '';
      render();
    } else if (target.matches('[data-cpl-bomversion]')) {
      state.selectedBomVersionId = target.value || '';
      render();
    } else if (target.matches('[data-cpl-version]')) {
      state.selectedVersionId = target.dataset.cplVersion;
      state.syncResult = null;
      state.errorDetails = [];
      const version = currentVersion();
      if (version?.data_hall_id && state.dataHalls.some((item) => String(item.id) === String(version.data_hall_id))) state.selectedDataHallId = version.data_hall_id;
      if (version?.bom_version_id && state.bomVersions.some((item) => String(item.id) === String(version.bom_version_id))) state.selectedBomVersionId = version.bom_version_id;
      render();
    } else if (target.matches('[data-cpl-excel]')) uploadExcel(target);
  }

  function onInput(event) {
    if (event.target.id === 'cplNewPlanName') state.newPlanName = event.target.value;
    else if (event.target.id === 'cplVersionNotes') state.versionNotes = event.target.value;
  }

  function onSubmit(event) {
    const form = event.target.closest('form[data-cpl-create]');
    if (!form) return;
    event.preventDefault();
    createPlan(form);
  }

  function onShow() {
    return refresh();
  }

  function init() {
    const panel = ensurePanel();
    if (state.initialized || !panel) return;
    state.initialized = true;
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('input', onInput);
    panel.addEventListener('submit', onSubmit);
    document.addEventListener('nf:auth-changed', refresh);
    document.addEventListener('nf:project-changed', refresh);
    document.addEventListener('nf:workspace-changed', (event) => {
      if (event.detail?.name === 'rack') onShow();
    });
    refresh();
  }

  global.CloudPlacement = { onShow, refresh, captureCurrentLayout };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
