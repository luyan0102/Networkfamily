(function (global) {
  'use strict';

  const STATUS = {
    pending: { label: '待登记', tone: 'amber' },
    in_stock: { label: '在库', tone: 'cyan' },
    in_use: { label: '在架', tone: 'mint' },
    repair: { label: '维修', tone: 'rose' },
    retired: { label: '报废', tone: 'neutral' },
    removed: { label: '已移除', tone: 'neutral' }
  };
  const state = {
    projectId: null,
    filters: { q: '', status: '', rack_code: '' },
    items: [],
    total: 0,
    limit: 50,
    offset: 0,
    loading: false,
    loaded: false,
    error: '',
    exportBusy: false,
    importBusy: false,
    saving: false,
    detail: null
  };
  let root = null;
  let initialized = false;
  let requestVersion = 0;
  let detailVersion = 0;
  let modalReturnFocus = null;

  function esc(value) {
    const helper = global.NF?.escapeHtml;
    if (typeof helper === 'function') return helper(value);
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }

  function notify(message, isError) {
    if (typeof global.NF?.toast === 'function') global.NF.toast(message, isError);
  }

  function authenticated() {
    const auth = global.NF?.auth;
    try {
      return Boolean(auth && auth.isAuthenticated?.() && !auth.isOffline?.());
    } catch (error) {
      return false;
    }
  }

  function canEditAssets() {
    const auth = global.NF?.auth;
    if (!auth || typeof auth.can !== 'function') return false;
    try {
      return Boolean(auth.hasPermission ? auth.hasPermission('assets:access') : auth.can('admin'));
    } catch (error) {
      return false;
    }
  }

  function projectId() {
    try {
      return global.NF?.auth?.getProjectId?.() ?? null;
    } catch (error) {
      return null;
    }
  }

  function currentProject() {
    try {
      return global.NF?.auth?.getProject?.() || null;
    } catch (error) {
      return null;
    }
  }

  function request(method, path, body) {
    const api = global.NF?.api;
    if (!api || typeof api[method] !== 'function') {
      return Promise.reject(new Error('云端接口尚未就绪，请刷新后重试'));
    }
    return api[method](path, body);
  }

  function errorMessage(error) {
    return error?.message || '网络请求失败，请稍后重试';
  }

  function displayValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object') {
      try { return JSON.stringify(value); } catch (error) { return String(value); }
    }
    return String(value);
  }

  function jsonValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value !== 'object') return String(value);
    try { return JSON.stringify(value, null, 2); } catch (error) { return String(value); }
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('zh-CN', { hour12: false });
  }

  function formatDate(value) {
    if (!value) return '—';
    const text = String(value);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00`) : new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    return date.toLocaleDateString('zh-CN');
  }

  function numberValue(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
  }

  function selected(value, expected) {
    return String(value) === String(expected) ? ' selected' : '';
  }

  function statusBadge(status) {
    const meta = STATUS[status] || { label: status || '未知', tone: 'neutral' };
    return `<span class="ac-badge ac-badge--${meta.tone}">${esc(meta.label)}</span>`;
  }

  function headerMarkup(withActions) {
    const project = currentProject();
    const name = project?.name || project?.code || projectId() || '未选择项目';
    const actions = withActions ? `<div class="ac-actions">
      <button class="btn btn-small ac-button" type="button" data-ac-action="refresh">刷新</button>
      <button class="btn btn-small ac-button" type="button" data-ac-action="export">导出 Excel</button>
      ${canEditAssets() ? `<button class="btn btn-primary btn-small ac-button" type="button" data-ac-action="import">导入回传</button>
      <input class="ac-file-input" type="file" accept=".xlsx" data-ac-file hidden />` : ''}
    </div>` : '';
    return `<header class="ac-header">
      <div class="ac-heading">
        <span class="ac-kicker">CLOUD ASSET REGISTER</span>
        <div class="ac-title-line"><h2 id="acTitle">资产管理</h2><span class="ac-project" title="当前项目：${esc(name)}">${esc(name)}</span></div>
        <p>统一维护云端资产台账、上架信息与现场 Excel 回传记录。</p>
      </div>
      ${actions}
    </header>`;
  }

  function gateMarkup(type) {
    const login = type === 'login';
    return `<section class="ac-gate" role="status">
      <span class="ac-gate-mark" aria-hidden="true">${login ? 'AUTH' : 'PROJECT'}</span>
      <h3>${login ? '请先登录后使用资产管理' : '请先在『项目』工作区选择云端项目'}</h3>
      <p>${login ? '登录云端工作区后，即可查询和维护项目资产。' : '资产数据按项目隔离，请先选择一个云端项目。'}</p>
      <button class="btn btn-primary btn-small ac-button" type="button" data-ac-action="${login ? 'login' : 'projects'}">${login ? '登录云端' : '选择云端项目'}</button>
    </section>`;
  }

  function mainElement() {
    return root?.querySelector('[data-ac-main]') || null;
  }

  function renderGate(type) {
    const main = mainElement();
    if (!main) return;
    main.innerHTML = `${headerMarkup(false)}${gateMarkup(type)}`;
    state.projectId = null;
    state.loading = false;
    state.loaded = false;
    state.error = '';
  }

  function renderOnline() {
    const main = mainElement();
    if (!main) return;
    main.innerHTML = `${headerMarkup(true)}<p class="ac-banner" data-ac-error role="alert" hidden></p><div data-ac-content></div>`;
  }

  function mount() {
    if (initialized) return root;
    root = document.getElementById('assetCenterRoot');
    if (!root) return null;
    root.classList.add('ac-root');
    root.innerHTML = '<div data-ac-main></div><div data-ac-modal-root></div>';
    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);
    root.addEventListener('change', onChange);
    document.addEventListener('nf:project-changed', refresh);
    document.addEventListener('nf:auth-changed', refresh);
    document.addEventListener('keydown', onDocumentKeydown);
    initialized = true;
    return root;
  }

  function filterMarkup() {
    const statusOptions = [`<option value="">全部状态</option>`].concat(Object.entries(STATUS).map(([value, meta]) => (
      `<option value="${esc(value)}"${selected(state.filters.status, value)}>${esc(meta.label)}</option>`
    ))).join('');
    return `<form class="ac-filter" data-ac-filter>
      <label class="ac-filter-field ac-filter-field--keyword"><span>关键字</span><input type="search" name="q" value="${esc(state.filters.q)}" placeholder="资产编号 / 型号 / 序列号" maxlength="200" /></label>
      <label class="ac-filter-field"><span>状态</span><select name="status">${statusOptions}</select></label>
      <label class="ac-filter-field"><span>机柜编号</span><input type="text" name="rack_code" value="${esc(state.filters.rack_code)}" placeholder="如 A01" maxlength="100" /></label>
      <button class="btn btn-primary btn-small ac-button ac-query" type="submit"${state.loading ? ' disabled' : ''}>查询</button>
    </form>`;
  }

  function locationText(asset) {
    const parts = [asset.hall_id, asset.row_id, asset.rack_code].filter((value) => value !== null && value !== undefined && value !== '').map(String);
    const su = asset.su !== null && asset.su !== undefined ? String(asset.su).trim() : '';
    if (su) parts.push(/^su/i.test(su) ? su : `SU ${su}`);
    return parts.length ? parts.join(' / ') : '—';
  }

  function assetRoleDisplay(asset) {
    const code = String(asset?.role_code || '').trim();
    const raw = String(asset?.role || '').trim();
    if (!code) return raw;
    if (raw.toLowerCase().startsWith(`${code.toLowerCase()} `)) return raw;
    const role = raw.replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+|^border\s+(?!Leaf\b)/i, '').trim();
    return `${code} ${role}`.trim();
  }

  function assetRow(asset) {
    const id = asset.id ?? '';
    const height = asset.u_height === null || asset.u_height === undefined || asset.u_height === '' ? '—' : `${asset.u_height}U`;
    const location = locationText(asset);
    return `<tr>
      <td><span class="ac-code">${esc(displayValue(asset.asset_no))}</span></td>
      <td>${esc(displayValue(asset.model || asset.model_key))}</td>
      <td>${esc(displayValue(assetRoleDisplay(asset)))}</td>
      <td class="ac-number">${esc(height)}</td>
      <td><span class="ac-location" title="${esc(location)}">${esc(location)}</span></td>
      <td class="ac-wrap">${esc(displayValue(asset.serial_no))}</td>
      <td class="ac-wrap">${esc(displayValue(asset.asset_tag))}</td>
      <td>${esc(displayValue(asset.owner))}</td>
      <td>${statusBadge(asset.status)}</td>
      <td><button class="ac-detail-button" type="button" data-ac-detail="${esc(id)}"${id === '' ? ' disabled' : ''}>详情</button></td>
    </tr>`;
  }

  function paginationMarkup() {
    const start = state.items.length ? state.offset + 1 : 0;
    const end = state.items.length ? state.offset + state.items.length : 0;
    const previousDisabled = state.loading || state.offset <= 0;
    const nextDisabled = state.loading || state.offset + state.items.length >= state.total || !state.items.length;
    return `<footer class="ac-pagination">
      <span>共 ${esc(state.total.toLocaleString('zh-CN'))} 台 · 第 ${esc(start)}-${esc(end)} 条</span>
      <div class="ac-page-actions">
        <button class="btn btn-small ac-button" type="button" data-ac-page="previous"${previousDisabled ? ' disabled' : ''}>上一页</button>
        <button class="btn btn-small ac-button" type="button" data-ac-page="next"${nextDisabled ? ' disabled' : ''}>下一页</button>
      </div>
    </footer>`;
  }

  function tableMarkup() {
    const body = state.items.length ? state.items.map(assetRow).join('') : '<tr><td colspan="10"><div class="ac-empty">暂无符合条件的资产记录</div></td></tr>';
    return `<div class="ac-table-wrap" tabindex="0" aria-label="资产列表，可横向滚动">
      <table class="ac-table">
        <thead><tr><th>资产编号</th><th>型号</th><th>角色</th><th>U高</th><th>机房 / 机柜位</th><th>序列号</th><th>资产标签号</th><th>责任人</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>${paginationMarkup()}`;
  }

  function renderContent() {
    const content = root?.querySelector('[data-ac-content]');
    if (!content) return;
    let body;
    if (state.loading && !state.loaded) body = '<div class="ac-state" role="status">正在加载资产数据…</div>';
    else if (state.error && !state.loaded) body = '<div class="ac-state ac-state--error" role="alert"><p>暂时无法获取资产数据。</p><button class="btn btn-small ac-button" type="button" data-ac-action="refresh">重新加载</button></div>';
    else body = tableMarkup();
    content.innerHTML = `<section class="ac-card">${filterMarkup()}${body}</section>`;
  }

  function renderHeaderState() {
    const main = mainElement();
    if (!main) return;
    const refreshButton = main.querySelector('[data-ac-action="refresh"]');
    const exportButton = main.querySelector('[data-ac-action="export"]');
    const importButton = main.querySelector('[data-ac-action="import"]');
    if (refreshButton) {
      refreshButton.disabled = state.loading;
      refreshButton.textContent = state.loading ? '刷新中…' : '刷新';
    }
    if (exportButton) {
      exportButton.disabled = state.exportBusy;
      exportButton.textContent = state.exportBusy ? '导出中…' : '导出 Excel';
    }
    if (importButton) {
      importButton.disabled = state.importBusy;
      importButton.textContent = state.importBusy ? '导入中…' : '导入回传';
    }
    const banner = main.querySelector('[data-ac-error]');
    if (banner) {
      banner.hidden = !state.error;
      banner.textContent = state.error ? `操作失败：${state.error}` : '';
    }
  }

  function assetPath(suffix) {
    return `/projects/${encodeURIComponent(projectId())}/assets${suffix || ''}`;
  }

  function listPath() {
    const query = new URLSearchParams({ limit: String(state.limit), offset: String(state.offset) });
    Object.entries(state.filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    return `${assetPath()}?${query.toString()}`;
  }

  async function load() {
    const host = mount();
    if (!host || !authenticated() || !projectId()) return;
    if (!host.querySelector('[data-ac-content]')) renderOnline();
    const version = ++requestVersion;
    const expectedProject = String(projectId());
    state.loading = true;
    state.error = '';
    renderContent();
    renderHeaderState();
    try {
      const result = await request('get', listPath());
      if (version !== requestVersion || String(projectId()) !== expectedProject) return;
      state.items = Array.isArray(result?.items) ? result.items : [];
      state.total = numberValue(result?.total, state.items.length);
      state.limit = numberValue(result?.limit, state.limit) || 50;
      state.offset = numberValue(result?.offset, state.offset);
      state.loaded = true;
    } catch (error) {
      if (version !== requestVersion) return;
      state.error = errorMessage(error);
    } finally {
      if (version === requestVersion) {
        state.loading = false;
        renderContent();
        renderHeaderState();
      }
    }
  }

  function resetList() {
    requestVersion += 1;
    state.items = [];
    state.total = 0;
    state.offset = 0;
    state.loading = false;
    state.loaded = false;
    state.error = '';
  }

  function refresh() {
    const host = mount();
    if (!host) return Promise.resolve();
    closeModal(false);
    if (!authenticated()) {
      requestVersion += 1;
      renderGate('login');
      return Promise.resolve();
    }
    if (!projectId()) {
      requestVersion += 1;
      renderGate('project');
      return Promise.resolve();
    }
    const selectedProject = String(projectId());
    if (state.projectId !== selectedProject || !host.querySelector('[data-ac-content]')) {
      state.projectId = selectedProject;
      resetList();
      renderOnline();
    }
    return load();
  }

  function modalRoot() {
    return root?.querySelector('[data-ac-modal-root]') || null;
  }

  function renderModal(content, wide) {
    const host = modalRoot();
    if (!host) return;
    if (!host.firstElementChild) modalReturnFocus = document.activeElement;
    host.innerHTML = `<div class="ac-modal-overlay" data-ac-modal-overlay>
      <section class="ac-modal${wide ? ' ac-modal--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="acModalTitle">${content}</section>
    </div>`;
    document.body.classList.add('ac-modal-open');
    const main = mainElement();
    if (main) {
      main.inert = true;
      main.setAttribute('aria-hidden', 'true');
    }
    global.requestAnimationFrame?.(() => host.querySelector('[data-ac-close], input, button')?.focus({ preventScroll: true }));
  }

  function closeModal(restoreFocus) {
    detailVersion += 1;
    const host = modalRoot();
    if (host) host.replaceChildren();
    document.body.classList.remove('ac-modal-open');
    const main = mainElement();
    if (main) {
      main.inert = false;
      main.removeAttribute('aria-hidden');
    }
    if (restoreFocus !== false && modalReturnFocus?.isConnected) modalReturnFocus.focus({ preventScroll: true });
    modalReturnFocus = null;
    state.detail = null;
  }

  function modalHeader(title, subtitle) {
    return `<header class="ac-modal-head">
      <div><span class="ac-kicker">ASSET DETAIL</span><h2 id="acModalTitle">${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
      <button class="icon-btn ac-modal-close" type="button" data-ac-close aria-label="关闭">×</button>
    </header>`;
  }

  function infoGroup(title, entries) {
    return `<section class="ac-info-section"><h3>${esc(title)}</h3><dl class="ac-info-grid">${entries.map(([label, value]) => (
      `<div><dt>${esc(label)}</dt><dd title="${esc(displayValue(value))}">${esc(displayValue(value))}</dd></div>`
    )).join('')}</dl></section>`;
  }

  function inputField(name, label, value, type) {
    return `<label class="ac-edit-field" for="acDetail_${esc(name)}"><span>${esc(label)}</span><input id="acDetail_${esc(name)}" name="${esc(name)}" type="${esc(type || 'text')}" value="${esc(value ?? '')}"${type === 'number' ? ' min="1" step="1"' : ''} autocomplete="off" /></label>`;
  }

  function statusField(value) {
    const current = value || 'pending';
    const options = Object.entries(STATUS).map(([key, meta]) => `<option value="${esc(key)}"${selected(current, key)}>${esc(meta.label)}</option>`).join('');
    const unknown = STATUS[current] || !current ? '' : `<option value="${esc(current)}" selected>${esc(current)}（当前）</option>`;
    return `<label class="ac-edit-field" for="acDetail_status"><span>状态</span><select id="acDetail_status" name="status">${unknown}${options}</select></label>`;
  }

  function historyMarkup(history) {
    if (!Array.isArray(history) || !history.length) return '<p class="ac-empty">暂无变更记录</p>';
    return `<ol class="ac-history">${history.map((item) => `<li>
      <div class="ac-history-head"><strong>${esc(displayValue(item.field))}</strong><time datetime="${esc(item.changed_at || '')}">${esc(formatDateTime(item.changed_at))}</time></div>
      <div class="ac-history-change"><span>${esc(displayValue(item.old_value))}</span><b aria-hidden="true">→</b><span>${esc(displayValue(item.new_value))}</span></div>
      <div class="ac-history-meta"><span>操作人 ID：${esc(displayValue(item.changed_by_id))}</span>${item.reason ? `<span>原因：${esc(item.reason)}</span>` : ''}</div>
    </li>`).join('')}</ol>`;
  }

  function renderDetail(asset) {
    if (!asset) return;
    state.detail = asset;
    const content = `${modalHeader(asset.asset_no || '资产详情', `${asset.model || asset.model_key || '未填写型号'} · ${assetRoleDisplay(asset) || '未填写角色'}`)}
      <div class="ac-modal-body">
        ${infoGroup('身份与规格', [
          ['资产 ID', asset.id], ['项目 ID', asset.project_id], ['资产编号', asset.asset_no], ['型号', asset.model],
          ['型号键', asset.model_key], ['资产序号', asset.asset_seq], ['角色', assetRoleDisplay(asset)], ['网络角色代码', asset.role_code || ''], ['U 高', asset.u_height]
        ])}
        ${infoGroup('机房与来源', [
          ['机房 ID', asset.hall_id], ['Row ID', asset.row_id], ['机柜编号', asset.rack_code], ['SU', asset.su],
          ['来源落位版本 ID', asset.source_placement_version_id], ['创建时间', formatDateTime(asset.created_at)], ['更新时间', formatDateTime(asset.updated_at)]
        ])}
        <form class="ac-detail-form" data-ac-detail-form>
          <h3>现场登记与维护</h3>
          ${canEditAssets() ? '' : '<p class="ac-hint">当前角色只读：修改资产需要 admin 或 asset 角色。</p>'}
          <fieldset class="ac-edit-fieldset"${canEditAssets() ? '' : ' disabled'}>
            <div class="ac-edit-grid">
              ${inputField('serial_no', '序列号', asset.serial_no)}
              ${inputField('asset_tag', '资产标签号', asset.asset_tag)}
              ${inputField('owner', '责任人', asset.owner)}
              ${statusField(asset.status)}
              ${inputField('mgmt_ip', '管理 IP', asset.mgmt_ip)}
              ${inputField('biz_ip', '业务 IP', asset.biz_ip)}
              ${inputField('u_start', '起始 U 位', asset.u_start, 'number')}
              ${inputField('u_end', '结束 U 位', asset.u_end, 'number')}
              ${inputField('purchase_date', '采购日期', asset.purchase_date, 'date')}
              ${inputField('warranty_until', '保修截止日期', asset.warranty_until, 'date')}
            </div>
            <label class="ac-edit-field ac-edit-field--full" for="acDetail_notes"><span>备注</span><textarea id="acDetail_notes" name="notes" rows="3">${esc(asset.notes ?? '')}</textarea></label>
            <p class="ac-inline-error" data-ac-save-error role="alert" hidden></p>
            <footer class="ac-modal-actions"><span>仅保存登记、网络、U 位与维保字段</span><button class="btn btn-primary btn-small ac-button" type="submit"${canEditAssets() ? '' : ' disabled'}>保存</button></footer>
          </fieldset>
        </form>
        <section class="ac-ports"><h3>端口信息 · ports_json</h3><pre>${esc(jsonValue(asset.ports_json))}</pre></section>
        <section class="ac-history-section"><h3>变更历史</h3>${historyMarkup(asset.history)}</section>
      </div>`;
    renderModal(content, true);
  }

  async function openDetail(id) {
    if (!id) return;
    const version = ++detailVersion;
    renderModal(`${modalHeader('资产详情', '正在读取完整台账与变更历史')}<div class="ac-state">正在加载资产详情…</div>`, true);
    try {
      const asset = await request('get', `/assets/${encodeURIComponent(id)}`);
      if (version !== detailVersion) return;
      renderDetail(asset);
    } catch (error) {
      if (version !== detailVersion) return;
      renderModal(`${modalHeader('资产详情', '读取失败')}<p class="ac-inline-error" role="alert">${esc(errorMessage(error))}</p><footer class="ac-modal-actions"><button class="btn btn-small ac-button" type="button" data-ac-close>关闭</button></footer>`, true);
    }
  }

  function nullableText(value) {
    const text = String(value ?? '').trim();
    return text || null;
  }

  function savePayload(form) {
    const data = new FormData(form);
    const payload = {};
    ['serial_no', 'asset_tag', 'owner', 'mgmt_ip', 'biz_ip', 'purchase_date', 'warranty_until'].forEach((key) => {
      payload[key] = nullableText(data.get(key));
    });
    payload.status = String(data.get('status') || 'pending');
    payload.notes = String(data.get('notes') ?? '').trim() || null;
    ['u_start', 'u_end'].forEach((key) => {
      const raw = String(data.get(key) ?? '').trim();
      if (!raw) payload[key] = null;
      else {
        const value = Number(raw);
        if (!Number.isInteger(value) || value < 1) throw new Error(`${key === 'u_start' ? '起始' : '结束'} U 位必须是正整数`);
        payload[key] = value;
      }
    });
    if (payload.u_start !== null && payload.u_end !== null && payload.u_end < payload.u_start) throw new Error('结束 U 位不能小于起始 U 位');
    return payload;
  }

  async function saveDetail(form) {
    if (!canEditAssets()) {
      notify('当前角色只读，无法修改资产', true);
      return;
    }
    if (state.saving || !state.detail?.id) return;
    const id = state.detail.id;
    const version = detailVersion;
    const submit = form.querySelector('[type="submit"]');
    const errorElement = form.querySelector('[data-ac-save-error]');
    let payload;
    try {
      payload = savePayload(form);
    } catch (error) {
      errorElement.textContent = errorMessage(error);
      errorElement.hidden = false;
      return;
    }
    state.saving = true;
    errorElement.hidden = true;
    submit.disabled = true;
    submit.textContent = '保存中…';
    try {
      await request('patch', `/assets/${encodeURIComponent(id)}`, payload);
      notify('资产信息已保存');
      await load();
      if (version === detailVersion) await openDetail(id);
    } catch (error) {
      if (form.isConnected) {
        errorElement.textContent = errorMessage(error);
        errorElement.hidden = false;
      }
    } finally {
      state.saving = false;
      if (form.isConnected) {
        submit.disabled = false;
        submit.textContent = '保存';
      }
    }
  }

  function rawRequest(path, options) {
    if (typeof global.NF?.api?.raw === 'function') return global.NF.api.raw(path, options);
    if (typeof global.fetch !== 'function') return Promise.reject(new Error('当前浏览器无法执行下载请求'));
    return global.fetch(`/api/v1${path}`, Object.assign({ credentials: 'same-origin' }, options || {}));
  }

  async function responseFailure(response) {
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
    const detail = data?.detail;
    const message = typeof detail === 'string' ? detail : detail ? JSON.stringify(detail) : text || response.statusText || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  function exportPath() {
    const query = new URLSearchParams({ project_id: String(projectId()) });
    Object.entries(state.filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    return `/assets/export.xlsx?${query.toString()}`;
  }

  async function exportAssets() {
    if (state.exportBusy || !projectId()) return;
    state.exportBusy = true;
    state.error = '';
    renderHeaderState();
    try {
      const response = await rawRequest(exportPath(), { headers: { Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
      if (!response.ok) await responseFailure(response);
      const blob = await response.blob();
      const project = currentProject();
      const part = String(project?.code || project?.name || projectId()).replace(/[\\/:*?"<>|]/g, '-').trim() || String(projectId());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `assets-${part}.xlsx`;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      global.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('资产 Excel 已导出');
    } catch (error) {
      state.error = errorMessage(error);
      notify(state.error, true);
    } finally {
      state.exportBusy = false;
      renderHeaderState();
    }
  }

  function importResultMarkup(result) {
    const errors = Array.isArray(result?.errors) ? result.errors : [];
    const errorCount = numberValue(result?.error_count, errors.length);
    const stats = [
      ['匹配', result?.matched], ['更新', result?.updated], ['错误', errorCount]
    ].map(([label, value]) => `<div class="ac-import-stat"><span>${esc(label)}</span><strong>${esc(numberValue(value, 0).toLocaleString('zh-CN'))}</strong></div>`).join('');
    const errorTable = errors.length ? `<div class="ac-table-wrap ac-import-errors"><table class="ac-table"><thead><tr><th>Excel 行</th><th>资产编号</th><th>错误原因</th></tr></thead><tbody>${errors.map((item) => `<tr><td>${esc(displayValue(item.row))}</td><td>${esc(displayValue(item.asset_no))}</td><td class="ac-wrap">${esc(displayValue(item.message))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ac-import-success">全部匹配记录已回传，未发现行级错误。</p>';
    return `${modalHeader('导入回传结果', `批次 ID：${displayValue(result?.batch_id)}`)}<div class="ac-import-summary">${stats}</div>${errorTable}<footer class="ac-modal-actions"><span>有错误的行未更新，请修正 Excel 后重新回传。</span><button class="btn btn-primary btn-small ac-button" type="button" data-ac-close>完成</button></footer>`;
  }

  async function importAssets(input) {
    const file = input.files?.[0];
    if (!file || state.importBusy || !projectId()) return;
    state.importBusy = true;
    state.error = '';
    renderHeaderState();
    try {
      const form = new FormData();
      form.append('project_id', String(projectId()));
      form.append('file', file);
      const result = await request('upload', '/assets/import', form);
      renderModal(importResultMarkup(result), true);
      notify(`回传完成：更新 ${numberValue(result?.updated, 0)} 台，错误 ${numberValue(result?.error_count, 0)} 条`);
      await load();
    } catch (error) {
      state.error = errorMessage(error);
      notify(`导入失败：${state.error}`, true);
    } finally {
      input.value = '';
      state.importBusy = false;
      renderHeaderState();
    }
  }

  function onClick(event) {
    if (event.target.matches('[data-ac-modal-overlay]') || event.target.closest('[data-ac-close]')) {
      closeModal();
      return;
    }
    const detail = event.target.closest('[data-ac-detail]');
    if (detail) {
      openDetail(detail.dataset.acDetail);
      return;
    }
    const page = event.target.closest('[data-ac-page]');
    if (page && !page.disabled) {
      const direction = page.dataset.acPage === 'next' ? 1 : -1;
      state.offset = Math.max(0, state.offset + direction * state.limit);
      load();
      return;
    }
    const button = event.target.closest('[data-ac-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.acAction;
    if (action === 'refresh') refresh();
    else if (action === 'export') exportAssets();
    else if (action === 'import') root.querySelector('[data-ac-file]')?.click();
    else if (action === 'login') {
      if (typeof global.NF?.auth?.requireAuth === 'function') global.NF.auth.requireAuth();
      else notify('登录组件尚未就绪，请先完成登录', true);
    } else if (action === 'projects') global.WorkspaceNavigation?.switchTo?.('projects');
  }

  function onSubmit(event) {
    if (event.target.matches('[data-ac-filter]')) {
      event.preventDefault();
      if (state.loading) return;
      const data = new FormData(event.target);
      state.filters = {
        q: String(data.get('q') || '').trim(),
        status: String(data.get('status') || ''),
        rack_code: String(data.get('rack_code') || '').trim()
      };
      state.offset = 0;
      load();
    } else if (event.target.matches('[data-ac-detail-form]')) {
      event.preventDefault();
      saveDetail(event.target);
    }
  }

  function onChange(event) {
    if (event.target.matches('[data-ac-file]')) {
      if (!canEditAssets()) {
        event.target.value = '';
        notify('当前角色只读，无法导入资产', true);
        return;
      }
      importAssets(event.target);
    }
  }

  function onDocumentKeydown(event) {
    const overlay = modalRoot()?.querySelector('[data-ac-modal-overlay]');
    if (!overlay) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(overlay.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]')).filter((element) => !element.hidden);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!overlay.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function init() {
    refresh();
  }

  global.AssetCenter = { onShow: refresh, refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
