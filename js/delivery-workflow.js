/* PART 3 implementation delivery: deployment tasks, device SN/login metadata, login checks, enter ops. */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const TASK_STATUS = { pending: '待部署', arrived: '到场', installed: '安装', wired: '接线', powered: '加电', verified: '验证完成', issue: '问题', failed: '失败' };
  const state = { panel: null, revision: null, plan: null, document: null, tasks: [], taskSummary: null,
    records: [], loginSummary: null, loading: false, busy: '', error: '', notice: '', initialized: false, loadedRevisionId: '', importFile: null, importReady: false,
    projectVersions: [], projectVersionId: '',
    implementationDocument: { links: {} }, implementationLockVersion: null, implementationLoaded: false,
    implementationError: '', implementationNotice: '', implementationFile: null, implementationImportReady: false, implementationImportIssues: [] };
  const esc = (v) => NF.escapeHtml ? NF.escapeHtml(v) : String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isAdmin = () => { try { return Boolean(NF.auth?.hasRole?.('admin')); } catch (e) { return false; } };
  const canDelivery = () => { try { return Boolean(NF.auth?.hasPermission?.('delivery:access')); } catch (e) { return false; } };
  const toast = (m, e) => NF.toast?.(m, e);

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const host = document.getElementById('deliveryRoot') || document.getElementById('workspace-delivery');
    if (!host) return null;
    let panel = document.getElementById('deliveryWorkflowPanel');
    if (panel) { state.panel = panel; return panel; }
    panel = document.createElement('section');
    panel.id = 'deliveryWorkflowPanel'; panel.className = 'dw-panel'; panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'dwTitle');
    panel.innerHTML = '<div data-dw-body></div>';
    const legacy = document.getElementById('projectImplementationPanel');
    if (legacy) legacy.remove();
    host.append(panel);
    state.panel = panel;
    return panel;
  }

  function api(path, options) { return NF.api.raw(path, options); }
  async function getJson(path) { return NF.api.get(path); }
  async function postJson(path, body) { return NF.api.post(path, body || {}); }
  async function patchJson(path, body) { return NF.api.patch(path, body || {}); }

  function cloudProjectId() { return NF.auth?.getProjectId?.() || ''; }

  const IMPL_STATUS = { '': '未回传', pending: '待安装', in_progress: '安装中', installed: '已安装', verified: '已核验', blocked: '受阻' };

  function implParts(response) {
    const model = NF.ProjectImplementationModel;
    if (model?.parts) return model.parts(response);
    const body = response?.implementation || response || {};
    return { document: response?.document || body.document || { links: {} }, lockVersion: response?.lock_version ?? body.lock_version ?? null, revision: response?.revision || null };
  }

  function implementationFor(linkId) {
    return state.implementationDocument?.links?.[linkId] || {};
  }

  function endpointLabel(endpoint) {
    if (!endpoint) return '—';
    const doc = state.document || {};
    const device = (doc.devices || []).find((item) => String(item.id) === String(endpoint.device_id));
    const port = (doc.ports || []).find((item) => String(item.id) === String(endpoint.port_id));
    return [device?.name || endpoint.device_id || '', port?.name || endpoint.port_id || ''].filter(Boolean).join(' · ');
  }

  function toLocalDateTime(value) {
    if (!value) return '';
    try {
      const model = NF.ProjectImplementationModel;
      if (model?.toDateTimeLocal) return model.toDateTimeLocal(value);
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      const pad = (num) => String(num).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    } catch (error) { return ''; }
  }

  function fromLocalDateTime(value) {
    if (!value) return null;
    try {
      const model = NF.ProjectImplementationModel;
      if (model?.fromDateTimeLocal) return model.fromDateTimeLocal(value);
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    } catch (error) { return null; }
  }

  function parseApiError(response, data) {
    return data?.detail?.message || (Array.isArray(data?.detail?.errors) ? data.detail.errors.slice(0, 3).join('；') : '') || (typeof data?.detail === 'string' ? data.detail : '') || `请求失败（HTTP ${response.status}）`;
  }

  async function loadProjectVersions() {
    const pid = cloudProjectId();
    if (!pid) { state.projectVersions = []; state.projectVersionId = ''; return; }
    try {
      const result = await getJson(`/projects/${encodeURIComponent(pid)}/project-versions`);
      state.projectVersions = Array.isArray(result?.items) ? result.items : [];
      const exists = state.projectVersions.some((v) => String(v.id) === String(state.projectVersionId));
      if (!exists) {
        const withSnapshot = state.projectVersions.find((v) => Number(v.asset_counts?.rackSpaces || 0) > 0 || Number(v.asset_counts?.racks || 0) > 0);
        state.projectVersionId = (withSnapshot || state.projectVersions[0])?.id || '';
      }
    } catch (error) {
      state.projectVersions = []; state.projectVersionId = '';
    }
  }

  function renderImplementation() {
    const links = Array.isArray(state.document?.links) ? state.document.links : [];
    const rows = links.map((link) => {
      const fields = implementationFor(link.id);
      return `<tr data-dw-impl-link="${esc(link.id)}">
        <td><strong>${esc(link.name || '未命名链路')}</strong><code>${esc(link.id)}</code><small>${esc(link.kind || '')}</small></td>
        <td>${esc(endpointLabel(link.a))}<small>实际：${esc(fields.actual_a_port || '未回传')}</small></td>
        <td>${esc(endpointLabel(link.b))}<small>实际：${esc(fields.actual_b_port || '未回传')}</small></td>
        <td><span class="dw-status dw-status--${esc(fields.install_status === 'verified' ? 'pass' : fields.install_status === 'blocked' ? 'fail' : 'pending')}">${esc(IMPL_STATUS[fields.install_status || ''] || fields.install_status || '未回传')}</span><small>${esc(fields.cable_ref || '无线缆引用')}</small></td>
        <td>${esc(fields.installed_by || '未填写')}<small>核验：${esc(fields.verified_by || '未填写')}</small></td>
        <td><small>A：${esc(fields.module_a_serial || '—')}</small><small>B：${esc(fields.module_b_serial || '—')}</small></td>
        <td><button class="btn btn-small" type="button" data-dw-action="edit-impl" data-dw-id="${esc(link.id)}">编辑回传字段</button></td>
      </tr>`;
    }).join('');
    const implIssues = (state.implementationImportIssues || []).map((issue) => `<li>${esc(issue.message || JSON.stringify(issue))}</li>`).join('');
    return `<section class="dw-section dw-impl-section" aria-label="链路实施回传（旧字段兼容，已合并）">
      <div class="dw-section-head"><div><h3>链路实施回传（旧实施字段兼容 · 已合并到本面板）</h3><span>按持久 linkId 回传；旧字段 install_status 与链路部署任务状态双向同步，进入运维门禁以部署任务状态为准。当前实施锁 v${esc(state.implementationLockVersion ?? '未加载')}</span></div>
      <div class="dw-inline-actions">
        <button class="btn btn-ghost btn-small" type="button" data-dw-action="impl-refresh">${state.busy === 'impl-load' ? '刷新中…' : '刷新实施回传'}</button>
        <button class="btn btn-small" type="button" data-dw-action="export-implementation">导出旧实施 Excel（兼容）</button>
        ${global.ProjectConnection?.deriveFromPublished ? `<button class="btn btn-ghost btn-small" type="button" data-dw-action="next-draft"${state.busy ? ' disabled' : ''}>创建下一规划草稿</button>` : ''}
      </div></div>
      ${state.implementationError ? `<p class="dw-error-box" role="alert">${esc(state.implementationError)}</p>` : ''}
      ${state.implementationNotice ? `<p class="dw-notice" role="status">${esc(state.implementationNotice)}</p>` : ''}
      <details class="dw-impl-import"><summary>旧实施回传 Excel 导入（兼容 · 按 linkId 更新，dry-run 后才可应用）</summary>
        <div class="dw-impl-import-body">
          <label class="btn btn-small">选择旧实施 Excel<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-dw-impl-file hidden /></label>
          <span class="dw-hint">${esc(state.implementationFile ? `已选择：${state.implementationFile.name}` : '未选择旧实施 Excel')}</span>
          <button class="btn btn-small" type="button" data-dw-action="impl-import-dry"${state.implementationFile && !state.busy ? '' : ' disabled'}>${state.busy === 'impl-import-dry' ? '预检中…' : '旧实施导入预检'}</button>
          <button class="btn btn-ghost btn-small" type="button" data-dw-action="impl-import-apply"${state.implementationImportReady && !state.busy ? '' : ' disabled'}>${state.busy === 'impl-import-apply' ? '应用中…' : '应用旧实施导入'}</button>
        </div>
        ${implIssues ? `<ul class="dw-impl-issues" role="alert">${implIssues}</ul>` : ''}
      </details>
      <div class="dw-table-wrap"><table class="dw-table"><thead><tr><th>链路 / linkId</th><th>规划 A / 实际端口</th><th>规划 B / 实际端口</th><th>旧安装状态 / 线缆</th><th>安装人 / 核验人</th><th>模块序列号</th><th>操作</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="dw-empty-cell">${state.implementationLoaded ? '已发布修订没有可回传链路。' : '正在读取旧实施回传记录…'}</td></tr>`}</tbody></table></div>
      <p class="dw-hint">旧实施回传字段：install_status / cable_ref / installed_by·at / verified_by·at / actual_a/b_port / module_a/b_serial / notes；旧接口与旧 Excel 列保持兼容，不再单独显示旧面板。</p>
    </section>
    <div data-dw-dialog-host></div>`;
  }

  function render() {
    const panel = ensurePanel(); if (!panel) return;
    const show = Boolean(state.revision && state.revision.status === 'published' && canDelivery());
    panel.hidden = !show;
    if (!show) return;
    const revision = state.revision;
    const confirmed = Boolean(revision.endtable_confirmed_at);
    const summary = state.taskSummary || {};
    const login = state.loginSummary || {};
    const body = panel.querySelector('[data-dw-body]');
    const versionOptions = ['<option value="">不关联项目版本快照（仅按连接表）</option>', ...state.projectVersions.map((v) => {
      const counts = v.asset_counts || {};
      const meta = `${counts.racks ? `${counts.racks}柜` : ''}${counts.rackSpaces ? `/${counts.rackSpaces}机位` : ''}`;
      return `<option value="${esc(v.id)}"${String(v.id) === String(state.projectVersionId) ? ' selected' : ''}>v${esc(v.version_no)} · ${esc(v.name || '未命名')}${meta ? ` · ${esc(meta)}` : ''}${v.stage ? ` · ${esc(v.stage)}` : ''}</option>`;
    })].join('');
    const selectedVersion = state.projectVersions.find((v) => String(v.id) === String(state.projectVersionId));
    const taskRows = state.tasks.map((task) => `<tr data-dw-task="${esc(task.id)}">
      <td><span class="dw-type dw-type--${esc(task.task_type)}">${task.task_type === 'link' ? '链路' : '设备'}</span><code>${esc(task.task_key)}</code></td>
      <td><strong>${esc(task.task_name || task.task_key)}</strong><small>${esc(task.rack_code || '')}</small></td>
      <td><select data-dw-field="status">${Object.entries(TASK_STATUS).map(([k, v]) => `<option value="${k}"${task.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select></td>
      <td><input data-dw-field="assignee" value="${esc(task.assignee || '')}" placeholder="实施人" maxlength="200" /></td>
      <td><input data-dw-field="notes" value="${esc(task.notes || '')}" placeholder="备注 / 现场问题" maxlength="4000" /></td>
      <td><button class="btn btn-small" type="button" data-dw-action="save-task" data-dw-id="${esc(task.id)}">保存任务</button></td>
    </tr>`).join('');
    const recordRows = state.records.map((record) => `<tr data-dw-device="${esc(record.device_id)}">
      <td><strong>${esc(record.device_name || record.device_id)}</strong><code>${esc(record.device_id)}</code><small>${esc(record.device_kind || '')}</small></td>
      <td><input data-dw-field="rack_code" value="${esc(record.rack_code || '')}" placeholder="机柜" /></td>
      <td><input data-dw-field="unit_no" value="${esc(record.unit_no || '')}" placeholder="U位" /></td>
      <td><input data-dw-field="sn" value="${esc(record.sn || '')}" placeholder="设备 SN" /></td>
      <td><input data-dw-field="mgmt_ip" value="${esc(record.mgmt_ip || '')}" placeholder="管理 IP" /></td>
      <td><input data-dw-field="oob_ip" value="${esc(record.oob_ip || '')}" placeholder="OOB IP" /></td>
      <td><select data-dw-field="login_protocol">${['', 'SSH', 'Telnet', 'HTTPS', 'SNMP', 'TACACS', 'Console'].map((p) => `<option value="${p}"${record.login_protocol === p ? ' selected' : ''}>${p || '协议'}</option>`).join('')}</select></td>
      <td><input data-dw-field="port" value="${esc(record.port || '')}" placeholder="端口" /></td>
      <td><input data-dw-field="username" value="${esc(record.username || '')}" placeholder="登录账号" /></td>
      <td><input data-dw-field="auth_method" value="${esc(record.auth_method || '')}" placeholder="password/key/TACACS" /></td>
      <td><input data-dw-field="credential_ref" value="${esc(record.credential_ref || '')}" placeholder="vault://..." /></td>
      <td><span class="dw-status dw-status--${esc(record.connectivity_status || 'pending')}">连通 ${record.connectivity_status === 'pass' ? '通过' : record.connectivity_status === 'fail' ? '失败' : '待检'}</span><span class="dw-status dw-status--${esc(record.auth_status || 'pending')}">认证 ${record.auth_status === 'pass' ? '通过' : record.auth_status === 'fail' ? '失败' : '待检'}</span><span class="dw-status dw-status--${esc(record.collect_status || 'pending')}">采集 ${record.collect_status === 'pass' ? '通过' : record.collect_status === 'fail' ? '失败' : '待检'}</span>${record.last_error ? `<small class="dw-error">${esc(record.last_error)}</small>` : ''}</td>
    </tr>`).join('');
    body.innerHTML = `<header class="dw-head">
        <div><span class="eyebrow">PART 3 · 实施交付 · DEPLOYMENT</span><h2 id="dwTitle">部署实施面板 · SN / 设备登录 / 登录检查</h2><p>统一部署实施面板（已合并旧实施回传字段与旧实施 Excel 导入导出）；自动由项目资产机架位 + 端口连接表生成逐设备/链路任务。所有任务验证完成、所有登记设备登录逐项通过后，由管理员最终确认进入运维。</p></div>
        <div class="dw-badges"><span class="dw-badge ${confirmed ? 'ok' : 'warn'}">端接表：${confirmed ? '已独立确认' : '未确认'}</span><span class="dw-badge">修订 #${esc(revision.revision_no)}</span><span class="dw-badge">锁 v${esc(revision.lock_version ?? '?')}</span></div>
      </header>
      ${state.error ? `<p class="dw-error-box" role="alert">${esc(state.error)}</p>` : ''}
      ${state.notice ? `<p class="dw-notice" role="status">${esc(state.notice)}</p>` : ''}
      <div class="dw-version-row">
        <label><span>项目版本 / 资产机架位快照</span><select data-dw-project-version aria-label="项目版本 / 资产机架位快照">${versionOptions}</select></label>
        <small>${cloudProjectId() ? (selectedVersion ? `已选 v${esc(selectedVersion.version_no)}，生成任务时自动合并资产机架位的机柜/U位/SN` : '未关联云端项目版本，仅按连接表设备/链路生成') : '请先在「实施交付」顶部选择云端项目，再从云端项目版本快照生成任务'}</small>
      </div>
      <div class="dw-actions">
        <button class="btn btn-primary btn-small" type="button" data-dw-action="generate" ${confirmed && !state.busy ? '' : 'disabled'}>生成部署任务</button>
        <button class="btn btn-small" type="button" data-dw-action="refresh" ${state.busy ? 'disabled' : ''}>刷新任务 / 登录检查</button>
        <button class="btn btn-small" type="button" data-dw-action="export-tasks">导出部署 Excel</button>
        <label class="btn btn-small">选择部署 Excel<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-dw-file hidden /></label>
        <button class="btn btn-ghost btn-small" type="button" data-dw-action="import-dry" ${state.importFile && !state.busy ? '' : 'disabled'}>${state.busy === 'import-dry' ? '预检中…' : '导入预检'}</button>
        <button class="btn btn-ghost btn-small" type="button" data-dw-action="import-apply" ${state.importReady && !state.busy ? '' : 'disabled'}>${state.busy === 'import-apply' ? '应用中…' : '应用导入'}</button>
        ${isAdmin() ? `<button class="btn btn-primary btn-small" type="button" data-dw-action="enter-operations" ${state.busy ? 'disabled' : ''}>管理员确认进入运维</button>` : '<span class="dw-hint">最终“确认进入运维”仅管理员可操作</span>'}
      </div>
      <div class="dw-summary-grid">
        <article><span>部署任务</span><b>${summary.total ? `${summary.counts?.verified || 0} / ${summary.total} 已验证` : '未生成'}</b><small>${summary.all_complete ? '全部完成' : (summary.blocking_count ? `${summary.blocking_count} 项未完成 / 异常` : '等待生成')}</small></article>
        <article><span>设备登录检查</span><b>${login.total ? `${login.counts?.pass || 0} / ${login.total} 通过` : '无设备记录'}</b><small>${login.all_passed ? '全部通过' : (login.failed_count ? `${login.failed_count} 台未通过/未就绪` : '等待检查')}</small></article>
        <article><span>设备 SN / 凭据引用</span><b>${state.records.filter((r) => r.sn && r.credential_ref).length} / ${state.records.length}</b><small>仅保存元数据 + 外部 Vault 引用，不落明文</small></article>
      </div>
      <section class="dw-section"><div class="dw-section-head"><h3>部署任务清单（逐设备 / 链路）</h3><span>${state.loading ? '加载中…' : `${state.tasks.length} 项`}</span></div>
        <div class="dw-table-wrap"><table class="dw-table"><thead><tr><th>类型 / Key</th><th>名称 / 机柜</th><th>状态</th><th>实施人</th><th>备注</th><th>操作</th></tr></thead><tbody>${taskRows || `<tr><td colspan="6" class="dw-empty-cell">${confirmed ? '暂无任务，点击“生成部署任务”由设备/端口连接表自动生成。' : '请先独立确认端接表后生成部署任务。'}</td></tr>`}</tbody></table></div>
      </section>
      <section class="dw-section"><div class="dw-section-head"><h3>机架位 SN + 设备登录元数据</h3><div class="dw-inline-actions"><button class="btn btn-primary btn-small" type="button" data-dw-action="save-devices">保存全部设备元数据</button></div></div>
        <p class="dw-hint">登录信息仅保存元数据（管理 IP / OOB IP / 协议 / 端口 / 账号 / 认证方式 / 外部凭据库引用 credential_ref），禁止密码或密钥明文；连通/认证/采集状态由独立 collector 检查并回传。</p>
        <div class="dw-table-wrap"><table class="dw-table dw-table--form"><thead><tr><th>设备</th><th>机柜</th><th>U位</th><th>设备 SN</th><th>管理 IP</th><th>OOB IP</th><th>协议</th><th>端口</th><th>账号</th><th>认证方式</th><th>凭据引用</th><th>检查状态</th></tr></thead><tbody>${recordRows || '<tr><td colspan="12" class="dw-empty-cell">暂无设备记录；生成部署任务后将按连接表设备创建设备登录记录。</td></tr>'}</tbody></table></div>
      </section>
      ${renderImplementation()}`;
  }

  async function loadAll() {
    const rev = state.revision; if (!rev) return;
    state.loading = true; state.error = ''; render();
    try {
      await loadProjectVersions();
      const results = await Promise.allSettled([
        getJson(`/connection-revisions/${encodeURIComponent(rev.id)}/deployment-tasks`),
        getJson(`/connection-revisions/${encodeURIComponent(rev.id)}/device-access`),
        getJson(`/connection-revisions/${encodeURIComponent(rev.id)}/login-checks`),
        getJson(`/connection-revisions/${encodeURIComponent(rev.id)}/implementation`),
      ]);
      if (results[0].status === 'fulfilled') { state.tasks = results[0].value?.tasks || []; state.taskSummary = results[0].value?.summary || null; }
      if (results[1].status === 'fulfilled') { state.records = results[1].value?.records || []; state.loginSummary = results[1].value?.summary || null; }
      if (results[2].status === 'fulfilled') {
        state.loginSummary = results[2].value?.summary || state.loginSummary;
        if ((!state.records || !state.records.length) && Array.isArray(results[2].value?.records)) state.records = results[2].value.records;
      }
      if (results[3].status === 'fulfilled') {
        const parts = implParts(results[3].value || {});
        state.implementationDocument = parts.document || { links: {} };
        state.implementationLockVersion = parts.lockVersion;
        state.implementationLoaded = true; state.implementationError = '';
      } else {
        state.implementationError = results[3].reason?.message || '读取旧实施回传记录失败';
        state.implementationLoaded = true;
      }
      const failed = results.slice(0, 3).filter((r) => r.status === 'rejected');
      if (failed.length) state.error = failed[0].reason?.message || '读取部署实施数据失败';
    } finally { state.loading = false; state.loadedRevisionId = rev.id; render(); }
  }

  async function refreshImplementation() {
    if (!state.revision?.id || state.busy) return;
    state.busy = 'impl-load'; state.implementationError = '';
    try {
      const response = await getJson(`/connection-revisions/${encodeURIComponent(state.revision.id)}/implementation`);
      const parts = implParts(response || {});
      state.implementationDocument = parts.document || { links: {} };
      state.implementationLockVersion = parts.lockVersion;
      state.implementationLoaded = true;
      state.implementationNotice = `已刷新旧实施回传记录（实施锁 v${state.implementationLockVersion ?? '?'}）`;
    } catch (error) { state.implementationError = error.message || '刷新旧实施回传记录失败'; }
    finally { state.busy = ''; render(); }
  }

  function resetImplementation() {
    state.implementationDocument = { links: {} }; state.implementationLockVersion = null;
    state.implementationLoaded = false; state.implementationError = ''; state.implementationNotice = '';
    state.implementationFile = null; state.implementationImportReady = false; state.implementationImportIssues = [];
  }

  async function setRevision(detail) {
    if (!detail || !detail.revision?.id) { state.revision = null; state.plan = null; state.document = null; resetImplementation(); render(); return; }
    const nextId = String(detail.revision.id);
    if (state.revision && String(state.revision.id) !== nextId) resetImplementation();
    if (detail.revision.status !== 'published') { state.revision = detail.revision; state.plan = detail.plan; state.document = detail.document; render(); return; }
    state.revision = detail.revision; state.plan = detail.plan; state.document = detail.document;
    state.notice = ''; state.error = '';
    render();
    await loadAll();
  }

  async function generateTasks() {
    if (state.busy) return;
    state.busy = 'generate'; state.error = ''; render();
    try {
      const requestBody = state.projectVersionId ? { project_version_id: state.projectVersionId } : {};
      const result = await postJson(`/connection-revisions/${encodeURIComponent(state.revision.id)}/deployment-tasks/generate`, requestBody);
      state.tasks = result?.tasks || []; state.taskSummary = result?.summary || null;
      const versionNote = result?.project_version_id ? `；关联项目版本快照，匹配资产机架位 ${result?.asset_rack_matched || 0} 台` : '';
      state.notice = `部署任务已生成：新建 ${result?.created || 0} 项，共 ${state.tasks.length} 项${versionNote}`;
      await loadAll();
    } catch (error) { state.error = error.message || '生成部署任务失败'; }
    finally { state.busy = ''; render(); }
  }

  async function saveTask(row) {
    const id = row.dataset.dwTask;
    const data = Object.fromEntries([...row.querySelectorAll('[data-dw-field]')].map((el) => [el.dataset.dwField, el.value]));
    state.busy = 'task'; state.error = '';
    try {
      await patchJson(`/deployment-tasks/${encodeURIComponent(id)}`, data);
      state.notice = '部署任务已保存';
      await loadAll();
    } catch (error) { state.error = error.message || '保存部署任务失败'; render(); }
    finally { state.busy = ''; render(); }
  }

  async function saveDevices() {
    if (state.busy) return;
    const rows = [...state.panel.querySelectorAll('[data-dw-device]')];
    const entries = rows.map((row) => {
      const data = { device_id: row.dataset.dwDevice };
      row.querySelectorAll('[data-dw-field]').forEach((el) => { data[el.dataset.dwField] = el.value.trim(); });
      return data;
    });
    state.busy = 'devices'; state.error = '';
    try {
      const result = await NF.api.raw(`/connection-revisions/${encodeURIComponent(state.revision.id)}/device-access`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ entries })
      });
      const text = await result.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      if (!result.ok) throw new Error(data?.detail?.message || data?.detail || `保存失败（HTTP ${result.status}）`);
      state.records = data?.records || state.records; state.loginSummary = data?.summary || null;
      state.notice = `设备元数据已保存（${entries.length} 台）；登录检查状态由 collector 回传更新`;
    } catch (error) { state.error = error.message || '保存设备元数据失败'; }
    finally { state.busy = ''; render(); }
  }

  async function enterOperations() {
    if (state.busy || !isAdmin()) return;
    state.busy = 'enter'; state.error = '';
    try {
      const result = await postJson(`/connection-revisions/${encodeURIComponent(state.revision.id)}/enter-operations`, { expected_lock_version: state.revision.lock_version });
      state.notice = `项目已进入运维阶段（stage=${result?.project_stage || 'operations'}）；所有登录用户默认可访问项目运维`;
      toast('项目已进入运维阶段', false);
      await loadAll();
    } catch (error) {
      const detail = error.data?.detail;
      const list = detail?.errors ? `：${detail.errors.join('；')}` : '';
      state.error = (error.message || '无法进入运维') + list; render();
    } finally { state.busy = ''; render(); }
  }

  async function exportTasks() {
    try {
      const response = await NF.api.raw(`/connection-revisions/${encodeURIComponent(state.revision.id)}/deployment-tasks/export.xlsx`, { headers: { Accept: '*/*' } });
      if (!response.ok) throw new Error(`导出失败（HTTP ${response.status}）`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `deployment-tasks-${state.revision.id}.xlsx`; a.hidden = true;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast(error.message || '导出失败', true); }
  }

  async function importTasks(dryRun) {
    if (!state.importFile || state.busy) return;
    state.busy = dryRun ? 'import-dry' : 'import-apply'; state.error = '';
    try {
      const data = new FormData(); data.append('file', state.importFile);
      const result = await NF.api.upload(`/connection-revisions/${encodeURIComponent(state.revision.id)}/deployment-tasks/import.xlsx?dry_run=${dryRun ? 'true' : 'false'}`, data);
      if (dryRun) {
        state.importReady = true; state.notice = `部署实施 Excel 预检通过：将更新 ${result?.updated || 0} 项任务，请点击“应用导入”`;
      } else {
        state.importReady = false; state.importFile = null; state.notice = `部署实施 Excel 已应用：更新 ${result?.updated || 0} 项任务`;
        await loadAll();
      }
    } catch (error) {
      state.importReady = false;
      const detail = error.data?.detail;
      state.error = (error.message || '导入失败') + (Array.isArray(detail?.errors) ? `：${detail.errors.slice(0, 4).join('；')}` : '');
    } finally { state.busy = ''; render(); }
  }

  function openImplDialog(linkId) {
    const link = (state.document?.links || []).find((item) => String(item.id) === String(linkId));
    if (!link) return;
    const fields = implementationFor(linkId);
    const host = state.panel?.querySelector('[data-dw-dialog-host]');
    if (!host) return;
    const dateInput = (name, label, value) => `<label><span>${esc(label)}</span><input name="${name}" type="datetime-local" step="1" value="${esc(toLocalDateTime(value))}" /></label>`;
    host.innerHTML = `<dialog class="dw-dialog" data-dw-impl-dialog aria-labelledby="dwImplDialogTitle">
      <form data-dw-form="impl" data-dw-link-id="${esc(linkId)}" class="dw-impl-form">
        <header class="dw-dialog-head"><div><span class="eyebrow">LEGACY IMPLEMENTATION · ${esc(link.id)}</span><h3 id="dwImplDialogTitle">编辑链路实施回传：${esc(link.name || link.id)}</h3><p>${esc(endpointLabel(link.a))} ↔ ${esc(endpointLabel(link.b))} · 持久 linkId ${esc(link.id)}</p></div><button class="btn btn-small" type="button" data-dw-close>关闭</button></header>
        <div class="dw-impl-form-grid">
          <label><span>安装状态 (install_status)</span><select name="install_status">${Object.entries(IMPL_STATUS).map(([key, label]) => `<option value="${key}"${String(fields.install_status || '') === key ? ' selected' : ''}>${key ? `${key} · ${label}` : label}</option>`).join('')}</select></label>
          <label><span>线缆引用 / 标签 (cable_ref)</span><input name="cable_ref" maxlength="200" value="${esc(fields.cable_ref || '')}" /></label>
          <label><span>安装人 (installed_by)</span><input name="installed_by" maxlength="200" value="${esc(fields.installed_by || '')}" /></label>
          ${dateInput('installed_at', '安装时间 (installed_at)', fields.installed_at)}
          <label><span>核验人 (verified_by)</span><input name="verified_by" maxlength="200" value="${esc(fields.verified_by || '')}" /></label>
          ${dateInput('verified_at', '核验时间 (verified_at)', fields.verified_at)}
          <label><span>实际 A 端口 (actual_a_port)</span><input name="actual_a_port" maxlength="200" value="${esc(fields.actual_a_port || '')}" /></label>
          <label><span>实际 B 端口 (actual_b_port)</span><input name="actual_b_port" maxlength="200" value="${esc(fields.actual_b_port || '')}" /></label>
          <label><span>A 端模块序列号 (module_a_serial)</span><input name="module_a_serial" maxlength="200" value="${esc(fields.module_a_serial || '')}" /></label>
          <label><span>B 端模块序列号 (module_b_serial)</span><input name="module_b_serial" maxlength="200" value="${esc(fields.module_b_serial || '')}" /></label>
          <label class="wide"><span>实施备注 (notes)</span><textarea name="notes" rows="3" maxlength="4000">${esc(fields.notes || '')}</textarea></label>
        </div>
        <footer class="dw-dialog-actions"><span>保存后写入独立实施锁并同步链路部署任务状态；旧实施 Excel 导入导出仍兼容。</span><button class="btn btn-primary btn-small" type="submit">保存实施回传</button></footer>
      </form>
    </dialog>`;
    const dialog = host.querySelector('[data-dw-impl-dialog]');
    dialog.querySelector('[data-dw-close]')?.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { if (dialog.isConnected) dialog.remove(); }, { once: true });
    dialog.showModal();
  }

  async function saveImplementationFields(form) {
    if (state.busy) return;
    const linkId = form.dataset.dwLinkId;
    const data = new FormData(form);
    const fields = {};
    ['install_status', 'cable_ref', 'installed_by', 'verified_by', 'actual_a_port', 'actual_b_port', 'module_a_serial', 'module_b_serial', 'notes'].forEach((key) => {
      const value = String(data.get(key) ?? '').trim();
      fields[key] = value || null;
    });
    fields.installed_at = data.get('installed_at') ? fromLocalDateTime(String(data.get('installed_at'))) : null;
    fields.verified_at = data.get('verified_at') ? fromLocalDateTime(String(data.get('verified_at'))) : null;
    const model = NF.ProjectImplementationModel;
    const document = model?.setLink ? model.setLink(state.implementationDocument, linkId, fields) : (() => {
      const next = JSON.parse(JSON.stringify(state.implementationDocument || { links: {} }));
      next.links[linkId] = fields;
      return next;
    })();
    await saveImplementationDocument(document, '链路实施回传已保存；旧安装状态已同步到对应链路部署任务');
  }

  async function saveImplementationDocument(document, message) {
    if (state.busy || !state.revision?.id) return;
    state.busy = 'impl-save'; state.implementationError = ''; state.implementationNotice = '';
    render();
    try {
      const response = await NF.api.raw(`/connection-revisions/${encodeURIComponent(state.revision.id)}/implementation`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ expected_lock_version: state.implementationLockVersion, document })
      });
      const text = await response.text();
      let payload = null; try { payload = text ? JSON.parse(text) : null; } catch (error) { payload = text; }
      if (!response.ok) throw new Error(parseApiError(response, payload));
      const parts = implParts(payload || {});
      state.implementationDocument = parts.document || { links: {} };
      state.implementationLockVersion = parts.lockVersion;
      state.implementationNotice = `${message}（实施锁 v${state.implementationLockVersion ?? '?'}）`;
      const dialog = state.panel?.querySelector('[data-dw-impl-dialog]'); dialog?.close();
      toast(state.implementationNotice, false);
      await loadAll();
    } catch (error) {
      state.implementationError = error.message || '保存链路实施回传失败';
      if (/409|stale|更新|conflict/i.test(state.implementationError)) state.implementationError += '；请点击“刷新实施回传”重新读取最新实施锁后再编辑';
      render();
    } finally { state.busy = ''; render(); }
  }

  async function importImplementation(dryRun) {
    if (!state.implementationFile || state.busy || !state.revision?.id) return;
    state.busy = dryRun ? 'impl-import-dry' : 'impl-import-apply';
    state.implementationError = ''; state.implementationNotice = ''; state.implementationImportIssues = [];
    render();
    try {
      const data = new FormData();
      data.append('file', state.implementationFile);
      if (state.implementationLockVersion !== null && state.implementationLockVersion !== undefined) data.append('expected_lock_version', String(state.implementationLockVersion));
      const result = await NF.api.upload(`/connection-revisions/${encodeURIComponent(state.revision.id)}/implementation/import.xlsx?dry_run=${dryRun ? 'true' : 'false'}`, data);
      if (dryRun) {
        const count = Object.keys(result?.document?.links || {}).length;
        state.implementationImportReady = true;
        state.implementationNotice = `旧实施回传 Excel 预检通过：识别 ${count} 条链路，请点击“应用旧实施导入”`;
      } else {
        state.implementationFile = null; state.implementationImportReady = false;
        const parts = implParts(result || {});
        state.implementationDocument = parts.document || state.implementationDocument;
        state.implementationLockVersion = parts.lockVersion ?? state.implementationLockVersion;
        state.implementationNotice = '旧实施回传 Excel 已应用，并同步链路部署任务状态';
        await loadAll();
      }
    } catch (error) {
      state.implementationImportReady = false;
      const detail = error.data?.detail;
      const errors = Array.isArray(detail?.errors) ? detail.errors : [];
      state.implementationImportIssues = errors;
      state.implementationError = error.message || '旧实施回传 Excel 导入失败';
    } finally { state.busy = ''; render(); }
  }

  async function nextDraft() {
    if (state.busy || !global.ProjectConnection?.deriveFromPublished) return;
    state.busy = 'next-draft'; state.error = '';
    try {
      await global.ProjectConnection.deriveFromPublished(state.revision.id);
      state.notice = '已创建下一规划草稿，请在上方连接规划面板查看新修订';
      toast(state.notice, false);
    } catch (error) { state.error = error.message || '创建下一规划草稿失败'; }
    finally { state.busy = ''; render(); }
  }

  async function exportImplementation() {
    try {
      const response = await NF.api.raw(`/connection-revisions/${encodeURIComponent(state.revision.id)}/implementation/export.xlsx`, { headers: { Accept: '*/*' } });
      if (!response.ok) throw new Error(`导出失败（HTTP ${response.status}）`);
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `implementation-${state.revision.id}.xlsx`; a.hidden = true;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { toast(error.message || '导出失败', true); }
  }

  function onClick(event) {
    const button = event.target.closest('[data-dw-action]'); if (!button || button.disabled) return;
    const action = button.dataset.dwAction;
    if (action === 'generate') return generateTasks();
    if (action === 'refresh') return loadAll();
    if (action === 'save-task') return saveTask(button.closest('[data-dw-task]'));
    if (action === 'save-devices') return saveDevices();
    if (action === 'enter-operations') return enterOperations();
    if (action === 'export-tasks') return exportTasks();
    if (action === 'import-dry') return importTasks(true);
    if (action === 'import-apply') return importTasks(false);
    if (action === 'export-implementation') return exportImplementation();
    if (action === 'edit-impl') return openImplDialog(button.dataset.dwId);
    if (action === 'impl-refresh') return refreshImplementation();
    if (action === 'impl-import-dry') return importImplementation(true);
    if (action === 'impl-import-apply') return importImplementation(false);
    if (action === 'next-draft') return nextDraft();
  }

  function init() {
    if (state.initialized) return;
    if (!document.getElementById('workspace-delivery')) return;
    state.initialized = true;
    const panel = ensurePanel(); if (!panel) return;
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', (event) => {
      if (event.target.matches('[data-dw-file]')) { state.importFile = event.target.files?.[0] || null; state.importReady = false; render(); }
      if (event.target.matches('[data-dw-impl-file]')) { state.implementationFile = event.target.files?.[0] || null; state.implementationImportReady = false; state.implementationImportIssues = []; render(); }
      if (event.target.matches('[data-dw-project-version]')) { state.projectVersionId = event.target.value; render(); }
    });
    panel.addEventListener('submit', (event) => {
      const form = event.target.closest('[data-dw-form="impl"]');
      if (!form) return;
      event.preventDefault();
      saveImplementationFields(form);
    });
    document.addEventListener('nf:connection-revision-changed', (event) => setRevision(event.detail));
    document.addEventListener('nf:auth-changed', () => { if (!canDelivery()) { state.revision = null; resetImplementation(); render(); } });
    document.addEventListener('nf:project-changed', () => { state.revision = null; state.tasks = []; state.records = []; state.projectVersions = []; state.projectVersionId = ''; resetImplementation(); render(); });
  }

  global.DeliveryWorkflow = { refresh: loadAll, setRevision };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
