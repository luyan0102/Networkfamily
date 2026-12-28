(function (root) {
  'use strict';
  const NF = root.NF = root.NF || {};
  const Model = root.ProjectConnectionModel;
  const esc = (value) => NF.escapeHtml ? NF.escapeHtml(value) : String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pathId = (value) => encodeURIComponent(String(value ?? ''));
  const clone = (value) => Model.clone(value);
  const authenticated = () => Boolean(NF.auth?.isAuthenticated?.() && !NF.auth.isOffline?.());

  function errorMessage(error) {
    if (!error) return '未知错误';
    if (error.status === 404) return `接口不可用（HTTP 404）：${error.message || '请确认后端已实现该冻结契约端点'}`;
    if (error.status === 422) return '服务端校验未通过（HTTP 422），请逐项查看下表';
    const detail = error.data?.detail ?? error.detail;
    if (typeof detail === 'string') return detail;
    if (detail?.message) return detail.message;
    return error.message || `HTTP ${error.status || '请求失败'}`;
  }

  async function responseData(response) {
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (error) { data = text || null; }
    if (response.ok) return data;
    const error = new Error(typeof data === 'string' ? data : data?.detail?.message || response.statusText || `HTTP ${response.status}`);
    error.status = response.status; error.data = data;
    if (response.status === 401) document.dispatchEvent(new CustomEvent('nf:auth-required'));
    throw error;
  }

  function jsonRequest(method, path, body) {
    return NF.api.raw(path, {
      method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body)
    }).then(responseData);
  }

  function routes() {
    return {
      plans: (projectId) => `/projects/${pathId(projectId)}/connection-plans`,
      plan: (planId) => `/connection-plans/${pathId(planId)}`,
      planTemplate: () => '/connection-plans/template.xlsx',
      revisions: (planId) => `/connection-plans/${pathId(planId)}/revisions`,
      revision: (revisionId) => `/connection-revisions/${pathId(revisionId)}`,
      revisionImport: (revisionId) => `/connection-revisions/${pathId(revisionId)}/import.xlsx`,
      revisionExport: (revisionId, activeKind) => {
        const typed = ['switch_interconnect', 'server_access'].includes(activeKind);
        return `/connection-revisions/${pathId(revisionId)}/export.xlsx${typed ? `?format=typed&active_kind=${activeKind}` : ''}`;
      },
      prefill: (projectId, versionId) => `/projects/${pathId(projectId)}/connection-prefill?reference_placement_id=${pathId(versionId)}`,
      prefillXlsx: (projectId, versionId) => `/projects/${pathId(projectId)}/connection-prefill.xlsx?reference_placement_id=${pathId(versionId)}`,
      assetRegistryPrefill: (projectId, sourcePlacementVersionId) => `/projects/${pathId(projectId)}/connection-assets/prefill${sourcePlacementVersionId ? `?source_placement_version_id=${pathId(sourcePlacementVersionId)}` : ''}`,
      assetDocumentPrefill: (projectId, assetFileId) => `/projects/${pathId(projectId)}/connection-assets/prefill/file?asset_file_id=${pathId(assetFileId)}`,
      assetDocumentUpload: (projectId) => `/projects/${pathId(projectId)}/connection-assets/prefill/upload`,
      projectFiles: (projectId) => `/projects/${pathId(projectId)}/files`,
      placementPlans: (projectId) => `/projects/${pathId(projectId)}/placement-plans`,
      placementPlan: (planId) => `/placement-plans/${pathId(planId)}`,
      publish: (revisionId) => `/connection-revisions/${pathId(revisionId)}/publish`,
      confirmEndtable: (revisionId) => `/connection-revisions/${pathId(revisionId)}/confirm-endtable`,
      review: (revisionId) => `/connection-revisions/${pathId(revisionId)}/review`,
      implementation: (revisionId) => `/connection-revisions/${pathId(revisionId)}/implementation`,
      implementationImport: (revisionId) => `/connection-revisions/${pathId(revisionId)}/implementation/import.xlsx`,
      implementationExport: (revisionId) => `/connection-revisions/${pathId(revisionId)}/implementation/export.xlsx`
    };
  }

  async function download(path, filename) {
    const response = await NF.api.raw(path, { headers: { Accept: '*/*' } });
    if (!response.ok) await responseData(response);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = filename; anchor.hidden = true;
    document.body.append(anchor); anchor.click(); anchor.remove();
    root.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function upload(path, file, dryRun, extra) {
    const data = new FormData();
    data.append('file', file);
    Object.entries(extra || {}).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') data.append(key, value);
    });
    return NF.api.upload(`${path}?dry_run=${dryRun ? 'true' : 'false'}`, data);
  }

  function multipartUpload(path, file) {
    const data = new FormData();
    data.append('file', file);
    return NF.api.upload(path, data);
  }

  function values(form) {
    const result = {};
    new FormData(form).forEach((value, key) => { result[key] = typeof value === 'string' ? value.trim() : value; });
    return result;
  }

  function openDialog(host, prefix, options) {
    host.replaceChildren();
    const dialog = document.createElement('dialog');
    dialog.className = `${prefix}-dialog${options.wide ? ` ${prefix}-dialog--wide` : ''}`;
    dialog.setAttribute('aria-labelledby', `${prefix}DialogTitle`);
    dialog.dataset[`${prefix}Dialog`] = options.name || 'editor';
    dialog.innerHTML = `<header class="${prefix}-dialog-head"><div><span class="eyebrow">${esc(options.kicker || 'PROJECT DOCUMENT')}</span><h2 id="${prefix}DialogTitle">${esc(options.title)}</h2>${options.subtitle ? `<p>${esc(options.subtitle)}</p>` : ''}</div><button class="btn btn-small ${prefix}-dialog-close" type="button" data-${prefix}-close aria-label="关闭对话框">关闭</button></header><div class="${prefix}-dialog-body">${options.body}</div>`;
    host.append(dialog);
    dialog.querySelector(`[data-${prefix}-close]`).addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { if (dialog.isConnected) dialog.remove(); }, { once: true });
    dialog.showModal();
    root.requestAnimationFrame(() => dialog.querySelector('input:not([type="hidden"]), select, textarea, button')?.focus());
    return dialog;
  }

  function issueTable(rows, prefix) {
    if (!rows?.length) return '';
    return `<div class="${prefix}-table-wrap ${prefix}-issue-table" tabindex="0" aria-label="导入或校验错误，可横向滚动"><table class="${prefix}-table"><caption>服务端返回的精确校验错误（${rows.length} 项）</caption><thead><tr><th scope="col">行</th><th scope="col">工作表</th><th scope="col">字段</th><th scope="col">错误代码</th><th scope="col">说明</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${esc(row.row)}</td><td>${esc(row.sheet)}</td><td><code>${esc(row.field)}</code></td><td><code>${esc(row.code)}</code></td><td>${esc(row.message)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function pagination(page, prefix) {
    return `<div class="${prefix}-pagination"><span>共 ${page.total} 条，当前 ${page.start}-${page.end}，第 ${page.page}/${page.pages} 页</span><div class="${prefix}-actions"><button class="btn btn-small" type="button" data-${prefix}-page="${page.page - 1}"${page.page <= 1 ? ' disabled' : ''}>上一页</button><button class="btn btn-small" type="button" data-${prefix}-page="${page.page + 1}"${page.page >= page.pages ? ' disabled' : ''}>下一页</button></div></div>`;
  }

  function resultSummary(result) {
    if (!result || typeof result !== 'object') return '';
    const labels = { created: '新增', updated: '更新', deleted: '删除', skipped: '跳过', total: '合计', devices: '设备', ports: '端口', links: '连线', warnings: '警告', dry_run: '仅预检' };
    const entries = Object.entries(labels).filter(([key]) => result[key] !== undefined && typeof result[key] !== 'object');
    if (!entries.length) return '<p class="pc-muted">服务端预检已返回，请应用以写入；未展示的字段可在最终响应中查看。</p>';
    return `<dl class="pc-result-grid">${entries.map(([key, label]) => `<div><dt>${label}</dt><dd>${esc(typeof result[key] === 'boolean' ? (result[key] ? '是' : '否') : result[key])}</dd></div>`).join('')}</dl>`;
  }

  function setFormError(form, message) {
    const element = form.querySelector('[data-form-error]');
    if (element) { element.textContent = message || ''; element.hidden = !message; }
    if (message) element?.focus?.();
  }

  root.ProjectEditorShared = { esc, pathId, clone, authenticated, errorMessage, responseData, jsonRequest,
    routes, download, upload, multipartUpload, values, openDialog, issueTable, pagination, resultSummary, setFormError };
})(typeof window !== 'undefined' ? window : globalThis);
