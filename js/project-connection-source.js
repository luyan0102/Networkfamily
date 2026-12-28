/* Asset registry/document/Rack source DTO validation and rendering; no layout or storage authority. */
(function (root, factory) {
  const api = factory(root.ProjectEditorShared, root.ProjectConnectionModel, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ProjectConnectionSource = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Shared, Model, globalObject) {
  'use strict';
  const esc = Shared.esc;
  const SOURCE_KINDS = ['asset_registry', 'asset_document', 'placement'];
  const SOURCE_KEYS = ['project_id', 'source_kind', 'source_placement_version_id', 'asset_file_id', 'asset_file_name', 'asset_file_sha256', 'placement_plan_id', 'placement_plan_name', 'placement_version_id', 'version_no', 'status', 'lock_version', 'layout_schema'];
  const FILE_KEYS = ['id', 'project_id', 'sha256', 'filename', 'size', 'mime', 'kind', 'uploaded_by_id', 'created_at'];
  const QUALITY_KEYS = ['racks_read', 'racks_skipped', 'components_read', 'devices', 'switches', 'servers', 'warnings'];
  const VERSION_KEYS = ['id', 'plan_id', 'version_no', 'parent_id', 'status', 'bom_version_id', 'data_hall_id', 'lock_version', 'notes', 'created_at', 'confirmed_at'];
  const QUALITY_LABELS = { racks_read: '读取机柜', racks_skipped: '跳过机柜', components_read: '读取资产/组件', devices: '设备', switches: '交换机', servers: '服务器', warnings: '警告' };
  const KIND_LABELS = { asset_registry: '资产注册表', asset_document: '资产文档', placement: 'Rack落位版本' };
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
  const pick = (object, keys) => Object.fromEntries(keys.filter((key) => own(object, key)).map((key) => [key, Model.clone(object[key])]));
  const normalized = (value) => value === null || value === undefined || value === '' ? null : String(value);

  function emptyState() {
    return {
      kind: 'asset_registry', status: 'idle', plans: [], detail: null, versions: [],
      selectedPlanId: '', selectedVersionId: '', selectedAssetFileId: '', files: [],
      assetUploadFile: null, bindingFileId: '', bindingRevisionId: '',
      preview: null, merge: null, error: ''
    };
  }

  function planRecords(payload) {
    const records = Array.isArray(payload) ? payload : payload?.items || payload?.plans || payload?.placement_plans || [];
    return (Array.isArray(records) ? records : []).filter((item) => item && typeof item === 'object' && Model.text(item.id)).map((item) => Model.clone(item));
  }

  function versionRecords(payload) {
    const source = payload?.versions || payload?.plan?.versions || payload?.items || [];
    const latest = payload?.latest_version || payload?.plan?.latest_version;
    const records = [...(Array.isArray(source) ? source : []), ...(latest?.id ? [latest] : [])];
    return records.filter((item) => item && typeof item === 'object' && Model.text(item.id))
      .filter((item, index) => records.findIndex((entry) => String(entry?.id) === String(item.id)) === index)
      .map((item) => pick(item, VERSION_KEYS))
      .sort((a, b) => Number(b.version_no || 0) - Number(a.version_no || 0) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }

  function versionLabel(version) {
    return `v${version?.version_no ?? '未知'} · ${version?.status || '未知状态'} · lock ${version?.lock_version ?? '未知'}`;
  }

  function match(actual, expected, label) {
    if (normalized(actual) !== normalized(expected)) throw new Error(`资产预填${label}身份与当前选择不一致，已拒绝旧来源数据`);
  }

  function prefillParts(payload, expected) {
    const source = payload?.source;
    const document = payload?.document;
    if (!source || typeof source !== 'object' || !document || typeof document !== 'object') throw new Error('资产预填响应缺少 source 或 document');
    const expectedKind = expected?.sourceKind || (expected?.assetFileId ? 'asset_document' : 'placement');
    if (!SOURCE_KINDS.includes(expectedKind) || source.source_kind !== expectedKind) throw new Error(`资产预填来源类型必须为 ${expectedKind}，已拒绝不匹配响应`);
    if (!Model.text(expected?.projectId)) throw new Error('资产预填缺少预期项目身份');
    match(source.project_id, expected.projectId, '项目');
    if (expectedKind === 'placement') {
      if (!Model.text(expected?.placementVersionId)) throw new Error('Rack 预填必须提供预期版本 ID');
      match(source.placement_version_id, expected.placementVersionId, '版本');
      if (expected?.placementPlanId) match(source.placement_plan_id, expected.placementPlanId, '方案');
    } else if (expectedKind === 'asset_document') {
      if (!Model.text(expected?.assetFileId)) throw new Error('资产文档预填必须提供预期 asset_file_id');
      match(source.asset_file_id, expected.assetFileId, 'asset_file_id/资产文档');
      if (!Model.text(source.asset_file_name) || !/^[a-f0-9]{64}$/i.test(String(source.asset_file_sha256 || ''))) throw new Error('资产文档缺少不可变文件名或 SHA-256');
    } else if (own(expected, 'sourcePlacementVersionId')) {
      match(source.source_placement_version_id, expected.sourcePlacementVersionId, 'Rack 筛选版本');
    }
    if (!Array.isArray(document.devices) || !Array.isArray(document.ports) || !Array.isArray(document.links)) throw new Error('资产预填 document.devices/ports/links 必须是数组');
    if (!Array.isArray(payload.warnings)) throw new Error('资产预填 warnings 必须是数组');
    if (!payload.quality || typeof payload.quality !== 'object' || Array.isArray(payload.quality)) throw new Error('资产预填缺少 quality 统计');
    QUALITY_KEYS.filter((key) => own(payload.quality, key)).forEach((key) => {
      if (typeof payload.quality[key] !== 'number' || !Number.isFinite(payload.quality[key]) || payload.quality[key] < 0) throw new Error(`资产预填 quality.${key} 必须为非负数值`);
    });
    return {
      source: pick(source, SOURCE_KEYS),
      document: { devices: Model.clone(document.devices), ports: Model.clone(document.ports), links: Model.clone(document.links) },
      warnings: payload.warnings.map((warning) => ({ code: warning?.code || '', path: warning?.path || '', message: warning?.message || String(warning || '') })),
      quality: pick(payload.quality, QUALITY_KEYS)
    };
  }

  function filePart(file, projectId) {
    if (!file || typeof file !== 'object' || file.kind !== 'asset-ledger' || String(file.project_id) !== String(projectId)) return null;
    if (!Model.text(file.id) || !Model.text(file.filename) || !/^[a-f0-9]{64}$/i.test(String(file.sha256 || ''))) return null;
    return pick(file, FILE_KEYS);
  }

  function fileRecords(payload, projectId) {
    const records = Array.isArray(payload) ? payload : payload?.items || payload?.files || [];
    if (!Array.isArray(records) || !Model.text(projectId)) return [];
    return records.map((file) => filePart(file, projectId)).filter(Boolean)
      .filter((file, index, files) => files.findIndex((entry) => String(entry.id) === String(file.id)) === index);
  }

  function uploadParts(payload, expected) {
    const file = filePart(payload?.file, expected?.projectId);
    if (!file) throw new Error('上传响应没有返回当前项目有效的 asset-ledger 文件身份');
    const preview = prefillParts(payload?.prefill, { projectId: expected.projectId, sourceKind: 'asset_document', assetFileId: file.id });
    if (preview.source.asset_file_name !== file.filename || preview.source.asset_file_sha256 !== file.sha256) throw new Error('上传响应的文件元数据与预填来源不一致');
    return { file, preview };
  }

  function bindingSelection(state) {
    const revisionId = state.revision?.id;
    return revisionId && String(state.source?.bindingRevisionId) === String(revisionId)
      ? state.source.bindingFileId || ''
      : state.revision?.reference_asset_file_id || '';
  }

  const button = (action, label, disabled, primary) => `<button class="btn btn-small${primary ? ' btn-primary' : ''}" type="button" data-pc-action="${action}"${disabled ? ' disabled' : ''}>${esc(label)}</button>`;
  const value = (input) => input === null || input === undefined || input === '' ? '<span class="pc-source-unknown">未提供</span>' : esc(input);

  function documentBinding(state, assetFileId) {
    const previewId = normalized(assetFileId) || '';
    const currentId = normalized(state.revision?.reference_asset_file_id) || '';
    const revisionId = state.revision?.id;
    const hasLocalChoice = Boolean(revisionId && String(state.source?.bindingRevisionId) === String(revisionId));
    const selectedId = hasLocalChoice ? normalized(bindingSelection(state)) || '' : currentId;
    const pending = hasLocalChoice && selectedId !== currentId;
    const published = state.status === 'published';
    if (pending && selectedId === previewId) return {
      status: 'pending', tone: 'draft', badge: '已选择资产文档 · 待绑定',
      detail: `当前${published ? '已发布' : '草稿'}修订已选择本文档，待显式绑定；尚未关联`
    };
    if (pending && currentId === previewId) return {
      status: selectedId ? 'pending-change' : 'pending-clear', tone: 'draft',
      badge: selectedId ? '待切换资产文档关联' : '待解除资产文档关联',
      detail: `当前修订仍关联本文档；已选择${selectedId ? '另一文档待绑定' : '解除关联'}，尚未提交关联变更`
    };
    if (currentId && currentId === previewId) return {
      status: published ? 'bound-published' : 'bound-draft', tone: 'published',
      badge: published ? '已关联资产文档 · 已发布只读' : '已关联资产文档',
      detail: published ? '已发布修订已关联资产文档 · 绑定只读' : `${state.projectKey ? `项目 ${state.projectKey} 的` : '当前'}草稿修订已关联资产文档`
    };
    if (currentId) return {
      status: 'mismatch', tone: 'draft', badge: '仅预览 · 本文档未关联',
      detail: `当前${published ? '已发布' : '草稿'}修订关联另一资产文档 ${currentId}；本预览 ${previewId} 未关联`
    };
    return { status: 'unbound', tone: '', badge: '仅预览 · 尚未关联当前修订', detail: '尚未自动关联当前草稿修订' };
  }

  function workflow(state) {
    const preview = state.source?.preview;
    const published = state.status === 'published';
    const draftState = !state.revision ? 'not-selected' : published ? 'published' : state.dirty ? 'draft-dirty' : 'draft-clean';
    const rackState = preview ? 'preview-ready' : state.source?.error ? 'error' : state.source?.selectedVersionId ? 'version-selected' : 'idle';
    let previewDetail = '尚未加载来源预览';
    if (preview?.source.source_kind === 'placement') previewDetail = `已加载 v${preview.source.version_no ?? '未知'} · ${preview.source.status || '未知状态'}`;
    if (preview?.source.source_kind === 'asset_registry') previewDetail = `资产注册表 · ${preview.document.devices.length} 台可合并设备`;
    if (preview?.source.source_kind === 'asset_document') previewDetail = `资产文档 ${preview.source.asset_file_name} · ${documentBinding(state, preview.source.asset_file_id).detail}`;
    const steps = [
      ['project', state.projectKey ? 'selected' : 'waiting', 'Project', state.projectKey ? `当前项目 ${state.projectKey}` : '等待项目选择'],
      ['rack', rackState, 'Asset source / preview', previewDetail],
      ['draft', draftState, 'Draft', !state.revision ? '未选择连线修订' : published ? '当前修订已发布' : state.dirty ? '草稿有未保存改动' : '草稿无未保存改动'],
      ['typed', state.revision ? 'available' : 'waiting', 'Typed connections / Excel', state.revision ? `当前类型 ${state.view} · 同一原子工作簿` : '等待连线修订'],
      ['published', published ? 'read-only' : 'not-current', 'Published / implementation', published ? '已发布 · 规划只读 · 实施独立' : '当前不是已发布修订']
    ];
    return `<ol class="pc-steps" aria-label="项目连线工作流">${steps.map(([key, status, label, detail]) => `<li data-pc-step="${key}"${key === 'typed' ? ` data-pc-active-kind="${esc(state.view)}"` : ''} data-pc-state="${esc(status)}"><strong>${esc(label)}</strong><span>${esc(detail)}</span></li>`).join('')}</ol>`;
  }

  function placementPicker(source, loading) {
    const plans = source.plans.map((plan) => `<option value="${esc(plan.id)}"${String(plan.id) === String(source.selectedPlanId) ? ' selected' : ''}>${esc(plan.name || '未命名 Rack 方案')}</option>`).join('');
    const versions = source.versions.map((version) => `<option value="${esc(version.id)}"${String(version.id) === String(source.selectedVersionId) ? ' selected' : ''}>${esc(versionLabel(version))}</option>`).join('');
    return `<div class="pc-source-picker"><label class="pc-field" for="pcRackSourcePlan"><span>持久 Rack 方案</span><select id="pcRackSourcePlan" data-pc-source-plan-select${loading ? ' disabled' : ''}><option value="">请选择真实方案</option>${plans}</select></label>${button('source-load-versions', '加载所选方案版本', loading || !source.selectedPlanId)}<label class="pc-field" for="pcRackSourceVersion"><span>Rack 版本</span><select id="pcRackSourceVersion" data-pc-source-version-select${loading || !source.versions.length ? ' disabled' : ''}><option value="">请选择已加载版本</option>${versions}</select></label>${button('source-preview', '加载设备预填预览', loading || !source.selectedVersionId, true)}${button('source-refresh', '重新读取 Rack 方案', loading)}</div>`;
  }

  function registryPicker(source, loading) {
    const versions = source.versions.map((version) => `<option value="${esc(version.id)}"${String(version.id) === String(source.selectedVersionId) ? ' selected' : ''}>${esc(versionLabel(version))}</option>`).join('');
    return `<div class="pc-source-picker"><label class="pc-field" for="pcRegistryPlacementFilter"><span>可选：按 Rack 来源版本筛选</span><select id="pcRegistryPlacementFilter" data-pc-registry-version-select${loading ? ' disabled' : ''}><option value="">全部项目资产（不按 Rack 版本筛选）</option>${versions}</select><small>如需版本选项，先在 Rack落位版本模式加载方案版本。</small></label>${button('asset-registry-preview', '读取当前项目资产', loading || !source.plans && source.status === 'plans-loading', true)}<p class="pc-hint">读取已登记资产，显示源筛选、设备计数和警告；不会把结果当成文件 ID 或自动绑定。</p></div>`;
  }

  function documentPicker(source, loading) {
    const files = source.files.map((file) => `<option value="${esc(file.id)}"${String(file.id) === String(source.selectedAssetFileId) ? ' selected' : ''}>${esc(file.filename)} · ${esc(file.id)}</option>`).join('');
    return `<div class="pc-source-picker"><label class="pc-field" for="pcAssetDocumentFile"><span>项目内不可变资产账本</span><select id="pcAssetDocumentFile" data-pc-asset-file-select${loading || !source.files.length ? ' disabled' : ''}><option value="">请选择 kind=asset-ledger 文件</option>${files}</select><small>仅显示当前项目资产账本，不接受普通 BOM 或附件冒充。</small></label>${button('asset-document-preview', '读取所选资产文档', loading || !source.selectedAssetFileId, true)}${button('asset-files-refresh', '读取项目资产文档列表', loading)}<label class="pc-field" for="pcAssetUploadFile"><span>选择本机资产表(.xlsx)</span><input id="pcAssetUploadFile" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-pc-asset-upload-file${loading ? ' disabled' : ''} /><small>${esc(source.assetUploadFile ? `待上传：${source.assetUploadFile.name}` : '只上传浏览器 File，不提交本机路径；上传和草稿绑定是两个独立操作。')}</small></label>${button('asset-upload', '上传并预览资产文档', loading || !source.assetUploadFile)}</div>`;
  }

  function activateSourceMode(button) {
    const kind = button?.dataset?.pcSourceKind || button?.value || '';
    if (!button || button.disabled || !SOURCE_KINDS.includes(kind)) return false;
    const input = button.closest('[data-pc-source-mode]')?.querySelector('select[data-pc-source-kind]');
    if (!input) return false;
    input.value = kind;
    input.dispatchEvent(new globalObject.Event('change', { bubbles: true }));
    return true;
  }

  function picker(state, source) {
    const loading = /loading/.test(source.status) || Boolean(state.busy);
    const options = SOURCE_KINDS.map((kind) => `<option value="${kind}"${kind === source.kind ? ' selected' : ''}>${KIND_LABELS[kind]}</option>`).join('');
    const choices = SOURCE_KINDS.map((kind) => `<button type="button"${kind === source.kind ? ' class="active"' : ''} data-pc-source-kind="${kind}" data-pc-source-kind-value="${kind}" aria-pressed="${kind === source.kind}" value="${kind}"${loading ? ' disabled' : ''}>${KIND_LABELS[kind]}</button>`).join('');
    const mode = `<div class="pc-source-picker"><div class="pc-field pc-source-mode-field" data-pc-source-mode><span id="pcAssetSourceKindLabel">设备来源</span><div class="segmented pc-source-mode" id="pcAssetSourceKind" data-pc-source-kind-group role="group" aria-labelledby="pcAssetSourceKindLabel" aria-busy="${loading}">${choices}</div><select data-pc-source-kind hidden tabindex="-1" aria-hidden="true">${options}</select><small>默认优先当前项目资产注册表；选择来源不会自动读取、保存或发布。</small></div></div>`;
    return mode + (source.kind === 'placement' ? placementPicker(source, loading) : source.kind === 'asset_document' ? documentPicker(source, loading) : registryPicker(source, loading));
  }

  function warnings(rows) {
    if (!rows.length) return '<p class="pc-hint" data-pc-source-no-warnings>服务端未返回预填警告。</p>';
    const groups = new Map();
    rows.forEach((warning) => {
      const key = JSON.stringify([warning.code || '', warning.message || '']);
      if (!groups.has(key)) groups.set(key, { code: warning.code || '', message: warning.message || '', rows: [] });
      groups.get(key).rows.push(warning);
    });
    return `<details class="pc-source-warnings" data-pc-source-warnings><summary><span>解析警告 · ${rows.length} 条 · ${groups.size} 类</span><span>按需展开完整路径</span></summary><p class="pc-hint">相同代码与原因合并计数；展开后仍保留服务端返回的每条路径，不删除不完整源条目。</p><ul class="pc-source-warning-groups" aria-label="资产预填警告分组">${Array.from(groups.values(), (group) => `<li data-pc-warning="${esc(group.code)}" data-pc-warning-count="${group.rows.length}"><div class="pc-source-warning-head"><code>${value(group.code)}</code><span>${group.rows.length} 条</span></div><p>${value(group.message)}</p><ul class="pc-source-warning-paths">${group.rows.map((warning) => `<li data-pc-warning-path="${esc(warning.path || '')}"><code>${value(warning.path)}</code></li>`).join('')}</ul></li>`).join('')}</ul></details>`;
  }

  function deviceRows(devices, kind) {
    return devices.map((device) => {
      const incomplete = !Model.text(device?.id) || !['switch', 'server'].includes(device?.kind) || !Model.text(device?.name);
      return `<tr data-pc-source-device="${esc(device?.id || '')}" data-pc-device-state="${incomplete ? 'incomplete' : 'known'}"><td><strong>${value(device?.name)}</strong><code>${value(device?.id)}</code></td><td>${value(device?.kind)}</td><td>${value(device?.model)}</td><td>${value(device?.rack_code)}</td><td>${incomplete ? '<span class="pc-badge pc-badge--draft">未知字段待复核</span>' : '已提供'}</td></tr>`;
    }).join('') || `<tr><td colspan="5" class="pc-empty-cell">${kind === 'placement' ? '该 Rack 版本未解析出设备。' : '该来源未解析出可用于连线的设备；请核对支持的角色、型号和资产编号警告。'}</td></tr>`;
  }

  function mergeSummary(merge) {
    if (!merge) return '';
    const conflicts = merge.conflictDetails || [];
    return `<div class="pc-source-merge" data-pc-merge-summary><strong>合并结果：新增 ${merge.added} · 已存在 ${merge.existing} · 冲突/不可合并 ${merge.conflicts}</strong><p>只新增缺失 ID；没有覆盖设备、端口、链路或修订参考关联。${merge.added ? '草稿已标记未保存，请核对后点击“保存草稿”。' : '没有实际新增，草稿未因此变脏。'}</p>${conflicts.length ? `<ul>${conflicts.map((entry) => `<li><code>${esc(entry.id || `源条目 ${entry.index + 1}`)}</code>：${esc(entry.message)}</li>`).join('')}</ul>` : ''}</div>`;
  }

  function sourceMeta(source) {
    if (source.source_kind === 'asset_document') return `<dl class="pc-source-meta"><div><dt>项目 ID</dt><dd>${value(source.project_id)}</dd></div><div><dt>不可变 asset_file_id</dt><dd><code>${value(source.asset_file_id)}</code></dd></div><div><dt>文件名</dt><dd>${value(source.asset_file_name)}</dd></div><div><dt>SHA-256 / digest</dt><dd><code>${value(source.asset_file_sha256)}</code></dd></div></dl>`;
    if (source.source_kind === 'asset_registry') return `<dl class="pc-source-meta"><div><dt>项目 ID</dt><dd>${value(source.project_id)}</dd></div><div><dt>来源类型</dt><dd>已登记资产 · asset_registry</dd></div><div><dt>Rack 来源筛选</dt><dd>${source.source_placement_version_id ? `<code>${value(source.source_placement_version_id)}</code>` : '全部项目资产（无版本筛选）'}</dd></div></dl>`;
    return `<dl class="pc-source-meta"><div><dt>方案 ID</dt><dd>${value(source.placement_plan_id)}</dd></div><div><dt>版本 / ID</dt><dd>v${value(source.version_no)} · <code>${value(source.placement_version_id)}</code></dd></div><div><dt>状态</dt><dd>${value(source.status)}</dd></div><div><dt>锁版本</dt><dd data-pc-source-lock="${esc(source.lock_version)}">${value(source.lock_version)}</dd></div><div><dt>Layout schema</dt><dd><code>${value(source.layout_schema)}</code></dd></div></dl>`;
  }

  function preview(state) {
    const preview = state.source.preview;
    const { source, document, quality } = preview;
    const kind = source.source_kind;
    const readonly = !state.revision || state.status === 'published' || Boolean(state.busy) || Boolean(state.loading);
    const title = kind === 'asset_document' ? source.asset_file_name : kind === 'asset_registry' ? '当前项目资产注册表' : source.placement_plan_name;
    const description = kind === 'asset_document' ? '用户上传或选择的不可变资产文档；不代表这些行已写入资产注册表。' : kind === 'asset_registry' ? '来自当前项目已登记资产；仅返回支持的实际设备与显式端口事实。' : '只读取已持久化的 Rack 版本；未切换、未确认 Rack 状态。';
    const identity = kind === 'asset_document' ? source.asset_file_id : kind === 'asset_registry' ? source.source_placement_version_id || 'project-registry' : source.placement_version_id;
    const caption = kind === 'asset_document' ? '来自用户资产文档的支持设备；未知字段明确标记' : kind === 'asset_registry' ? '来自当前项目已登记资产的支持设备；未知字段明确标记' : '来自所选持久 Rack 版本的真实设备；未知字段明确标记';
    const workbook = kind === 'placement' ? `${button('prefill-download', '下载来源预填工作簿', Boolean(state.busy))}<p class="pc-hint">工作簿由服务端生成，同一文件包含 Instructions、Devices、Ports、Switch Interconnect、Server Access。</p>` : '<p class="pc-hint">没有独立的资产来源预填下载端点；请使用下方当前完整修订的 typed Excel，两种连线工作表保持一致。</p>';
    const binding = kind === 'asset_document' ? documentBinding(state, source.asset_file_id) : null;
    const badge = binding?.badge || (kind === 'asset_registry' ? '已登记资产' : source.status);
    return `<article class="pc-source-preview" data-pc-source-kind="${esc(kind)}" data-pc-source-preview="${esc(identity)}"${binding ? ` data-pc-document-binding="${esc(binding.status)}"` : ''}>
      <header><div><span class="eyebrow">LOADED SOURCE</span><h3>${esc(title)}</h3><p>${esc(description)}</p></div><span class="pc-badge${binding?.tone ? ` pc-badge--${binding.tone}` : ''}">${esc(badge)}</span></header>
      ${sourceMeta(source)}
      <dl class="pc-source-quality">${QUALITY_KEYS.map((key) => `<div><dt>${QUALITY_LABELS[key]}</dt><dd data-pc-quality="${key}">${own(quality, key) ? esc(quality[key]) : '未知'}</dd></div>`).join('')}</dl>
      <h4 class="pc-source-device-title" id="pcSourceDevicesTitle">设备预填与合并</h4>
      <div class="pc-actions">${button('prefill-merge', '添加缺失设备到草稿', readonly, true)}</div>
      <div class="pc-actions">${workbook}</div><p class="pc-hint">合并仅添加缺失设备 ID，不覆盖冲突引用；来源端口只在服务明确返回时展示计数，不会自动生成物理端口、介质或链路。合并后仍需手动保存草稿，不会自动保存或发布。</p>
      ${mergeSummary(state.source.merge)}
      <div class="pc-table-wrap" tabindex="0" aria-label="资产预填设备预览，可横向滚动"><table class="pc-table pc-source-devices"><caption>${esc(caption)}</caption><thead><tr><th>设备 / 确定性 ID</th><th>类型</th><th>型号</th><th>Rack code</th><th>完整性</th></tr></thead><tbody>${deviceRows(document.devices, kind)}</tbody></table></div>
      <div class="pc-source-facts"><code>Ports: ${document.ports.length}</code><code>Links: ${document.links.length}</code><p>空端口/链路不表示自动完成连接；源合同不会虚构联系人、端口或链路。</p></div>
      ${warnings(preview.warnings)}
    </article>`;
  }

  function sourceStatus(source) {
    if (source.error) return `<p class="pc-error pc-source-error" data-pc-source-error role="alert">${esc(source.error)}</p>`;
    if (source.kind === 'placement') {
      if (/loading/.test(source.status)) return `<div class="pc-source-status" data-pc-source-loading role="status">${esc(({ 'plans-loading': '正在读取当前项目的 Rack 方案…', 'versions-loading': '正在读取所选方案的持久版本…', 'preview-loading': '正在由服务端解析所选 Rack 版本…' })[source.status] || '正在读取 Rack 来源…')}</div>`;
      if (['plans-empty', 'versions-empty'].includes(source.status)) return `<div class="pc-source-status" data-pc-source-empty role="status">${source.status === 'plans-empty' ? '当前项目没有可选的持久 Rack 方案。' : '所选 Rack 方案还没有可加载的持久版本。'}</div>`;
      if (!source.preview) return '<div class="pc-source-status" data-pc-source-empty role="status">选择方案后显式加载版本，再选择版本加载预览；不会读取客户端 layout_json 作为设备来源。</div>';
      return '';
    }
    if (/loading/.test(source.status)) return `<div class="pc-source-status" data-pc-source-loading role="status">${source.status === 'document-upload-loading' ? '正在上传并解析资产文档…' : source.kind === 'asset_document' ? '正在读取当前项目资产文档…' : '正在读取当前项目资产注册表…'}</div>`;
    if (source.preview) return '';
    const message = source.kind === 'asset_document'
      ? source.files.length ? '选择已有资产文档，或上传本机 .xlsx 后显式预览；尚未绑定当前修订。' : '当前列表没有可确认的资产账本。点击“读取项目资产文档列表”，或上传本机 .xlsx；不会伪造文件 ID。'
      : '点击“读取当前项目资产”获取已登记设备、警告和质量计数；不会自动关联空列表。';
    return `<div class="pc-source-status" data-pc-source-empty role="status">${esc(message)}</div>`;
  }

  function render(state) {
    const source = state.source || emptyState();
    return `${workflow(state)}<section class="pc-source" data-pc-source-state="${esc(source.status)}" aria-labelledby="pcSourceTitle"><header class="pc-source-head"><div><span class="eyebrow">ASSET SOURCE / PREFILL</span><h2 id="pcSourceTitle">从真实资产或 Rack 版本预填设备</h2><p>显式选择并加载，不覆盖已有草稿、不自动绑定文档，不生成任何物理连接。</p></div></header>${picker(state, source)}${sourceStatus(source)}${source.preview ? preview(state) : ''}</section>`;
  }

  globalObject.document?.addEventListener?.('click', (event) => {
    const button = event.target?.closest?.('button[data-pc-source-kind-value]');
    if (button) activateSourceMode(button);
  });

  return { emptyState, planRecords, versionRecords, versionLabel, prefillParts, filePart, fileRecords, uploadParts, bindingSelection, activateSourceMode, workflow, render };
});
