(function (root) {
  'use strict';
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectConnectionModel;
  const Source = root.ProjectConnectionSource;
  const esc = Shared.esc;
  const button = (action, label, options) => {
    const settings = options || {};
    return `<button class="btn btn-small${settings.primary ? ' btn-primary' : ''}" type="button" data-pc-action="${action}"${settings.disabled ? ' disabled' : ''}${settings.id ? ` data-pc-id="${esc(settings.id)}"` : ''}>${esc(label)}</button>`;
  };
  const badge = (text, type) => `<span class="pc-badge pc-badge--${type || 'neutral'}">${esc(text)}</span>`;

  function ensureRoot() {
    const workspace = document.getElementById('deliveryRoot')
      || document.getElementById('workspace-delivery')
      || document.getElementById('workspace-projects');
    if (!workspace) return null;
    let panel = document.getElementById('projectConnectionPanel');
    if (panel) {
      if (panel.parentElement !== workspace) workspace.prepend(panel);
      return panel;
    }
    panel = document.createElement('section');
    panel.id = 'projectConnectionPanel'; panel.className = 'pc-root'; panel.dataset.pcRoot = '';
    panel.setAttribute('aria-labelledby', 'projectConnectionTitle');
    panel.innerHTML = `<header class="pc-header"><div><span class="eyebrow">PART 3 · 实施交付 · CONNECTION PLANNING</span><h2 id="projectConnectionTitle">实施交付 · 端接表与部署实施</h2><p>使用明确的设备、物理端口与持久链路 ID。规划修订和现场部署实施分别保存并使用独立锁；设备登录仅保存元数据与外部凭据库引用。</p></div>${button('refresh', '刷新')}</header><div data-pc-notice></div><div data-pc-stage></div><div data-pc-dialog-host></div>`;
    workspace.prepend(panel);
    return panel;
  }

  function message(state) {
    const parts = [];
    if (state.notice) parts.push(`<p class="pc-notice" role="status">${esc(state.notice)}</p>`);
    if (state.error) parts.push(`<p class="pc-error" role="alert">${esc(state.error)}</p>`);
    if (state.conflict) parts.push(`<section class="pc-conflict" role="alert"><strong>修订锁冲突，未覆盖任何数据</strong><p>${esc(state.conflict.message)}</p><div class="pc-actions">${button('reload-conflict', '重新加载服务端修订')}${button('review-conflict', '审阅本地与服务端差异')}</div></section>`);
    if (state.issues?.length) parts.push(Shared.issueTable(state.issues, 'pc'));
    return parts.join('');
  }

  function planToolbar(state) {
    const options = state.plans.map((plan) => `<option value="${esc(plan.id)}"${String(plan.id) === String(state.selectedPlanId) ? ' selected' : ''}>${esc(plan.name)}</option>`).join('');
    return `<div class="pc-toolbar"><label class="pc-field pc-field--inline" for="pcPlanSelect"><span>连线计划</span><select id="pcPlanSelect" data-pc-plan-select${state.busy ? ' disabled' : ''}><option value="">请选择计划</option>${options}</select></label><div class="pc-actions">${button('new-plan', '新建计划', { primary: true })}${button('template', '下载计划模板')}</div></div>`;
  }

  function revisionToolbar(state) {
    if (!state.plan) return '<div class="pc-empty"><h3>还没有连线计划</h3><p>新建计划后再创建草稿修订。空白计划不会自动带入 BOM 设备或端口。</p></div>';
    const revisions = state.revisions || [];
    const options = revisions.map((revision) => `<option value="${esc(revision.id)}"${String(revision.id) === String(state.selectedRevisionId) ? ' selected' : ''}>${esc(revisionLabel(revision))}</option>`).join('');
    const source = state.source || Source.emptyState();
    const files = Source.fileRecords({ items: source.files }, state.projectKey || source.files?.find((file) => file?.kind === 'asset-ledger')?.project_id);
    const currentAssetId = state.revision?.reference_asset_file_id || '';
    const selectedAssetId = Source.bindingSelection(state);
    const fileOptions = files.map((file) => `<option value="${esc(file.id)}"${String(file.id) === String(selectedAssetId) ? ' selected' : ''}>${esc(file.filename)} · ${esc(file.id)}</option>`).join('');
    const currentUnknown = currentAssetId && !files.some((file) => String(file.id) === String(currentAssetId)) ? `<option value="${esc(currentAssetId)}" selected>当前关联 ${esc(currentAssetId)}（文件元数据未加载）</option>` : '';
    const currentFile = files.find((file) => String(file.id) === String(currentAssetId));
    const bindDisabled = !state.revision || state.busy || state.status === 'published' || state.dirty || String(selectedAssetId) === String(currentAssetId);
    const binding = state.revision ? `<div class="pc-toolbar" data-pc-binding-state="${currentAssetId ? 'bound' : 'unbound'}"><label class="pc-field" for="pcRevisionAssetFile"><span>资产文档关联</span><select id="pcRevisionAssetFile" data-pc-binding-file${state.busy || state.status === 'published' ? ' disabled' : ''}><option value="">显式不关联资产文档</option>${fileOptions}${currentUnknown}</select><small>仅从当前项目不可变 asset-ledger 文件选择；点击按钮才 PATCH，预览不会自动绑定。</small></label>${button('asset-bind', currentAssetId ? '更新所选资产文档关联' : '绑定所选资产文档', { disabled: bindDisabled })}<p class="pc-hint">${state.status === 'published' ? '已发布修订只读；如需变更请创建下一草稿。' : state.dirty ? '存在未保存编辑；先保存或重新加载，避免关联操作覆盖人工修改。' : '关联 PATCH 仅提交 expected_lock_version 与 reference_asset_file_id，不提交文档或 notes。'}</p></div>` : '';
    return `<section class="pc-revision-bar" aria-label="修订选择与状态"><label class="pc-field" for="pcRevisionSelect"><span>修订</span><select id="pcRevisionSelect" data-pc-revision-select${state.busy ? ' disabled' : ''}><option value="">请选择修订</option>${options}</select></label>${button('new-revision', '新建草稿修订', { primary: true })}${state.revision ? `<div class="pc-revision-meta">${badge(state.status === 'published' ? (state.revision.endtable_confirmed_at ? '已发布 · 端接表已确认' : '已发布，规划只读') : '草稿可编辑', state.status === 'published' ? 'published' : 'draft')}<code>计划锁 v${esc(state.lockVersion ?? '未知')}</code><code>参考 BOM: ${esc(state.revision.reference_bom_id || '未关联')}</code><code>参考落位: ${esc(state.revision.reference_placement_id || '未关联')}</code><code>参考资产文档: ${esc(currentAssetId || '未关联')}</code>${currentFile ? `<code>${esc(currentFile.filename)} · SHA-256 ${esc(currentFile.sha256)}</code>` : ''}</div>${binding}` : ''}</section>`;
  }

  function revisionLabel(revision) {
    const number = revision.revision_no ?? revision.version_no ?? revision.number ?? revision.id;
    return `修订 ${number} / ${revision.status || 'draft'} / lock ${revision.lock_version ?? '?'}`;
  }

  function revisionActions(state) {
    const published = state.status === 'published';
    if (published) {
      const confirmed = Boolean(state.revision?.endtable_confirmed_at);
      const confirmButton = confirmed
        ? badge(`端接表已确认 · lock v${state.lockVersion ?? '?'}`, 'published')
        : button('confirm-endtable', '独立确认端接表', { primary: true, disabled: Boolean(state.busy) });
      return `<div class="pc-actions">${confirmButton}${button('next-draft', '创建下一草稿')}${button('export', '导出规划 Excel')}</div><p class="pc-hint">发布 ≠ 确认端接表；独立确认后生成确认快照并锁定，才进入 SN / 登录元数据 / 部署实施与登录检查。</p>`;
    }
    return `<div class="pc-actions">${button('save', state.dirty ? '保存草稿（有改动）' : '保存草稿', { primary: true, disabled: !state.dirty })}${button('publish', '发布修订', { disabled: state.dirty })}${button('export', '导出规划 Excel')}</div><p class="pc-hint">草稿可不完整；发布完整性由服务端判定，失败原因显示在上方。</p>`;
  }

  function inventory(state) {
    const doc = state.document;
    const published = state.status === 'published';
    const deviceRows = doc.devices.map((device) => `<tr data-pc-device-row="${esc(device.id)}"><td><strong>${esc(device.name)}</strong><code>${esc(device.id)}</code></td><td>${esc(device.kind)}</td><td>${esc(device.model || '未填写')}</td><td>${esc(device.rack_code || '未指定')}</td><td>${esc(device.source_ref || 'planned')}</td><td><div class="pc-actions">${button('edit-device', '编辑', { id: device.id, disabled: published })}${button('delete-device', '删除', { id: device.id, disabled: published })}</div></td></tr>`).join('');
    const portRows = doc.ports.map((port) => {
      const device = doc.devices.find((item) => item.id === port.device_id);
      return `<tr data-pc-port-row="${esc(port.id)}"><td><strong>${esc(port.name)}</strong><code>${esc(port.id)}</code></td><td>${esc(device?.name || '未知设备')}</td><td>${esc(port.role)}</td><td>${esc(port.nic_id || '非 NIC')}</td><td>${esc(port.speed || '未指定')}</td><td>${esc(port.breakout_lanes)}</td><td><div class="pc-actions">${button('edit-port', '编辑', { id: port.id, disabled: published })}${button('delete-port', '删除', { id: port.id, disabled: published })}</div></td></tr>`;
    }).join('');
    return `<details class="pc-fold"><summary>设备与端口台账 <span>${doc.devices.length} 台设备 / ${doc.ports.length} 个用户端口</span></summary><div class="pc-actions">${button('new-device', '添加计划/现场设备', { disabled: published })}${button('new-port', '添加物理端口或 NIC', { disabled: published || !doc.devices.length })}</div>${table('设备：不包含 U 位字段', ['设备 / 持久 ID', '类型', '自定义型号', 'Rack code', '来源', '操作'], deviceRows, 'pc-device-table')}${table('端口：仅来自用户录入、导入或现场数据', ['端口 / 持久 ID', '设备', '角色', 'NIC', '速率', 'Lanes', '操作'], portRows, 'pc-port-table')}</details>`;
  }

  function table(caption, headers, rows, hook) {
    return `<div class="pc-table-wrap" tabindex="0" aria-label="${esc(caption)}，可横向滚动"><table class="pc-table" data-${hook}><caption>${esc(caption)}</caption><thead><tr>${headers.map((head) => `<th scope="col">${esc(head)}</th>`).join('')}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="pc-empty-cell">暂无记录，请明确添加或导入。</td></tr>`}</tbody></table></div>`;
  }

  function endpointLabel(document, endpoint) {
    const device = document.devices.find((item) => item.id === endpoint.device_id)?.name || '未知设备';
    const port = document.ports.find((item) => item.id === endpoint.port_id)?.name || '未知端口';
    return `${device} / ${port}${endpoint.lane === null || endpoint.lane === undefined ? '（整口）' : ` / lane ${endpoint.lane}`}`;
  }

  function links(state) {
    const readonly = state.status === 'published';
    const currentKind = state.view;
    const filtered = Model.filterLinks(state.document, currentKind, state.query);
    const page = Model.paginate(filtered, state.page, state.pageSize);
    const rows = page.items.map((link) => `<tr data-pc-link-row="${esc(link.id)}"><td><strong>${esc(link.name || '未命名连线')}</strong><code>${esc(link.id)}</code></td><td>${esc(endpointLabel(state.document, link.a))}</td><td>${esc(endpointLabel(state.document, link.b))}</td><td>${esc(link.media || '未指定')}</td><td>${esc(link.source || '未指定')}</td><td><div class="pc-actions">${button('edit-link', '编辑', { id: link.id, disabled: readonly })}${button('delete-link', '删除', { id: link.id, disabled: readonly })}</div></td></tr>`).join('');
    return `<section class="pc-links" aria-label="两种连线视图"><div class="pc-view-tabs" role="group" aria-label="连线类型"><button type="button" data-pc-view="switch_interconnect" aria-pressed="${currentKind === 'switch_interconnect'}">交换机互联</button><button type="button" data-pc-view="server_access" aria-pressed="${currentKind === 'server_access'}">服务器接入</button></div><div class="pc-actions">${button('new-link', currentKind === 'server_access' ? '添加服务器接入' : '添加交换机互联', { primary: true, disabled: readonly })}</div><form class="pc-filters" data-pc-form="filters"><label class="pc-field" for="pcLinkQuery"><span>按设备、端口、介质或来源筛选</span><input id="pcLinkQuery" name="query" value="${esc(state.query)}" /></label><label class="pc-field" for="pcPageSize"><span>每页</span><select id="pcPageSize" name="page_size">${[5, 10, 25, 50].map((size) => `<option value="${size}"${state.pageSize === size ? ' selected' : ''}>${size}</option>`).join('')}</select></label><button class="btn btn-small" type="submit">应用筛选</button></form>${table(currentKind === 'server_access' ? '服务器 NIC → 端口 → 交换机端口' : '交换机 A → 交换机 B', ['连线 / 持久 ID', 'A 端', 'B 端', '介质', '来源', '操作'], rows, 'pc-link-table')}${Shared.pagination(page, 'pc')}</section>`;
  }

  function transfer(state) {
    const preview = state.importPreview;
    const currentKind = state.view === 'server_access' ? '服务器接入' : '交换机互联';
    return `<details class="pc-fold" data-pc-import data-pc-active-import-kind="${esc(state.view)}"><summary>导入、导出和参考复核对 <span>${esc(state.view)} · 同一工作簿 · 先 dry-run</span></summary><div class="pc-transfer-grid"><section><h3>${esc(currentKind)} · 原子规划 Excel</h3><p class="pc-hint">两种类型共用同一份工作簿（Instructions、Devices、Ports、Switch Interconnect、Server Access）；当前 tab 只传递 active_kind，后端 typed 解析器原子校验整份文档，不生成或覆盖另一份类型文件。</p><label class="pc-field" for="pcImportFile"><span>统一 .xlsx 工作簿</span><input id="pcImportFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-pc-import-file${state.status === 'published' ? ' disabled' : ''} /></label><p class="pc-hint">${esc(state.importFile ? `已选择：${state.importFile.name}；dry-run 将绑定当前 ${state.view}` : '选择文件后先运行预检；切换类型会清除文件与预检，422 错误逐行展示。')}</p><div class="pc-actions">${button('import-dry', '按当前类型 dry-run', { disabled: state.status === 'published' || !state.importFile })}${button('import-apply', '应用同文件同类型预检', { primary: true, disabled: state.status === 'published' || !preview })}${button('export', '导出当前类型 typed Excel')}</div>${state.importIssues?.length ? Shared.issueTable(state.importIssues, 'pc') : ''}${preview ? `<div class="pc-preview" data-pc-dry-result data-pc-preview-kind="${esc(preview.kind || state.view)}"><strong>dry-run 通过，尚未写入；绑定 ${esc(preview.kind || state.view)} / ${esc(preview.file?.name || '当前文件')}</strong>${Shared.resultSummary(preview.result)}</div>` : ''}</section><section><h3>非修改式参考复核</h3><p class="pc-hint">reference_json 只用于比较，不会覆盖本地草稿，也不会充当计划锁。</p><label class="pc-field" for="pcReferenceFile"><span>参考 JSON</span><input id="pcReferenceFile" type="file" accept=".json,application/json" data-pc-reference-file /></label><div class="pc-form-grid"><label class="pc-field" for="pcReferenceBom"><span>参考 BOM ID</span><input id="pcReferenceBom" data-pc-reference-bom value="${esc(state.referenceBomId || '')}" /></label><label class="pc-field" for="pcReferencePlacement"><span>参考落位 ID</span><input id="pcReferencePlacement" data-pc-reference-placement value="${esc(state.referencePlacementId || '')}" /></label></div><div class="pc-actions">${button('review', '运行只读复核', { disabled: !state.referenceFile })}</div>${state.reviewResult ? `<pre class="pc-json" data-pc-review-result>${esc(JSON.stringify(state.reviewResult, null, 2))}</pre>` : ''}</section></div></details>`;
  }

  function render(state) {
    const host = ensureRoot()?.querySelector('[data-pc-stage]');
    if (!host) return;
    ensureRoot().querySelector('[data-pc-notice]').innerHTML = message(state);
    if (state.gate) { host.innerHTML = `<div class="pc-empty" role="status">${esc(state.gate)}</div>`; return; }
    const sourcePanel = Source ? Source.render(state) : '<p class="pc-error" role="alert">Rack 来源模块未加载，未生成任何预填数据。</p>';
    let content = planToolbar(state) + sourcePanel + revisionToolbar(state);
    if (state.revision) {
      content += `<section class="pc-document"><div class="pc-document-actions"><label class="pc-field pc-notes" for="pcRevisionNotes"><span>修订说明</span><input id="pcRevisionNotes" value="${esc(state.notes)}" data-pc-notes${state.status === 'published' ? ' disabled' : ''} /></label>${revisionActions(state)}</div>${inventory(state)}${links(state)}${transfer(state)}</section>`;
    } else if (state.plan) content += '<div class="pc-empty">该计划还没有修订。点击“新建草稿修订”从空白规划或克隆修订开始。</div>';
    const expanded = Array.from(host.querySelectorAll('.pc-fold'), (fold) => fold.open);
    host.innerHTML = content;
    host.querySelectorAll('.pc-fold').forEach((fold, index) => { if (expanded[index] !== undefined) fold.open = expanded[index]; });
  }

  root.ProjectConnectionView = { ensureRoot, render, revisionToolbar, revisionLabel, endpointLabel, table };
})(typeof window !== 'undefined' ? window : globalThis);
