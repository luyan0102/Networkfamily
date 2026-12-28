(function (global) {
  'use strict';

  const state = {
    initialized: false,
    panel: null,
    request: 0,
    detailRequest: 0,
    projectId: '',
    boms: [],
    selectedId: null,
    detail: null,
    diff: null,
    loading: false,
    detailLoading: false,
    busy: '',
    error: '',
    notice: '',
    detailError: '',
    uploadName: '',
    useLlm: false,
    answers: {},
    formatDraft: {},
    formatDraftSignature: {}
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
    try { return Boolean(auth.hasPermission ? auth.hasPermission('bom:access') : auth.can('admin')); } catch (error) { return false; }
  }

  function toast(message, isError) {
    if (typeof global.NF?.toast === 'function') global.NF.toast(String(message), Boolean(isError));
    else if (typeof global.BOMStudio?.toast === 'function') global.BOMStudio.toast(String(message));
  }

  function ensurePanel() {
    if (state.panel?.isConnected) return state.panel;
    const workspace = document.getElementById('workspace-bom');
    if (!workspace) return null;
    let panel = document.getElementById('cloudBomPanel');
    if (panel) {
      state.panel = panel;
      return panel;
    }
    const host = workspace.querySelector(':scope > main#main') || workspace.querySelector('main#main') || workspace.querySelector('.main');
    if (!host) return null;
    panel = document.createElement('section');
    panel.id = 'cloudBomPanel';
    panel.className = 'cbom-panel';
    panel.hidden = true;
    panel.setAttribute('aria-labelledby', 'cloudBomTitle');
    panel.innerHTML = `
      <header class="cbom-head">
        <div class="cbom-heading">
          <span class="eyebrow">CLOUD BOM</span>
          <h2 id="cloudBomTitle">云端 BOM · 上传与版本</h2>
          <p data-cbom-project>未选择云端项目</p>
        </div>
        <button class="btn btn-ghost btn-small" type="button" data-cbom-action="refresh" hidden>刷新</button>
      </header>
      <p class="cbom-gate" data-cbom-gate role="status" hidden></p>
      <details class="cbom-fold" data-cbom-fold hidden>
        <summary><span>展开上传、版本与解析</span><span data-cbom-fold-meta>同步云端版本</span></summary>
        <div class="cbom-body" data-cbom-body></div>
      </details>`;
    host.prepend(panel);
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

  function resetForProject(projectId) {
    const key = String(projectId || '');
    if (state.projectId === key) return;
    state.projectId = key;
    state.boms = [];
    state.selectedId = null;
    state.detail = null;
    state.diff = null;
    state.detailError = '';
    state.error = '';
    state.notice = '';
    state.answers = {};
    state.formatDraft = {};
    state.formatDraftSignature = {};
    state.detailRequest += 1;
  }

  function selectedBom() {
    return state.boms.find((item) => String(item.id) === String(state.selectedId)) || state.detail || null;
  }

  function previousBom() {
    const current = selectedBom();
    if (!current) return null;
    const index = state.boms.findIndex((item) => String(item.id) === String(current.id));
    if (index >= 0 && state.boms[index + 1]) return state.boms[index + 1];
    const version = Number(current.version_no);
    return state.boms.find((item, itemIndex) => itemIndex !== index && Number(item.version_no) < version) || null;
  }

  function versionRows() {
    if (state.loading) return '<p class="cbom-empty" role="status">正在加载云端版本…</p>';
    if (!state.boms.length) return '<p class="cbom-empty">当前项目还没有云端 BOM，请先上传 Excel。</p>';
    return `<div class="cbom-version-list" role="radiogroup" aria-label="云端 BOM 版本">
      ${state.boms.map((bom) => {
        const selected = String(bom.id) === String(state.selectedId);
        const rows = bom.summary_json?.row_count ?? bom.row_count;
        return `<label class="cbom-version${selected ? ' is-selected' : ''}">
          <input type="radio" name="cbom-version" value="${escapeHtml(bom.id)}" data-cbom-select="${escapeHtml(bom.id)}"${selected ? ' checked' : ''} />
          <span class="cbom-version-main"><strong>${escapeHtml(bom.name || '未命名 BOM')}</strong><small>v${escapeHtml(bom.version_no ?? '—')} · ${formatNumber(rows)} 行</small></span>
          <span class="cbom-version-side"><span class="cbom-badge ${statusClass(bom.status)}">${escapeHtml(statusLabel(bom.status))}</span><time datetime="${escapeHtml(bom.created_at || '')}">${escapeHtml(formatDate(bom.created_at))}</time></span>
        </label>`;
      }).join('')}
    </div>`;
  }

  function questionOpen(question) {
    const status = String(question?.status || 'open').toLowerCase();
    return !['answered', 'resolved', 'closed'].includes(status) && !String(question?.answer || '').trim();
  }

  function renderQuestions(questions) {
    if (!questions.length) return '<p class="cbom-empty">没有待确认的问题，解析结果可直接复核。</p>';
    const writable = canWrite();
    const openCount = questions.filter(questionOpen).length;
    return `<div class="cbom-question-head"><h4>解析问题</h4><span>${openCount} 项待解答 / 共 ${questions.length} 项</span></div>
      <div class="cbom-question-list">${questions.map((question) => {
        const id = String(question.id);
        const open = questionOpen(question);
        return `<article class="cbom-question">
          <div class="cbom-question-title"><span class="cbom-field-key">${escapeHtml(question.field_key || '未分字段')}</span><span class="cbom-badge ${open ? 'draft' : 'confirmed'}">${open ? '待解答' : '已解答'}</span></div>
          <p>${escapeHtml(question.question || '请补充该字段')}</p>
          ${open ? (() => {
            const options = Array.isArray(question.options_json) ? question.options_json : [];
            const saved = state.answers[id] || '';
            const inputHtml = options.length
              ? `<select name="answer" required><option value="">请选择…</option>${options.map((option) => {
                  const value = option && typeof option === 'object' ? (option.value ?? option.label ?? '') : option;
                  const label = option && typeof option === 'object' ? (option.label ?? option.value ?? '') : option;
                  return `<option value="${escapeHtml(value)}"${String(saved) === String(value) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
                }).join('')}</select>`
              : `<textarea name="answer" rows="2" required maxlength="4000" placeholder="输入确认后的答案">${escapeHtml(saved)}</textarea>`;
            return `<form data-cbom-answer="${escapeHtml(id)}">
            <label><span class="cbom-sr-only">回答：${escapeHtml(question.question || question.field_key || id)}</span>${inputHtml}</label>
            <button class="btn btn-ghost btn-small" type="submit"${state.busy || !writable ? ' disabled' : ''}>提交答案</button>
          </form>`;
          })() : `<p class="cbom-answer"><strong>答案</strong>${escapeHtml(question.answer || '已完成')}</p>`}
        </article>`;
      }).join('')}</div>
      ${!writable && openCount ? '<p class="cbom-hint">当前角色只读；需要 planner 或 admin 角色提交答案。</p>' : ''}`;
  }

  function renderRows(rows) {
    if (!rows.length) return '';
    return `<details class="cbom-rows">
      <summary>预览解析行（最多 100 条，共 ${rows.length} 条已返回）</summary>
      <div class="cbom-table-wrap" tabindex="0" role="region" aria-label="云端 BOM 解析行预览">
        <table><caption class="cbom-sr-only">云端 BOM 解析行预览</caption><thead><tr><th>分区</th><th>型号</th><th>数量</th><th>单位</th><th>类型</th><th>置信度</th></tr></thead>
        <tbody>${rows.slice(0, 100).map((row) => `<tr>
          <td>${escapeHtml(row.section_name ?? row.section ?? row.section_key ?? '—')}</td>
          <td>${escapeHtml(row.model ?? row.model_name ?? '—')}</td>
          <td>${escapeHtml(formatNumber(row.qty ?? row.quantity))}</td>
          <td>${escapeHtml(row.unit ?? '—')}</td>
          <td>${escapeHtml(row.type ?? row.material_type ?? row.row_type ?? '—')}</td>
          <td>${escapeHtml(row.confidence ?? '—')}</td>
        </tr>`).join('')}</tbody></table>
      </div>
    </details>`;
  }

  function diffCount(diff, key) {
    const source = diff?.summary && typeof diff.summary === 'object' ? diff.summary : diff || {};
    const snake = source[`${key}_count`];
    const rows = source[`${key}_rows`];
    if (Array.isArray(source[key])) return source[key].length;
    if (Array.isArray(rows)) return rows.length;
    return formatNumber(source[key] ?? snake ?? 0);
  }

  function renderDiff() {
    if (!state.diff) return '';
    const against = state.boms.find((item) => String(item.id) === String(state.diff.against));
    return `<section class="cbom-diff" aria-label="版本对比结果">
      <h4>与上一版本对比${against ? ` · v${escapeHtml(against.version_no)} ${escapeHtml(against.name || '')}` : ''}</h4>
      <div class="cbom-metrics">
        <div><span>新增</span><strong>${escapeHtml(diffCount(state.diff.result, 'added'))}</strong></div>
        <div><span>删除</span><strong>${escapeHtml(diffCount(state.diff.result, 'removed'))}</strong></div>
        <div><span>变更</span><strong>${escapeHtml(diffCount(state.diff.result, 'changed'))}</strong></div>
      </div>
    </section>`;
  }

  function formatData(detail) {
    return detail?.format || detail?.meta_json?.format || detail?.summary_json?.format || null;
  }

  function formatDraftFor(detail) {
    const fmt = formatData(detail);
    if (!fmt || !detail?.id) return null;
    const id = String(detail.id);
    const signature = JSON.stringify({
      sheet: detail.meta_json?.selected_sheet || '',
      platform: fmt.platform || '', networkType: fmt.network_type || '', racks: fmt.racks,
      hps: fmt.hps_servers, app: fmt.app_servers, missing: (fmt.missing || []).map((item) => item.field)
    });
    if (!state.formatDraft[id] || state.formatDraftSignature?.[id] !== signature) {
      const inputs = fmt.inputs && typeof fmt.inputs === 'object' ? fmt.inputs : {};
      const appGroup = Array.isArray(inputs.appServerGroups) && inputs.appServerGroups[0] ? inputs.appServerGroups[0] : {};
      state.formatDraft[id] = {
        platform: fmt.platform || inputs.platform || '',
        networkType: fmt.network_type || inputs.networkType || '',
        racks: fmt.racks ?? inputs.racks ?? '',
        hpsServers: fmt.hps_servers ?? inputs.hpsServers ?? '',
        hpsPortForm: fmt.hps_port_form || inputs.hpsPortForm || '400Gx2',
        appServers: fmt.app_servers ?? inputs.appServers ?? appGroup.qty ?? '',
        appPortForm: fmt.app_port_form || inputs.appPortForm || appGroup.form || '200Gx2',
        switchModel: fmt.switch_model || inputs.switchModel || 'SN5610'
      };
      state.formatDraftSignature[id] = signature;
    }
    return state.formatDraft[id];
  }

  function formatFieldResolved(draft, field) {
    if (!draft) return false;
    if (field === 'platform') return draft.platform === 'gb300';
    if (field === 'networkType') return ['ib', 'roce'].includes(String(draft.networkType || ''));
    if (field === 'racks') { const value = Number(draft.racks); return Number.isInteger(value) && value >= 1; }
    if (field === 'hpsServers') { const raw = String(draft.hpsServers ?? '').trim(); const value = Number(raw); return raw !== '' && Number.isInteger(value) && value >= 0; }
    if (field === 'appServers') { const raw = String(draft.appServers ?? '').trim(); const value = Number(raw); return raw !== '' && Number.isInteger(value) && value >= 0; }
    return Boolean(draft[field]);
  }

  function formatValidateDraft(draft) {
    const errors = [];
    if (!draft) return ['没有可转换的 BOMList 格式信息'];
    if (draft.platform !== 'gb300') {
      errors.push(draft.platform === 'gb200'
        ? '检测到 GB200 NVL72：当前平台仅开放 GB300 NVL72 推荐落位，不能生成推荐 BOM（仍可规范化存档/下载格式化 Excel）。'
        : '请选择计算平台（当前推荐落位仅支持 GB300 NVL72）。');
    }
    if (!['ib', 'roce'].includes(String(draft.networkType || ''))) errors.push('请选择网络技术（InfiniBand · Quantum-3 / RoCE · Spectrum-X）。');
    const racks = Number(draft.racks);
    if (!Number.isInteger(racks) || racks < 1) errors.push('请填写有效的 GPU 机柜数量（正整数）。');
    const hpsRaw = String(draft.hpsServers ?? '').trim();
    const hps = Number(hpsRaw);
    if (hpsRaw === '' || !Number.isInteger(hps) || hps < 0) errors.push('请填写 HPS 服务器数量（≥0；如无 HPS 请填 0）。');
    const appRaw = String(draft.appServers ?? '').trim();
    const app = Number(appRaw);
    if (appRaw === '' || !Number.isInteger(app) || app < 0) errors.push('请填写普通服务器数量（≥0；如无请填 0）。');
    return errors;
  }

  function formatSelectField(draft, field, label, options, hint) {
    const value = String(draft[field] ?? '');
    const opts = options.map(([val, text]) => `<option value="${escapeHtml(val)}"${val === value ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('');
    return `<label class="cbom-format-field" data-cbom-field-wrap="${field}"><span>${escapeHtml(label)}</span><select data-cbom-format-field="${field}"><option value="">请选择…</option>${opts}</select>${hint ? `<small>${escapeHtml(hint)}</small>` : ''}</label>`;
  }

  function formatNumberField(draft, field, label, min, placeholder) {
    return `<label class="cbom-format-field" data-cbom-field-wrap="${field}"><span>${escapeHtml(label)}</span><input data-cbom-format-field="${field}" type="number" min="${min}" step="1" value="${escapeHtml(draft[field] ?? '')}" placeholder="${escapeHtml(placeholder || '')}" /></label>`;
  }

  function renderFormatPanel(detail) {
    const fmt = formatData(detail);
    const draft = formatDraftFor(detail);
    if (!fmt || !draft) return '';
    const missing = Array.isArray(fmt.missing) ? fmt.missing : [];
    const warnings = Array.isArray(fmt.warnings) ? fmt.warnings : [];
    const meta = detail.meta_json && typeof detail.meta_json === 'object' ? detail.meta_json : {};
    const ignored = Array.isArray(meta.ignored_sheets) ? meta.ignored_sheets : [];
    const summary = detail.summary_json && typeof detail.summary_json === 'object' ? detail.summary_json : {};
    const sourceParts = [];
    if (meta.selected_sheet) sourceParts.push(`主场景工作表：${meta.selected_sheet}`);
    const includedSheets = Array.isArray(meta.sheet_reports)
      ? meta.sheet_reports.filter((item) => item.selected && item.row_count > 0).map((item) => item.name)
      : [];
    if (includedSheets.length > 1) sourceParts.push(`已纳入工作表：${includedSheets.join('、')}`);
    if (meta.scenario_sheets?.length > 1) sourceParts.push(`候选场景 ${meta.scenario_sheets.length} 个${ignored.length ? `（未纳入：${ignored.join('、')}）` : ''}`);
    sourceParts.push(`已解析 ${formatNumber(summary.row_count ?? detail.rows?.length ?? 0)} 行`);
    const missingHtml = missing.length
      ? `<div class="cbom-format-missing"><strong>待补充 / 确认信息</strong><ul>${missing.map((item) => {
          const resolved = formatFieldResolved(draft, item.field);
          return `<li data-cbom-missing-field="${escapeHtml(item.field)}" class="${resolved ? 'is-resolved' : 'is-missing'}"><b>${escapeHtml(item.label || item.field)}：</b>${escapeHtml(item.message || '')}<em class="cbom-missing-state">${resolved ? '✓ 已补充' : '待补充'}</em></li>`;
        }).join('')}</ul></div>`
      : '<p class="cbom-format-ok">已识别到转换为 BOM Studio 输入所需的基础信息；可核对下方参数后直接应用。</p>';
    const warningItems = warnings;
    const warningHtml = warningItems.length
      ? `<details class="cbom-format-notes" open><summary>解析提示（${warningItems.length}）</summary><ul class="cbom-format-warn">${warningItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></details>`
      : '';
    const errors = formatValidateDraft(draft);
    const disabled = state.busy || !canWrite() || errors.length > 0;
    const platformOptions = [
      ['gb300', 'GB300 NVL72（可生成推荐落位）'],
      ['gb200', 'GB200 NVL72（当前仅格式化/存档）'],
      ['b300', 'HGX B300 NVL8（计算可用，落位暂缓）']
    ];
    const networkOptions = [['ib', 'InfiniBand · Quantum-3'], ['roce', 'RoCE · Spectrum-X']];
    const hpsPortOptions = [['400Gx2', '2×400G'], ['400Gx4', '4×400G'], ['200Gx4', '4×200G']];
    const appPortOptions = [['200Gx2', '2×200G'], ['100Gx2', '2×100G'], ['200Gx4', '4×200G'], ['100Gx4', '4×100G'], ['100Gx8', '8×100G'], ['100Gx16', '16×100G']];
    return `<section class="cbom-format-card" aria-label="BOMList 格式化">
      <div class="cbom-card-head"><div><span class="eyebrow">BOMLIST FORMAT</span><h3>BOMList 格式化 / 转换为平台输入</h3></div><span class="cbom-badge">${fmt.platform_supported ? '可应用到 GB300 推荐' : '待补充 / 确认'}</span></div>
      <p class="cbom-hint">自动识别常用 NVIDIA NCP BOMList（如 Cat1/Cat2/OPN/MLNX OPN/空白 Qty 列、Qty/Spare/Subtotal Qty、Servers/Firewall/SW-TO-Firewall、多场景 sheet）并转换为平台标准化 BOM；缺失的必要信息会标红提示补充，补充后可应用到 BOM Studio 并冻结 BOM 用于推荐落位。</p>
      <p class="cbom-format-source">${escapeHtml(sourceParts.join(' · '))}</p>
      ${missingHtml}
      ${warningHtml}
      <div class="cbom-format-grid">
        ${formatSelectField(draft, 'platform', '计算平台', platformOptions, '推荐落位当前仅支持 GB300 NVL72')}
        ${formatSelectField(draft, 'networkType', '网络技术', networkOptions, '按 IB XDR / RoCE 提示自动识别，可修正')}
        ${formatNumberField(draft, 'racks', 'GPU 机柜数量（柜）', 1, '例如 144')}
        ${formatNumberField(draft, 'hpsServers', 'HPS 服务器数量（台）', 0, '无 HPS 填 0')}
        ${formatSelectField(draft, 'hpsPortForm', 'HPS 端口形态', hpsPortOptions, '')}
        ${formatNumberField(draft, 'appServers', '普通服务器数量（台）', 0, '无普通服务器填 0')}
        ${formatSelectField(draft, 'appPortForm', '普通服务器端口形态', appPortOptions, '')}
        ${formatSelectField(draft, 'switchModel', 'RoCE 交换机型号', [['SN5610', 'SN5610'], ['SN5600', 'SN5600']], 'IB 由引擎自动选型')}
      </div>
      <p class="cbom-format-errors" data-cbom-format-errors role="alert"${errors.length ? '' : ' hidden'}>${escapeHtml(errors.join('；'))}</p>
      <div class="cbom-actions">
        <button class="btn btn-primary btn-small" type="button" data-cbom-action="apply-format"${disabled ? ' disabled' : ''}>应用到 BOM Studio 并冻结 BOM</button>
        <span class="cbom-hint">应用后会按上述参数重算 BOM Studio、冻结新 BOM 版本，并自动同步为 Rack 推荐落位来源。</span>
      </div>
    </section>`;
  }

  function updateFormatDraftUi() {
    const detail = state.detail;
    const draft = formatDraftFor(detail);
    if (!detail || !draft) return;
    const panel = ensurePanel();
    if (!panel) return;
    const errors = formatValidateDraft(draft);
    const button = panel.querySelector('[data-cbom-action="apply-format"]');
    if (button) {
      button.disabled = state.busy || !canWrite() || errors.length > 0;
      button.title = errors.join('；');
    }
    const errorBox = panel.querySelector('[data-cbom-format-errors]');
    if (errorBox) {
      errorBox.hidden = errors.length === 0;
      errorBox.textContent = errors.join('；');
    }
    panel.querySelectorAll('[data-cbom-missing-field]').forEach((item) => {
      const resolved = formatFieldResolved(draft, item.dataset.cbomMissingField);
      item.classList.toggle('is-resolved', resolved);
      item.classList.toggle('is-missing', !resolved);
      const marker = item.querySelector('.cbom-missing-state');
      if (marker) marker.textContent = resolved ? '✓ 已补充' : '待补充';
    });
  }

  function renderIssues(detail) {
    const issues = Array.isArray(detail?.issues) ? detail.issues : [];
    if (!issues.length) return '';
    return `<section class="cbom-issues" aria-label="解析提示"><h4>解析提示</h4><ul>${issues.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></section>`;
  }

  function renderDetail() {
    if (state.detailLoading) return '<p class="cbom-empty" role="status">正在加载版本详情…</p>';
    if (state.detailError) return `<p class="cbom-notice is-error" role="alert">${escapeHtml(state.detailError)}</p>`;
    const detail = state.detail;
    if (!detail) return '<p class="cbom-empty">选择一个版本后查看摘要、解析问题与明细。</p>';
    const summary = detail.summary_json && typeof detail.summary_json === 'object' ? detail.summary_json : {};
    const questions = Array.isArray(detail.questions) ? detail.questions : [];
    const rows = Array.isArray(detail.rows) ? detail.rows : [];
    const previous = previousBom();
    const confirmed = detail.status === 'confirmed';
    const writable = canWrite();
    return `<div class="cbom-detail-title">
        <div><h3>${escapeHtml(detail.name || '未命名 BOM')} <span>v${escapeHtml(detail.version_no ?? '—')}</span></h3><p>创建于 ${escapeHtml(formatDate(detail.created_at))}${detail.confirmed_at ? ` · 确认于 ${escapeHtml(formatDate(detail.confirmed_at))}` : ''}</p></div>
        <span class="cbom-badge ${statusClass(detail.status)}">${escapeHtml(statusLabel(detail.status))}</span>
      </div>
      <div class="cbom-metrics">
        <div><span>BOM 行</span><strong>${escapeHtml(formatNumber(summary.row_count ?? rows.length))}</strong></div>
        <div><span>物料总数</span><strong>${escapeHtml(formatNumber(summary.total_qty))}</strong></div>
        <div><span>待解答</span><strong>${escapeHtml(formatNumber(questions.length ? questions.filter(questionOpen).length : (summary.questions_open ?? summary.question_count ?? 0)))}</strong></div>
        <div><span>来源</span><strong class="cbom-metric-text">${escapeHtml(detail.source_type || '上传解析')}</strong></div>
      </div>
      <div class="cbom-actions">
        <button class="btn btn-primary btn-small" type="button" data-cbom-action="confirm"${state.busy || confirmed || !writable ? ' disabled' : ''}>${state.busy === 'confirm' ? '确认中…' : confirmed ? '版本已确认' : '确认版本'}</button>
        <button class="btn btn-ghost btn-small" type="button" data-cbom-action="download"${state.busy ? ' disabled' : ''}>${state.busy === 'download' ? '准备下载…' : '下载格式化 Excel（标准BOM/待补充项/BOM Studio输入）'}</button>
        ${previous ? `<button class="btn btn-ghost btn-small" type="button" data-cbom-action="diff"${state.busy ? ' disabled' : ''}>${state.busy === 'diff' ? '对比中…' : '与上一版本对比'}</button>` : ''}
      </div>
      ${!writable && !confirmed ? '<p class="cbom-hint">确认版本与提交答案需要 planner 或 admin 角色。</p>' : ''}
      ${renderDiff()}
      ${renderIssues(detail)}
      ${renderFormatPanel(detail)}
      <section class="cbom-questions">${renderQuestions(questions)}</section>
      ${renderRows(rows)}`;
  }

  function renderOnline() {
    const writable = canWrite();
    return `${state.error ? `<p class="cbom-notice is-error" role="alert">${escapeHtml(state.error)}</p>` : ''}
      ${state.notice ? `<p class="cbom-notice" role="status">${escapeHtml(state.notice)}</p>` : ''}
      <div class="cbom-top-grid">
        <section class="cbom-card" aria-labelledby="cbomUploadTitle">
          <div class="cbom-card-head"><div><span class="eyebrow">UPLOAD · BOMLIST FORMAT</span><h3 id="cbomUploadTitle">上传 BOMList 解析与格式化</h3></div><span class="cbom-badge">.xlsx / .xlsm</span></div>
          <p class="cbom-hint">支持常用 NVIDIA NCP BOMList（Cat1/Cat2/OPN/MLNX OPN/Qty/Description/Type/Comment、空白 Qty 列、Spare/Subtotal、多 sheet 场景/服务器/防火墙表、中文表头）；上传后自动规范化并提示缺失信息。</p>
          <form class="cbom-upload" data-cbom-upload>
            <label class="cbom-field" for="cbomUploadFile"><span>BOM 文件 *</span><input id="cbomUploadFile" name="file" type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" required${state.busy || !writable ? ' disabled' : ''} /></label>
            <label class="cbom-field" for="cbomUploadName"><span>版本名称（可选）</span><input id="cbomUploadName" name="name" type="text" maxlength="200" value="${escapeHtml(state.uploadName)}" placeholder="默认使用文件名"${state.busy || !writable ? ' disabled' : ''} /></label>
            <label class="cbom-check"><input name="use_llm" type="checkbox"${state.useLlm ? ' checked' : ''}${state.busy || !writable ? ' disabled' : ''} /><span>大模型兜底解析（显式授权：未勾选时不上传外部模型）</span></label>
            <button class="btn btn-primary btn-small" type="submit"${state.busy || !writable ? ' disabled' : ''}>${state.busy === 'upload' ? '上传解析中…' : '上传解析'}</button>
          </form>
          ${writable ? '' : '<p class="cbom-hint">当前角色可查看与下载；上传需要 planner 或 admin 角色。</p>'}
        </section>
        <section class="cbom-card" aria-labelledby="cbomVersionsTitle">
          <div class="cbom-card-head"><div><span class="eyebrow">VERSIONS</span><h3 id="cbomVersionsTitle">版本列表</h3></div><span class="cbom-count">${state.loading ? '加载中' : `${state.boms.length} 个版本`}</span></div>
          ${versionRows()}
        </section>
      </div>
      <section class="cbom-card cbom-detail" aria-label="BOM 版本详情">${renderDetail()}</section>`;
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
    const projectName = panel.querySelector('[data-cbom-project]');
    if (projectName) projectName.textContent = current.project?.name ? `当前项目：${current.project.name}` : '当前项目：未选择';
    const active = current.authenticated && Boolean(current.projectId);
    const gate = panel.querySelector('[data-cbom-gate]');
    const fold = panel.querySelector('[data-cbom-fold]');
    const refreshButton = panel.querySelector('[data-cbom-action="refresh"]');
    if (refreshButton) {
      refreshButton.hidden = !active;
      refreshButton.disabled = Boolean(state.busy);
      refreshButton.textContent = state.loading ? '刷新中…' : '刷新';
    }
    if (gate) {
      gate.hidden = active;
      gate.textContent = current.authenticated ? '请先在「项目」工作区选择云端项目，再使用云端 BOM。' : '登录并选择云端项目后可使用云端 BOM 版本与解析';
    }
    if (fold) fold.hidden = !active;
    if (!active) return;
    const meta = panel.querySelector('[data-cbom-fold-meta]');
    if (meta) meta.textContent = state.loading ? '正在同步' : `${state.boms.length} 个版本 · ${state.selectedId ? '已选择 v' + (selectedBom()?.version_no ?? '—') : '请选择版本'}`;
    const body = panel.querySelector('[data-cbom-body]');
    if (body) body.innerHTML = renderOnline();
  }

  async function loadDetail(id) {
    if (!id) {
      state.detail = null;
      render();
      return;
    }
    const request = state.request;
    const detailRequest = ++state.detailRequest;
    state.detailLoading = true;
    state.detailError = '';
    state.diff = null;
    render();
    try {
      const detail = await global.NF.api.get(`/boms/${pathId(id)}`);
      if (request !== state.request || detailRequest !== state.detailRequest || String(state.selectedId) !== String(id)) return;
      state.detail = detail;
      state.detailLoading = false;
      render();
    } catch (error) {
      if (request !== state.request || detailRequest !== state.detailRequest) return;
      state.detail = null;
      state.detailLoading = false;
      state.detailError = `版本详情加载失败：${errorMessage(error)}`;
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
      const result = await global.NF.api.get(`/projects/${pathId(current.projectId)}/boms`);
      if (ticket !== state.request) return;
      const items = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : [];
      state.boms = items.slice().sort((a, b) => Number(b.version_no || 0) - Number(a.version_no || 0) || new Date(b.created_at || 0) - new Date(a.created_at || 0));
      if (!state.boms.some((item) => String(item.id) === String(state.selectedId))) state.selectedId = state.boms[0]?.id ?? null;
      state.loading = false;
      render();
      await loadDetail(state.selectedId);
    } catch (error) {
      if (ticket !== state.request) return;
      state.loading = false;
      state.boms = [];
      state.selectedId = null;
      state.detail = null;
      state.error = `云端 BOM 加载失败：${errorMessage(error)}`;
      render();
    }
  }

  async function perform(name, work) {
    if (state.busy) return;
    state.busy = name;
    state.error = '';
    state.detailError = '';
    state.notice = '';
    render();
    try {
      await work();
    } catch (error) {
      state.error = errorMessage(error);
      render();
    } finally {
      state.busy = '';
      render();
    }
  }

  function upload(form) {
    const file = form.elements.file?.files?.[0];
    if (!file) {
      state.error = '请选择 .xlsx 或 .xlsm 文件';
      render();
      return;
    }
    if (!/\.(xlsx|xlsm)$/i.test(file.name)) {
      state.error = '仅支持 .xlsx 或 .xlsm 文件';
      render();
      return;
    }
    const projectId = context().projectId;
    if (!projectId) return;
    const data = new FormData();
    data.append('file', file);
    const name = String(form.elements.name?.value || '').trim();
    if (name) data.append('name', name);
    data.append('use_llm', form.elements.use_llm?.checked ? 'true' : 'false');
    perform('upload', async () => {
      const result = await global.NF.api.upload(`/projects/${pathId(projectId)}/boms/upload`, data);
      if (!result?.bom?.id) throw new Error('上传接口未返回有效的 BOM 版本');
      state.selectedId = result.bom.id;
      delete state.formatDraft[result.bom.id];
      state.detail = Object.assign({}, result.bom, {
        rows: result.rows || [], questions: result.questions || [],
        issues: result.issues || result.job?.issues_json || [],
        format: result.format || result.bom?.meta_json?.format || null
      });
      if (!state.boms.some((item) => String(item.id) === String(result.bom.id))) state.boms.unshift(result.bom);
      state.uploadName = '';
      state.useLlm = false;
      state.answers = {};
      state.notice = `上传解析完成：${result.rows?.length || result.bom.summary_json?.row_count || 0} 行，${result.questions?.filter(questionOpen).length || 0} 项待解答`;
      toast('BOM 上传解析完成');
      await refresh();
    });
  }

  function answer(form) {
    const questionId = form.dataset.cbomAnswer;
    const bomId = state.detail?.id;
    const value = String(form.elements.answer?.value || '').trim();
    state.answers[questionId] = value;
    if (!value) {
      state.error = '答案不能为空';
      render();
      form.elements.answer?.focus();
      return;
    }
    if (!bomId || !questionId) return;
    delete state.formatDraft[bomId];
    perform(`answer:${questionId}`, async () => {
      await global.NF.api.post(`/boms/${pathId(bomId)}/questions/${pathId(questionId)}/answer`, { answer: value });
      delete state.answers[questionId];
      toast('答案已提交');
      await refresh();
      state.notice = '答案已提交，开放问题已更新';
    });
  }

  function confirmVersion() {
    const bomId = state.detail?.id;
    if (!bomId) return;
    perform('confirm', async () => {
      try {
        await global.NF.api.post(`/boms/${pathId(bomId)}/confirm`, {});
      } catch (error) {
        if (error?.status !== 409) throw error;
        throw new Error(`仍有待解答问题，请先逐项提交答案，再确认版本。${errorMessage(error) ? ` ${errorMessage(error)}` : ''}`);
      }
      toast('BOM 版本已确认');
      await refresh();
      state.notice = 'BOM 版本已确认，可作为落位规划与资产的来源版本';
    });
  }

  function applyFormatToStudio() {
    const detail = state.detail;
    const fmt = formatData(detail);
    const draft = formatDraftFor(detail);
    if (!detail || !fmt || !draft) return;
    const errors = formatValidateDraft(draft);
    if (errors.length) {
      state.error = `请先补充必要信息：${errors.join('；')}`;
      render();
      return;
    }
    if (!global.BOMStudio?.applySource) {
      state.error = 'BOM Studio 计算组件尚未加载，无法应用格式化输入';
      render();
      return;
    }
    const name = `${detail.name || 'BOMList'} · 格式化导入`;
    perform('apply-format', async () => {
      const result = global.BOMStudio.applySource({
        platform: draft.platform,
        networkType: draft.networkType,
        projectName: name,
        racks: Number(draft.racks),
        hpsServers: Number(draft.hpsServers),
        hpsPortForm: draft.hpsPortForm,
        appServerGroups: [{ form: draft.appPortForm, qty: Number(draft.appServers) }],
        switchModel: draft.switchModel,
        bomOverrides: fmt.overrides || null
      });
      if (!result?.valid) {
        const reason = Array.isArray(result?.errors) && result.errors.length ? result.errors.slice(0, 2).join('；') : '请检查输入参数';
        throw new Error(`BOM Studio 计算未通过：${reason}`);
      }
      let frozen = null;
      if (global.BomVersions?.create) {
        frozen = global.BomVersions.create(result, name, null, { origin: 'upload-cloud', originDetail: detail.name || detail.source_type || '云端 BOMList' });
        try { global.localStorage.setItem('aolani.bom-version.active.v1', frozen.id); } catch (error) {}
        if (global.RackLayoutStudio?.onBomFrozen) global.RackLayoutStudio.onBomFrozen(frozen);
        if (global.RackLayoutStudio?.refreshSourceVersions) global.RackLayoutStudio.refreshSourceVersions(frozen.id);
      }
      state.notice = `已按 BOMList 格式化为 BOM Studio 输入并冻结 BOM 版本「${frozen?.name || name}」；落位设备数量已按上传 BOMList 实际行（如 TAN Leaf / HPS Leaf）覆盖；切换到 Rack 布局即可查看推荐落位。`;
      toast('已应用到 BOM Studio 并冻结 BOM 版本');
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

  async function downloadFile(path, filename) {
    const response = typeof global.NF.api.raw === 'function'
      ? await global.NF.api.raw(path)
      : await global.fetch(`/api/v1${path.startsWith('/') ? path : '/' + path}`, { credentials: 'same-origin' });
    const blob = await responseBlob(response);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    global.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadNormalized() {
    const detail = state.detail;
    if (!detail?.id) return;
    perform('download', async () => {
      await downloadFile(`/boms/${pathId(detail.id)}/normalized.xlsx`, `BOM-v${detail.version_no ?? 'unknown'}-normalized.xlsx`);
      state.notice = '格式化 Excel 已开始下载（标准化BOM / 解析报告 / 待补充项 / BOM Studio 输入）';
    });
  }

  function comparePrevious() {
    const detail = state.detail;
    const previous = previousBom();
    if (!detail?.id || !previous?.id) return;
    perform('diff', async () => {
      const result = await global.NF.api.get(`/boms/${pathId(detail.id)}/diff?against=${pathId(previous.id)}`);
      state.diff = { against: previous.id, result: result || {} };
      render();
    });
  }

  function onClick(event) {
    const button = event.target.closest('[data-cbom-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.cbomAction;
    if (action === 'refresh') refresh();
    else if (action === 'confirm') confirmVersion();
    else if (action === 'apply-format') applyFormatToStudio();
    else if (action === 'download') downloadNormalized();
    else if (action === 'diff') comparePrevious();
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches('[data-cbom-select]')) {
      state.selectedId = target.dataset.cbomSelect;
      state.detail = null;
      loadDetail(state.selectedId);
    } else if (target.name === 'use_llm') state.useLlm = target.checked;
    else if (target.matches?.('[data-cbom-format-field]')) {
      const draft = formatDraftFor(state.detail);
      if (draft) {
        draft[target.dataset.cbomFormatField] = target.value;
        updateFormatDraftUi();
      }
    }
  }

  function onInput(event) {
    if (event.target.id === 'cbomUploadName') state.uploadName = event.target.value;
    const form = event.target.closest('form[data-cbom-answer]');
    if (form && event.target.name === 'answer') state.answers[form.dataset.cbomAnswer] = event.target.value;
    if (event.target.matches?.('[data-cbom-format-field]')) {
      const draft = formatDraftFor(state.detail);
      if (draft) {
        draft[event.target.dataset.cbomFormatField] = event.target.value;
        updateFormatDraftUi();
      }
    }
  }

  function onSubmit(event) {
    const uploadForm = event.target.closest('form[data-cbom-upload]');
    const answerForm = event.target.closest('form[data-cbom-answer]');
    if (!uploadForm && !answerForm) return;
    event.preventDefault();
    if (uploadForm) upload(uploadForm);
    else answer(answerForm);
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
      if (event.detail?.name === 'bom') onShow();
    });
    refresh();
  }

  global.CloudBOM = { onShow, refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
