/* PART 2 BOM source unified hub v1: register, confirm and activate all BOM sources,
 * including third-party BOM import, cloud BOMList and template/adjusted versions. */
(function (global) {
  'use strict';
  const NF = global.NF = global.NF || {};
  const REGISTRY_KEY = 'aolani.bom-source.registry.v1';
  const ACTIVE_KEY = 'aolani.bom-version.active.v1';
  const SOURCE_LABELS = {
    part1_frozen: 'PART 1 冻结 BOM', part1_reference: 'PART 1 当前参考 BOM（未冻结）',
    cloud_bomlist: '云端 BOMList', third_party_bom: '第三方导入 BOM',
    bom_adjust_template: 'BOM 调整模板', layout_adjusted_bom: '布局调整新 BOM', external_frozen: '其它冻结版本'
  };
  const state = { initialized: false, panel: null, cloudSources: [], cloudLoading: false, error: '', notice: '', modal: '', third: null, cloudHome: null, cloudNext: null };
  const esc = (v) => NF.escapeHtml ? NF.escapeHtml(v) : String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function canAccess() {
    try {
      const auth = NF.auth;
      if (!auth || auth.mode === 'offline' || auth.mode === 'unknown' || !auth.isAuthenticated?.()) return true;
      return auth.hasPermission ? auth.hasPermission('design:access') : true;
    } catch (error) { return true; }
  }
  function authenticatedProject() { try { return Boolean(NF.auth?.isAuthenticated?.() && !NF.auth?.isOffline?.() && NF.auth?.getProjectId?.()); } catch (error) { return false; } }
  function activeChoice() { try { return global.localStorage.getItem(ACTIVE_KEY) || ''; } catch (error) { return ''; } }
  function setActiveChoice(value) { try { if (value) global.localStorage.setItem(ACTIVE_KEY, value); else global.localStorage.removeItem(ACTIVE_KEY); } catch (error) {} }
  function toast(msg, error) { NF.toast?.(msg, error); }

  function registry() { try { return JSON.parse(global.localStorage.getItem(REGISTRY_KEY) || '{}') || {}; } catch (error) { return {}; } }
  function saveRegistry(next) { try { global.localStorage.setItem(REGISTRY_KEY, JSON.stringify(next)); } catch (error) {} }
  function shortHash(text) {
    let hash = 2166136261;
    const data = String(text || '');
    for (let i = 0; i < data.length; i += 1) { hash ^= data.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  function fingerprintOf(result, fallback) {
    try {
      if (global.BomVersions?.fingerprint && result) return shortHash(global.BomVersions.fingerprint(result));
      if (global.ProjectStore?.sourceFingerprint && result) return global.ProjectStore.sourceFingerprint(result);
    } catch (error) {}
    return shortHash(fallback || '');
  }
  function sourceTypeForOrigin(origin) {
    return ({ studio: 'part1_frozen', 'upload-cloud': 'cloud_bomlist', 'third-party': 'third_party_bom', 'upload-adjust': 'bom_adjust_template', 'upload-bomlist': 'external_frozen', import: 'external_frozen' })[origin] || 'external_frozen';
  }

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const workspace = document.getElementById('workspace-rack');
    if (!workspace) return null;
    let panel = document.getElementById('bomSourceHub');
    if (panel) { state.panel = panel; return panel; }
    panel = document.createElement('section');
    panel.id = 'bomSourceHub'; panel.className = 'bsh-panel';
    panel.innerHTML = '<div data-bsh-body></div>';
    workspace.insertBefore(panel, workspace.firstChild);
    state.panel = panel;
    return panel;
  }

  function collectSources() {
    const sources = [];
    const live = global.BOMStudio?.getResult?.();
    if (live?.valid) {
      sources.push({
        id: '__live__', key: '__live__', source_type: 'part1_reference', name: '当前实时 BOM Studio（未冻结参考）',
        version: `rev.${live.revision ?? '—'}`, fingerprint: fingerprintOf(live, live.networkType || 'live'),
        status: 'confirmed', origin: 'studio', meta: `${live.networkType || ''} · ${live.arch?.racks ?? live.arch?.servers ?? '—'} ${live.input?.platform === 'b300' ? 'HGX节点' : '柜'}`,
        result: live
      });
    }
    let versions = [];
    try { versions = global.BomVersions?.list?.().versions || []; } catch (error) { versions = []; }
    const reg = registry();
    versions.forEach((item) => {
      let result = null;
      try { result = global.BomVersions.get(item.id)?.result || null; } catch (error) { result = null; }
      const source = reg[item.id] || {};
      const type = sourceTypeForOrigin(item.origin);
      sources.push({
        id: item.id, key: item.id, source_type: type, name: item.name || item.id,
        version: `rev.${item.generatorRevision ?? '—'}`, fingerprint: source.fingerprint || fingerprintOf(result, `${item.id}:${item.name}`),
        status: source.status || 'confirmed', origin: item.origin, result,
        meta: `【${global.BomVersions?.originShort?.(item) || item.origin || '来源'}】${item.profile || ''} · ${item.result?.input?.platform === 'b300' ? `${item.result?.arch?.servers ?? '—'} HGX` : `${item.racks ?? item.result?.arch?.racks ?? '—'} 柜`}${item.originDetail ? ` · ${item.originDetail}` : ''}${source.original_filename ? ` · 原始文件 ${source.original_filename}` : ''}${item.origin === 'third-party' ? ' · 字段映射/格式化后冻结' : ''}`,
        warnings: source.warnings || [], registry: source
      });
    });
    state.cloudSources.forEach((item) => {
      sources.push({
        id: `cloud:${item.id}`, key: `cloud:${item.id}`, source_type: 'cloud_bomlist', name: item.name || `云端 BOMList v${item.version_no ?? ''}`,
        version: `v${item.version_no ?? '—'}`, fingerprint: shortHash(String(item.id)), status: item.status || 'draft',
        origin: 'cloud', meta: `云端版本 · ${item.source_type || 'BOMList'} · 需上传解析/问答/确认/格式化后生成冻结来源`, cloudId: item.id
      });
    });
    return sources;
  }

  function badgeStatus(status) {
    const labels = { draft: '草稿', confirmed: '已确认', active: '已激活', archived: '已归档', parsed: '已解析', failed: '解析失败' };
    return `<span class="bsh-status bsh-status--${esc(status || 'draft')}">${esc(labels[status] || status || '草稿')}</span>`;
  }

  function renderBody() {
    const panel = state.panel; if (!panel) return;
    const body = panel.querySelector('[data-bsh-body]'); if (!body) return;
    if (!canAccess()) { body.innerHTML = '<p class="bsh-empty">当前账号无 PART 2 设计规划权限。</p>'; return; }
    const active = activeChoice() || '__live__';
    const sources = collectSources();
    const activeSource = sources.find((s) => String(s.id) === String(active)) || sources[0];
    const rows = sources.map((source) => {
      const isActive = activeSource && String(source.id) === String(activeSource.id);
      const isCloud = source.source_type === 'cloud_bomlist';
      const activatable = !isCloud || source.status === 'confirmed';
      return `<tr data-bsh-source="${esc(source.id)}" data-bsh-type="${esc(source.source_type)}" class="${isActive ? 'is-active' : ''}">
        <td><span class="bsh-type">${esc(SOURCE_LABELS[source.source_type] || source.source_type)}</span><code>${esc(source.source_type)}</code></td>
        <td><strong>${esc(source.name)}</strong><small>${esc(source.meta || '')}</small>${source.warnings?.length ? `<small class="bsh-warning">${esc(source.warnings.slice(0, 2).join('；'))}</small>` : ''}</td>
        <td><code>${esc(source.version)}</code><small>指纹 ${esc(source.fingerprint)}</small></td>
        <td>${badgeStatus(isActive ? 'active' : source.status)}${isActive ? '<small>本次 Rack 布局激活来源</small>' : ''}</td>
        <td><div class="bsh-row-actions">
          ${isCloud ? `<button class="btn btn-small" type="button" data-bsh-action="open-cloud">打开云端 BOMList 处理</button>` : `<button class="btn btn-small${isActive ? '' : ' btn-primary'}" type="button" data-bsh-action="activate" data-bsh-id="${esc(source.id)}"${isActive ? ' disabled' : ''}>${isActive ? '已激活' : '激活此来源'}</button>`}
          ${source.id === '__live__' || isCloud ? '' : `<button class="btn btn-ghost btn-small" type="button" data-bsh-action="delete" data-bsh-id="${esc(source.id)}">删除</button>`}
        </div></td>
      </tr>`;
    }).join('');
    body.innerHTML = `<header class="bsh-head">
      <div><span class="eyebrow">PART 2 · BOM SOURCE HUB v1</span><h2>BOM 来源统一入口</h2><p>统一登记 / 确认 / 激活所有 BOM 来源：PART 1 冻结/参考 BOM、云端 BOMList、<b>第三方导入 BOM</b>、BOM 调整模板、布局调整新 BOM。统一入口不限制来源，第三方 BOM 与 NVIDIA RD 基线并存；未确认/未格式化的来源禁止激活。</p></div>
      <div class="bsh-actions">
        <button class="btn btn-ghost btn-small" type="button" data-bsh-action="refresh"${state.cloudLoading ? ' disabled' : ''}>${state.cloudLoading ? '刷新中…' : '刷新来源'}</button>
        <button class="btn btn-primary btn-small" type="button" data-bsh-action="open-third">导入第三方 BOM</button>
        <button class="btn btn-small" type="button" data-bsh-action="open-cloud">云端 BOMList 解析 / 格式化</button>
        <label class="btn btn-ghost btn-small">上传 BOM 调整模板<input type="file" accept=".xlsx,.xlsm" data-bsh-adjust-file hidden /></label>
      </div>
    </header>
    ${state.error ? `<p class="bsh-error" role="alert">${esc(state.error)}</p>` : ''}
    ${state.notice ? `<p class="bsh-notice" role="status">${esc(state.notice)}</p>` : ''}
    <div class="bsh-active-card">
      <div><span class="eyebrow">ACTIVE SOURCE / 本次布局激活来源</span>
        <strong>${activeSource ? esc(activeSource.name) : '未选择 BOM 来源'}</strong>
        <small>${activeSource ? `${esc(SOURCE_LABELS[activeSource.source_type] || activeSource.source_type)} · ${esc(activeSource.version)} · 指纹 ${esc(activeSource.fingerprint)}${activeSource.meta ? ` · ${esc(activeSource.meta)}` : ''}${activeSource.source_type === 'part1_reference' ? ' · 实时参考（保存项目时固化快照）' : ''}` : '请从下方来源列表选择并激活；或导入第三方 BOM / 云端 BOMList。'}</small>
      </div>
      <div class="bsh-active-meta"><span>${sources.length} 个已登记来源</span><span>${state.cloudSources.length} 个云端 BOMList 版本</span><span>PART 1 / PART 2 仅 admin</span></div>
    </div>
    <div class="bsh-table-wrap"><table class="bsh-table"><thead><tr><th>来源类型</th><th>名称 / 说明</th><th>版本 / 指纹</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="bsh-empty-cell">尚未登记 BOM 来源。请从 BOM Studio 冻结 BOM，或导入第三方 BOM / 云端 BOMList。</td></tr>'}</tbody></table></div>
    <p class="bsh-hint">第三方 BOM 流程：上传 .xlsx/.xlsm/.csv → 字段映射（型号/描述/数量/类型/单位）→ 确认 → 格式化为平台标准 BOM 并冻结 → 在列表点击“激活此来源”。原始文件指纹、原始文件名和字段映射记录均保留，不伪装成 NVIDIA RD 标准 BOM。</p>
    <div data-bsh-modal-host></div>`;
    renderModal();
  }

  function renderModal() {
    const host = state.panel?.querySelector('[data-bsh-modal-host]'); if (!host) return;
    if (!state.modal) { host.innerHTML = ''; document.body.classList.remove('bsh-cloud-open'); return; }
    if (state.modal === 'cloud') {
      if (!host.querySelector('#bshCloudModal')) {
        host.innerHTML = `<dialog id="bshCloudModal" class="bsh-dialog bsh-dialog--cloud" aria-labelledby="bshCloudTitle">
          <header class="bsh-dialog-head"><div><span class="eyebrow">CLOUD BOMLIST</span><h3 id="bshCloudTitle">云端 BOMList 上传 / 解析 / 确认 / 格式化</h3><p>统一入口内的云端 BOMList 处理视图：上传解析 → 问题作答 → 确认版本 → 格式化并冻结来源。</p></div><button class="btn btn-small" type="button" data-bsh-close>关闭</button></header>
          <div class="bsh-dialog-body" data-bsh-cloud-body></div>
        </dialog>`;
        const dialog = host.querySelector('#bshCloudModal');
        dialog.addEventListener('close', closeCloudModal);
        dialog.querySelector('[data-bsh-close]').addEventListener('click', () => dialog.close());
        dialog.showModal();
        attachCloudPanel();
      }
      return;
    }
    if (state.modal === 'third') {
      host.innerHTML = renderThirdModal();
      const dialog = host.querySelector('#bshThirdModal');
      if (dialog && !dialog.open) {
        dialog.addEventListener('close', () => { state.modal = ''; state.third = null; renderBody(); }, { once: true });
        dialog.querySelector('[data-bsh-close]')?.addEventListener('click', () => dialog.close());
        dialog.showModal();
      }
    }
  }

  function attachCloudPanel() {
    const cloud = document.getElementById('cloudBomPanel');
    if (!cloud) { toast('云端 BOM 组件尚未加载，请刷新页面后重试', true); return; }
    const body = state.panel?.querySelector('[data-bsh-cloud-body]');
    if (!body) return;
    if (!state.cloudHome) { state.cloudHome = cloud.parentElement; state.cloudNext = cloud.nextElementSibling; }
    document.body.classList.add('bsh-cloud-open');
    body.append(cloud);
    cloud.hidden = false;
    try { global.CloudBOM?.refresh?.(); } catch (error) {}
  }

  function closeCloudModal() {
    const cloud = document.getElementById('cloudBomPanel');
    if (cloud && state.cloudHome) {
      if (state.cloudNext && state.cloudNext.parentElement === state.cloudHome) state.cloudHome.insertBefore(cloud, state.cloudNext);
      else state.cloudHome.append(cloud);
    }
    state.cloudHome = null; state.cloudNext = null;
    document.body.classList.remove('bsh-cloud-open');
    state.modal = ''; renderBody();
  }

  function renderThirdModal() {
    const third = state.third || { fileName: '', sheetNames: [], sheet: '', grid: [], headerRow: 0, mapping: {}, previewRows: [], draft: {}, name: '', error: '', warnings: [], parsed: false };
    const sheetOptions = third.sheetNames.map((name) => `<option value="${esc(name)}"${name === third.sheet ? ' selected' : ''}>${esc(name)}</option>`).join('');
    const mapOptions = (selected) => ['<option value="-1">未映射</option>', ...third.headers.map((header, index) => `<option value="${index}"${Number(selected) === index ? ' selected' : ''}>${esc(header || `列 ${index + 1}`)}</option>`)].join('');
    const preview = third.previewRows.slice(0, 8).map((row) => `<tr><td>${esc(row.model || '')}</td><td>${esc(row.description || '')}</td><td>${esc(row.qty)}</td><td>${esc(row.type || '')}</td><td>${esc(row.unit || '')}</td><td>${esc(row.section || '')}</td></tr>`).join('');
    const field = (name, label, value, type) => `<label><span>${esc(label)}</span><input name="${name}" type="${type || 'text'}" value="${esc(value ?? '')}" /></label>`;
    const select = (name, label, value, options) => `<label><span>${esc(label)}</span><select name="${name}">${options.map(([v, label2]) => `<option value="${esc(v)}"${String(value) === String(v) ? ' selected' : ''}>${esc(label2)}</option>`).join('')}</select></label>`;
    const draft = third.draft || {};
    return `<dialog id="bshThirdModal" class="bsh-dialog" aria-labelledby="bshThirdTitle">
      <form data-bsh-third-form>
        <header class="bsh-dialog-head"><div><span class="eyebrow">THIRD-PARTY BOM IMPORT · source_type=third_party_bom</span><h3 id="bshThirdTitle">导入第三方 BOM</h3><p>上传 .xlsx / .xlsm / .csv → 选择工作表与表头 → 字段映射 → 确认 → 格式化并冻结为第三方 BOM 来源；不伪装成 NVIDIA RD 标准 BOM，保留原始文件指纹与映射记录。</p></div><button class="btn btn-small" type="button" data-bsh-close>关闭</button></header>
        <div class="bsh-dialog-body">
          ${third.error ? `<p class="bsh-error" role="alert">${esc(third.error)}</p>` : ''}
          <div class="bsh-third-upload"><label class="btn btn-primary btn-small">选择第三方 BOM 文件<input type="file" accept=".xlsx,.xlsm,.csv" data-bsh-third-file hidden /></label><span class="bsh-hint">${esc(third.fileName || '未选择文件（.xlsx / .xlsm / .csv）')}</span></div>
          ${!third.sheetNames.length ? '<p class="bsh-empty">先选择第三方 BOM 文件，随后在此完成表头/字段映射与格式化。</p>' : `
          <div class="bsh-third-grid">
            <label><span>工作表</span><select data-bsh-third-sheet>${sheetOptions}</select></label>
            ${select('networkType', '网络技术', draft.networkType || 'roce', [['roce', 'RoCE · Spectrum-X'], ['ib', 'InfiniBand · Quantum-3']])}
            ${field('name', '来源名称', third.name || third.fileName.replace(/\.[^.]+$/, '') || '第三方 BOM')}
            ${field('racks', 'GPU 机柜数量（柜）', draft.racks, 'number')}
            ${field('hpsServers', 'HPS 服务器数量（台）', draft.hpsServers, 'number')}
            ${select('hpsPortForm', 'HPS 端口形态', draft.hpsPortForm || '400Gx2', [['400Gx2', '400Gx2'], ['400Gx4', '400Gx4'], ['200Gx2', '200Gx2'], ['200Gx4', '200Gx4']])}
            ${field('appServers', '普通服务器数量（台）', draft.appServers, 'number')}
            ${select('appPortForm', '普通服务器端口形态', draft.appPortForm || '200Gx2', [['200Gx2', '200Gx2'], ['200Gx4', '200Gx4'], ['100Gx2', '100Gx2'], ['100Gx4', '100Gx4']])}
            ${select('switchModel', 'RoCE 交换机型号', draft.switchModel || 'SN5610', [['SN5610', 'SN5610'], ['SN5600', 'SN5600']])}
          </div>
          <h4>字段映射（第三方表头 → 平台字段）</h4>
          <div class="bsh-map-grid">
            <label><span>型号 / OPN *</span><select data-bsh-map="model">${mapOptions(third.mapping.model)}</select></label>
            <label><span>描述</span><select data-bsh-map="description">${mapOptions(third.mapping.description)}</select></label>
            <label><span>数量 *</span><select data-bsh-map="qty">${mapOptions(third.mapping.qty)}</select></label>
            <label><span>类型 / 角色</span><select data-bsh-map="type">${mapOptions(third.mapping.type)}</select></label>
            <label><span>单位</span><select data-bsh-map="unit">${mapOptions(third.mapping.unit)}</select></label>
            <label><span>分类 / Section</span><select data-bsh-map="section">${mapOptions(third.mapping.section)}</select></label>
          </div>
          <h4>映射预览（前 8 行，当前共 ${third.previewRows.length} 条有效行）</h4>
          <div class="bsh-table-wrap"><table class="bsh-table bsh-preview"><thead><tr><th>型号/OPN</th><th>描述</th><th>数量</th><th>类型</th><th>单位</th><th>分类</th></tr></thead><tbody>${preview || '<tr><td colspan="6" class="bsh-empty-cell">当前映射下没有有效行（至少需要型号与正数数量）。</td></tr>'}</tbody></table></div>
          ${third.warnings?.length ? `<p class="bsh-warning">${esc(third.warnings.join('；'))}</p>` : ''}
          <p class="bsh-hint">当前 Rack 推荐落位仅开放 GB300；第三方 BOM 完成确认与格式化后会冻结为 <code>third_party_bom</code> 来源，并在统一来源列表显示。</p>
          `}
        </div>
        <footer class="bsh-dialog-actions"><span>最小字段：型号/OPN + 数量；建议映射描述/类型。确认后生成标准化 BOM 并冻结来源。</span><button class="btn btn-primary btn-small" type="submit"${third.sheetNames.length && third.previewRows.length ? '' : ' disabled'}>确认格式化并冻结来源</button></footer>
      </form>
    </dialog>`;
  }

  function mappingRow(rows, map) {
    const cellAt = (row, index) => index !== undefined && index !== null && Number(index) >= 0 ? row[Number(index)] : '';
    return rows.map((row) => {
      const model = String(cellAt(row, map.model) ?? '').trim();
      return {
        model, opn: model, mlnx_opn: model,
        description: String(cellAt(row, map.description) ?? '').trim(),
        qty: cellAt(row, map.qty),
        type: String(cellAt(row, map.type) ?? '').trim(),
        unit: String(cellAt(row, map.unit) ?? '').trim(),
        section: String(cellAt(row, map.section) ?? '').trim() || '第三方 BOM',
        subsection: String(cellAt(row, map.subsection) ?? '').trim(),
        comment: String(cellAt(row, map.description) ?? '').trim()
      };
    }).filter((row) => row.model && Number(row.qty) > 0);
  }

  function guessMapping(headers) {
    const mlnx = headers.findIndex((h) => /mlnx\s*opn/i.test(String(h || '')));
    const modelHeader = headers.findIndex((h) => /^(型号|model|opn|part\s*number|pn|料号|part)$/i.test(String(h || '').trim()));
    const map = {
      model: mlnx >= 0 ? mlnx : modelHeader,
      subsection: headers.findIndex((h) => /^(cat2|subcategory|子类|分项|角色|role)$/i.test(String(h || '').trim())),
      description: headers.findIndex((h) => /描述|description|desc|说明|名称/i.test(String(h || ''))),
      qty: headers.findIndex((h) => /数量|qty|quantity|q\'ty|台数/i.test(String(h || ''))),
      type: headers.findIndex((h) => /类型|type|category/i.test(String(h || ''))),
      unit: headers.findIndex((h) => /单位|unit|uom/i.test(String(h || ''))),
      section: headers.findIndex((h) => /section|分类|cat|类别/i.test(String(h || '')))
    };
    if (map.model < 0) map.model = headers.findIndex((h) => /型号|model|opn|pn|料号/i.test(String(h || '')));
    if (map.description < 0) map.description = headers.findIndex((h) => /描述|description|desc|说明|名称/i.test(String(h || '')));
    if (map.section < 0) map.section = headers.findIndex((h) => /section|分类|cat|类别/i.test(String(h || '')));
    // Common NVIDIA NCP BOMList layout has a blank Qty header column between OPN and Description.
    if (map.qty < 0 && map.model >= 0 && map.description > map.model) {
      for (let index = map.model + 1; index < map.description; index += 1) {
        if (!String(headers[index] ?? '').trim()) { map.qty = index; break; }
      }
    }
    if (map.qty < 0 && map.description >= 0) {
      const modelColumns = headers.map((h, index) => (/opn|型号|model|pn|料号/i.test(String(h || '')) ? index : -1)).filter((index) => index >= 0);
      if (modelColumns.length) {
        for (let index = Math.max(...modelColumns) + 1; index < map.description; index += 1) {
          if (!String(headers[index] ?? '').trim()) { map.qty = index; break; }
        }
      }
    }
    return map;
  }

  function findHeaderRow(grid) {
    let best = { index: 0, score: 0 };
    (grid || []).slice(0, 50).forEach((row, index) => {
      if (!Array.isArray(row)) return;
      const headers = row.map((cell) => String(cell ?? '').trim());
      const map = guessMapping(headers);
      let score = ['model', 'description', 'qty', 'type', 'unit', 'section'].filter((key) => map[key] >= 0).length;
      if (map.model >= 0) score += 2;
      if (map.qty >= 0) score += 2;
      if (score > best.score) best = { index, score };
    });
    if (best.score >= 2) return best.index;
    const fallback = (grid || []).findIndex((row, index) => index < 30 && Array.isArray(row) && row.filter((cell) => String(cell ?? '').trim() !== '').length >= 2);
    return fallback >= 0 ? fallback : 0;
  }

  function updateThirdPreview(target) {
    const third = target || state.third; if (!third) return;
    const grid = third.grid || [];
    const headerRow = Math.max(0, Math.min(Number(third.headerRow) || 0, Math.max(0, grid.length - 1)));
    third.headers = (grid[headerRow] || []).map((cell) => String(cell ?? '').trim());
    const body = grid.slice(headerRow + 1).filter((row) => Array.isArray(row) && row.some((cell) => cell !== '' && cell !== null && cell !== undefined));
    third.dataRows = body;
    third.previewRows = mappingRow(body, third.mapping);
    const rows = third.previewRows;
    if (rows.length) {
      try {
        const format = global.BOMListFormat?.deriveFormat?.(rows, [], { selected_sheet: third.sheet }) || {};
        third.warnings = format.warnings || [];
        const current = third.draft || {};
        third.draft = Object.assign({
          platform: 'gb300', networkType: format.network_type || 'roce', racks: format.racks ?? '',
          hpsServers: format.hps_servers ?? 0, hpsPortForm: format.hps_port_form || '400Gx2',
          appServers: format.app_servers ?? 0, appPortForm: format.app_port_form || '200Gx2',
          switchModel: format.switch_model || 'SN5610'
        }, Object.fromEntries(Object.entries(current).filter(([, value]) => value !== '' && value !== null && value !== undefined)));
      } catch (error) { third.warnings = [error.message || '格式识别失败']; }
    } else { third.warnings = ['当前映射下没有有效行（至少需要型号/OPN 与正数数量）。']; }
  }

  async function parseThirdFile(file) {
    if (!file) return;
    const third = { fileName: file.name, sheetNames: [], sheet: '', grid: [], headerRow: 0, headers: [], mapping: {}, previewRows: [], draft: {}, name: file.name.replace(/\.[^.]+$/, ''), error: '', warnings: [], parsed: false, rawHash: '' };
    try {
      if (global.BOMStudio?.ensureXLSX) await global.BOMStudio.ensureXLSX();
      if (!global.XLSX) throw new Error('Excel 读取组件尚未加载');
      let workbook;
      if (/\.csv$/i.test(file.name)) { const text = await file.text(); third.rawHash = shortHash(text); workbook = global.XLSX.read(text, { type: 'string', raw: true }); }
      else { const buffer = await file.arrayBuffer(); third.rawHash = shortHash(new TextDecoder().decode(new Uint8Array(buffer))); workbook = global.XLSX.read(buffer, { type: 'array', cellStyles: true }); }
      third.sheetNames = workbook.SheetNames || [];
      third.sheet = third.sheetNames[0] || '';
      third.workbook = workbook;
      const grid = global.XLSX.utils.sheet_to_json(workbook.Sheets[third.sheet], { header: 1, raw: true, defval: '', blankrows: false });
      third.grid = grid;
      third.headerRow = findHeaderRow(grid);
      third.headers = (grid[third.headerRow] || []).map((cell) => String(cell ?? '').trim());
      third.mapping = guessMapping(third.headers);
      state.third = third;
      updateThirdPreview(third);
      third.parsed = true;
      state.modal = 'third'; state.error = ''; renderBody();
    } catch (error) {
      third.error = `第三方 BOM 文件解析失败：${error.message || error}`; state.third = third; state.modal = 'third'; renderBody();
    }
  }

  async function submitThirdForm(form) {
    const third = state.third; if (!third) return;
    const values = Object.fromEntries(new FormData(form).entries());
    // Read mapping from selects after any change.
    form.querySelectorAll('[data-bsh-map]').forEach((select) => { third.mapping[select.dataset.bshMap] = Number(select.value); });
    const rows = mappingRow(third.dataRows || [], third.mapping);
    if (!rows.length) { third.error = '第三方 BOM 没有可格式化行：至少需要映射“型号/OPN”和“数量”，且数量必须大于 0。'; renderBody(); return; }
    const draft = {
      platform: 'gb300', networkType: values.networkType || 'roce', racks: Number(values.racks),
      hpsServers: Number(values.hpsServers), hpsPortForm: values.hpsPortForm || '400Gx2',
      appServers: Number(values.appServers), appPortForm: values.appPortForm || '200Gx2', switchModel: values.switchModel || 'SN5610'
    };
    const errors = global.BOMListFormat?.validateDraft ? global.BOMListFormat.validateDraft(draft) : [];
    if (errors.length) { third.error = '格式化参数不完整：' + errors.join('；'); third.draft = draft; state.third = third; renderBody(); return; }
    const name = String(values.name || third.name || '第三方 BOM').trim();
    try {
      const overrides = global.BOMListFormat?.deriveOverrides ? global.BOMListFormat.deriveOverrides(rows) : null;
      const result = global.BOMStudio?.applySource?.({
        platform: draft.platform, networkType: draft.networkType, projectName: name,
        racks: draft.racks, hpsServers: draft.hpsServers, hpsPortForm: draft.hpsPortForm,
        appServerGroups: [{ form: draft.appPortForm, qty: draft.appServers }], switchModel: draft.switchModel,
        bomOverrides: overrides || null
      });
      if (!result?.valid) throw new Error('BOM 计算未通过：' + (Array.isArray(result?.errors) && result.errors.length ? result.errors.slice(0, 2).join('；') : '请检查格式化参数'));
      const version = global.BomVersions.create(result, `${name} · 第三方导入`, null, { origin: 'third-party', originDetail: third.fileName });
      const reg = registry();
      reg[version.id] = {
        source_type: 'third_party_bom', status: 'confirmed', original_filename: third.fileName, raw_file_hash: third.rawHash || shortHash(third.fileName),
        sheet: third.sheet, mapping: third.mapping, headers: third.headers, rows_count: rows.length, warnings: third.warnings || [],
        fingerprint: fingerprintOf(result, version.id), created_at: new Date().toISOString()
      };
      saveRegistry(reg);
      state.notice = `第三方 BOM 已格式化并冻结为来源「${version.name}」（${rows.length} 行）；点击“激活此来源”后进入推荐落位`;
      state.modal = ''; state.third = null; state.error = '';
      toast('已冻结第三方 BOM 来源', false);
      renderBody();
      document.dispatchEvent(new CustomEvent('nf:bom-source-changed'));
    } catch (error) {
      third.error = error.message || '第三方 BOM 格式化失败'; state.third = third; renderBody();
    }
  }

  async function activateSource(id) {
    if (id === '__live__') {
      try { global.RackLayoutStudio.useLiveBom(); setActiveChoice('__live__'); state.notice = '已激活当前参考 BOM（PART 1 未冻结参考快照）'; state.error = ''; renderBody(); document.dispatchEvent(new CustomEvent('nf:bom-source-changed')); }
      catch (error) { state.error = error.message || '激活来源失败'; renderBody(); }
      return;
    }
    try {
      const version = global.BomVersions?.get?.(id);
      if (!version) throw new Error('来源版本不存在或已损坏');
      if (version.result?.input?.platform && version.result.input.platform !== 'gb300') throw new Error('当前 Rack 推荐落位仅开放 GB300 来源；B300 落位规划暂缓开放');
      const currentLayout = global.RackLayoutStudio?.getState?.();
      if (currentLayout && (currentLayout.dirty || (currentLayout.racks || []).length)) {
        if (!global.confirm('切换 BOM 来源会按新来源重新生成推荐落位；旧冻结版本与已保存项目版本保留。确认继续？')) return;
      }
      global.RackLayoutStudio.useFrozenVersion(version);
      setActiveChoice(version.id);
      state.notice = `已激活来源「${version.name}」并按该来源重新生成推荐落位`; state.error = '';
      renderBody(); document.dispatchEvent(new CustomEvent('nf:bom-source-changed'));
    } catch (error) { state.error = error.message || '激活来源失败'; renderBody(); }
  }

  function deleteSource(id) {
    if (!global.confirm('删除该冻结 BOM 来源？如已被项目引用将无法删除。')) return;
    try {
      const version = global.BomVersions?.get?.(id);
      setActiveChoice(id);
      // Reuse RackLayoutStudio's guarded deletion through the synced hidden legacy control.
      if (global.RackLayoutStudio?.refreshSourceVersions) global.RackLayoutStudio.refreshSourceVersions(id);
      const select = document.getElementById('rlBomSourceSelect');
      if (select) select.value = id;
      const button = document.querySelector('#rlBomSourceBar [data-layout-action="delete-bom-version"]');
      if (button) button.click(); else if (version) global.BomVersions.remove(id);
      state.notice = '已处理来源删除'; state.error = '';
      renderBody(); document.dispatchEvent(new CustomEvent('nf:bom-source-changed'));
    } catch (error) { state.error = error.message || '删除来源失败'; renderBody(); }
  }

  async function loadCloudSources() {
    state.cloudLoading = true; renderBody();
    try {
      if (authenticatedProject() && global.NF?.api?.get) {
        const result = await NF.api.get(`/projects/${encodeURIComponent(NF.auth.getProjectId())}/boms`);
        state.cloudSources = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : [];
      } else state.cloudSources = [];
    } catch (error) { state.cloudSources = []; }
    finally { state.cloudLoading = false; renderBody(); }
  }

  function openThirdModal() { state.modal = 'third'; state.third = null; state.error = ''; renderBody(); }
  function openCloudModal() { state.modal = 'cloud'; renderBody(); }

  function onClick(event) {
    const button = event.target.closest('[data-bsh-action]'); if (!button || button.disabled) return;
    const action = button.dataset.bshAction;
    if (action === 'refresh') { loadCloudSources(); return; }
    if (action === 'open-third') return openThirdModal();
    if (action === 'open-cloud') return openCloudModal();
    if (action === 'activate') return activateSource(button.dataset.bshId);
    if (action === 'delete') return deleteSource(button.dataset.bshId);
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches('[data-bsh-adjust-file]')) {
      const file = target.files?.[0]; if (!file) return;
      Promise.resolve(global.RackLayoutStudio?.uploadBomAdjustWorkbook?.(file)).then(() => {
        state.notice = `已上传 BOM 调整模板并冻结来源：${file.name}`; state.error = ''; renderBody();
      }).catch((error) => { state.error = error.message || '上传 BOM 调整模板失败'; renderBody(); });
      return;
    }
    if (target.matches('[data-bsh-third-file]')) { parseThirdFile(target.files?.[0]); return; }
    if (target.matches('[data-bsh-third-sheet]')) {
      const third = state.third; if (!third) return;
      third.sheet = target.value;
      third.grid = global.XLSX.utils.sheet_to_json(third.workbook.Sheets[third.sheet], { header: 1, raw: true, defval: '', blankrows: false });
      third.headerRow = findHeaderRow(third.grid);
      third.headers = (third.grid[third.headerRow] || []).map((cell) => String(cell ?? '').trim());
      third.mapping = guessMapping(third.headers);
      state.third = third; updateThirdPreview(third); renderBody(); return;
    }
    if (target.matches('[data-bsh-map]')) {
      const third = state.third; if (!third) return;
      third.mapping[target.dataset.bshMap] = Number(target.value);
      state.third = third; updateThirdPreview(third); renderBody();
    }
  }

  function onSubmit(event) {
    const form = event.target.closest('[data-bsh-third-form]');
    if (!form) return;
    event.preventDefault();
    submitThirdForm(form);
  }

  function init() {
    state.initialized = true;
    const panel = ensurePanel(); if (!panel) return;
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', onChange);
    panel.addEventListener('submit', onSubmit);
    document.addEventListener('nf:workspace-changed', (event) => { if (event.detail?.name === 'rack') { state.error = ''; state.notice = ''; loadCloudSources(); } });
    document.addEventListener('nf:project-changed', () => loadCloudSources());
    document.addEventListener('nf:auth-changed', () => loadCloudSources());
    document.addEventListener('nf:bom-source-changed', renderBody);
    renderBody();
  }

  global.BOMSourceHub = { refresh: loadCloudSources, render: renderBody, sources: collectSources, _state: () => state };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(window);
