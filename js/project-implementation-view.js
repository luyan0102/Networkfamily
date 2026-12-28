(function (root) {
  'use strict';
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectImplementationModel;
  const esc = Shared.esc;
  const statuses = Model.STATUSES;
  const button = (action, label, settings) => `<button class="btn btn-small${settings?.primary ? ' btn-primary' : ''}" type="button" data-pi-action="${action}"${settings?.disabled ? ' disabled' : ''}${settings?.id ? ` data-pi-id="${esc(settings.id)}"` : ''}>${esc(label)}</button>`;

  function ensureRoot() {
    let panel = document.getElementById('projectImplementationPanel');
    if (panel) return panel;
    const connection = document.getElementById('projectConnectionPanel');
    if (!connection) return null;
    panel = document.createElement('section');
    panel.id = 'projectImplementationPanel'; panel.className = 'pi-root'; panel.hidden = true;
    panel.dataset.piRoot = ''; panel.setAttribute('aria-labelledby', 'projectImplementationTitle');
    panel.innerHTML = `<header class="pi-header"><div><span class="eyebrow">PUBLISHED IMPLEMENTATION</span><h2 id="projectImplementationTitle">已发布修订实施回传</h2><p>实施记录按持久 linkId 回传。规划保持只读，实施锁与规划锁互不复用。</p></div><div class="pi-actions">${button('save', '保存实施', { primary: true, disabled: true })}${button('next-draft', '创建下一规划草稿')}</div></header><div data-pi-notice></div><div data-pi-stage></div><div data-pi-dialog-host></div>`;
    connection.after(panel); return panel;
  }

  function field(name, label, value, options) {
    const settings = options || {};
    const id = `piField${name.replace(/[^a-zA-Z0-9]/g, '')}`;
    const hint = settings.hint ? `<small>${esc(settings.hint)}</small>` : '';
    const renderValue = settings.type === 'datetime-local' ? Model.toDateTimeLocal(value) : value || '';
    const control = settings.textarea
      ? `<textarea id="${id}" name="${name}" rows="3">${esc(value || '')}</textarea>`
      : `<input id="${id}" name="${name}" type="${settings.type || 'text'}"${settings.type === 'datetime-local' ? ' step="1"' : ''} value="${esc(renderValue)}"${settings.list ? ` list="${settings.list}"` : ''} />`;
    return `<label class="pi-field" for="${id}"><span>${esc(label)}${settings.optional === false ? ' *' : '（可选）'}</span>${control}${hint}</label>`;
  }

  function editForm(linkId) {
    return `<form data-pi-form="link" data-pi-link-id="${esc(linkId)}" class="pi-form"><datalist id="piInstallStatuses">${statuses.map((status) => `<option value="${status}"></option>`).join('')}</datalist><div class="pi-form-grid">${field('install_status', '安装状态', '', { list: 'piInstallStatuses', hint: '可使用 pending / in_progress / installed / verified / blocked' })}${field('cable_ref', '线缆引用 / 标签', '')}${field('installed_by', '安装人', '')}${field('installed_at', '安装时间', '', { type: 'datetime-local' })}${field('verified_by', '核验人', '')}${field('verified_at', '核验时间', '', { type: 'datetime-local' })}${field('actual_a_port', '实际 A 端口', '', { hint: '可记录与规划不同的现场端口文本' })}${field('actual_b_port', '实际 B 端口', '')}${field('module_a_serial', 'A 端模块序列号', '', { hint: '不强制序列号，可留空' })}${field('module_b_serial', 'B 端模块序列号', '')}</div>${field('notes', '实施备注', '', { textarea: true, hint: '无模块序列号也可完成保存；精确核验规则由服务端决定' })}<p class="pi-error" data-form-error role="alert" tabindex="-1" hidden></p><footer class="pi-dialog-actions"><span>应用到当前实施草稿后，还需点击“保存实施”写入服务端。</span><button class="btn btn-primary" type="submit">应用到当前实施草稿</button></footer></form>`;
  }

  function message(state) {
    const output = [];
    if (state.notice) output.push(`<p class="pi-notice" role="status">${esc(state.notice)}</p>`);
    if (state.error) output.push(`<p class="pi-error" role="alert">${esc(state.error)}</p>`);
    if (state.conflict) output.push(`<section class="pi-conflict" role="alert"><strong>实施锁冲突，没有覆盖任何记录</strong><p>${esc(state.conflict.message)}</p><div class="pi-actions">${button('reload-conflict', '重新加载实施记录')}${button('review-conflict', '审阅本地与服务端差异')}</div></section>`);
    if (state.issues?.length) output.push(Shared.issueTable(state.issues, 'pi'));
    return output.join('');
  }

  function filters(state) {
    const statusOptions = [['', '全部状态'], ...statuses.map((status) => [status, status])];
    return `<form class="pi-filters" data-pi-form="filters"><label class="pi-field" for="piQuery"><span>搜索链路、人员、线缆或实际端口</span><input id="piQuery" name="query" value="${esc(state.query)}" /></label><label class="pi-field" for="piStatus"><span>安装状态</span><select id="piStatus" name="status">${statusOptions.map(([value, label]) => `<option value="${value}"${state.statusFilter === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label><label class="pi-field" for="piPageSize"><span>每页</span><select id="piPageSize" name="page_size">${[5, 10, 25, 50].map((size) => `<option value="${size}"${state.pageSize === size ? ' selected' : ''}>${size}</option>`).join('')}</select></label><button class="btn btn-small" type="submit">应用筛选</button></form>`;
  }

  function links(state) {
    const entries = Model.rows(state.planDocument, state.document, state.query, state.statusFilter);
    const page = Model.paginate(entries, state.page, state.pageSize);
    const rows = page.items.map(({ link, fields }) => {
      const a = root.ProjectConnectionView.endpointLabel(state.planDocument, link.a);
      const b = root.ProjectConnectionView.endpointLabel(state.planDocument, link.b);
      return `<tr data-pi-link-row="${esc(link.id)}"><td><strong>${esc(link.name || '未命名链路')}</strong><code>${esc(link.id)}</code><small>${esc(link.kind)}</small></td><td>${esc(a)}<span class="pi-actual">实际：${esc(fields.actual_a_port || '未回传')}</span></td><td>${esc(b)}<span class="pi-actual">实际：${esc(fields.actual_b_port || '未回传')}</span></td><td><span class="pi-badge">${esc(fields.install_status || '未回传')}</span><small>${esc(fields.cable_ref || '无线缆引用')}</small></td><td>${esc(fields.installed_by || '未填写安装人')}<small>核验：${esc(fields.verified_by || '未填写')}</small></td><td>${button('edit-link', '回传 / 编辑', { id: link.id })}</td></tr>`;
    }).join('');
    return `<section class="pi-links"><div class="pi-summary"><span>已发布 ${state.revision?.revision_no || state.revision?.version_no || state.revision?.id}</span><code>实施锁 v${esc(state.lockVersion ?? '未知')}</code><code>规划锁 v${esc(state.revision?.lock_version ?? '未知')}（只读，不用于 PUT implementation）</code></div>${filters(state)}<div class="pi-table-wrap" tabindex="0" aria-label="已发布链路实施回传，可横向滚动"><table class="pi-table" data-pi-link-table><caption>按 linkId 保存实施字段；模块序列号可空</caption><thead><tr><th>链路 / ID</th><th>规划 A</th><th>规划 B</th><th>状态 / 线缆</th><th>人员</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="pi-empty-cell">已发布修订没有可回传链路。</td></tr>'}</tbody></table></div>${Shared.pagination(page, 'pi')}</section>`;
  }

  function transfer(state) {
    return `<details class="pi-fold"><summary>实施 Excel 导入与导出 <span>dry-run 后才允许应用</span></summary><div class="pi-transfer"><label class="pi-field" for="piImportFile"><span>实施 .xlsx 文件</span><input id="piImportFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-pi-import-file /></label><p class="pi-hint">${esc(state.importFile ? `已选择：${state.importFile.name}` : '导入按 linkId 更新实施字段，不修改已发布规划。')}</p><div class="pi-actions">${button('import-dry', '运行实施 dry-run', { disabled: !state.importFile })}${button('import-apply', '应用已预检实施导入', { primary: true, disabled: !state.importPreview })}${button('export', '导出实施 Excel')}</div>${state.importIssues?.length ? Shared.issueTable(state.importIssues, 'pi') : ''}${state.importPreview ? `<div class="pi-preview" data-pi-dry-result><strong>实施 dry-run 通过，尚未写入</strong>${Shared.resultSummary(state.importPreview.result)}</div>` : ''}</div></details>`;
  }

  function render(state) {
    const panel = ensureRoot(); if (!panel) return;
    panel.hidden = !state.published;
    if (!state.published) { panel.querySelector('[data-pi-stage]').replaceChildren(); panel.querySelector('[data-pi-notice]').replaceChildren(); return; }
    panel.querySelector('[data-pi-notice]').innerHTML = message(state);
    const stage = panel.querySelector('[data-pi-stage]');
    const expanded = Array.from(stage.querySelectorAll('.pi-fold'), (fold) => fold.open);
    stage.innerHTML = state.loading && !state.loaded
      ? '<div class="pi-empty" role="status">正在读取已发布修订的实施记录…</div>'
      : !state.loaded
        ? `<div class="pi-empty" role="alert">未能读取实施记录，不能在没有服务端锁的情况下编辑。<div class="pi-actions">${button('reload', '重新读取实施记录', { primary: true })}</div></div>`
        : links(state) + transfer(state);
    stage.querySelectorAll('.pi-fold').forEach((fold, index) => { if (expanded[index] !== undefined) fold.open = expanded[index]; });
    panel.querySelectorAll('[data-pi-action="save"]').forEach((control) => {
      control.disabled = !state.dirty || Boolean(state.busy) || !state.loaded;
      control.textContent = state.busy === 'save' ? '保存中…' : state.dirty ? '保存实施（有改动）' : '保存实施';
    });
  }

  root.ProjectImplementationView = { ensureRoot, render, editForm, embeddedInDelivery: true };
})(typeof window !== 'undefined' ? window : globalThis);
