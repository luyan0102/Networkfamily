/* Rack Layout workspace. The shared engine owns topology/BOM; this workspace owns
 * physical placement, room settings and saved project snapshots. */
(function (global) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (value) => Number(value).toLocaleString('en-US');
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const state = { current: null, selected: null, project: null, undo: [], redo: [], initialized: false, drag: null, opening: false, sourceBomId: null, hall: null, originalBomId: null, shouldUseSnapshot: false, manualEntry: false, bomList: null };
  const ACTIVE_BOM_KEY = 'aolani.bom-version.active.v1';

  function activeBomChoice() {
    try { return global.localStorage.getItem(ACTIVE_BOM_KEY) || ''; } catch (error) { return ''; }
  }

  function setActiveBomChoice(value) {
    try {
      if (value) global.localStorage.setItem(ACTIVE_BOM_KEY, value);
      else global.localStorage.removeItem(ACTIVE_BOM_KEY);
    } catch (error) {}
  }

  function frozenVersion(id) {
    if (!id || id === '__live__') return null;
    try { return global.BomVersions?.get(id) || null; } catch (error) { return null; }
  }

  function usableFrozenVersion(version) {
    return !!(version && version.result?.valid && (version.result.input?.platform || 'gb300') === 'gb300');
  }

  function latestFrozenSource() {
    try {
      const versions = global.BomVersions?.list?.().versions || [];
      for (const item of versions) {
        const version = frozenVersion(item.id);
        if (usableFrozenVersion(version)) return version;
      }
      return null;
    } catch (error) { return null; }
  }

  function preferredFrozenSource() {
    const choice = activeBomChoice();
    if (choice === '__live__') return null;
    if (choice) {
      const chosen = frozenVersion(choice);
      if (usableFrozenVersion(chosen)) return chosen;
    }
    return latestFrozenSource();
  }

  function api() { return global.BOMStudio; }
  function toast(text) { api()?.toast(String(text)); }
  function saveName() { return $('rlProjectName')?.value || state.sourceBom?.name || api()?.getResult()?.input.projectName || 'GB300 Project'; }
  function inputIdForLayout() { return state.sourceBomId || null; }
  function sourceResult() { return state.sourceBom ? state.sourceBom.result : api()?.getResult(); }
  function canBuild() { return !!state.sourceBom && !!state.hall; }
  function selectedRack() { return state.current?.racks ? state.current.racks.find((r) => r.id === state.selected) || state.current.racks[0] : null; }
  function selectedGroup() {
    const rack = selectedRack();
    if (!rack || !state.current?.aislePlan) return null;
    return state.current.aislePlan.groups.find((group) => group.rows.some((row) => row.slots.some((slot) => slot.rack?.id === rack.id))) || null;
  }
  function selectedGroupId() {
    const rack = selectedRack();
    return selectedGroup()?.id || rack?.groupId || null;
  }
  function sourceKey(result) {
    return JSON.stringify({
      type: result.networkType,
      input: result.input,
      overrides: result.architectureOverrides || {},
      adjustment: result.adjustmentSignature || '',
      specialMaterials: result.specialMaterials || [],
      bomOverrides: result.bomOverrides || null
    });
  }
  function numeric(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  function unsupportedPlatform(result) {
    // Current release scope: GB300 first. Keep the B300 planning adapter and
    // samples for a later enablement, without reserving an active entrance.
    return !result || result.input?.platform !== 'gb300';
  }
  function renderUnsupportedPlatform(result) {
    // Arbitrary custom drawings are not silently upgraded to an RD placement.
    // GB300 and HGX B300 have their own source-specific planner and warnings.
    state.current = null;
    state.project = null;
    const host = $('layoutStudio');
    if (host) host.innerHTML = '<section class="rl-card rl-project"><span class="eyebrow">GB300 FIRST · 本期范围</span><h3>机房落位先按 GB300 进行</h3><p>当前开放 GB300 的冻结 BOM、Data Hall 和概念机柜规划。B300 的落位规划已暂缓开放，源码和实现会保留以便后续完善。</p><p>请回到 BOM Studio 使用 GB300，冻结对应版本后进入此工作区。</p></section>';
  }
  function isB300Layout() { return !!(state.current && global.B300Planning?.isPlan(state.current)); }
  function normalizeCurrentLayout() {
    return isB300Layout() ? global.B300Planning.normalize(state.current) : global.LayoutModel.normalize(state.current);
  }

  function recommendationSnapshot(result) {
    return {
      id: null,
      name: `${result.input?.projectName || 'GB300'} · 当前 BOM 推荐`,
      schema: global.BomVersions?.SCHEMA || 'aolani.bom-version/v1',
      status: 'recommendation',
      createdAt: new Date().toISOString(),
      generatorRevision: result.revision,
      profile: result.networkType,
      stats: clone(result.stats || {}),
      input: clone(result.input),
      overrides: clone(result.architectureOverrides || {}),
      result: clone(result)
    };
  }

  function showRecommendation(result, options = {}) {
    if (!global.LayoutRecommendation) return;
    const sourceVersion = options.sourceVersion || null;
    const draftSite = options.site || state.siteDraft || null;
    let savedSite = draftSite;
    if (!savedSite) {
      try { savedSite = global.LayoutRecommendation.loadSite?.() || null; } catch (error) { savedSite = null; }
    }
    let next;
    try { next = global.LayoutRecommendation.buildRecommended(result, savedSite); }
    catch (error) { toast(error.message || '无法生成推荐落位'); return; }
    const saved = global.LayoutRecommendation.loadDraft(result);
    if (saved) {
      next.placement = saved.placement || null;
      if (saved.freePlacement) next.freePlacement = saved.freePlacement;
      if (Array.isArray(saved.racks) && saved.racks.length) next.racks = saved.racks;
      next.upload = saved.upload || null;
      if (saved.detailOverrides && typeof saved.detailOverrides === 'object') next.detailOverrides = clone(saved.detailOverrides);
      if (saved.columnRackCounts && typeof saved.columnRackCounts === 'object') next.columnRackCounts = clone(saved.columnRackCounts);
      if (saved.labels) next.racks = next.racks.map((rack) => saved.labels[rack.id] !== undefined ? Object.assign({}, rack, { label: saved.labels[rack.id] }) : rack);
      if (saved.pdus) next.racks = next.racks.map((rack) => {
        if (saved.pdus[rack.id] === undefined) return rack;
        const copy = Object.assign({}, rack);
        if (saved.pdus[rack.id] === null) delete copy.pduCapacityKw;
        else copy.pduCapacityKw = Number(saved.pdus[rack.id]);
        return copy;
      });
    }
    applyRackDetailOverrides(next);
    if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(next);
    state.sourceBom = sourceVersion || recommendationSnapshot(result);
    state.sourceBomId = sourceVersion?.id || null;
    const initialBomDiff = computeBomDiff(next);
    state.positionBomCheck = Object.assign({}, initialBomDiff, { action: '机柜落位生成', at: new Date().toISOString() });
    state.rackLayoutBomCheck = null;
    state.hall = null;
    state.project = null;
    state.manualEntry = false;
    state.siteSource = options.site ? 'user' : (state.siteDraft ? 'attempt' : (savedSite ? 'saved' : 'default'));
    state.current = next;
    state.undo = [];
    state.redo = [];
    state.selected = next.racks.find((rack) => rack.type === 'gpu')?.id || next.racks[0]?.id;
    initializeMarkup();
    initializeRoomFields();
    renderState();
    render();
  }

  function sync(result, opts = {}) {
    if (typeof state === 'undefined' || !result) return;
    if (!state.initialized) return;
    if (!result.valid) return;
    if (unsupportedPlatform(result)) {
      state.sourceBom = null;
      state.sourceBomId = null;
      state.hall = null;
      state.manualEntry = false;
      state.undo = [];
      state.redo = [];
      renderUnsupportedPlatform(result);
      return;
    }
    const preferFrozen = opts.preferFrozen !== false && !opts.live;
    const frozen = preferFrozen ? preferredFrozenSource() : null;
    if (state.current?.recommendation) {
      const targetResult = frozen ? frozen.result : result;
      const needsRebuild = !state.sourceBom
        || sourceKey(state.sourceBom.result) !== sourceKey(targetResult)
        || (frozen && state.sourceBomId !== frozen.id);
      if (needsRebuild && !state.manualEntry) showRecommendation(targetResult, { sourceVersion: frozen });
      return;
    }
    if (!state.sourceBom && !state.hall) {
      if (!state.manualEntry) showRecommendation(frozen ? frozen.result : result, { sourceVersion: frozen });
      return;
    }
    if (!state.sourceBom || !state.hall) return;
    result = state.sourceBom.result;
    if (state.current && (!state.current.inputKey || state.current.inputKey === sourceKey(result))) {
      state.current.resultRevision = result.revision;
      state.current.status = global.LayoutModel.validate(state.current);
      render();
      return;
    }
    const settings = state.current?.settings;
    state.current = global.LayoutModel.defaultState(result, settings || {});
    state.current.inputKey = sourceKey(result);
    state.selected = state.selected && state.current.racks.some((r) => r.id === state.selected) ? state.selected : state.current.racks[0]?.id;
    render();
  }

  function headline() {
    if (!state.current) return;
    const stats = global.LayoutModel.panelStats(state.current);
    const status = global.LayoutModel.validate(state.current);
    const candidate = global.ProjectStore.list();
    if (state.project && !candidate.records.some((r) => r.id === state.project.id)) {
      // Ignore a stale remote selection while keeping this editor working.
      state.project = null;
    }
    if (state.project) $('rlProjectName').value = state.project.name;
    else if (!$('rlProjectName').value) $('rlProjectName').value = api()?.getResult().input.projectName || 'GB300 Project';
    $('rlProjectSelect').innerHTML = '<option value="">未选择项目…</option>' + candidate.records.map((item) => `<option value="${esc(item.id)}" ${state.project?.id === item.id ? 'selected' : ''}>${esc(item.name)} · ${esc(item.networkType)} · ${n(item.totalRacks)} 柜</option>`).join('');
    const projectVersions = state.project ? global.ProjectStore?.versionHistory?.(state.project.id) || [] : [];
    if ($('rlProjectVersionSelect')) {
      const selectedVersion = state.project?.versionId || '';
      $('rlProjectVersionSelect').innerHTML = '<option value="">历史版本…</option>' + projectVersions.slice().reverse().map(item => `<option value="${esc(item.versionId)}"${item.versionId === selectedVersion ? ' selected' : ''}>v${esc(item.versionNo)} · ${esc(new Date(item.savedAt).toLocaleString('zh-CN'))}${item.totalRacks ? ` · ${n(item.totalRacks)} 柜` : ''}</option>`).join('');
    }
    $('rlProjectInfo').textContent = state.project
      ? `已保存 · v${state.project.versionNo || 1}（共 ${projectVersions.length || 1} 个历史版本）· ${new Date(state.project.updatedAt).toLocaleString('zh-CN')} · rev.${state.project.source.revision}`
      : state.current?.recommendation
        ? '推荐落位（规划基线 / 非现场实测）· 未保存为正式项目 · 每次保存会生成新版本快照'
        : '当前未保存草稿 · 网络与 rack 布局共同保存';
    if (isB300Layout()) {
      const plan = state.current.planning || {};
      const rackLabel = stat => stat > 0 ? n(stat) : '待密度';
      document.querySelector('.rl-metrics > div:first-child span').textContent = 'HGX 节点 / 计算柜';
      $('rlGpuCount').textContent = `${n(state.current.backbone.nodes)} / ${rackLabel(state.current.backbone.racks)}`;
      $('rlPower').textContent = plan.nodePowerKw ? `${stats.powerMw} / ${stats.roomPowerKwApi || stats.sitePowerMw} MW` : '待补节点功耗';
    } else {
      document.querySelector('.rl-metrics > div:first-child span').textContent = 'GB300 机柜 / 架构';
      $('rlGpuCount').textContent = `${stats.gpuCount} / ${state.current.backbone.racks}`;
      $('rlPower').textContent = `${stats.powerMw} / ${stats.roomPowerKwApi || stats.sitePowerMw} MW`;
    }
    $('rlRackCount').textContent = `${stats.rackCount} / ${stats.rows} 行`;
    $('rlRu').textContent = `${n(stats.usedRUs)} U`;
    $('rlCheck').textContent = status.valid ? '✓ 数量与容量校验通过' : `! ${status.errors.length} 项错误 · ${status.warnings.length} 项提醒`;
    $('rlCheck').className = `rl-status ${status.valid ? 'valid' : 'invalid'}`;
    const good = isB300Layout() ? '✓ HGX 节点、GPU 数量与规划容量初步校验通过（仍需工程深化，非施工图）。' : '✓ GB300 柜数、GPU 数量、CDU 组数、行数与坐标检查通过。';
    $('rlChecks').innerHTML = (status.errors.length ? status.errors.map((e) => `<li class="rl-error">● ${esc(e.text)}</li>`).join('') : `<li class="rl-good">${good}</li>`) + status.warnings.map((e) => `<li class="rl-warn">△ ${esc(e.text)}</li>`).join('');
  }

  function svgContent(selected = selectedRack(), groupId = null) {
    if (!state.current) return '';
    return groupId && global.HotAisleRenderer ? global.HotAisleRenderer.svg(state.current, selected, false, groupId) : global.LayoutRenderer.svg(state.current, selected, false);
  }
  function slotLocationForRack(rackId) {
    const layout = state.current;
    const rack = (layout?.racks || []).find(item => item.id === rackId) || {};
    const groups = layout?.aislePlan?.groups || [];
    for (const group of groups) {
      if (!group) continue;
      for (const row of group.rows || []) {
        for (let index = 0; index < (row.slots || []).length; index += 1) {
          const slot = row.slots[index];
          if (slot && slot.rack && slot.rack.id === rackId) {
            return {
              rackCode: slot.code || slot.rack.rackCode || '',
              hall: group.siteHallCode || rack.roomId || '',
              building: group.siteBuildingName || '', room: group.siteRoomName || '',
              rowCode: row.code || '', rowLabel: row.label || '', position: index + 1
            };
          }
        }
      }
    }
    return { rackCode: rack.rackCode || rack.id, hall: rack.roomId || '', building: '', room: '', rowCode: String(rack.rowId ?? ''), rowLabel: '', position: rack.position ?? '' };
  }

  function componentQtyOf(rack) {
    return (rack?.components || []).reduce((sum, component) => sum + (Number(component?.qty) || 0), 0);
  }

  function applyRackDetailOverrides(layout) {
    if (!layout) return layout;
    const overrides = layout.detailOverrides && typeof layout.detailOverrides === 'object' ? layout.detailOverrides : {};
    if (!Object.keys(overrides).length) return layout;
    for (const rack of layout.racks || []) {
      const patch = overrides[rack.id];
      if (!patch || typeof patch !== 'object') continue;
      if (Object.prototype.hasOwnProperty.call(patch, 'label')) rack.label = String(patch.label ?? '');
      if (Object.prototype.hasOwnProperty.call(patch, 'power')) rack.power = Number(patch.power);
      if (Object.prototype.hasOwnProperty.call(patch, 'pduCapacityKw')) rack.pduCapacityKw = (patch.pduCapacityKw === null || patch.pduCapacityKw === '' || patch.pduCapacityKw === undefined) ? null : Number(patch.pduCapacityKw);
      if (Object.prototype.hasOwnProperty.call(patch, 'ru')) rack.ru = Number(patch.ru);
      if (Object.prototype.hasOwnProperty.call(patch, 'components')) {
        rack.components = clone(patch.components);
        if (global.HotAisleLayout?.annotateNetworkRoles) global.HotAisleLayout.annotateNetworkRoles({ racks: [rack] });
        if (global.HotAisleLayout?.equipmentTextFor) rack.equipmentSummary = global.HotAisleLayout.equipmentTextFor(rack);
      }
      if (rack.type !== 'gpu' && (rack.components || []).length) rack.member = componentQtyOf(rack);
      if (Object.prototype.hasOwnProperty.call(patch, 'uStarts')) {
        rack.uStarts = Array.isArray(patch.uStarts) && patch.uStarts.length ? patch.uStarts.slice() : null;
        if (!rack.uStarts) delete rack.uStarts;
      }
    }
    return layout;
  }

  function updateInspector() {
    const rack = selectedRack();
    if (!rack) return;
    $('rlRackTitle').textContent = `${rack.label} · ${rack.id}`;
    const location = slotLocationForRack(rack.id);
    const locationEl = $('rlRackLocation');
    if (locationEl) locationEl.textContent = `位置：${[location.building, location.room].filter(Boolean).join(' / ') || location.hall || '—'} · Row ${location.rowCode || '—'} · 柜位 ${location.position || '—'}（编号 ${location.rackCode || '—'}）；位置调整请通过上传修改后的落位 Excel。`;
    const contents = $('rlContents');
    const components = rack.components && rack.components.length ? rack.components : [{ label: rack.model || '设备', qty: rack.member || 1, role: '按 BOM 聚合' }];
    contents.hidden = false;
    contents.innerHTML = `<h4>机柜内的内容与数量</h4><p class="rack-contents-summary">按冻结 BOM 的规划配属；不是把 tables 推断为厂商逐 U 规格。</p><ul class="rack-contents-list">${components.map((part) => { const code = part.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(part.label, part.role) : ''); const cleanRole = String(part.role || '').replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+|^border\s+(?!Leaf\b)/i, '').trim(); return `<li><b>${esc(part.label)}</b><span>${n(part.qty || 0)} ${esc(part.unit || '台')}</span>${(code || cleanRole) ? `<small>${code ? `<em data-role-code="${esc(code)}">${esc(code)}</em> ` : ''}${esc(cleanRole)}</small>` : ''}</li>`; }).join('')}</ul><p class="rack-contents-note">精确 U 位 / 机架附件、PDU、供电母线、散热与物理端口走向仍需按 OEM 实配和现场深化。</p>`;
    const b300Labels = { gpu: 'HGX B300 节点柜', spx: '计算交换机柜', eth: '融合 Ethernet 机柜', core: '核心 / 共享核心机柜', hps: 'HPS 节点机柜', app: '其他服务器机柜', oob: '管理 / OOB 机柜', spare: '预留机柜 / 扩容位' };
    $('rlRackType').textContent = isB300Layout() ? (b300Labels[rack.type] || rack.type) : (global.LayoutModel.DETAILS[rack.type]?.label || rack.type);
    $('rlRackSource').textContent = rack.source;
    for (const key of ['label', 'member', 'power', 'pduCapacityKw', 'ru']) {
      const input = document.querySelector(`[data-rack-field="${key}"]`);
      if (input) input.value = rack[key] === null || rack[key] === undefined ? '' : rack[key];
    }
    $('rlRackPowerBadge').textContent = rack.powerSource === 'pending-node-power' ? '功耗待确认' : rack.power + ' kW';
    $('rlRackCoolingBadge').textContent = rack.cooling === 'LiquidSupport' ? 'Liquid support' : rack.cooling;
    $('rlRackGroupBadge').textContent = selectedGroup()?.label || rack.groupId || rack.zone;
  }

  function render() {
    if (!state.current) return;
    // Derive mirrored views from the current editable rack list, including old
    // restored projects. Do not keep a stale first-generation mirrored cache.
    if (global.HotAisleLayout && state.sourceBom?.result && !isB300Layout()) {
      state.current = global.HotAisleLayout.compose(state.current, state.sourceBom.result);
      if (state.current.siteCheck && global.LayoutRecommendation?.attachSite && !state.current.freePlacement?.active) {
        global.LayoutRecommendation.attachSite(state.current, state.current.siteConditions, state.current.siteCheck);
      }
    }
    applyRackDetailOverrides(state.current);
    if (!isB300Layout() && global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(state.current);
    headline();
    if (!isB300Layout() && state.current?.aislePlan && global.HotAisleRenderer?.html) {
      // Crisp native HTML cards for screen; exported SVG stays authored separately.
      $('rlThumb').innerHTML = global.HotAisleRenderer.html(state.current, selectedRack(), true);
      if (global.RackULayout?.html) {
        $('rlDetailed').innerHTML = global.RackULayout.html(state.current, { selectedId: state.selected || selectedRack()?.id });
      } else {
        $('rlDetailed').innerHTML = global.HotAisleRenderer.html(state.current, selectedRack(), false);
      }
      $('rlZoomBody').innerHTML = global.HotAisleRenderer.html(state.current, selectedRack(), false, selectedGroupId());
    } else {
      $('rlThumb').innerHTML = global.LayoutRenderer.overview(state.current, selectedRack());
      $('rlDetailed').innerHTML = svgContent();
      $('rlZoomBody').innerHTML = svgContent(selectedRack(), selectedGroupId());
    }
    updateInspector();
    $('rlRackRows').innerHTML = state.current.racks.map((rack) => {
      const loc = slotLocationForRack(rack.id);
      const rid = esc(rack.id);
      return `<tr class="${rack.id === state.selected ? 'selected' : ''}" data-rack-id="${rid}"><td>${esc(loc.rackCode || rack.rackCode || rack.id)}</td><td>${esc(rack.type)}</td><td>${esc(loc.hall || rack.roomId || '')}</td><td>${esc(loc.rowCode || '')}</td><td>${esc(loc.position ?? '')}</td><td><input data-rack-detail-field="label" data-rack-id="${rid}" value="${esc(rack.label || '')}" aria-label="显示名称" /></td><td><span class="rl-derived-member" data-rack-member="${rid}" title="由设备清单自动汇总，请在“编辑设备清单与 U 位”中修改组件">${esc(rack.member ?? '')}</span></td><td><input type="number" min="0" step="0.1" data-rack-detail-field="power" data-rack-id="${rid}" value="${esc(rack.power ?? '')}" aria-label="功率 kW" /></td><td><input type="number" min="0" step="0.1" data-rack-detail-field="pduCapacityKw" data-rack-id="${rid}" value="${rack.pduCapacityKw === null || rack.pduCapacityKw === undefined ? '' : esc(rack.pduCapacityKw)}" placeholder="RD未标注" aria-label="PDU 容量 kW" /></td><td><input type="number" min="0" step="1" data-rack-detail-field="ru" data-rack-id="${rid}" value="${esc(rack.ru ?? '')}" aria-label="需求 U" /></td></tr>`;
    }).join('');
    $('rlUndo').disabled = !state.undo.length;
    $('rlRedo').disabled = !state.redo.length;
    updateBomCheckPanel();
    updateAssetRegisterPanel();
  }

  function persistRecommendationDraft() {
    if (state.current?.recommendation && global.LayoutRecommendation?.saveDraft && state.sourceBom?.result) {
      state.current.draft = true;
      global.LayoutRecommendation.saveDraft(state.sourceBom.result, state.current);
    }
  }

  function transaction(next) {
    if (!next || !state.sourceBom) return;
    state.undo.push(clone(state.current));
    if (state.undo.length > 20) state.undo.shift();
    state.redo = [];
    state.current = next;
    state.current.dirty = true;
    render();
    persistRecommendationDraft();
  }

  function planningHallFromRecommendation() {
    const settings = state.current.settings;
    const base = global.DataHall.fromSettings(settings);
    const seen = new Set();
    const rows = [];
    const stateRows = new Map((state.current.rows || []).map((row, index) => [String(row.rowId !== undefined ? row.rowId : index + 1), row]));
    const orderedRows = [];
    (state.current.aislePlan?.groups || []).forEach((group) => {
      (group.rows || []).forEach((row, index) => {
        const key = row.ledgerRowId !== undefined && row.ledgerRowId !== null && String(row.ledgerRowId) !== ''
          ? String(row.ledgerRowId)
          : '';
        const source = key && stateRows.get(key) ? stateRows.get(key) : null;
        orderedRows.push({ rowId: key || (source && source.rowId !== undefined ? String(source.rowId) : ''), roomId: group.siteHallCode || (source && source.roomId) || '', racks: source && Array.isArray(source.racks) ? source.racks : [] });
      });
    });
    if (!orderedRows.length) {
      (state.current.rows || []).forEach((row, index) => {
        orderedRows.push({ rowId: row.rowId !== undefined ? String(row.rowId) : String(index + 1), roomId: row.roomId || '', racks: Array.isArray(row.racks) ? row.racks : [] });
      });
    }
    orderedRows.forEach((row, index) => {
      const rawId = row.rowId !== '' ? row.rowId : String(index + 1);
      let id = rawId;
      if (seen.has(id)) id = `${row.roomId ? `${row.roomId}-` : ''}${id}-${index + 1}`;
      while (seen.has(id)) id = `${id}-${index + 1}`;
      seen.add(id);
      rows.push({
        id,
        label: `Row ${rawId}`,
        maxRacks: Math.min(64, Math.max(1, Number(settings.maxRacksPerRow) || 16, Array.isArray(row.racks) ? row.racks.length : 0)),
        zone: '推荐落位规划行', status: 'available'
      });
    });
    const effectiveDepth = Math.max(Number(base.space?.depthMm) || 0, Number(settings.depthMm) || 0, Number(state.current.expandedDepthMm) || 0, Number(state.current.room?.depthMm) || 0);
    const hall = Object.assign({}, base, {
      identity: Object.assign({}, base.identity, { site: '项目规划（非现场实测）' }),
      space: Object.assign({}, base.space || {}, { depthMm: effectiveDepth }),
      rows,
      metadata: Object.assign({}, base.metadata, { surveyBy: 'BOM 推荐基线（非现场实测）', surveyDate: new Date().toISOString().slice(0, 10) }),
      evidence: { source: 'planning-data', confirmedBy: '项目规划基线确认', note: '由 BOM 推荐落位固化为规划基线；非现场实测，安装前需现场复核。' }
    });
    const checked = global.DataHall.normalize(hall);
    if (!checked.valid) throw new Error('无法建立规划基线 Data Hall：' + checked.errors.join('；'));
    return checked.hall;
  }

  function saveRecommendationAsProject() {
    const result = clone(state.sourceBom.result);
    const name = saveName();
    const hallDraft = planningHallFromRecommendation();
    let sourceVersion = null;
    if (state.sourceBomId) { try { sourceVersion = global.BomVersions.get(state.sourceBomId); } catch (error) { sourceVersion = null; } }
    const reusable = sourceVersion && sourceVersion.result?.valid && global.BomVersions.fingerprint(sourceVersion.result) === global.BomVersions.fingerprint(result);
    const layout = clone(state.current);
    delete layout.recommendation;
    const effectiveDepth = Math.max(Number(hallDraft.space?.depthMm) || 0, Number(layout.settings?.depthMm) || 0, Number(layout.expandedDepthMm) || 0, Number(layout.room?.depthMm) || 0);
    const rowSettings = hallDraft.rows.map(row => ({ id: row.id, label: row.label, maxRacks: row.maxRacks }));
    layout.sourceRevision = result.revision;
    layout.resultRevision = result.revision;
    layout.inputKey = sourceKey(result);
    layout.settings = Object.assign({}, layout.settings, { roomName: hallDraft.identity.name, roomId: hallDraft.identity.hallId, evidenceOk: true, rows: rowSettings, depthMm: effectiveDepth, dataHall: hallDraft });
    layout.room = Object.assign({}, layout.room || {}, { roomName: hallDraft.identity.name, roomId: hallDraft.identity.hallId, evidenceOk: true, rows: rowSettings, depthMm: effectiveDepth });
    layout.rowLedger = rowSettings.map(row => ({ id: String(row.id), maxRacks: Number(row.maxRacks) || 16 }));
    if (global.LayoutModel?.refreshRoomBounds) global.LayoutModel.refreshRoomBounds(layout);
    layout.dirty = false;
    layout.draft = false;
    layout.status = global.LayoutModel.validate(layout);
    if (!layout.status.valid) throw new Error('固化后的布局校验未通过：' + layout.status.errors.map(error => error.text).join('；'));
    const hall = global.DataHall.save(hallDraft);
    layout.settings = Object.assign({}, layout.settings, { dataHall: hall });
    const version = reusable
      ? sourceVersion
      : global.BomVersions.create(result, `${name} · 冻结 BOM`, null, { origin: state.sourceBom?.origin || 'studio' });
    layout.sourceBomId = version.id;
    const project = global.ProjectStore.create({ result, layout, name, rootMetadata: { sourceBomId: version.id, hall, hallId: hall.identity.hallId } });
    state.sourceBom = version;
    state.sourceBomId = version.id;
    state.hall = hall;
    state.current = layout;
    state.project = project;
    state.manualEntry = false;
    state.undo = [];
    state.redo = [];
    renderState();
    if (global.WorkspaceNavigation?.renderLibrary) global.WorkspaceNavigation.renderLibrary();
    return project;
  }

  function syncCloudProjectVersion(project) {
    const auth = global.NF?.auth;
    if (!auth || !auth.isAuthenticated?.() || auth.isOffline?.()) return;
    if (auth.hasPermission && !auth.hasPermission('design:access')) return;
    const cloudProjectId = auth.getProjectId?.();
    if (!cloudProjectId) {
      toast('已保存本地草稿；当前未选择云端项目，联网选择云端项目后可生成云端项目版本。');
      return;
    }
    if (!global.NF?.api?.post) return;
    let assetRack = null;
    if (global.RackAssetRegister?.referenceData) {
      try {
        assetRack = global.RackAssetRegister.referenceData(state.current, {
          projectName: project.name || saveName(),
          projectId: project.id || '',
          sourceBomId: state.sourceBomId || '',
          revision: state.sourceBom?.result?.revision ?? state.current?.resultRevision ?? '',
          result: state.sourceBom?.result || null,
          projectVersionNo: project.versionNo || null,
          projectVersionId: project.versionId || '',
          hallId: state.hall?.identity?.hallId || '',
          roomName: state.hall?.identity?.name || ''
        });
      } catch (error) {
        console.warn('云端项目版本：初步资产机架位快照生成失败', error);
      }
    }
    const sourceResult = state.sourceBom?.result || null;
    const payload = {
      name: project.name || saveName(),
      notes: '本地保存项目时同步的云端项目版本快照',
      source_bom_id: state.sourceBomId || null,
      data_hall_id: state.hall?.identity?.hallId || null,
      layout_json: clone(state.current),
      asset_rack_json: assetRack,
      source_bom_json: {
        id: state.sourceBomId || null,
        name: state.sourceBom?.name || '',
        revision: sourceResult?.revision ?? null,
        fingerprint: global.ProjectStore?.sourceFingerprint ? global.ProjectStore.sourceFingerprint(sourceResult) : '',
        result: sourceResult ? clone(sourceResult) : null,
        data_hall: state.hall ? clone(state.hall) : null
      },
      summary_json: {
        rack_count: Array.isArray(state.current?.racks) ? state.current.racks.length : 0,
        networkType: state.current?.networkType || state.current?.backbone?.networkType || '',
        local_project_id: project.id || '',
        local_version_no: project.versionNo || null
      }
    };
    global.NF.api.post(`/projects/${encodeURIComponent(cloudProjectId)}/project-versions`, payload)
      .then((version) => {
        if (!version?.id) throw new Error('云端项目版本接口未返回有效 id');
        project.cloudProjectId = cloudProjectId;
        project.cloudVersionId = version.id;
        project.cloudVersionNo = version.version_no;
        state.project = Object.assign({}, state.project || project, {
          cloudProjectId, cloudVersionId: version.id, cloudVersionNo: version.version_no
        });
        document.dispatchEvent(new CustomEvent('nf:project-version-synced', { detail: { projectId: cloudProjectId, version } }));
        toast(`已同步为云端项目版本 v${version.version_no}（${String(version.id).slice(0, 8)}）`);
      })
      .catch((error) => toast(`云端项目版本同步失败：${error.message || '网络错误'}`));
  }

  function save(asNew) {
    try {
      if (state.current?.recommendation && state.current.siteCheck && !state.current.siteCheck.ok) {
        toast('机房条件不满足 RD 要求，请先调整机房条件后再保存项目。');
        return;
      }
      if (state.current && !isB300Layout()) {
        const staged = !!state.current.siteCheck || !!state.positionBomCheck || !!state.rackLayoutBomCheck || !!state.current.recommendation;
        if (staged) {
          if (state.positionBomCheck?.consistent !== true) {
            updateBomCheckPanel();
            toast('请先完成机柜落位 BOM 比对并确保一致，再保存为项目。');
            return;
          }
          if (state.rackLayoutBomCheck?.consistent !== true) {
            updateBomCheckPanel();
            toast('请先完成 RackLayout BOM 比对（上传 RackLayout Excel、修改明细或点击“立即比对 RackLayout”）并确保一致，再保存为项目。');
            return;
          }
        }
        const diff = computeBomDiff(state.current);
        if (!diff.consistent) {
          updateBomCheckPanel();
          toast(`当前机柜落位设备清单与 BOM 存在 ${diff.diffs.length} 项差异，请先修正后再保存项目：${diff.diffs.slice(0, 2).join('；')}`);
          return;
        }
      }
      if (state.current?.recommendation) {
        const promoted = saveRecommendationAsProject();
        state.current.dirty = false;
        state.current.draft = false;
        render();
        toast(`已把推荐落位固化为项目「${promoted.name}」v${promoted.versionNo || 1}：${promoted.layout.racks.length} 个机柜；已冻结 BOM 并建立规划基线 Data Hall。`);
        syncCloudProjectVersion(promoted);
        return;
      }
      if (!state.sourceBom || !state.hall || !state.current) throw new Error('请先选择 BOM 版本并确认 Data Hall。');
      const result = clone(state.sourceBom.result);
      state.current = normalizeCurrentLayout();
      if (global.LayoutModel?.refreshRoomBounds && !isB300Layout()) global.LayoutModel.refreshRoomBounds(state.current);
      const preflight = global.LayoutModel.validate(state.current);
      if (!preflight.valid) throw new Error('布局校验未通过：' + preflight.errors.slice(0, 3).map(error => error.text).join('；'));
      const project = global.ProjectStore.create({ result, layout: state.current, name: saveName(), id: asNew ? undefined : state.project?.id, rootMetadata: { sourceBomId: state.sourceBomId, hall: state.hall, hallId: state.hall.identity.hallId } });
      state.current.dirty = false;
      state.current.draft = false;
      state.project = project;
        render();
      toast(`已保存项目「${project.name}」v${project.versionNo || 1}：${project.layout.racks.length} 个机柜；历史版本已保留。`);
      syncCloudProjectVersion(project);
    } catch (error) {
      state.current && (state.current.dirty = true, state.current.draft = true);
      render();
      toast(error.message || '项目保存失败');
    }
  }

  function loadProject(id, versionId) {
    try {
      const project = versionId ? global.ProjectStore.loadVersion(id, versionId) : global.ProjectStore.load(id);
      if (!project) throw new Error('请选择已有项目');
      const stored = project.source.result;
      if (api().getResult().networkType !== stored.networkType) {
        document.querySelector(`#networkType [data-value="${stored.networkType}"]`)?.click();
      }
      api().applyTopologyResult(clone(stored));
      state.project = project;
      state.manualEntry = false;
      let loadedVersion = null;
      if (project.sourceBomId) {
        try { loadedVersion = global.BomVersions.get(project.sourceBomId); } catch (error) { loadedVersion = null; }
      }
      if (!loadedVersion) {
        loadedVersion = global.BomVersions.create(stored, `${project.name} · 导入的源快照`, null, { origin: 'import' });
        project.sourceBomId = loadedVersion.id;
        if (project.layout) project.layout.sourceBomId = loadedVersion.id;
      }
      state.sourceBom = loadedVersion;
      state.sourceBomId = loadedVersion.id;
      state.hall = project.dataHall || null;
      state.current = project.layout;
      if (state.hall && state.current) {
        state.current.settings = Object.assign({}, state.current.settings || {}, {
          dataHall: state.hall,
          rows: Array.isArray(state.hall.rows) ? state.hall.rows.map(row => ({ id: row.id, label: row.label, maxRacks: row.maxRacks })) : state.current.settings?.rows
        });
      }
      state.current = normalizeCurrentLayout();
      state.current.dirty = false;
      state.current.draft = false;
      state.undo = []; state.redo = [];
      state.selected = state.current.racks[0]?.id;
      state.current.sourceBomId = state.sourceBomId;
      applyRackDetailOverrides(state.current);
      if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(state.current);
      const loadedBomDiff = computeBomDiff(state.current);
      state.positionBomCheck = Object.assign({}, loadedBomDiff, { action: '项目加载（机柜落位）', at: new Date().toISOString() });
      state.rackLayoutBomCheck = Object.assign({}, loadedBomDiff, { action: '项目加载（RackLayout）', at: new Date().toISOString() });
      initializeMarkup();
      initializeRoomFields();
      sync(api().getResult());
      renderState();
      render();
      toast(`已加载项目「${project.name}」`);
    } catch (error) { toast(error.message || '项目加载失败'); }
  }

  function loadCloudVersion(version) {
    const detail = version && version.layout_json ? version : null;
    if (!detail) throw new Error('云端项目版本缺少布局数据');
    const source = detail.source_bom_json?.result;
    if (!source || !source.valid || !source.arch || !source.compute || !source.converged || !source.oob || !source.bom) {
      throw new Error('该云端版本未携带完整 BOM 源快照，无法加载回 Rack；请在 Rack 重新保存一次项目生成新版本后再试');
    }
    if (String(source.input?.platform || 'gb300') !== 'gb300') throw new Error('当前 Rack 布局仅支持加载 GB300 项目版本');
    const rawHall = detail.source_bom_json?.data_hall || detail.layout_json?.settings?.dataHall || detail.layout_json?.dataHall || null;
    let hall = null;
    if (rawHall) {
      const normalized = global.DataHall?.normalize(rawHall);
      if (normalized && !normalized.valid) throw new Error('云端版本 Data Hall 校验失败：' + normalized.errors.join('；'));
      hall = normalized?.hall || null;
    }
    if (!hall) throw new Error('该云端版本缺少 Data Hall 证据，无法加载回 Rack；请在 Rack 重新保存一次项目生成新版本后再试');
    let candidate = clone(detail.layout_json);
    if (!Array.isArray(candidate.racks)) throw new Error('云端项目版本的布局数据格式无效');
    const expectedKey = sourceKey(source);
    if (!candidate.inputKey) candidate.inputKey = expectedKey;
    if (candidate.inputKey !== expectedKey) throw new Error('云端版本布局的输入指纹与 BOM 源不一致，不能加载');
    applyRackDetailOverrides(candidate);
    if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(candidate);
    if (candidate.backbone?.layoutKind === 'b300' && global.B300Planning) candidate = global.B300Planning.normalize(candidate);
    else candidate = global.LayoutModel.normalize(candidate);
    if (global.LayoutModel?.refreshRoomBounds && candidate.backbone?.layoutKind !== 'b300') global.LayoutModel.refreshRoomBounds(candidate);
    candidate.settings = Object.assign({}, candidate.settings || {}, {
      dataHall: hall,
      rows: Array.isArray(hall.rows) ? hall.rows.map(row => ({ id: row.id, label: row.label, maxRacks: row.maxRacks })) : candidate.settings?.rows
    });
    const validation = candidate.backbone?.layoutKind === 'b300' && global.B300Planning
      ? global.B300Planning.validate(candidate)
      : global.LayoutModel.validate(candidate);
    if (!validation.valid) throw new Error('云端版本布局校验未通过：' + validation.errors.slice(0, 3).map(error => error.text).join('；'));
    const diff = computeBomDiff(candidate, source);
    if (!diff.consistent) throw new Error('云端版本布局与 BOM 源不一致：' + diff.diffs.slice(0, 3).join('；'));
    let bom = null;
    if (detail.source_bom_id) {
      try { bom = global.BomVersions?.get?.(detail.source_bom_id) || null; } catch (error) { bom = null; }
      if (bom && sourceKey(bom.result) !== expectedKey) bom = null;
    }
    if (!bom) bom = global.BomVersions.create(clone(source), `${detail.name || '云端项目'} · 云端 v${detail.version_no || 1} 源`, null, { origin: 'cloud-version' });
    candidate.sourceBomId = bom.id;
    candidate.inputKey = expectedKey;
    const project = global.ProjectStore.create({
      result: clone(source), layout: candidate, name: detail.name || '云端项目',
      rootMetadata: { sourceBomId: bom.id, hall, hallId: hall.identity?.hallId || detail.data_hall_id || '' }
    });
    loadProject(project.id);
    if (state.project) {
      state.project.cloudProjectId = detail.project_id || '';
      state.project.cloudVersionId = detail.id || '';
      state.project.cloudVersionNo = detail.version_no || null;
    }
    return state.project;
  }

  function rackUHeightFor(rack) {
    if (!rack) return 48;
    if (rack.type === 'gpu') return 48;
    return Math.max(1, Math.round(Number(rack.rackUHeight) || Number(state.current?.settings?.ruin) || Number(state.current?.siteConditions?.rackUHeight) || 48));
  }

  function rackDetailTempRack(draft) {
    return { id: draft.rackId, type: draft.rackType, rackUHeight: draft.rackU, components: clone(draft.components || []) };
  }

  function recalcRackDetailStarts(draft) {
    const temp = rackDetailTempRack(draft);
    const plan = global.RackULayout.planRack(temp, draft.rackU);
    const items = plan.items || [];
    draft.uStarts = items.map(item => {
      const placement = (plan.placements || []).find(entry => entry.item === item);
      return placement ? placement.uStart : 1;
    });
    draft.items = items.map(item => ({ label: item.label, model: item.model, uHeight: item.uHeight, category: item.category }));
    draft.planSummary = plan.ruleSummary || '';
    draft.unplacedCount = (plan.unplaced || []).length;
    return draft;
  }

  function syncRackDetailComponentsFromDom() {
    const draft = state.rackDetailDraft;
    if (!draft) return false;
    const rows = [...document.querySelectorAll('#rlRackDetailBody [data-rd-comp-row]')];
    if (!rows.length) return false;
    const next = [];
    for (const row of rows) {
      const index = Number(row.dataset.rdCompRow);
      const base = clone((draft.components || [])[index] || {});
      const value = field => row.querySelector(`[data-rd-comp-field="${field}"]`)?.value ?? '';
      const item = Object.assign({}, base, {
        label: value('label').trim(),
        model: value('model').trim(),
        qty: value('qty'),
        unit: value('unit').trim() || '台',
        role: value('role').trim()
      });
      const roleCode = global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(item.label, item.role) : '';
      if (roleCode) item.roleCode = roleCode; else delete item.roleCode;
      const uHeightText = value('uHeight').trim();
      if (uHeightText === '') delete item.uHeight;
      else item.uHeight = uHeightText;
      next.push(item);
    }
    draft.components = next;
    return true;
  }

  function validateDetailComponents(raw) {
    const errors = [];
    const components = [];
    raw.forEach((item, index) => {
      const label = String(item.label || '').trim();
      if (!label) { errors.push(`第 ${index + 1} 行设备名称不能为空`); return; }
      const qtyNum = Number(item.qty);
      if (!Number.isInteger(qtyNum) || qtyNum < 1) { errors.push(`第 ${index + 1} 行设备「${label}」数量必须为正整数`); return; }
      let uHeight;
      if (item.uHeight !== undefined && item.uHeight !== null && String(item.uHeight).trim() !== '') {
        const uNum = Number(item.uHeight);
        if (!Number.isInteger(uNum) || uNum < 1) { errors.push(`第 ${index + 1} 行设备「${label}」U 高必须为正整数或留空`); return; }
        uHeight = uNum;
      }
      const component = Object.assign({}, item, {
        label, model: String(item.model || '').trim(), qty: qtyNum,
        unit: String(item.unit || '台').trim() || '台', role: String(item.role || '').trim()
      });
      const roleCode = global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(label, component.role) : '';
      if (roleCode) component.roleCode = roleCode; else delete component.roleCode;
      if (uHeight !== undefined) component.uHeight = uHeight;
      else delete component.uHeight;
      components.push(component);
    });
    return { components, errors };
  }

  function renderRackDetailDialog() {
    const draft = state.rackDetailDraft;
    const body = $('rlRackDetailBody');
    if (!draft || !body) return;
    const rack = (state.current?.racks || []).find(item => item.id === draft.rackId);
    const location = slotLocationForRack(draft.rackId);
    const compRows = (draft.components || []).map((component, index) => `
      <tr data-rd-comp-row="${index}">
        <td><input data-rd-comp-field="label" value="${esc(component.label || '')}" aria-label="设备名称" /></td>
        <td><input data-rd-comp-field="model" value="${esc(component.model || '')}" placeholder="可留空" aria-label="型号" /></td>
        <td><input type="number" min="1" step="1" data-rd-comp-field="qty" value="${esc(component.qty ?? 1)}" aria-label="数量" /></td>
        <td><input data-rd-comp-field="unit" value="${esc(component.unit || '台')}" aria-label="单位" /></td>
        <td><input type="number" min="1" step="1" data-rd-comp-field="uHeight" value="${component.uHeight === undefined || component.uHeight === null ? '' : esc(component.uHeight)}" placeholder="自动U高" aria-label="设备U高" /></td>
        <td><input data-rd-comp-field="role" value="${esc(component.role || '')}" placeholder="可留空" aria-label="角色" /></td>
        <td><span data-rd-comp-rolecode>${esc(component.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(component.label, component.role) : ''))}</span></td>
        <td><button class="btn btn-ghost btn-small" type="button" data-layout-action="remove-rd-component" data-index="${index}">删除</button></td>
      </tr>`).join('');
    const uRows = (draft.items || []).map((item, index) => {
      const start = Number(draft.uStarts?.[index] ?? 1);
      const end = start + Number(item.uHeight || 1) - 1;
      return `<tr><td>${esc(item.label)}${item.model ? `（${esc(item.model)}）` : ''}</td><td>${esc(item.uHeight)}U</td><td><input type="number" min="1" step="1" data-rd-u-index="${index}" value="${start}" aria-label="起始 U 位" /></td><td>U${start}–U${end}</td></tr>`;
    }).join('');
    body.innerHTML = `
      <p class="rl-site-help">机柜：<b>${esc(rack?.label || draft.rackId)}</b>（${esc(draft.rackId)}） · ${esc([location.building, location.room].filter(Boolean).join(' / ') || location.hall || '')} Row ${esc(location.rowCode || '—')} · 柜位 ${esc(location.position ?? '—')} · 机柜 U 高 ${esc(draft.rackU)}U。修改设备清单后请点击“按当前设备清单重算 U 位”，再调整逐台设备的起始 U 位；设备数量/型号修改必须最终与 BOM 严格一致，否则不能保存项目。</p>
      <h4 class="rl-rd-heading">设备清单</h4>
      <div class="rl-table-wrap"><table class="rl-rd-table"><thead><tr><th>设备名称</th><th>型号</th><th>数量</th><th>单位</th><th>U高</th><th>角色</th><th>网络角色</th><th>操作</th></tr></thead><tbody>${compRows}</tbody></table></div>
      <div class="rl-actions"><button class="btn btn-ghost btn-small" type="button" data-layout-action="add-rd-component">+ 添加设备</button><span class="rl-site-source">当前 U 位方案：${esc(draft.planSummary || '—')}${draft.unplacedCount ? `（${draft.unplacedCount} 台未能自动放入，请调整设备清单或 U 位）` : ''}</span></div>
      <h4 class="rl-rd-heading">逐 U 位设备（起始 U 位可修改）</h4>
      <div class="rl-table-wrap"><table class="rl-rd-table rl-rd-u-table"><thead><tr><th>设备</th><th>U高</th><th>起始 U 位</th><th>占用范围</th></tr></thead><tbody>${uRows || '<tr><td colspan="4">当前设备清单没有可放入 U 位的设备</td></tr>'}</tbody></table></div>`;
  }

  function openRackDetailEditor() {
    const rack = selectedRack();
    if (!rack) { toast('请先在布局或明细表中选择一个机柜'); return; }
    if (isB300Layout()) { toast('HGX B300 机柜明细编辑暂未开放'); return; }
    const components = clone(rack.components && rack.components.length ? rack.components : [{ label: rack.model || '设备', model: '', qty: Math.max(1, Number(rack.member) || 1), unit: '台', role: '' }]);
    const draft = { rackId: rack.id, rackType: rack.type, rackU: rackUHeightFor(rack), components, uStarts: [] };
    recalcRackDetailStarts(draft);
    if (Array.isArray(rack.uStarts) && rack.uStarts.length === draft.uStarts.length && rack.uStarts.every(value => Number.isInteger(Number(value)))) draft.uStarts = rack.uStarts.map(Number);
    state.rackDetailDraft = draft;
    renderRackDetailDialog();
    const dialog = $('rlRackDetailDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function closeRackDetailEditor() {
    const dialog = $('rlRackDetailDialog');
    if (dialog?.open) dialog.close();
    state.rackDetailDraft = null;
  }

  function recalcRackDetailUFromDom() {
    if (!state.rackDetailDraft) return;
    syncRackDetailComponentsFromDom();
    const checked = validateDetailComponents(state.rackDetailDraft.components);
    if (checked.errors.length) { toast(`设备清单有误：${checked.errors.slice(0, 2).join('；')}`); return; }
    state.rackDetailDraft.components = checked.components;
    recalcRackDetailStarts(state.rackDetailDraft);
    renderRackDetailDialog();
    toast('已按当前设备清单重新生成 U 位，可继续修改每台设备的起始 U 位。');
  }

  function addRackDetailComponent() {
    if (!state.rackDetailDraft) return;
    syncRackDetailComponentsFromDom();
    state.rackDetailDraft.components.push({ label: '新设备', model: '', qty: 1, unit: '台', role: '' });
    const checked = validateDetailComponents(state.rackDetailDraft.components);
    state.rackDetailDraft.components = checked.components.length ? checked.components : state.rackDetailDraft.components;
    recalcRackDetailStarts(state.rackDetailDraft);
    renderRackDetailDialog();
  }

  function removeRackDetailComponent(index) {
    if (!state.rackDetailDraft) return;
    syncRackDetailComponentsFromDom();
    state.rackDetailDraft.components.splice(index, 1);
    const checked = validateDetailComponents(state.rackDetailDraft.components);
    if (!checked.errors.length) state.rackDetailDraft.components = checked.components;
    recalcRackDetailStarts(state.rackDetailDraft);
    renderRackDetailDialog();
  }

  function saveRackDetailFromDialog() {
    const draft = state.rackDetailDraft;
    if (!draft) return;
    syncRackDetailComponentsFromDom();
    const checked = validateDetailComponents(draft.components);
    if (checked.errors.length) { toast(`设备清单有误：${checked.errors.slice(0, 2).join('；')}`); return; }
    const components = checked.components;
    const temp = { id: draft.rackId, type: draft.rackType, rackUHeight: draft.rackU, components: clone(components) };
    const items = global.RackULayout.expandDevices(temp);
    const uInputs = [...document.querySelectorAll('#rlRackDetailBody [data-rd-u-index]')];
    if (uInputs.length !== items.length) {
      toast(`设备数量已变化：当前设备清单需要 ${items.length} 个 U 位，表中有 ${uInputs.length} 个。请先点击“按当前设备清单重算 U 位”。`);
      return;
    }
    const starts = [];
    const usedU = new Map();
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const raw = uInputs[index]?.value;
      const start = Number(raw);
      const end = start + item.uHeight - 1;
      if (!Number.isInteger(start) || start < 1 || end > draft.rackU) {
        toast(`「${item.label}」起始 U 位 ${raw} 无效：需为 1–${draft.rackU - item.uHeight + 1} 的整数（设备占 ${item.uHeight}U）。`);
        return;
      }
      for (let u = start; u <= end; u += 1) {
        if (usedU.has(u)) {
          const other = usedU.get(u);
          toast(`U${u} 位冲突：「${other}」与「${item.label}」重叠，请调整起始 U 位。`);
          return;
        }
        usedU.set(u, item.label);
      }
      starts.push(start);
    }
    const next = clone(state.current);
    const target = next.racks.find(rack => rack.id === draft.rackId);
    if (!target) { toast('找不到对应机柜'); return; }
    target.components = clone(components);
    if (starts.length) target.uStarts = starts.slice();
    else delete target.uStarts;
    if (target.type !== 'gpu') target.member = components.reduce((sum, component) => sum + Number(component.qty || 0), 0);
    if (global.HotAisleLayout?.ratedPowerFor) target.power = global.HotAisleLayout.ratedPowerFor(target);
    const pduCapacity = global.HotAisleLayout?.pduCapacityFor ? global.HotAisleLayout.pduCapacityFor(target) : null;
    if (pduCapacity !== null && pduCapacity !== undefined) target.pduCapacityKw = pduCapacity;
    target.ru = target.type === 'gpu' ? 48 : items.reduce((sum, item) => sum + (Number(item.uHeight) || 0), 0);
    next.detailOverrides = Object.assign({}, next.detailOverrides || {});
    const patch = Object.assign({}, next.detailOverrides[draft.rackId] || {});
    patch.components = clone(components);
    patch.power = target.power;
    patch.ru = target.ru;
    if (target.pduCapacityKw !== undefined) patch.pduCapacityKw = target.pduCapacityKw;
    if (starts.length) patch.uStarts = starts.slice();
    else delete patch.uStarts;
    if (target.type !== 'gpu') patch.member = target.member;
    next.detailOverrides[draft.rackId] = patch;
    applyRackDetailOverrides(next);
    next.status = global.LayoutModel.validate(next);
    state.undo.push(clone(state.current));
    if (state.undo.length > 20) state.undo.shift();
    state.redo = [];
    state.current = next;
    state.current.dirty = true;
    if (state.current.recommendation) {
      state.current.draft = true;
      if (global.LayoutRecommendation?.saveDraft && state.sourceBom?.result) global.LayoutRecommendation.saveDraft(state.sourceBom.result, next);
    }
    const editedBomDiff = computeBomDiff(next);
    state.rackLayoutBomCheck = Object.assign({}, editedBomDiff, { action: 'RackLayout 设备清单/U位修改', at: new Date().toISOString() });
    closeRackDetailEditor();
    render();
    updateBomCheckPanel();
    toast(editedBomDiff.consistent
      ? `已保存机柜设备清单与 U 位；与 BOM 比对一致（${editedBomDiff.summary}）。`
      : `已保存机柜设备清单与 U 位；但与 BOM 存在 ${editedBomDiff.diffs.length} 项差异，请查看 RackLayout 比对结果。`);
  }

  function updateRackDetailField(rackId, key, rawValue) {
    if (!state.current || !state.sourceBom) return;
    const rack = (state.current.racks || []).find(item => item.id === rackId);
    if (!rack) return;
    let value;
    if (key === 'label') {
      value = String(rawValue ?? '').trim();
      if (!value) { toast('显示名称不能为空'); render(); return; }
    } else if (key === 'member') {
      toast('成员数量由设备清单自动汇总，请使用“编辑设备清单与 U 位”修改组件数量');
      render();
      return;
    } else if (key === 'ru') {
      const num = Number(rawValue);
      if (!Number.isFinite(num) || num < 0) { toast('需求 U 位必须是非负数字'); render(); return; }
      value = num;
    } else if (key === 'power') {
      const num = Number(rawValue);
      if (!Number.isFinite(num) || num < 0) { toast('功率 kW 必须是非负数字'); render(); return; }
      value = num;
    } else if (key === 'pduCapacityKw') {
      const text = String(rawValue ?? '').trim();
      if (text === '') value = null;
      else {
        const num = Number(text);
        if (!Number.isFinite(num) || num < 0) { toast('PDU 容量 kW 必须是非负数字；留空表示 RD 未标注'); render(); return; }
        value = num;
      }
    } else return;
    const next = clone(state.current);
    const target = next.racks.find(item => item.id === rackId);
    target[key] = value;
    next.detailOverrides = Object.assign({}, next.detailOverrides || {});
    next.detailOverrides[rackId] = Object.assign({}, next.detailOverrides[rackId] || {}, { [key]: value });
    applyRackDetailOverrides(next);
    next.status = global.LayoutModel.validate(next);
    state.undo.push(clone(state.current));
    if (state.undo.length > 20) state.undo.shift();
    state.redo = [];
    state.current = next;
    state.current.dirty = true;
    if (state.current.recommendation) {
      state.current.draft = true;
      if (global.LayoutRecommendation?.saveDraft && state.sourceBom?.result) global.LayoutRecommendation.saveDraft(state.sourceBom.result, next);
    }
    const editedBomDiff = computeBomDiff(next);
    state.rackLayoutBomCheck = Object.assign({}, editedBomDiff, { action: 'RackLayout 明细修改', at: new Date().toISOString() });
    render();
    updateBomCheckPanel();
  }

  function updateField(key, value) {
    const rack = selectedRack();
    if (!rack) return;
    updateRackDetailField(rack.id, key, value);
  }

  function updateRoom(key, value) {
    if (isB300Layout() && ['density', 'powerKw', 'nodeRu'].includes(key)) {
      const settings = clone(state.current.settings);
      settings.platformInputs = Object.assign({}, settings.platformInputs || {}, {
        [key]: String(value).trim() === '' ? null : Number(value)
      });
      try {
        const next = global.B300Planning.defaultState(state.sourceBom.result, settings);
        next.inputKey = sourceKey(state.sourceBom.result);
        next.sourceBomId = state.sourceBomId;
        next.sourceRevision = state.sourceBom.result.revision;
        next.dirty = true;
        next.draft = true;
        if (state.hall) state.hall.platformInputs = Object.assign({}, state.hall.platformInputs || {}, settings.platformInputs);
        transaction(next);
      } catch (error) { toast(error.message || error); }
      return;
    }
    const next = clone(state.current);
    const numericKeys = ['widthMm', 'depthMm', 'widthMmPerRack', 'depthMmPerRack', 'aisleMm', 'sitePowerMw', 'coolingMw', 'ruin', 'maxRacksPerRow'];
    if (numericKeys.includes(key)) {
      const num = Number(value);
      if (!Number.isFinite(num) || num <= 0) { toast('该参数必须是大于 0 的数字'); render(); return; }
    }
    next.settings[key] = numericKeys.includes(key) ? Number(value) : value;
    next.settings.roomName = next.settings.roomName;
    next.room = Object.assign({}, next.room || {}, next.settings);
    if (key === 'roomId') next.racks.forEach((r) => { r.roomId = value; });
    if (global.LayoutModel?.refreshRoomBounds && !isB300Layout()) global.LayoutModel.refreshRoomBounds(next);
    next.status = global.LayoutModel.validate(next);
    transaction(next);
  }

  function fieldMarkup(label, field, type, value, step) {
    return `<label class="rl-field"><span>${esc(label)}</span><input required data-room="${field}" type="${type}" value="${esc(value)}" ${step ? `step="${step}"` : ''}/></label>`;
  }

  function initializeMarkup() {
    $('layoutStudio').innerHTML = `
      <section id="layoutInputPanel" class="layout-input-panel">
        <div class="layout-start-head"><span class="eyebrow">PROJECT PLANNING & DESIGN / RACK LAYOUT</span><h2>Rack 布局</h2><p>以已冻结的一版 BOM 为基础，先录入实际 Data Hall 信息，再生成和编辑机柜落位。</p></div>
        <ol class="input-sequence"><li class="active" id="stepBom"><span>01</span><b>选择 BOM 版本</b><small>来自 BOM Studio 的冻结快照</small></li><li id="stepHall"><span>02</span><b>真实 Data Hall</b><small>尺寸、机柜、行、供电、冷却</small></li><li id="stepPlace"><span>03</span><b>可编辑落位</b><small>缩略图 / 详细图 / 校验</small></li></ol>
        <section class="rl-recommend-entry" id="recommendEntry"><div><span class="eyebrow">RECOMMENDED PLACEMENT · GB300</span><h3>基于当前 BOM 直接看推荐落位</h3><p>不用先冻结或填写真实机房。系统按 GB300 RD 柜序生成两条机柜行共享一个热通道的推荐方案；可下载 Excel 修改后上传回写。推荐基线不是现场实测。</p></div><button class="btn btn-primary btn-small" data-layout-action="recommend">生成推荐落位 →</button></section>
        <div class="input-source-grid"><div class="input-source-card"><div class="eyebrow">SOURCE BOM</div><h3>① 输入：冻结 BOM 版本</h3><label class="rl-field"><span>BOM 版本</span><select id="layoutBomVersion"><option value="">请选择已冻结的 BOM…</option></select></label><button class="btn btn-primary btn-small" data-layout-action="choose-bom">使用这个版本</button><button class="btn btn-ghost btn-small" type="button" data-layout-action="delete-bom-version">删除所选版本</button><button class="btn btn-ghost btn-small" type="button" data-layout-action="clear-bom-versions">清空全部版本</button><p id="bomSourceSummary">未选择 BOM。必须先在 BOM Studio 冻结一个版本。</p><div class="input-source-tools"><button class="text-btn" data-layout-action="download-bom-adjust-xlsx">下载 BOM 调整模板</button><label class="text-btn">上传调整 BOM 并推荐<input type="file" accept=".xlsx,.xlsm" data-bom-adjust-input hidden /></label><button class="text-btn" data-layout-action="back-bom">返回 BOM Studio →</button><button class="text-btn" data-layout-action="export-bom">导出 BOM 版本 JSON</button></div></div><div class="input-source-card"><div class="eyebrow">SITE DATA HALL</div><h3>② 输入：实际机房信息</h3><p id="hallSourceSummary">未确定 Data Hall。请不要使用默认数据冒充实测信息。</p><button class="btn btn-primary btn-small" data-layout-action="hall-form">录入 / 编辑 Data Hall</button><div class="input-source-tools"><button class="text-btn" data-layout-action="download-hall-schema">下载输入模板（JSON）</button><button class="text-btn" data-layout-action="download-hall-excel">下载 Excel 模板</button><label class="text-btn">导入 Excel<input type="file" id="hallExcelImport" hidden accept=".xlsx,.xlsm"/></label><label class="text-btn">导入 Data Hall<input type="file" id="hallJsonImport" hidden accept=".json"/></label><button class="text-btn" data-layout-action="start-layout">进入落位编辑 →</button></div></div></div>
      </section>
      <dialog id="hallDialog" class="hall-dialog"><form method="dialog" id="hallEditor"><div class="rl-dialog-head"><div><span class="eyebrow">DATA HALL INPUT · 规范与校验</span><h2>实际机房 Data Hall 数据</h2></div><button class="icon-btn" value="cancel" aria-label="关闭">×</button></div><div id="hallFields" class="hall-form-grid"></div><div id="hallErrors" class="hall-errors"></div><div class="dialog-actions"><button type="button" class="btn btn-ghost" data-layout-action="hall-cancel">取消</button><button type="button" class="btn btn-primary" id="hallValidateBtn">保存 Data Hall 并校验</button></div></form></dialog>
      <dialog id="rlBomListDialog" class="hall-dialog rl-bomlist-dialog"><div class="rl-dialog-head"><div><span class="eyebrow">BOMLIST FORMAT · 自动识别与转换</span><h2>BOMList 格式化为 BOM Studio 输入</h2></div><button class="icon-btn" type="button" data-layout-action="bomlist-cancel" aria-label="关闭">×</button></div><div id="rlBomListBody"></div></dialog>
      <div id="layoutResultView" class="layout-result-view">
      <section class="rl-header"><div><span class="eyebrow">RACK & FACILITY PLANNING / PART 2</span><h2>机房与 Rack Layout 设计</h2><p>从同一架构 BOM 生成机柜预排，再用实际机柜、供电和冷却条件调整。不是重新生成另一套网络架构。</p></div><button class="btn btn-ghost btn-small" type="button" data-layout-action="open-topology">← 返回物理拓扑</button></section>
      <section id="rlBomSourceBar" class="rl-bom-source-bar">
        <div class="rl-bom-source-main"><span class="eyebrow">BOM SOURCE / 推荐落位数据源</span><div class="rl-source-title"><strong id="rlSourceLabel">—</strong><span id="rlSourceOrigin" class="rl-source-origin" hidden></span></div><small id="rlSourceDetail"></small></div>
        <div class="rl-actions rl-bom-source-actions">
          <label class="rl-field rl-source-pick"><span>切换 BOM 来源</span><select id="rlBomSourceSelect" aria-label="BOM 来源"></select></label>
          <button class="btn btn-ghost btn-small" type="button" data-layout-action="apply-bom-source">使用该 BOM 重新推荐</button>
          <button class="btn btn-ghost btn-small" type="button" data-layout-action="download-bom-adjust-xlsx">下载 BOM 调整模板</button>
          <button class="btn btn-ghost btn-small" type="button" data-layout-action="delete-bom-version">删除当前版本</button>
          <button class="btn btn-ghost btn-small" type="button" data-layout-action="clear-bom-versions">清空全部版本</button>
          <label class="btn btn-primary btn-small rl-import">上传调整 BOM<input type="file" accept=".xlsx,.xlsm" data-bom-adjust-input hidden /></label>
        </div>
        <p class="rl-source-note">“BOM 计算”来自 BOM Studio 冻结；“上传版本”来自上传 BOMList / BOM 调整模板。相同名称的新版本会自动编号（如（2）），不会保存成同名重复项；不需要的冻结版本可在选中后删除。BOM 修改冻结后会自动带到这里，原版本保持不变。</p>
      </section>
      <section id="rlSiteConditionBar" class="rl-site-condition-bar" hidden>
        <div class="rl-site-condition-head"><div><span class="eyebrow">SITE BASELINE / 项目机房结构</span><h3>项目 IDC → DC → Room 与机柜列数</h3></div><span id="rlSiteConditionStatus" class="rl-site-status">未核对</span></div>
        <p class="rl-site-idc-name">IDC 项目名称：<strong id="rlSiteIdcName">—</strong> <span>（取自页面顶部“项目名称”，导出到资产表 IDC 的 Name / Label；下方每个 DC（DC1、DC2…可继续添加）为一个 Building，对应关系由外部系统填写。）</span></p>
        <div id="rlSiteBuildings" class="rl-site-buildings"></div>
        <div class="rl-site-condition-actions">
          <button class="btn btn-primary btn-small" type="button" data-layout-action="apply-site-conditions">应用机房结构并重新推荐</button>
          <button class="btn btn-ghost btn-small" type="button" data-layout-action="add-site-building">+ 添加 DC</button>
        </div>
        <p class="rl-site-help">可添加任意数量 DC（Building），每个 DC 下添加多个 Room。每个 Room 单独配置“机柜列数 / 每列机柜数量 / 机柜 U 高”。RD 每个热通道块由左右 2 列共享 1 个热通道；系统按 DC / Room 填写顺序依次分配热通道块，不够时提示，多余的列保留为空闲列位/柜位；每个 Room 的排号（Row）从 A 排重新开始。GB300 机柜固定 48U，其他机柜按 Room 设置（48/52/56/60U 等）。</p>
        <div id="rlSiteConditionResult" class="rl-site-condition-result"></div>
      </section>
      <section id="rlRecommendationBar" class="rl-recommend-bar"><div><span class="eyebrow" id="rlRecommendationEyebrow">RECOMMENDED RACK LAYOUT</span><h3 id="rlRecommendationTitle">BOM 推荐落位</h3><p id="rlRecommendationSummary"></p></div><div class="rl-actions"><button class="btn btn-ghost btn-small" type="button" data-layout-action="regenerate-recommendation">重新生成推荐</button><button class="btn btn-ghost btn-small" type="button" data-layout-action="manual-setup">按真实机房录入</button></div></section>
      <section class="rl-project"><label>项目名称 <input id="rlProjectName" maxlength="100" placeholder="GB300 Project"/></label><label>已保存项目 <select id="rlProjectSelect"><option value="">未选择项目…</option></select></label><label>历史版本 <select id="rlProjectVersionSelect"><option value="">历史版本…</option></select></label><div class="rl-actions"><button class="btn btn-ghost btn-small" data-layout-action="load">打开</button><button class="btn btn-ghost btn-small" data-layout-action="load-version">加载历史版本</button><button class="btn btn-primary btn-small" data-layout-action="save">保存为项目（新版本）</button><button class="btn btn-ghost btn-small" data-layout-action="save-as">另存新项目</button><button class="btn btn-ghost btn-small" data-layout-action="export-json">导出项目 JSON</button><label class="btn btn-ghost btn-small rl-import">导入项目<input class="sr-only" id="rlImportFile" type="file" accept=".json"/></label></div><small id="rlProjectInfo"></small><span id="rlCheck" class="rl-status"></span></section>
      <div class="rl-metrics"><div><span>GB300 机柜 / 架构</span><strong id="rlGpuCount">—</strong></div><div><span>全部机柜 / 行</span><strong id="rlRackCount">—</strong></div><div><span>规划 / 可用供电</span><strong id="rlPower">—</strong></div><div><span>已规划 RU</span><strong id="rlRu">—</strong></div></div>
      <section class="rl-room"><div class="rl-subhead"><div><h3>机房信息</h3><span>项目可编辑参数 · RA 只作为分组与参考依据</span></div><div class="rl-actions"><button class="btn btn-primary btn-small" data-layout-action="hall-form">编辑机房与 Row 台账</button><button class="btn btn-ghost btn-small" data-layout-action="regenerate">按当前 revision 重新分</button></div></div><div id="rlRoomFields"></div></section>
      <div class="rl-workspace">
        <section class="rl-card layout-overview"><div class="rl-card-head"><div><h3>布局缩略图</h3><p>整条热通道竖放：左 A 排 / 右 B 排机柜列。所有热通道统一每排柜位长度，含汇聚层与服务器区。点击机柜看右侧明细，“放大”聚焦当前热通道组。</p></div><div class="rl-actions"><button class="btn btn-ghost btn-small" id="rlUndo" data-layout-action="undo">撤销</button><button class="btn btn-ghost btn-small" id="rlRedo" data-layout-action="redo">重做</button><button class="btn btn-ghost btn-small" data-layout-action="zoom">放大</button><button class="btn btn-ghost btn-small" data-layout-action="export-svg">SVG</button></div></div><div class="rl-canvas" id="rlThumb"></div><div class="rl-legend"><span>颜色区分：GPU / 计算交换 / 融合网络 / 汇聚层 / 存储 / 其他服务器</span></div></section>
        <aside class="rl-card layout-inspector"><div class="rl-card-head"><h3>机柜明细编辑</h3><span class="badge">可编辑</span></div><h4 id="rlRackTitle">请选择机柜</h4><div class="rl-badges"><span id="rlRackType"></span><span id="rlRackPowerBadge"></span><span id="rlRackCoolingBadge"></span><span id="rlRackGroupBadge"></span></div><p id="rlRackSource" class="rl-source"></p><p id="rlRackLocation" class="rl-source"></p><div id="rlContents" class="rack-contents" hidden aria-label="机柜内容清单"></div><button class="btn btn-ghost btn-small" type="button" data-layout-action="edit-rack-detail">编辑设备清单与 U 位</button><label class="rl-field"><span>显示名称</span><input data-rack-field="label" /></label><div class="rl-mini-grid"><label class="rl-field"><span>成员数量（由设备清单汇总）</span><input type="number" min="0" step="1" data-rack-field="member" readonly title="由设备清单自动汇总，请通过“编辑设备清单与 U 位”修改"/></label><label class="rl-field"><span>功率 kW</span><input type="number" min="0" step="0.1" data-rack-field="power"/></label><label class="rl-field"><span>PDU 容量 kW</span><input type="number" min="0" step="0.1" data-rack-field="pduCapacityKw" placeholder="留空=RD未标注"/></label><label class="rl-field"><span>需求 U 位</span><input type="number" min="0" step="1" data-rack-field="ru"/></label></div><button class="btn btn-ghost btn-small" data-layout-action="check">立即校验</button><div class="rl-validation"><h4>校验与约束</h4><ul id="rlChecks"></ul></div></aside>
      </div>
      <section id="rlPlacementExcelBar" class="rl-racklayout-io-bar">
        <div>
          <span class="eyebrow">STAGE 1 · PLACEMENT EXCEL / 机柜落位</span>
          <h3>推荐落位 Excel 下载 / 上传（机柜落位编辑）</h3>
          <p class="rl-site-help">下载推荐落位 Excel（每柜四字段 + 每列实际机柜数可修改；多 DC / Room 按 Room 分表），手工移动整柜、留空或修改每列实际机柜数后上传。上传后系统核实 <b>机柜落位 BOM 差异</b>，并据此重新生成 RackLayout。</p>
        </div>
        <div class="rl-actions">
          <button class="btn btn-primary btn-small" type="button" data-layout-action="download-layout-xlsx">下载推荐落位 Excel</button>
          <label class="btn btn-primary btn-small rl-import">上传机柜落位 Excel<input type="file" id="rlLayoutImport" accept=".xlsx,.xlsm,.xls"/></label>
        </div>
      </section>
      <section id="rlRackLayoutExcelBar" class="rl-racklayout-io-bar">
        <div>
          <span class="eyebrow">STAGE 2 · RACKLAYOUT EXCEL / 机柜内部明细</span>
          <h3>RackLayout Excel 下载 / 上传（设备清单与逐 U 位）</h3>
          <p class="rl-site-help">先完成机柜落位 BOM 比对。下载 RackLayout Excel 按参考格式生成每个 Room/排 的<b>机柜立面样式 Rack Layout</b>（列=连续机柜位置，行=U 位自下而上；设备按实际占 U 范围合并色块并标识类型代码，灰色=空机柜位）；不含设备清单与说明表。设备清单/型号/逐 U 位可在页面“机柜明细编辑”中修改；机柜样式表中移动设备色块位置后也可上传重新校验，系统单独执行 <b>RackLayout BOM 比对</b>。</p>
        </div>
        <div class="rl-actions">
          <button class="btn btn-primary btn-small" type="button" data-layout-action="download-racklayout-xlsx">下载 RackLayout Excel</button>
          <label class="btn btn-primary btn-small rl-import">上传 RackLayout Excel<input type="file" id="rlRackLayoutImport" accept=".xlsx,.xlsm,.xls"/></label>
        </div>
      </section>
      <section class="rl-card layout-detail"><div class="rl-card-head"><div><h3>详细 Rack Layout · 机柜内部 U 位设备落位</h3><p>在上方机柜—设备落位确定后生成：按机柜 U 高、设备 U 高与放置规则，展示每个机柜内部 U1–UN 的逐 U 设备落位。设备较少优先居中；设备较多/多类别时分类放置（如 OOB 从上往下、服务器/网络从下往上）。点击上方或下方任一机柜可切换当前机柜并同步右侧设备清单；CDU 只计数量、不参与机柜排位。</p></div><div class="rl-actions"><button class="btn btn-ghost btn-small" type="button" data-layout-action="refresh-u-layout">按当前机柜落位重新生成 U 位</button><span class="badge">U ELEVATION / RACK INTERIOR</span></div></div><div class="rl-detailed-canvas" id="rlDetailed"></div><div class="rl-table-wrap"><table><thead><tr><th>机柜编号</th><th>类型</th><th>机房</th><th>行</th><th>列</th><th>显示名称</th><th>成员数量</th><th>功率 kW</th><th>PDU 容量 kW</th><th>需求 U</th></tr></thead><tbody id="rlRackRows"></tbody></table></div></section>
      <section id="rlBomCheckBar" class="rl-bom-diff-bar" hidden>
        <div class="rl-site-condition-head"><div><span class="eyebrow">BOM RECONCILIATION / 分阶段设备清单比对</span><h3>机柜落位与 RackLayout BOM 比对（分开执行）</h3></div></div>
        <p class="rl-site-help">① 机柜落位完成后先执行机柜落位 BOM 比对；② 后续下载 / 上传 RackLayout Excel 或修改 RackLayout 明细优化完成后，再单独执行 RackLayout BOM 比对。<span>两个阶段结果分别保留；当前设备清单存在差异时不能保存为项目或计算资产表。</span></p>
        <div class="rl-bom-diff-stages">
          <article class="rl-bom-diff-stage" id="rlBomDiffStagePosition">
            <div class="rl-bom-diff-stage-head"><h4>① 机柜落位 BOM 比对</h4><span id="rlBomDiffStatusPosition" class="rl-site-status">待比对</span><button class="btn btn-ghost btn-small" type="button" data-layout-action="compare-placement-bom">立即比对机柜落位</button></div>
            <p class="rl-site-help">生成 / 重新生成机柜落位、应用机房结构、上传机柜落位 Excel 后自动比对；后续优化 RackLayout 不会覆盖本阶段结果。</p>
            <div id="rlBomDiffResultPosition" class="rl-site-condition-result"></div>
          </article>
          <article class="rl-bom-diff-stage" id="rlBomDiffStageRackLayout">
            <div class="rl-bom-diff-stage-head"><h4>② RackLayout BOM 比对</h4><span id="rlBomDiffStatusRackLayout" class="rl-site-status">待比对</span><button class="btn btn-ghost btn-small" type="button" data-layout-action="compare-racklayout-bom">立即比对 RackLayout</button></div>
            <p class="rl-site-help">上传 RackLayout Excel（成功或失败）或修改 RackLayout 明细后自动比对；也可手动点击“立即比对 RackLayout”。</p>
            <div id="rlBomDiffResultRackLayout" class="rl-site-condition-result"></div>
          </article>
        </div>
      </section>
      <section id="rlAssetRegisterBar" class="rl-asset-register-bar" hidden>
        <div class="rl-site-condition-head"><div><span class="eyebrow">ASSET REGISTER / 资产位置信息</span><h3>资产表输出（IDC / Building / Room / Row / Rack / RackSpace）</h3></div><span id="rlAssetConfirmStatus" class="rl-site-status">待保存项目</span></div>
        <p class="rl-site-help">请先完成机柜落位与 RackLayout，并点击页面顶部“保存为项目”。<span>只有保存为正式项目、且项目没有未保存修改时，才会按当前布局计算资产位置并开放资产表下载；后续调整布局后需重新保存项目。B300 六表为初步概念快照：缺 U 位显示 TBD + warnings，CDU/PDU 待工程确认。</span></p>
        <div class="rl-asset-register-actions">
          <button class="btn btn-primary btn-small" type="button" data-layout-action="download-assets-xlsx" disabled>下载资产表</button>
        </div>
        <p id="rlAssetRegisterSummary" class="rl-source-note"></p>
      </section>
      <section class="rl-notes" id="rlArchitectureNotes"><h3>RA / 项目参考与边界</h3><ul><li>Quad HAC：14 个 GB300 柜，两行 7；Dual HAC：16 个 GB300 柜，两行 8。实际布局按当前架构生成。</li><li>GB300 额定功率135 kW/柜、项目PDU 135 kW/柜（用户确认；RD表原文MaxP 136）；MaxQ 121kW / 柜。Spectrum-X 8 台柜 22kW；16 台柜 44kW。此处的 power 是项目输入，顺序与设备型号保持可追踪。</li><li>每 HAC 配 4×1.3MW In-Row CDU，1+1。网络机柜风冷，GB300 机柜液冷。HPS/其他服务器的数量按工程假设分栏，需按真实厂商型号确认。</li><li>Core Pod 汇聚上层交换机、Border、存储与 Data Lake。未配置的设备不能由画布凭空生成；移动机柜不反向改变该层 BOM。</li><li>注意：这是机柜级概念布局，不是施工图。最终上电、消防、抗震、管路、冷负荷、走线、VCM 与厂商机架图需要工程复核。</li></ul></section>
      </div>
    `;
    // Dialog is required even before a layout is generated: bind() follows
    // initializeMarkup(), and must never be aborted by the empty-draft branch.
    if (!$('rlZoomDialog')) document.body.insertAdjacentHTML('beforeend', '<dialog id="rlZoomDialog" class="rl-dialog"><div class="rl-dialog-head"><h3>Rack Layout · 大图</h3><button class="icon-btn" data-layout-action="close-zoom" aria-label="关闭布局放大图">×</button></div><div id="rlZoomBody"></div></dialog>');
    if (!$('rlRackDetailDialog')) document.body.insertAdjacentHTML('beforeend', '<dialog id="rlRackDetailDialog" class="rl-dialog rl-rack-detail-dialog"><div class="rl-dialog-head"><h3>编辑机柜明细 · 设备清单与 U 位</h3><button class="icon-btn" type="button" data-layout-action="close-rack-detail" aria-label="关闭机柜明细编辑">×</button></div><div id="rlRackDetailBody"></div><div class="dialog-actions"><button class="btn btn-ghost btn-small" type="button" data-layout-action="recalc-rack-u">按当前设备清单重算 U 位</button><button class="btn btn-primary btn-small" type="button" data-layout-action="save-rack-detail">保存设备清单与 U 位</button><button class="btn btn-ghost btn-small" type="button" data-layout-action="close-rack-detail">取消</button></div></dialog>');
    const s = state.current?.settings;
    if (!s) return;
    if (isB300Layout()) {
      const overviewTitle = document.querySelector('.layout-overview .rl-card-head p');
      if (overviewTitle) overviewTitle.textContent = '按 SU / 行汇总，点击选择或拖动换行；详细图按实际房间尺寸绘制。';
      const gpuLegend = document.querySelector('.layout-overview .rl-legend span:first-child');
      if (gpuLegend) gpuLegend.textContent = 'HGX B300 · 按项目冷却';
      $('rlArchitectureNotes').innerHTML = '<h3>B300 RD / 项目参考与边界</h3><ul><li>HGX B300 按实际 8-GPU 节点与 SU 分组，不再把 GB300 整柜当作计算单位；冻结后的节点与设备数量是校验源。</li><li>计算柜密度可从参考液冷/风冷方案或 OEM 输入确定，IB 这种比例不是 RD 强制固定数，必须显式确认。</li><li>功率、U 位、PDU/回路与制冷降额来自项目/OEM 数据。图中标为估算的机柜与供电不会自动生成 RU、PDU、线缆和消防/散热施工图。</li><li>不自动继承 GB300 每机柜 2 TOR、每 HAC 7 行末 Leaf、每 HAC 4 CDU 的规定；B300 的管理分组按当前 BOM/RD sample 复核。</li><li>该页面是可编辑的前期概念落位规划，保存项目不代表机房与设备通过最终技术审查。</li></ul>';
    }
    $('rlRoomFields').innerHTML = [
      fieldMarkup('机房名称', 'roomName', 'text', s.roomName), fieldMarkup('区域 / 机房 ID', 'roomId', 'text', s.roomId),
      fieldMarkup('房间宽度 mm', 'widthMm', 'number', s.widthMm, 100), fieldMarkup('房间深度 mm', 'depthMm', 'number', s.depthMm, 100),
      fieldMarkup('单机柜宽 mm', 'widthMmPerRack', 'number', s.widthMmPerRack, 50), fieldMarkup('单机柜深 mm', 'depthMmPerRack', 'number', s.depthMmPerRack, 50),
      fieldMarkup('主通道宽 mm', 'aisleMm', 'number', s.aisleMm, 100), fieldMarkup('可用电力 MW', 'sitePowerMw', 'number', s.sitePowerMw, 0.1),
      fieldMarkup('液冷能力 MW', 'coolingMw', 'number', s.coolingMw ?? 25, 0.1),
      fieldMarkup('标准 U 数', 'ruin', 'number', s.ruin, 1), fieldMarkup('每行柜数上限', 'maxRacksPerRow', 'number', s.maxRacksPerRow, 1)
    ].join('');
  }

  function pointerId(evt) { return evt.clientX ? 1 : 0; }
  function pointToSvg(evt, svg) { const pt = svg.createSVGPoint(); pt.x = evt.clientX; pt.y = evt.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); }
  function figureUnder(evt) {
    const target = document.elementFromPoint(evt.clientX, evt.clientY)?.closest('[data-rack-id]');
    return target && !target.closest('#rlDetailed') ? target : null;
  }

  function onPointerDown(evt) {
    const target = evt.target.closest && evt.target.closest('[data-rack-id]');
    if (!target || evt.target.closest('#rlDetailed') || !evt.target.closest('#layoutStudio, #rlZoomDialog') || evt.button !== 0) return;
    state.drag = { id: target.dataset.rackId, x: evt.clientX, y: evt.clientY, target, moved: false, svg: target.closest('svg') };
    state.selected = target.dataset.rackId;
  }

  function onPointerMove(evt) {
    if (!state.drag) return;
    if (Math.hypot(evt.clientX - state.drag.x, evt.clientY - state.drag.y) > 6) state.drag.moved = true;
  }

  function onPointerUp(evt) {
    const drag = state.drag;
    if (!drag) return;
    state.drag = null;
    const target = figureUnder(evt);
    if (!drag.moved || !target || !drag.id || target.dataset.rackId === drag.id) {
      state.selected = drag.id;
      render();
      return;
    }
    const rowId = String(target.dataset.rackRow);
    const position = Number(target.dataset.rackPosition);
    const roomId = target.dataset.rackRoom;
    const groupId = target.dataset.haGroup || '';
    const rowIndex = target.dataset.haRowIndex === undefined || target.dataset.haRowIndex === '' ? null : Number(target.dataset.haRowIndex);
    const slotIndex = target.dataset.haSlotIndex === undefined || target.dataset.haSlotIndex === '' ? null : Number(target.dataset.haSlotIndex);
    const options = groupId && Number.isInteger(rowIndex) && Number.isInteger(slotIndex) ? { groupId, rowIndex, slotIndex } : {};
    try {
      const moved = global.LayoutModel.moveRack(state.current, drag.id, roomId, rowId, position, options);
      const placedRack = moved.racks.find((rack) => rack.id === drag.id);
      transaction(moved);
      toast(`已移动 ${drag.id} → ${placedRack?.rackCode || `${rowId} / ${position}`}；请查看校验`);
    } catch (error) { toast(error.message); }
  }

  function renderState() {
    const ready = !!state.current && !!state.sourceBom;
    const rec = !!state.current?.recommendation;
    $('layoutInputPanel').hidden = ready;
    $('layoutResultView').hidden = !ready;
    $('layoutResultView').classList.toggle('rl-recommendation-mode', rec);
    if ($('rlRecommendationBar')) {
      $('rlRecommendationTitle').textContent = rec ? '当前 BOM 推荐落位 · 规划基线' : '当前 GB300 机柜落位';
      $('rlRecommendationEyebrow').textContent = rec ? 'BOM RECOMMENDATION · NOT SITE SURVEY' : 'EDITABLE RACK PLAN';
      const gpu = state.current ? state.current.racks.filter(rack => rack.type === 'gpu').length : 0;
      const cdus = state.current ? state.current.racks.filter(rack => rack.type === 'cdu').length : 0;
      const hpsRacks = state.current ? state.current.racks.filter(rack => rack.type === 'hps').length : 0;
      const appRacks = state.current ? state.current.racks.filter(rack => rack.type === 'app').length : 0;
      const customRacks = state.current ? state.current.racks.filter(rack => rack.type === 'custom').length : 0;
      const totalRacks = state.current ? state.current.racks.length : 0;
      const upload = state.current?.upload;
      const sourceVersion = frozenVersion(state.sourceBomId);
      const sourceName = sourceVersion ? `冻结 BOM「${sourceVersion.name}」` : '当前实时 BOM';
      const sourceResult = state.sourceBom?.result || {};
      const hpsQty = sourceResult.converged?.hpsQty ?? 0;
      const appQty = sourceResult.converged?.appQty ?? 0;
      const siteCheck = rec ? state.current?.siteCheck : null;
      let siteSummary = '';
      if (siteCheck) {
        const checkSite = siteCheck.site || {};
        if (Array.isArray(checkSite.buildings)) {
          const checkRooms = checkSite.buildings.flatMap(building => building.rooms || []);
          const totalColumns = checkRooms.reduce((sum, room) => sum + (Number(room.columns) || 0), 0);
          siteSummary = ` 机房条件：${n(checkSite.buildings.length)} 个 DC / ${n(checkRooms.length)} 个 Room / 合计 ${n(totalColumns)} 列（按 Room 单独设置每列柜位与 U 高，${siteCheck.ok ? '满足 RD 要求' : '不满足 RD 要求'}）。`;
        } else {
          siteSummary = ` 机房条件：${n(checkSite.dataHallCount)} 个 Data Hall / 每 Hall ${n(checkSite.columnsPerHall)} 列 / 每列 ${n(checkSite.racksPerColumn)} 柜 / 机柜 U 高 ${n(checkSite.rackUHeight ?? 48)}U（${siteCheck.ok ? '满足 RD 要求' : '不满足 RD 要求'}）。`;
        }
      }
      const planRowLength = Number(state.current?.aislePlan?.rowLength) || 0;
      const rowCapacity = Number(state.current?.aislePlan?.rowCapacity) || planRowLength;
      const freeSlots = Math.max(0, rowCapacity - planRowLength);
      const capacityNote = freeSlots
        ? ` 机房每列 ${n(rowCapacity)} 个柜位：本规划使用 ${n(planRowLength)} 个 + ${n(freeSlots)} 个空闲柜位已标识（浅色“空闲柜位”不占 BOM，可后续编辑/扩容）。`
        : '';
      const freeMode = !!state.current?.freePlacement?.active;
      $('rlRecommendationSummary').textContent = freeMode
        ? `当前为上传的自由摆放布局（总 BOM 与落位设备清单已核对一致）：${n(gpu)} 个 GPU 柜 · 全部 ${n(totalRacks)} 柜；HPS ${n(hpsQty)} 台（${n(hpsRacks)} 柜）· 普通服务器 ${n(appQty)} 台（${n(appRacks)} 柜）${customRacks ? ` · 特殊物料 ${n(customRacks)} 柜` : ''} · CDU ${n(cdus)} 台（位置不排）。机柜可位于任意柜位，空闲位置保留。再次下载的 Excel 保留你当前的摆放，可继续调整上传。`
        : rec
        ? `来自${sourceName}：${n(gpu)} 个 GPU 柜 · 全部 ${n(totalRacks)} 柜 / ${n(state.current?.rows?.length || 0)} 行；HPS ${n(hpsQty)} 台（${n(hpsRacks)} 柜）· 普通服务器 ${n(appQty)} 台（${n(appRacks)} 柜）${customRacks ? ` · 特殊物料 ${n(customRacks)} 柜` : ''} · CDU ${n(cdus)} 台（位置不排）。基线尺寸 24,000×43,200mm（非现场实测）。${siteSummary}${capacityNote}下载竖放 Excel 后可将整台机柜（四字段）移到任意柜位/留空后上传；系统核对总 BOM 与落位设备清单一致即可应用。修改基线请点“按真实机房录入”。`
        : '当前为已生成 / 导入的机柜落位；竖放 Excel 可将整台机柜移到任意柜位后上传，系统按总 BOM 与落位设备清单核对。CDU 只计数量，不排位置。';
      if (upload) $('rlRecommendationSummary').textContent += ` 最近上传：${upload.fileName} · ${new Date(upload.uploadedAt).toLocaleString('zh-CN')}`;
    }
    renderBomSourceBar();
    renderSiteConditions();
    const siteBlocked = !!rec && state.current?.siteCheck && !state.current.siteCheck.ok;
    document.querySelectorAll('[data-layout-action="download-layout-xlsx"]').forEach((button) => {
      button.disabled = siteBlocked;
      button.title = siteBlocked ? '机房条件不满足 RD 要求，请先调整机房条件' : '';
    });
    document.querySelectorAll('[data-layout-action="save"], [data-layout-action="save-as"]').forEach((button) => {
      button.disabled = siteBlocked;
      button.title = siteBlocked ? '机房条件不满足 RD 要求，请先调整机房条件' : (rec ? '将当前推荐落位固化为正式项目：冻结当前 BOM 并建立规划基线 Data Hall（非现场实测）。' : '');
    });
    $('stepBom').classList.toggle('done', !!state.sourceBom);
    $('stepHall').classList.toggle('done', !!state.hall);
    $('stepPlace').classList.toggle('active', ready);
    updateBomCheckPanel();
    updateAssetRegisterPanel();
  }

  function bomOriginText(version, short) {
    if (!version) return '';
    if (global.BomVersions?.originLabel) return short ? global.BomVersions.originShort(version) : global.BomVersions.originLabel(version);
    return short ? 'BOM计算' : 'BOM 计算冻结';
  }

  function renderBomSourceBar() {
    const select = $('rlBomSourceSelect');
    if (!select) return;
    const currentValue = state.sourceBomId || '__live__';
    let versions = [];
    try { versions = global.BomVersions?.list?.().versions || []; } catch (error) { versions = []; }
    select.innerHTML = `<option value="__live__"${currentValue === '__live__' ? ' selected' : ''}>当前实时 BOM Studio（BOM计算 · 未冻结）</option>` + versions.map((v) => (
      `<option value="${esc(v.id)}"${v.id === currentValue ? ' selected' : ''}>冻结：${esc(v.name)} · 【${esc(bomOriginText(v, true))}】 · ${esc(v.profile || '')} · ${n(v.racks ?? 0)} 柜 · rev.${esc(v.generatorRevision ?? '')}</option>`
    )).join('');
    if (currentValue !== '__live__' && !versions.some((v) => v.id === currentValue)) select.value = '__live__';
    const version = frozenVersion(state.sourceBomId);
    const result = state.sourceBom?.result || {};
    const label = $('rlSourceLabel');
    const detail = $('rlSourceDetail');
    const originBadge = $('rlSourceOrigin');
    if (label) label.textContent = version ? `冻结 BOM「${version.name}」` : (state.sourceBomId ? `BOM 版本 ${state.sourceBomId}` : '当前实时 BOM Studio');
    if (originBadge) {
      const origin = version ? bomOriginText(version, false) : 'BOM计算 · 实时未冻结';
      originBadge.hidden = false;
      originBadge.textContent = origin;
      originBadge.dataset.origin = version?.origin || 'studio';
    }
    if (detail) {
      const specials = Array.isArray(result.specialMaterials) ? result.specialMaterials.length : 0;
      detail.textContent = version
        ? `来源：${bomOriginText(version, false)}${version.originDetail ? `（${version.originDetail}）` : ''} · rev.${version.generatorRevision ?? '—'} · ${n(result.arch?.racks ?? 0)} GPU 柜 / HPS ${n(result.converged?.hpsQty ?? 0)} 台 / 普通服务器 ${n(result.converged?.appQty ?? 0)} 台${specials ? ` / 特殊物料 ${specials} 类` : ''}`
        : '未冻结的 BOM Studio 实时结果；修改输入会同步推荐；正式落位建议先冻结 BOM 版本。';
    }
  }

  function rdColumnHint(count) {
    const num = Number(count);
    if (num === 11) return '（Quad-Plane 标准：Eth 1 + OOB 1 + NVL72 7 + SpX 2 = 11）';
    if (num === 12) return '（Dual-Plane 标准：Eth 1 + OOB 1 + NVL72 8 + SpX 2 = 12）';
    return '（按当前 BOM 的 RD 热通道块每列柜位；含 GPU 与网络支撑柜）';
  }

  function currentSiteRequirements() {
    if (state.current?.siteCheck?.requirements) return state.current.siteCheck.requirements;
    if (global.LayoutRecommendation && state.current) {
      try { return global.LayoutRecommendation.requirementsForLayout(state.current); } catch (error) { /* fallthrough */ }
    }
    return { blocks: 0, columns: 0, racksPerColumn: 11, blockDetails: [] };
  }

  function draftBuildingsFromSite(site, req) {
    if (site && Array.isArray(site.buildings) && site.buildings.length) {
      return site.buildings.map((building, index) => ({
        name: String(building?.name || '').trim() || `DC${index + 1}`,
        rooms: (Array.isArray(building?.rooms) ? building.rooms : []).map(room => ({
          name: room?.name ?? '',
          columns: room?.columns ?? '',
          racksPerColumn: room?.racksPerColumn ?? '',
          rackUHeight: room?.rackUHeight ?? ''
        }))
      }));
    }
    const count = Number.isInteger(Number(site?.dataHallCount)) && Number(site.dataHallCount) >= 1 ? Number(site.dataHallCount) : 1;
    const columns = site?.columnsPerHall ?? (Math.max(2, Number(req?.columns) || 2));
    const racksPerColumn = site?.racksPerColumn ?? (Math.max(1, Number(req?.racksPerColumn) || 11));
    const rackUHeight = site?.rackUHeight ?? 48;
    const dc1Rooms = Array.from({ length: count }, (_, index) => ({
      name: String(101 + index), columns, racksPerColumn, rackUHeight
    }));
    return [{ name: 'DC1', rooms: dc1Rooms }, { name: 'DC2', rooms: [] }];
  }

  function normalizeSiteDraftBuildings(input) {
    const source = Array.isArray(input?.buildings) ? input.buildings : [];
    return source.map((building, index) => ({
      name: String(building?.name || '').trim() || `DC${index + 1}`,
      rooms: (Array.isArray(building?.rooms) ? building.rooms : []).map(room => ({
        name: room?.name ?? '',
        columns: room?.columns ?? '',
        racksPerColumn: room?.racksPerColumn ?? '',
        rackUHeight: room?.rackUHeight ?? ''
      }))
    }));
  }

  function nextBuildingName(buildings) {
    const used = new Set((buildings || []).map(building => String(building?.name || '').trim().toLowerCase()));
    let number = 1;
    while (used.has(`dc${number}`)) number += 1;
    return `DC${number}`;
  }

  function readSiteDraftFromDom() {
    const host = $('rlSiteBuildings');
    if (!host) return null;
    const buildings = [...host.querySelectorAll('.rl-site-building')].map((section, index) => ({
      name: section.dataset.buildingName || `DC${index + 1}`,
      rooms: [...section.querySelectorAll('.rl-site-room')].map(card => {
        const value = field => card.querySelector(`[data-site-field="${field}"]`)?.value ?? '';
        return { name: value('name'), columns: value('columns'), racksPerColumn: value('racksPerColumn'), rackUHeight: value('rackUHeight') };
      })
    }));
    return { buildings };
  }

  function editableSiteDraft() {
    let buildings = [];
    if (state.siteDraft && Array.isArray(state.siteDraft.buildings)) buildings = normalizeSiteDraftBuildings(state.siteDraft);
    else if (state.siteDraft && state.siteDraft.dataHallCount !== undefined) buildings = normalizeSiteDraftBuildings({ buildings: draftBuildingsFromSite(state.siteDraft, currentSiteRequirements()) });
    else buildings = normalizeSiteDraftBuildings({ buildings: draftBuildingsFromSite(state.current?.siteConditions || {}, currentSiteRequirements()) });
    if (!buildings.length) buildings = normalizeSiteDraftBuildings({ buildings: draftBuildingsFromSite({ dataHallCount: 1 }, currentSiteRequirements()) });
    return { buildings };
  }

  function addSiteBuilding() {
    const draft = readSiteDraftFromDom() || editableSiteDraft();
    const buildings = normalizeSiteDraftBuildings(draft);
    const name = nextBuildingName(buildings);
    buildings.push({ name, rooms: [] });
    state.siteDraft = { buildings };
    renderState();
    render();
    toast(`已添加 ${name}；请为其添加 Room 并配置列数/每列柜位/U 高。`);
  }

  function removeSiteBuilding(buildingIndex) {
    const draft = readSiteDraftFromDom() || editableSiteDraft();
    const buildings = normalizeSiteDraftBuildings(draft);
    if (buildings.length <= 1) { toast('至少需要保留 1 个 DC。'); return; }
    const target = buildings[buildingIndex];
    if (!target) return;
    if (target.rooms.length && !confirm(`删除 ${target.name} 及其 ${target.rooms.length} 个 Room 配置？`)) return;
    buildings.splice(buildingIndex, 1);
    state.siteDraft = { buildings };
    renderState();
    render();
    toast(`已删除 ${target.name}`);
  }

  function addSiteRoom(buildingIndex) {
    const req = currentSiteRequirements();
    const draft = readSiteDraftFromDom() || editableSiteDraft();
    const buildings = normalizeSiteDraftBuildings(draft);
    const target = buildings[buildingIndex] || buildings[0];
    const existing = new Set((target.rooms || []).map(room => String(room.name || '').trim()));
    let number = 101;
    while (existing.has(String(number))) number += 1;
    const last = target.rooms && target.rooms.length ? target.rooms[target.rooms.length - 1] : null;
    target.rooms.push({
      name: String(number),
      columns: last ? last.columns : 4,
      racksPerColumn: last ? last.racksPerColumn : Math.max(1, Number(req.racksPerColumn) || 11),
      rackUHeight: last ? last.rackUHeight : 48
    });
    state.siteDraft = { buildings };
    renderState();
    render();
    toast(`已在 ${target.name} 下添加 Room ${number}；请设置列数/每列柜位/U 高后点击“应用机房结构并重新推荐”。`);
  }

  function removeSiteRoom(buildingIndex, roomIndex) {
    const draft = readSiteDraftFromDom() || editableSiteDraft();
    const buildings = normalizeSiteDraftBuildings(draft);
    const target = buildings[buildingIndex];
    if (!target || !target.rooms[roomIndex]) return;
    target.rooms.splice(roomIndex, 1);
    state.siteDraft = { buildings };
    renderState();
    render();
  }

  function renderSiteConditions() {
    const host = $('rlSiteConditionBar');
    if (!host) return;
    const rec = !!state.current?.recommendation;
    host.hidden = !rec;
    if (!rec) return;
    const req = state.current?.siteCheck?.requirements || currentSiteRequirements();
    const draft = editableSiteDraft();
    const idcName = $('rlProjectName')?.value?.trim() || state.project?.name || saveName() || '未命名项目';
    const idcNameEl = $('rlSiteIdcName');
    if (idcNameEl) idcNameEl.textContent = idcName;
    const buildingsHost = $('rlSiteBuildings');
    if (buildingsHost) {
      buildingsHost.innerHTML = draft.buildings.map((building, bi) => `
        <section class="rl-site-building" data-building-name="${esc(building.name)}" data-site-building-index="${bi}">
          <div class="rl-site-building-head">
            <div><strong>${esc(building.name)}</strong><span>${building.rooms.length ? `${n(building.rooms.length)} 个 Room` : '未配置 Room'}</span></div>
            <div class="rl-site-building-actions">
              <button class="btn btn-ghost btn-small" type="button" data-layout-action="add-site-room" data-building="${bi}">+ 添加 Room</button>
              ${draft.buildings.length > 1 ? `<button class="btn btn-ghost btn-small" type="button" data-layout-action="remove-site-building" data-building="${bi}">删除 DC</button>` : ''}
            </div>
          </div>
          ${building.rooms.length ? `<div class="rl-site-rooms">${building.rooms.map((room, ri) => `
            <div class="rl-site-room" data-site-room-index="${ri}">
              <label class="rl-field"><span>Room 名称</span><input data-site-field="name" value="${esc(room.name ?? '')}" placeholder="如 101" /></label>
              <label class="rl-field"><span>机柜列数（列）</span><input data-site-field="columns" type="number" min="2" step="1" inputmode="numeric" value="${esc(room.columns ?? '')}" /></label>
              <label class="rl-field"><span>每列柜位（柜/列）</span><input data-site-field="racksPerColumn" type="number" min="1" step="1" inputmode="numeric" value="${esc(room.racksPerColumn ?? '')}" /></label>
              <label class="rl-field"><span>机柜 U 高（U）</span><input data-site-field="rackUHeight" type="number" min="48" step="1" inputmode="numeric" value="${esc(room.rackUHeight ?? '')}" placeholder="48 / 52 / 56 / 60" /></label>
              <button class="btn btn-ghost btn-small rl-site-room-remove" type="button" data-layout-action="remove-site-room" data-building="${bi}" data-room="${ri}">删除</button>
            </div>`).join('')}</div>` : `<p class="rl-site-empty">暂无 Room，点击“+ 添加 Room”定义 ${esc(building.name)} 下的 Room。</p>`}
        </section>`).join('');
    }
    const check = state.current?.siteCheck;
    const status = $('rlSiteConditionStatus');
    const out = $('rlSiteConditionResult');
    if (!check) {
      if (status) { status.textContent = '未核对'; status.className = 'rl-site-status'; }
      if (out) out.innerHTML = '';
      return;
    }
    const ok = !!check.ok;
    if (status) {
      status.textContent = ok ? '满足 RD 要求' : '机房条件不满足';
      status.className = `rl-site-status ${ok ? 'ok' : 'fail'}`;
    }
    const checkReq = check.requirements || req;
    const cap = check.capacity || {};
    const lines = [];
    lines.push(`<p class="rl-site-req">当前 BOM 共需 <strong>${n(checkReq.blocks || 0)}</strong> 个热通道块 / <strong>${n(checkReq.columns || 0)}</strong> 列；RD 每个热通道块由左右 2 列共享 1 个热通道，每列至少 <strong>${n(checkReq.racksPerColumn || 0)}</strong> 个柜位${esc(rdColumnHint(checkReq.racksPerColumn))}。</p>`);
    if (!ok) {
      lines.push(`<div class="rl-site-errors"><strong>机房条件不满足 RD 要求：</strong><ul>${(check.errors || []).map(item => `<li>${esc(item.text)}</li>`).join('')}</ul></div>`);
    } else {
      const buildingCount = Array.isArray(check.site?.buildings) ? check.site.buildings.length : 1;
      const roomCount = check.distribution?.length || 0;
      const usableColumns = cap.totalUsableColumns != null ? cap.totalUsableColumns : (cap.capacityBlocks != null ? cap.capacityBlocks * 2 : 0);
      lines.push(`<p class="rl-site-ok-line">按当前条件：<strong>${n(buildingCount)}</strong> 个 DC / <strong>${n(roomCount)}</strong> 个 Room，合计可容纳 <strong>${n(cap.capacityBlocks || 0)}</strong> 个热通道块（${n(usableColumns)} 列）；当前 BOM 需要 ${n(checkReq.blocks)} 个热通道块 / ${n(checkReq.columns)} 列需求${cap.unusedBlocks ? `（余量 ${n(cap.unusedBlocks)} 块保留为空闲列位/柜位）` : ''}。</p>`);
      if (Array.isArray(check.distribution) && check.distribution.length) {
        lines.push(`<div class="rl-site-distribution"><strong>落位参考分配（按 Room 顺序依次分配；每块占 2 列；每个 Room 排号从 A 排重新开始）：</strong><ul>${check.distribution.map(hall => {
          const name = hall.buildingName && hall.roomName ? `${hall.buildingName} / ${hall.roomName}` : hall.hallCode;
          const roomSpec = hall.racksPerColumn ? ` / 每列 ${n(hall.racksPerColumn)} 柜 / U 高 ${n(hall.rackUHeight)}U` : '';
          const available = hall.availableColumns ? ` / 配置 ${n(hall.availableColumns)} 列${hall.availableColumns > hall.columns ? `（空闲 ${n(hall.availableColumns - hall.columns)} 列）` : ''}` : '';
          return `<li>${esc(name)}：${n(hall.blocks)} 块 / ${n(hall.columns)} 列${available}${roomSpec} / ${n(hall.racks || 0)} 柜${hall.rowRange ? `（排号 ${esc(hall.rowRange)}）` : ''}${hall.blockIds.length ? `（${hall.blockIds.map(id => esc(id)).join('、')}）` : '（不布置热通道块）'}</li>`;
        }).join('')}</ul></div>`);
      }
    }
    if (check.warnings?.length) {
      lines.push(`<div class="rl-site-warnings"><strong>机房条件提示：</strong><ul>${check.warnings.map(item => `<li>${esc(item.text)}</li>`).join('')}</ul></div>`);
    }
    let sourceNote;
    if (state.siteSource === 'default') {
      sourceNote = '当前按当前 BOM 的最小 RD 基线自动填入（DC1 / Room 101）；请按实际项目修改 DC 下 Room 及每个 Room 的列数、每列柜位、U 高后点击「应用机房结构并重新推荐」。';
    } else if (state.siteSource === 'attempt') {
      sourceNote = ok
        ? '当前按本次填写的机房结构核对（尚未保存）；点击「应用机房结构并重新推荐」保存并更新落位参考分配。'
        : '以上为本次填写的机房结构；存在不满足项，未保存为默认条件，请修改后重试。';
    } else if (!ok && state.siteSource === 'saved') {
      sourceNote = '以上为已保存的机房结构；对当前 BOM 不满足，未生成可下载/保存的合规推荐，请按不满足项修改后重试。';
    } else {
      sourceNote = '以上为已保存的机房结构；修改后点击「应用机房结构并重新推荐」生效。';
    }
    lines.push(`<p class="rl-site-source">${esc(sourceNote)}</p>`);
    if (out) out.innerHTML = lines.join('');
  }

  function applySiteConditions() {
    if (!state.current?.recommendation) throw new Error('当前不是 BOM 推荐落位，无法应用机房条件。');
    const entry = readSiteDraftFromDom();
    if (!entry || !Array.isArray(entry.buildings) || !entry.buildings.length) throw new Error('未找到机房结构表单，请刷新页面重试。');
    // Keep the BOM source dropdown and site conditions in one action: if the
    // user picked another BOM without clicking "使用该 BOM 重新推荐", apply that
    // selected source first so site re-validation never falls back to the old BOM.
    const selectValue = $('rlBomSourceSelect')?.value || '';
    const currentId = state.sourceBomId || '__live__';
    if (selectValue && selectValue !== currentId) {
      if (selectValue === '__live__') {
        useLiveBom();
      } else {
        const version = frozenVersion(selectValue);
        if (!version) throw new Error('选择的冻结 BOM 版本不存在或已损坏');
        useFrozenVersion(version);
      }
    }
    const result = currentSourceResult();
    if (!result?.valid) throw new Error('当前没有有效的 BOM 来源，无法核对机房条件。');
    if (!state.current?.recommendation) throw new Error('当前 BOM 来源未能生成推荐落位，无法应用机房条件。');
    const requirements = global.LayoutRecommendation.requirementsForLayout(state.current);
    const check = global.LayoutRecommendation.evaluateSite(entry, requirements);
    state.current.columnRackCounts = {};
    resetManualUStarts(state.current);
    global.LayoutRecommendation.attachSite(state.current, check.site, check);
    if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(state.current);
    if (check.ok) {
      global.LayoutRecommendation.saveSite(check.site);
      state.siteSource = 'user';
      state.siteDraft = null;
    } else {
      state.siteSource = 'attempt';
      state.siteDraft = entry;
    }
    const updatedBomDiff = computeBomDiff(state.current);
    state.positionBomCheck = Object.assign({}, updatedBomDiff, { action: '机房结构 / 机柜落位更新', at: new Date().toISOString() });
    state.rackLayoutBomCheck = null;
    renderState();
    render();
    const sourceLabel = state.sourceBomId ? '所选冻结 BOM' : '当前实时 BOM';
    toast(check.ok ? `机房结构满足 RD 要求，已按${sourceLabel}更新落位参考分配` : '机房结构不满足 RD 要求，请查看不满足项');
  }

  function refreshSourceVersions(selectedId) {
    if ($('layoutBomVersion')) {
      const index = global.BomVersions.list();
      const defaultId = selectedId || state.sourceBomId || '';
      $('layoutBomVersion').innerHTML = '<option value="">请选择已冻结的 BOM…</option>' + index.versions.map((v) => {
        const platform = v.result?.input?.platform || v.input?.platform;
        const scale = platform === 'b300' ? `${n(v.result?.arch?.servers)} HGX节点` : `${n(v.racks)} 柜`;
        return `<option value="${esc(v.id)}" ${v.id === defaultId ? 'selected' : ''}>${esc(v.name)} · 【${esc(bomOriginText(v, true))}】 · ${esc(v.profile)} · ${scale} · rev.${esc(v.generatorRevision)}</option>`;
      }).join('');
      if (selectedId) $('layoutBomVersion').value = selectedId;
    }
    renderBomSourceBar();
  }

  function chooseBom() {
    const id = $('layoutBomVersion').value;
    if (!id) throw new Error('请先在 BOM Studio 冻结一个 BOM 版本');
    const version = global.BomVersions.get(id);
    state.sourceBom = version;
    state.sourceBomId = id;
    const platform = version.result.input.platform;
    const scale = platform === 'b300' ? `${n(version.result.arch.servers)} HGX 节点` : `${n(version.result.arch.racks)} 柜`;
    $('bomSourceSummary').textContent = `${version.name} · ${bomOriginText(version, false)} · ${version.profile} · ${scale} / ${n(version.result.arch.gpus)} GPU · 工作修订 ${version.generatorRevision} · 已冻结`;
    renderState();
  }

  function currentSourceResult() {
    return state.sourceBom?.result || api()?.getResult() || null;
  }

  function useFrozenVersion(version) {
    if (!version || !version.result?.valid) throw new Error('该 BOM 版本无效或已不存在');
    if (unsupportedPlatform(version.result)) throw new Error('当前推荐落位只支持 GB300 BOM；请选择 GB300 冻结版本或使用实时 BOM');
    setActiveBomChoice(version.id);
    state.manualEntry = false;
    showRecommendation(version.result, { sourceVersion: version });
    refreshSourceVersions(version.id);
    toast(`已使用${bomOriginText(version, false)}版本「${version.name}」生成推荐落位`);
  }

  function useLiveBom() {
    const result = api()?.getResult();
    if (!result?.valid) throw new Error('当前 BOM 尚无效，请先在 BOM Studio 修正输入');
    if (unsupportedPlatform(result)) throw new Error('当前推荐落位只支持 GB300 BOM');
    setActiveBomChoice('__live__');
    state.manualEntry = false;
    showRecommendation(result, { sourceVersion: null });
    refreshSourceVersions();
    toast('已使用当前实时 BOM Studio 结果生成推荐落位');
  }

  function clearBomVersions() {
    const versions = global.BomVersions?.list?.().versions || [];
    if (!versions.length) { toast('当前没有可清空的冻结 BOM 版本。'); return; }
    if (!confirm(`清空全部 ${versions.length} 个冻结 BOM 版本？\n清空后会回到当前实时 BOM Studio；已保存项目在重新打开时会自动生成“导入项目快照”作为来源，不会丢失项目。`)) return;
    const removed = global.BomVersions.clearAll();
    const currentResult = state.sourceBom?.result;
    state.sourceBom = null;
    state.sourceBomId = null;
    if (!state.current?.recommendation && currentResult?.valid && state.hall) {
      const snapshot = global.BomVersions.create(currentResult, `${state.project?.name || saveName()} · 项目源快照`, null, { origin: 'import' });
      state.sourceBom = snapshot;
      state.sourceBomId = snapshot.id;
      if (state.current) state.current.sourceBomId = snapshot.id;
      if (state.project) state.project.sourceBomId = snapshot.id;
      refreshSourceVersions();
      renderState();
      render();
    } else {
      const live = api()?.getResult();
      try {
        if (live?.valid && !unsupportedPlatform(live) && state.current?.recommendation) {
          useLiveBom();
        } else {
          refreshSourceVersions();
          renderState();
          render();
        }
      } catch (error) {
        refreshSourceVersions();
        renderState();
        render();
      }
    }
    toast(`已清空旧版 BOM 版本数据，当前保留有效项目来源/实时 BOM`);
  }

  function deleteBomVersion() {
    const resultVisible = !!($('layoutResultView') && !$('layoutResultView').hidden);
    let id = '';
    if (resultVisible) {
      const selected = $('rlBomSourceSelect')?.value || '';
      id = selected && selected !== '__live__' ? selected : (state.sourceBomId || '');
    } else {
      id = $('layoutBomVersion')?.value || state.sourceBomId || '';
    }
    if (!id || id === '__live__') {
      toast('请先在下拉列表选择一个冻结 BOM 版本（实时 BOM 不保存版本，不可删除）。');
      return;
    }
    let version = null;
    try { version = global.BomVersions.get(id); } catch (error) { version = null; }
    if (!version) { toast('所选 BOM 版本不存在或已删除'); refreshSourceVersions(); return; }
    const usedBy = [];
    for (const record of (global.ProjectStore?.list?.().records || [])) {
      try {
        const project = global.ProjectStore.load(record.id);
        if (project && project.sourceBomId === id) usedBy.push(project.name);
      } catch (error) { /* ignore unreadable unrelated project */ }
    }
    if (usedBy.length) {
      toast(`BOM 版本「${version.name}」已被项目「${usedBy[0]}」引用，不能删除；请保留该版本或先在项目中切换来源。`);
      return;
    }
    const originText = bomOriginText(version, false);
    if (!confirm(`删除冻结 BOM 版本「${version.name}」（${originText}）？\n删除后该版本会从“切换 BOM 来源”列表中移除，且不可恢复。`)) return;
    if (!global.BomVersions.remove(id)) throw new Error('删除失败，请检查浏览器存储权限');
    if (state.sourceBomId === id) {
      const remaining = global.BomVersions.list().versions || [];
      const live = api()?.getResult();
      state.sourceBom = null;
      state.sourceBomId = null;
      try {
        if (live?.valid && !unsupportedPlatform(live)) {
          useLiveBom();
        } else if (remaining.length) {
          const nextVersion = global.BomVersions.get(remaining[0].id);
          useFrozenVersion(nextVersion);
        } else {
          refreshSourceVersions();
          renderState();
          render();
        }
      } catch (error) {
        refreshSourceVersions();
        renderState();
        render();
      }
    } else {
      refreshSourceVersions();
      renderState();
      render();
    }
    toast(`已删除 BOM 版本「${version.name}」`);
  }

  function applyBomSourceFromSelect() {
    const value = $('rlBomSourceSelect')?.value || '';
    if (!value) throw new Error('请选择 BOM 来源');
    if (value === '__live__') { useLiveBom(); return; }
    const version = frozenVersion(value);
    if (!version) throw new Error('选择的冻结 BOM 版本不存在或已损坏');
    useFrozenVersion(version);
  }

  function onBomFrozen(versionOrId) {
    const version = typeof versionOrId === 'string' ? frozenVersion(versionOrId) : versionOrId;
    if (!version || !version.result?.valid) return;
    setActiveBomChoice(version.id);
    if (!state.initialized) return;
    refreshSourceVersions(version.id);
    if (!unsupportedPlatform(version.result)) {
      showRecommendation(version.result, { sourceVersion: version });
    } else {
      renderState();
    }
  }

  function adjustmentTemplateRows(result) {
    const arch = result.arch || {};
    const compute = result.compute || {};
    const converged = result.converged || {};
    const oob = result.oob || {};
    const border = converged.border || {};
    const switchModel = result.networkType === 'ib' ? 'Q3400' : String(result.input?.switchModel || 'SN5610');
    const sharedCore = Math.max(Number(converged.ciCore || 0), Number(converged.hpsCore || 0));
    const oobPod = Number(oob.coreLeaf || 0) + Number(oob.corePodLeaf || 0);
    const hpsSpec = String(converged.hpsSpec?.label || result.input?.hpsPortForm || 'HPS 服务器');
    const appSpec = String((Array.isArray(converged.appGroups) ? converged.appGroups[0]?.spec?.label : '') || '普通服务器');
    const rows = [
      ['gpu_rack', 'GPU 整柜（GB300 NVL72）', 'GB300 NVL72', Number(arch.racks || 0), 1, 135, 48, 'GPU', '必填且≥1；GB300 机柜固定 48U；修改后 GPU 总数=柜数×72，HAC 数重算'],
      ['compute_leaf', '计算网 Leaf', switchModel, Number(compute.leaves || 0), 8, 2.2, 2, '计算 Leaf', ''],
      ['compute_spine', '计算网 Spine', switchModel, Number(compute.spines || 0), 8, 2.2, 2, '计算 Spine', ''],
      ['compute_superspine', 'SuperSpine / Core', switchModel, Number(compute.superspines || 0), 8, 2.2, 2, 'SuperSpine', ''],
      ['ci_leaf', '融合 CI Leaf', 'SN5610', Number(converged.ciLeaf || 0), 8, 2.75, 2, '融合 CI Leaf', ''],
      ['ci_spine', '融合 CI Spine', 'SN5610', Number(converged.ciSpine || 0), 8, 2.75, 2, '融合 CI Spine', ''],
      ['shared_core', '共享 Core（CI/HPS 共用）', 'SN5610', sharedCore, 8, 2.75, 2, 'Shared Core', '同时写入 CI Core 与 HPS Core'],
      ['hps_leaf', 'HPS Leaf', 'SN5610', Number(converged.hpsLeaf || 0), 8, 2.75, 2, 'HPS Leaf', ''],
      ['hps_spine', 'HPS Spine', 'SN5610', Number(converged.hpsSpine || 0), 8, 2.75, 2, 'HPS Spine', ''],
      ['control_leaf', 'Control Leaf', 'SN5610', Number(converged.cpLeaf || 0), 8, 2.75, 2, 'Control Leaf', ''],
      ['control_spine', 'Control Spine', 'SN5610', Number(converged.cpSpine || 0), 8, 2.75, 2, 'Control Spine', ''],
      ['oob_leaf', 'OOB 管理 Leaf', 'SN2201', Number(oob.suMgmtLeaf || 0), 8, 0.5, 1, 'OOB Leaf', ''],
      ['oob_spine', 'OOB Spine', 'SN4700', Number(oob.oobSpine || 0), 8, 1.5, 1, 'OOB Spine', ''],
      ['oob_core', 'OOB Core', 'SN5610', Number(oob.oobCore || 0), 8, 2.2, 2, 'OOB Core', ''],
      ['oob_for_oob', 'OOB for OOB', 'SN2201/SN4700', Number(oob.oobForOob || 0), 8, 1, 1, 'OOB for OOB', ''],
      ['oob_core_pod', '其他 OOB Core Pod Leaf', 'SN2201', oobPod, 8, 0.5, 1, 'OOB Core Pod Leaf', '对应 oob.coreLeaf / corePodLeaf 合计'],
      ['border_lease', '专线 Border Leaf', 'SN5610', Number(border.lease || 0), 8, 2.2, 2, 'Border Leaf 专线', ''],
      ['border_internet', '互联网 Border Leaf', 'SN4700', Number(border.internet || 0), 8, 1.5, 1, 'Border Leaf 互联网', ''],
      ['firewall', 'Firewall', 'Firewall', Number(border.firewall || 0), 8, 1, 1, 'Firewall', ''],
      ['hps_server', 'HPS 服务器', hpsSpec, Number(converged.hpsQty || 0), 16, 1.25, 2, 'HPS 服务器', '修改后更新 hpsQty；按 16 台/柜规划'],
      ['app_server', '普通服务器', appSpec, Number(converged.appQty || 0), 16, 1.125, 2, '普通服务器', '修改后更新 appQty，多类型会合并为单组'],
      ['special', '特殊物料（示例，可复制多行）', '示例型号', 0, 1, 0, 1, '特殊设备', '仅 category=special 生效：qty>0 时按每柜 per_rack 台生成特殊物料机柜']
    ];
    return { headers: ['category', 'name', 'model', 'qty', 'per_rack', 'power_kw', 'u_height', 'role', 'notes'], rows };
  }

  function downloadBomAdjustTemplate() {
    const result = currentSourceResult();
    if (!result || !result.valid) { toast('当前没有可用的 BOM 来源，请先生成或选择 BOM 版本'); return; }
    if (!global.XLSXWriter) { toast('Excel 导出组件尚未加载，请稍后重试'); return; }
    try {
      const C = (value, style = 'value') => global.XLSXWriter.dataCell(value, global.XLSXWriter.NS[style]);
      const { headers, rows } = adjustmentTemplateRows(result);
      const dataRows = [headers.map((value) => C(value, 'header'))];
      rows.forEach((row) => dataRows.push(row.map((value, index) => C(value, index === 0 ? 'accent' : (row[0] === 'special' ? 'warning' : 'value')))));
      const notes = [
        ['Rack 布局 · BOM 调整模板说明'],
        [''],
        ['1. 下载后编辑 BOM调整 工作表：标准分类只修改 qty（数量）；保持 category 代码不变。'],
        ['2. 需要新增特殊物料机柜：复制 category=special 的示例行，填写 name、model、qty、per_rack、power_kw、u_height、role。'],
        ['3. 标准分类代码：gpu_rack、compute_leaf、compute_spine、compute_superspine、ci_leaf、ci_spine、shared_core、hps_leaf、hps_spine、control_leaf、control_spine、oob_leaf、oob_spine、oob_core、oob_for_oob、oob_core_pod、border_lease、border_internet、firewall、hps_server、app_server、special。'],
        ['4. 上传后会生成一条来源为“上传版本 · BOM调整”的冻结 BOM（名称加“· 物料调整”，同名不同内容自动追加（2）等编号），并自动按它重新生成推荐落位；原冻结版本保持不变；不需要的版本可在“切换 BOM 来源”旁删除。'],
        ['5. special 行按每柜 per_rack 台生成「特殊物料机柜」：台数=qty，单台功率=power_kw，单台 U 高=u_height；额定功率=台数×功率，需求 U=台数×U高。'],
        ['6. 以上数量为规划口径，确认后进入推荐落位仍需按页面校验结果复核；可随时用顶部“切换 BOM 来源”回到原版本或实时 BOM。']
      ];
      const bytes = global.XLSXWriter.makeWorkbook([
        {
          name: 'BOM调整', widths: [18, 28, 20, 10, 10, 12, 10, 18, 48], rows: dataRows,
          orientation: 'landscape', frozen: 1
        },
        {
          name: '说明', widths: [110], rows: notes.map((row) => row.map((value) => C(value, row[0] === 'Rack 布局 · BOM 调整模板说明' ? 'title' : 'wrap')))
        }
      ], {
        title: `${safeFile()} · BOM 调整模板`,
        description: 'Rack 布局 BOM 调整模板：修改数量或追加特殊物料后上传，用于重新生成推荐落位。',
        generatedAt: new Date().toISOString()
      });
      download(bytes, XLSX_MIME, `${safeFile()}_BOM调整模板.xlsx`);
      toast('已下载 BOM 调整模板：修改数量或新增特殊物料后上传即可重新推荐落位');
    } catch (error) {
      toast(`BOM 调整模板生成失败：${error.message || error}`);
    }
  }

  function parseBomAdjustmentWorkbook(workbook) {
    const utils = global.XLSX.utils;
    const sheetName = workbook.SheetNames.find((name) => /^bom\s*调整$/i.test(String(name).trim()))
      || workbook.SheetNames.find((name) => /bom\s*调整/i.test(String(name)))
      || workbook.SheetNames[0];
    if (!sheetName) throw new Error('BOM 调整表中没有工作表');
    const rows = utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: true });
    const normalize = (value) => String(value ?? '').trim().toLowerCase().replace(/[\s_\-()（）/]/g, '');
    const aliases = {
      category: ['category', 'code', '类别', '分类', '分类代码'],
      name: ['name', '名称', '分类名称', '物料名称'],
      model: ['model', '型号', '型号规格'],
      qty: ['qty', 'quantity', '数量'],
      per_rack: ['perrack', '每柜台数', '每柜数量'],
      power_kw: ['powerkw', '单台功率kw', '单台功率', '功率kw', '功率'],
      u_height: ['uheight', 'u高', 'u高台', 'u位', 'u高每台'],
      role: ['role', '角色', '设备角色'],
      notes: ['notes', 'note', '备注', '说明']
    };
    const reverse = {};
    Object.entries(aliases).forEach(([field, list]) => list.forEach((alias) => { reverse[normalize(alias)] = field; }));
    let headerIndex = -1;
    let columns = {};
    for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
      const map = {};
      (rows[i] || []).forEach((cell, index) => {
        const field = reverse[normalize(cell)];
        if (field && map[field] === undefined) map[field] = index;
      });
      if (map.category !== undefined && map.qty !== undefined) { headerIndex = i; columns = map; break; }
    }
    if (headerIndex < 0) throw new Error('未识别到 BOM 调整表头（需要 category/类别 与 qty/数量 列）；请重新下载 BOM 调整模板。');
    const entries = [];
    const read = (row, field) => columns[field] === undefined ? '' : (row[columns[field]] ?? '');
    for (let i = headerIndex + 1; i < rows.length; i += 1) {
      const row = rows[i] || [];
      if (!row.some((value) => String(value ?? '').trim() !== '')) continue;
      const category = String(read(row, 'category')).trim().toLowerCase();
      if (!category) continue;
      entries.push({
        row: i + 1,
        category,
        name: String(read(row, 'name')).trim(),
        model: String(read(row, 'model')).trim(),
        qty: read(row, 'qty'),
        per_rack: read(row, 'per_rack'),
        power_kw: read(row, 'power_kw'),
        u_height: read(row, 'u_height'),
        role: String(read(row, 'role')).trim(),
        notes: String(read(row, 'notes')).trim()
      });
    }
    if (!entries.length) throw new Error('BOM 调整表没有数据行；请修改模板后重新上传。');
    return entries;
  }

  function applyBomAdjustments(baseResult, entries) {
    const result = clone(baseResult);
    result.arch = result.arch || {};
    result.compute = result.compute || {};
    result.converged = result.converged || {};
    result.converged.border = result.converged.border || {};
    result.oob = result.oob || {};
    const allowed = new Set([
      'gpu_rack', 'compute_leaf', 'compute_spine', 'compute_superspine', 'ci_leaf', 'ci_spine', 'shared_core',
      'hps_leaf', 'hps_spine', 'control_leaf', 'control_spine', 'oob_leaf', 'oob_spine', 'oob_core', 'oob_for_oob',
      'oob_core_pod', 'border_lease', 'border_internet', 'firewall', 'hps_server', 'app_server'
    ]);
    const seen = {};
    const specials = [];
    const parseQty = (entry, allowZero) => {
      const raw = String(entry.qty ?? '').trim();
      if (!raw) throw new Error(`第 ${entry.row} 行缺少数量 qty`);
      const qty = Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty < 0 || qty > 100000) {
        throw new Error(`第 ${entry.row} 行数量必须是非负整数（当前：${entry.qty}）`);
      }
      if (!allowZero && qty < 1) throw new Error(`第 ${entry.row} 行数量必须大于 0`);
      return qty;
    };
    for (const entry of entries) {
      const category = String(entry.category || '').trim().toLowerCase();
      if (category === 'special' || category === '特殊物料' || category === '特殊物料机柜') {
        const qty = parseQty(entry, true);
        if (!qty) continue;
        const name = String(entry.name || '').trim();
        const model = String(entry.model || '').trim();
        if (!name && !model) throw new Error(`第 ${entry.row} 行特殊物料缺少 name 或 model`);
        const perRack = Number(entry.per_rack);
        const power = Number(entry.power_kw === '' ? 0 : entry.power_kw);
        const uHeight = Number(entry.u_height === '' ? 1 : entry.u_height);
        if (!Number.isInteger(perRack) || perRack < 1) throw new Error(`第 ${entry.row} 行 special 的 per_rack 必须为正整数`);
        if (!Number.isFinite(power) || power < 0) throw new Error(`第 ${entry.row} 行 special 的 power_kw 必须为非负数`);
        if (!Number.isFinite(uHeight) || uHeight < 1) throw new Error(`第 ${entry.row} 行 special 的 u_height 必须为正数`);
        specials.push({
          name: name || model,
          model: model || name,
          role: String(entry.role || '特殊物料').trim() || '特殊物料',
          qty,
          perRack: Math.min(500, perRack),
          powerKw: power,
          uHeight: Math.max(1, Math.round(uHeight))
        });
        continue;
      }
      if (!allowed.has(category)) throw new Error(`第 ${entry.row} 行分类代码无效：${entry.category}`);
      const qty = parseQty(entry, category !== 'gpu_rack');
      if (category === 'gpu_rack' && qty < 1) throw new Error(`第 ${entry.row} 行 GPU 柜数必须≥1`);
      seen[category] = qty;
    }
    const input = Object.assign({}, baseResult.input || {});
    const architectureOverrides = Object.assign({}, baseResult.architectureOverrides || {});
    if ('gpu_rack' in seen) input.racks = seen.gpu_rack;
    if ('hps_server' in seen) input.hpsServers = seen.hps_server;
    if ('app_server' in seen) {
      const groups = Array.isArray(baseResult.converged?.appGroups) ? baseResult.converged.appGroups : [];
      const originalTotal = groups.reduce((sum, group) => sum + Number(group.qty || 0), 0);
      if (seen.app_server !== originalTotal) {
        const first = Array.isArray(input.appServerGroups) && input.appServerGroups[0] ? input.appServerGroups[0] : null;
        const form = first?.form || input.appPortForm || '200Gx2';
        input.appServerGroups = seen.app_server > 0 ? [{ form, qty: seen.app_server }] : [];
        input.appServers = seen.app_server;
      }
    }
    const overrideFields = {
      compute_leaf: 'computeLeaf', compute_spine: 'computeSpine', compute_superspine: 'superSpine',
      ci_leaf: 'ciLeaf', ci_spine: 'ciSpine', shared_core: 'ciCore', hps_leaf: 'hpsLeaf', hps_spine: 'hpsSpine',
      control_leaf: 'controlLeaf', control_spine: 'controlSpine', oob_leaf: 'oobMgmtLeaf', oob_core: 'oobCore',
      oob_core_pod: 'oobCorePodLeaf', oob_for_oob: 'oobForOob', border_lease: 'borderLease', border_internet: 'borderInternet', firewall: 'borderFirewall'
    };
    Object.keys(overrideFields).forEach((category) => {
      if (category in seen) architectureOverrides[overrideFields[category]] = seen[category];
    });
    if ('oob_spine' in seen) {
      const other = Number(baseResult.oob?.otherSpine) || 0;
      architectureOverrides.oobOtherSpine = other;
      architectureOverrides.oobSpine = Math.max(0, seen.oob_spine - other);
    }
    if (Object.keys(architectureOverrides).length) input.architectureOverrides = architectureOverrides;
    else delete input.architectureOverrides;
    const isIb = String(baseResult.networkType || input.networkType || '').toLowerCase() === 'ib';
    const engine = isIb ? global.BOMEngineIB : global.BOMEngine;
    if (!engine || typeof engine.calculate !== 'function') throw new Error('BOM 引擎不可用，无法重新计算 BOM 调整');
    const recalculated = engine.calculate(input);
    if (!recalculated || !recalculated.valid) {
      const reason = (recalculated && Array.isArray(recalculated.errors) && recalculated.errors[0]) || '调整后的 BOM 未通过校验';
      throw new Error('调整后的 BOM 无效：' + reason);
    }
    recalculated.networkType = baseResult.networkType || recalculated.networkType || input.networkType || (isIb ? 'ib' : 'roce');
    let maxRevision = Number(baseResult.revision) || 0;
    try {
      for (const item of (global.BomVersions?.list?.().versions || [])) maxRevision = Math.max(maxRevision, Number(item.generatorRevision) || 0);
    } catch (error) { /* revision lookup is best effort */ }
    try { maxRevision = Math.max(maxRevision, Number(api()?.getResult?.()?.revision) || 0); } catch (error) { /* ignore */ }
    recalculated.revision = maxRevision + 1;
    if ('shared_core' in seen) recalculated.converged.hpsCore = seen.shared_core;
    if ('oob_core_pod' in seen) {
      recalculated.oob.corePodLeaf = 0;
      recalculated.oob.coreLeaf = seen.oob_core_pod;
    }
    const signature = { counts: {}, specials };
    Object.keys(seen).sort().forEach((key) => { signature.counts[key] = seen[key]; });
    recalculated.specialMaterials = specials;
    recalculated.adjustmentSignature = JSON.stringify(signature);
    if (specials.length) recalculated.notes = (recalculated.notes || []).concat([{ title: '特殊物料调整', body: specials.map((item) => `${item.name}（${item.model}）${item.qty} 台 / 每柜 ${item.perRack} 台 / ${item.powerKw} kW / ${item.uHeight}U`).join('；') }]);
    return recalculated;
  }

  function bomListDefaultDraft(fmt) {
    const value = fmt || {};
    const inputs = value.inputs && typeof value.inputs === 'object' ? value.inputs : {};
    const appGroup = Array.isArray(inputs.appServerGroups) && inputs.appServerGroups[0] ? inputs.appServerGroups[0] : {};
    return {
      platform: value.platform || inputs.platform || '',
      networkType: value.network_type || inputs.networkType || '',
      racks: value.racks ?? inputs.racks ?? '',
      hpsServers: value.hps_servers ?? inputs.hpsServers ?? '',
      hpsPortForm: value.hps_port_form || inputs.hpsPortForm || '400Gx2',
      appServers: value.app_servers ?? inputs.appServers ?? appGroup.qty ?? '',
      appPortForm: value.app_port_form || inputs.appPortForm || appGroup.form || '200Gx2',
      switchModel: value.switch_model || inputs.switchModel || 'SN5610'
    };
  }

  function bomListFieldResolved(draft, field) {
    if (!draft) return false;
    if (field === 'platform') return draft.platform === 'gb300';
    if (field === 'networkType') return ['ib', 'roce'].includes(String(draft.networkType || ''));
    if (field === 'racks') { const value = Number(draft.racks); return Number.isInteger(value) && value >= 1; }
    if (field === 'hpsServers') { const raw = String(draft.hpsServers ?? '').trim(); const value = Number(raw); return raw !== '' && Number.isInteger(value) && value >= 0; }
    if (field === 'appServers') { const raw = String(draft.appServers ?? '').trim(); const value = Number(raw); return raw !== '' && Number.isInteger(value) && value >= 0; }
    return Boolean(draft[field]);
  }

  function bomListDialogSelect(draft, field, label, options, hint) {
    const value = String(draft[field] ?? '');
    const opts = options.map(([val, textValue]) => `<option value="${esc(val)}"${String(val) === value ? ' selected' : ''}>${esc(textValue)}</option>`).join('');
    return `<label class="rl-field"><span>${esc(label)}</span><select data-rl-bomlist-field="${esc(field)}"><option value="">请选择…</option>${opts}</select>${hint ? `<small class="rl-bomlist-hint">${esc(hint)}</small>` : ''}</label>`;
  }

  function bomListDialogNumber(draft, field, label, min, placeholder) {
    return `<label class="rl-field"><span>${esc(label)}</span><input data-rl-bomlist-field="${esc(field)}" type="number" min="${min}" step="1" value="${esc(draft[field] ?? '')}" placeholder="${esc(placeholder || '')}" /></label>`;
  }

  function renderBomListDialog() {
    const pending = state.bomList;
    const dialog = $('rlBomListDialog');
    const body = $('rlBomListBody');
    if (!pending || !body) { if (dialog?.open) dialog.close(); return; }
    const parsed = pending.parsed;
    const fmt = parsed.format;
    const meta = parsed.meta || {};
    const draft = pending.draft;
    const errors = global.BOMListFormat.validateDraft(draft);
    const missing = Array.isArray(fmt.missing) ? fmt.missing : [];
    const notes = [...(parsed.issues || []), ...(fmt.warnings || [])];
    const included = Array.isArray(meta.sheet_reports)
      ? meta.sheet_reports.filter((item) => item.selected && item.row_count > 0).map((item) => item.name)
      : [];
    const sourceParts = [`文件：${pending.file?.name || 'BOMList'}`, `主场景工作表：${meta.selected_sheet || '未识别'}`];
    if (included.length > 1) sourceParts.push(`已纳入工作表：${included.join('、')}`);
    sourceParts.push(`已解析 ${n(parsed.rows?.length || 0)} 行`);
    const scenarioSelect = (meta.scenario_sheets || []).length > 1
      ? `<label class="rl-field"><span>场景工作表（多场景文件不会合并）</span><select id="rlBomListSheetSelect">${meta.scenario_sheets.map((name) => `<option value="${esc(name)}"${name === meta.selected_sheet ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>`
      : '';
    const missingHtml = missing.length
      ? `<div class="rl-bomlist-missing"><strong>待补充 / 确认信息</strong><ul>${missing.map((item) => {
          const resolved = bomListFieldResolved(draft, item.field);
          return `<li data-rl-bomlist-missing="${esc(item.field)}" class="${resolved ? 'is-resolved' : 'is-missing'}"><b>${esc(item.label || item.field)}：</b>${esc(item.message || '')}<em class="rl-bomlist-missing-state">${resolved ? '✓ 已补充' : '待补充'}</em></li>`;
        }).join('')}</ul></div>`
      : '<p class="rl-bomlist-ok">已识别到转换为 BOM Studio 输入所需的基础信息，可核对后直接应用。</p>';
    const notesHtml = notes.length
      ? `<div class="rl-bomlist-notes"><strong>解析提示</strong><ul>${notes.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>`
      : '';
    const platformOptions = [['gb300', 'GB300 NVL72（可生成推荐落位）'], ['gb200', 'GB200 NVL72（当前仅格式化/存档）'], ['b300', 'HGX B300 NVL8（计算可用，落位暂缓）']];
    const networkOptions = [['ib', 'InfiniBand · Quantum-3'], ['roce', 'RoCE · Spectrum-X']];
    const hpsPortOptions = [['400Gx2', '2×400G'], ['400Gx4', '4×400G'], ['200Gx4', '4×200G']];
    const appPortOptions = [['200Gx2', '2×200G'], ['100Gx2', '2×100G'], ['200Gx4', '4×200G'], ['100Gx4', '4×100G'], ['100Gx8', '8×100G'], ['100Gx16', '16×100G']];
    const applyDisabled = errors.length > 0 || !global.BOMStudio?.applySource;
    body.innerHTML = `
      <p class="rl-bomlist-summary">${esc(sourceParts.join(' · '))}</p>
      <p class="rl-bomlist-help">自动识别常用 NVIDIA NCP BOMList（如 Cat1/Cat2/OPN/MLNX OPN 空白 Qty 列、Qty/Spare/Subtotal、Servers/Firewall/SW-TO-Firewall 多表、IB XDR/RoCE 等）；确认下列基础参数后会转换为 BOM Studio 输入、冻结新 BOM 并重新生成推荐落位。GB300 机柜仍固定 48U。</p>
      ${scenarioSelect ? `<div class="rl-bomlist-scene">${scenarioSelect}</div>` : ''}
      ${missingHtml}
      ${notesHtml}
      <div class="rl-bomlist-fields">
        ${bomListDialogSelect(draft, 'platform', '计算平台', platformOptions, '当前推荐落位仅支持 GB300 NVL72')}
        ${bomListDialogSelect(draft, 'networkType', '网络技术', networkOptions, '按 IB XDR / RoCE 自动识别，可修正')}
        ${bomListDialogNumber(draft, 'racks', 'GPU 机柜数量（柜）', 1, '例如 32')}
        ${bomListDialogNumber(draft, 'hpsServers', 'HPS 服务器数量（台）', 0, '无 HPS 填 0')}
        ${bomListDialogSelect(draft, 'hpsPortForm', 'HPS 端口形态', hpsPortOptions, '')}
        ${bomListDialogNumber(draft, 'appServers', '普通服务器数量（台）', 0, '无普通服务器填 0')}
        ${bomListDialogSelect(draft, 'appPortForm', '普通服务器端口形态', appPortOptions, '')}
        ${bomListDialogSelect(draft, 'switchModel', 'RoCE 交换机型号', [['SN5610', 'SN5610'], ['SN5600', 'SN5600']], 'IB 由引擎自动选型')}
      </div>
      <p class="rl-bomlist-errors" id="rlBomListErrors" role="alert"${errors.length ? '' : ' hidden'}>${esc(errors.join('；'))}</p>
      <div class="dialog-actions">
        <button type="button" class="btn btn-ghost" data-layout-action="bomlist-cancel">取消</button>
        <button type="button" class="btn btn-primary" id="rlBomListApplyBtn" data-layout-action="bomlist-apply"${applyDisabled ? ' disabled' : ''} title="${esc(errors.join('；'))}">应用到 BOM Studio 并重新推荐</button>
      </div>`;
    if (!dialog.open) dialog.showModal();
  }

  function updateBomListDialogValidity() {
    const pending = state.bomList;
    if (!pending) return;
    const draft = pending.draft;
    const errors = global.BOMListFormat.validateDraft(draft);
    const button = $('rlBomListApplyBtn');
    if (button) {
      button.disabled = errors.length > 0 || !global.BOMStudio?.applySource;
      button.title = errors.join('；');
    }
    const errorBox = $('rlBomListErrors');
    if (errorBox) {
      errorBox.hidden = errors.length === 0;
      errorBox.textContent = errors.join('；');
    }
    document.querySelectorAll('#rlBomListDialog [data-rl-bomlist-missing]').forEach((item) => {
      const resolved = bomListFieldResolved(draft, item.dataset.rlBomlistMissing);
      item.classList.toggle('is-resolved', resolved);
      item.classList.toggle('is-missing', !resolved);
      const marker = item.querySelector('.rl-bomlist-missing-state');
      if (marker) marker.textContent = resolved ? '✓ 已补充' : '待补充';
    });
  }

  function updateBomListDraftField(target) {
    const pending = state.bomList;
    if (!pending || !target) return;
    pending.draft[target.dataset.rlBomlistField] = target.value;
    updateBomListDialogValidity();
  }

  function openBomListFormatDialog(file, workbook, parsed) {
    state.bomList = {
      file, workbook, parsed,
      draft: bomListDefaultDraft(parsed.format)
    };
    renderBomListDialog();
  }

  function switchBomListScenario(sheetName) {
    const pending = state.bomList;
    if (!pending) return;
    try {
      const parsed = global.BOMListFormat.analyzeWorkbook(pending.workbook, { preferredSheet: sheetName });
      pending.parsed = parsed;
      pending.draft = bomListDefaultDraft(parsed.format);
      renderBomListDialog();
    } catch (error) {
      toast(`场景工作表解析失败：${error.message || error}`);
    }
  }

  function closeBomListFormatDialog() {
    const dialog = $('rlBomListDialog');
    if (dialog?.open) dialog.close();
    state.bomList = null;
  }

  function applyBomListFormat() {
    const pending = state.bomList;
    if (!pending) return;
    const draft = pending.draft;
    const errors = global.BOMListFormat.validateDraft(draft);
    if (errors.length) {
      updateBomListDialogValidity();
      toast(`BOMList 缺少必要信息：${errors.join('；')}`);
      return;
    }
    if (!global.BOMStudio?.applySource) throw new Error('BOM Studio 计算组件尚未加载');
    const fileName = pending.file?.name || 'BOMList';
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'BOMList';
    const sourcePatch = global.BOMListFormat.inputPatch(draft, baseName);
    sourcePatch.bomOverrides = pending.parsed.format.overrides || null;
    const result = global.BOMStudio.applySource(sourcePatch);
    if (!result?.valid) {
      const reason = Array.isArray(result?.errors) && result.errors.length ? result.errors.slice(0, 2).join('；') : '请检查输入参数';
      throw new Error(`BOM Studio 计算未通过：${reason}`);
    }
    const version = global.BomVersions.create(result, `${baseName} · BOMList格式化`, null, { origin: 'upload-bomlist', originDetail: pending.file?.name || '' });
    setActiveBomChoice(version.id);
    state.manualEntry = false;
    closeBomListFormatDialog();
    showRecommendation(version.result, { sourceVersion: version });
    refreshSourceVersions(version.id);
    const siteIssue = state.current?.siteCheck && !state.current.siteCheck.ok
      ? `；机房条件提示：${(state.current.siteCheck.errors || [])[0]?.text || '当前保存的机房条件不满足新 BOM，请调整后重试'}`
      : '';
    toast(`已识别 BOMList 并转换为 BOM Studio 输入：${n(result.arch.racks)} 柜 · ${String(result.networkType || '').toUpperCase()} · HPS ${n(Number(draft.hpsServers))} / 普通服务器 ${n(Number(draft.appServers))}；已按 BOMList 实际设备数量冻结新 BOM 并重新推荐落位${siteIssue}`);
  }

  async function uploadBomAdjustWorkbook(file) {
    try {
      if (!file) return;
      if (api()?.ensureXLSX) await api().ensureXLSX();
      if (!global.XLSX || typeof global.XLSX.read !== 'function') throw new Error('Excel 读取组件尚未加载，请稍后重试');
      const workbook = global.XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', raw: true });
      if (global.BOMListFormat && !global.BOMListFormat.looksLikeAdjustmentTemplate(workbook)) {
        const parsed = global.BOMListFormat.analyzeWorkbook(workbook, {});
        openBomListFormatDialog(file, workbook, parsed);
        return;
      }
      const entries = parseBomAdjustmentWorkbook(workbook);
      const baseResult = currentSourceResult();
      if (!baseResult || !baseResult.valid) throw new Error('当前没有可用的有效 BOM 来源，请先在 BOM Studio 生成或冻结 BOM');
      const adjusted = applyBomAdjustments(baseResult, entries);
      const baseName = String(state.sourceBom?.name || baseResult.input?.projectName || 'BOM').replace(/\s*·\s*物料调整(?:（\d+）)?$/, '');
      const version = global.BomVersions.create(adjusted, `${baseName} · 物料调整`, null, { origin: 'upload-adjust', originDetail: file.name || '' });
      setActiveBomChoice(version.id);
      state.manualEntry = false;
      showRecommendation(version.result, { sourceVersion: version });
      refreshSourceVersions(version.id);
      toast(`已上传 BOM 调整并重新生成推荐落位：${version.name}`);
    } catch (error) {
      console.warn(error);
      toast(`BOM 调整上传未应用：${error.message || error}`);
    }
  }

  function readHallForm() {
    const field = (key) => {
      const input = document.querySelector(`[data-hall="${key}"]`);
      if (input) return input.value;
      const fallback = document.querySelector(`[name="${key}"]`);
      return fallback ? fallback.value : '';
    };
    let rows;
    try { rows = JSON.parse($('hallRowsJson').value); } catch (error) { throw new Error('Rows JSON 格式无效，请按字段规范填写'); }
    const payload = {
      schema: global.DataHall.SCHEMA,
      metadata: { version: 1, surveyDate: field('surveyDate'), surveyBy: field('surveyBy') },
      identity: { name: field('name'), site: field('site'), hallId: field('hallId') },
      space: { widthMm: field('widthMm'), depthMm: field('depthMm'), aisleMm: field('aisleMm'), maxRacksPerRow: field('maxRacksPerRow') },
      rack: { ru: field('ru'), widthMm: field('rWidthMm'), depthMm: field('rDepthMm') },
      rows,
      utilities: { itPowerMw: field('itPowerMw'), coolingMw: field('coolingMw'), redundancy: field('redundancy'), notes: field('notes') },
      evidence: { source: field('evidenceSource'), confirmedBy: field('confirmedBy'), note: field('evidenceNote') }
    };
    if (global.B300Planning?.isResult(state.sourceBom?.result)) {
      payload.platformInputs = { density: field('density'), powerKw: field('powerKw'), ru: field('nodeRu') };
    }
    return payload;
  }

  /* How many row-ledger entries the current frozen BOM needs. Uses a scratch
   * layout so the number comes from the same planner that generates the plan. */
  function suggestedRows(hall) {
    if (!state.sourceBom || !state.sourceBom.result) return null;
    try {
      const trial = global.LayoutModel.defaultState(state.sourceBom.result, global.DataHall.toRackSettings(hall));
      if (!trial.racks || !trial.racks.length) return null;
      const rows = global.LayoutModel.sortedRows(trial);
      const maxRacks = Number(hall.space.maxRacksPerRow) || 16;
      return rows.map((_, index) => ({ id: `R${index + 1}`, label: `Row ${index + 1}`, maxRacks }));
    } catch (error) {
      return null;
    }
  }

  function openHallEditor() {
    const hall = state.hall || global.DataHall.template();
    const pair = [
      ['name', '机房名称', hall.identity.name], ['site', '园区 / 站点', hall.identity.site],
      ['hallId', '机房 ID', hall.identity.hallId], ['surveyDate', '勘测日期', hall.metadata.surveyDate],
      ['widthMm', '宽度（毫米）', hall.space.widthMm], ['depthMm', '深度（毫米）', hall.space.depthMm],
      ['aisleMm', '通道宽度（毫米）', hall.space.aisleMm], ['maxRacksPerRow', '每行柜位上限', hall.space.maxRacksPerRow],
      ['ru', '机柜标准 U 位', hall.rack.ru], ['rWidthMm', '机柜宽（毫米）', hall.rack.widthMm], ['rDepthMm', '机柜深（毫米）', hall.rack.depthMm],
      ['itPowerMw', 'IT 配电容量（MW）', hall.utilities.itPowerMw], ['coolingMw', '冷却能力（MW）', hall.utilities.coolingMw], ['redundancy', '供电/冷却冗余', hall.utilities.redundancy],
      ['surveyBy', '勘测 / 数据来源人', hall.metadata.surveyBy], ['confirmedBy', '确认人', hall.evidence.confirmedBy]
    ];
    const result = state.sourceBom?.result;
    let b300Fields = '';
    if (global.B300Planning?.isResult(result)) {
      const params = hall.platformInputs || {};
      const cooling = result.input.coolingMode;
      const density = params.density ?? (result.networkType === 'roce' ? (cooling === 'air' ? 4 : 8) : '');
      b300Fields = `<section class="rl-planner-card hall-planning-inputs"><h3>HGX B300 落位规划参数</h3><p>节点密度 / 总功耗 / U 位必须来自 OEM 或项目规划；不套用 GB300。IB 的节点密度必填。</p><label class="rl-field"><span>每柜 HGX 节点数</span><input data-hall="density" type="number" min="1" step="1" value="${esc(density)}"/></label><label class="rl-field"><span>单节点总功耗 kW</span><input data-hall="powerKw" type="number" min="0.01" step="0.1" value="${esc(params.powerKw ?? '')}" placeholder="例如：12"/></label><label class="rl-field"><span>节点 U 位（项目估算）</span><input data-hall="nodeRu" type="number" min="1" step="1" value="${esc(params.ru ?? 4)}"/></label></section>`;
    }
    $('hallFields').innerHTML = pair.map(([key, label, value]) => `<label class="rl-field"><span>${label}</span><input data-hall="${key}" value="${esc(value)}" ${key === 'surveyDate' ? 'type="date"' : ''}/></label>`).join('') + b300Fields + `<label class="rl-field"><span>实际排定义<br/>JSON 数组</span><textarea id="hallRowsJson" rows="5">${esc(JSON.stringify(hall.rows, null, 2))}</textarea></label><label class="rl-field"><span>证据来源</span><select data-hall="evidenceSource"><option value="site-survey" ${hall.evidence.source === 'site-survey' ? 'selected' : ''}>现场测量 / 土建与配电数据</option><option value="planning-data" ${hall.evidence.source === 'planning-data' ? 'selected' : ''}>项目工程参数（已确认）</option><option value="template" ${hall.evidence.source === 'template' ? 'selected' : ''}>示例模板（不得用于验收）</option></select></label><label class="rl-field"><span>证据说明 / 数据包名称</span><input data-hall="evidenceNote" value="${esc(hall.evidence.note)}"/></label><label class="rl-field"><span>其他约束</span><input data-hall="notes" value="${esc(hall.utilities.notes || '')}"/></label>`;
    $('hallErrors').innerHTML = '<p>以下默认值来自表格规范/模板，必须基于实际机房逐字段确认。</p>';
    // A template hall declares one row while a generated layout needs many, so the
    // form must say how many rows the frozen BOM needs and offer to create them.
    const rowsField = $('hallRowsJson');
    if (rowsField) {
      const hint = document.createElement('div');
      hint.className = 'rl-field';
      hint.innerHTML = '<span>台账行数建议</span><p class="pt-help" id="hallRowsHint"></p>'
        + '<button class="btn btn-ghost btn-small" type="button" id="hallRowsSuggest">按当前冻结 BOM 生成台账行</button>';
      rowsField.closest('label').insertAdjacentElement('afterend', hint);
      const suggest = () => suggestedRows(readHallForm());
      const update = () => {
        const suggestion = suggest();
        $('hallRowsHint').textContent = suggestion
          ? `当前冻结 BOM 需要 ${suggestion.length} 行台账（每行最多 ${Number(hall.space.maxRacksPerRow) || 16} 柜）；模板自带 ${(hall.rows || []).length} 行。`
          : '选择冻结 BOM 后这里会给出所需台账行数。';
      };
      update();
      $('hallRowsSuggest').addEventListener('click', () => {
        const current = state.sourceBom?.result;
        const isB300Ib = !!(current && current.input.platform === 'b300' && current.networkType === 'ib');
        const densityNumber = Number(document.querySelector('[data-hall="density"]')?.value || '');
        const invalidDensity = !Number.isInteger(densityNumber) || densityNumber < 1;
        const requiredIbdensity = !!(isB300Ib && invalidDensity);
        if (requiredIbdensity) return toast('请先填写每柜 HGX 节点数（IB 必填），再生成 Row 台账。');
        const suggestion = suggest();
        if (!suggestion) return toast('请先选择冻结 BOM 版本');
        $('hallRowsJson').value = JSON.stringify(suggestion, null, 2);
        update();
        toast(`已按当前 BOM 生成 ${suggestion.length} 行台账草稿，请核对真实排位后再保存`);
      });
    }
    $('hallDialog').showModal();
  }

  function validateHall(save = true) {
    const errors = [];
    if (!$('hallRowsJson')) {
      $('hallErrors').innerHTML = '<p>表单正在重新初始化，请重新打开机房编辑器。</p>';
      return null;
    }
    let input;
    try { input = readHallForm(); }
    catch (error) {
      $('hallErrors').innerHTML = `<div>● ${esc(error.message || '机房表单解析失败')}</div>`;
      return null;
    }
    if (!input.metadata.surveyBy.trim()) errors.push('勘测/数据来源人必须填写');
    if (!input.metadata.surveyDate) errors.push('勘测日期必须填写');
    if (!input.evidence.confirmedBy.trim()) errors.push('数据确认人必须填写');
    if (!input.evidence.source || input.evidence.source === 'template') errors.push('示例模板不能作为实际机房证据，请选择现场勘测或确认的工程项目参数');
    const parsed = global.DataHall.normalize(input);
    errors.push(...parsed.errors);
    if (!parsed.hall.rows.length) errors.push('至少要声明一个机房 Row/分区');
    $('hallErrors').innerHTML = errors.length ? errors.map((e) => `<div>● ${esc(e)}</div>`).join('') : '<p class="hall-ok">Data Hall 输入结构校验通过。</p>';
    if (errors.length) return null;
    if (save) {
      state.hall = global.DataHall.save(parsed.hall);
      $('hallSourceSummary').textContent = `${state.hall.identity.name} · ${n(state.hall.space.widthMm)} × ${n(state.hall.space.depthMm)} mm · ${state.hall.utilities.itPowerMw} MW IT · ${parsed.hall.evidence.confirmedBy} 已确认`;
      $('hallDialog').close();
      renderState();
    }
    return parsed.hall;
  }

  function commitInputsNew() {
    validateHall(false);
    if (!state.sourceBom || !state.hall) {
      if (confirm('请先选择 BOM 版本，并确认/保存 Data Hall。现在打开数据中心数据表单？')) openHallEditor();
      return;
    }
    startLayout();
  }

  function buildFromSource() {
    const settings = global.DataHall.toRackSettings(state.hall);
    let next = global.LayoutModel.defaultState(state.sourceBom.result, settings);
    next = global.LayoutModel.applyCabinetTemplates(next, state.hall);
    next.inputKey = sourceKey(state.sourceBom.result);
    next.sourceBomId = state.sourceBomId;
    next.sourceRevision = state.sourceBom.result.revision;
    return next;
  }

  function startLayout() {
    if (!state.sourceBom || !state.hall) { toast('请先完成 BOM 版本和 Data Hall 输入。'); return; }
    if (unsupportedPlatform(state.sourceBom.result)) { renderUnsupportedPlatform(state.sourceBom.result); return; }
    if (state.project) { renderState(); return; }
    state.current = buildFromSource();
    if (state.current.importErrors && state.current.importErrors.length) {
      toast(state.current.importErrors.join('；'));
    }
    state.selected = state.current.racks[0]?.id;
    state.positionBomCheck = null;
    state.rackLayoutBomCheck = null;
    initializeMarkup();
    initializeRoomFields();
    render();
    renderState();
  }

  function initializeRoomFields() {
    const s = state.current.settings;
    $('rlRoomFields').innerHTML = [
      fieldMarkup('机房名称', 'roomName', 'text', s.roomName), fieldMarkup('区域 / 机房 ID', 'roomId', 'text', s.roomId),
      fieldMarkup('房间宽度 mm', 'widthMm', 'number', s.widthMm, 100), fieldMarkup('房间深度 mm', 'depthMm', 'number', s.depthMm, 100),
      fieldMarkup('单机柜宽 mm', 'widthMmPerRack', 'number', s.widthMmPerRack, 50), fieldMarkup('单机柜深 mm', 'depthMmPerRack', 'number', s.depthMmPerRack, 50),
      fieldMarkup('主通道宽 mm', 'aisleMm', 'number', s.aisleMm, 100), fieldMarkup('可用电力 MW', 'sitePowerMw', 'number', s.sitePowerMw, 0.1),
      fieldMarkup('液冷能力 MW', 'coolingMw', 'number', s.coolingMw ?? 25, 0.1),
      fieldMarkup('标准 U 数', 'ruin', 'number', s.ruin, 1), fieldMarkup('每行柜数上限', 'maxRacksPerRow', 'number', s.maxRacksPerRow, 1)
    ].join('');
    if (isB300Layout()) {
      $('b300PlanningInputs')?.remove();
      $('layoutStudio').querySelector('.rl-workspace')?.insertAdjacentHTML('beforebegin', b300PlanningCard());
    }
  }

  function b300PlanningCard() {
    const plan = state.current.planning || {};
    const input = state.current.settings.platformInputs || {};
    const source = plan.source || {};
    const ib = state.current.backbone.networkType === 'ib';
    const reservations = plan.reservations || {};
    const value = key => esc(input[key] ?? plan[key] ?? '');
    const nodeRu = input.ru ?? plan.nodeRu ?? 4;
    return `<section class="rl-card rl-planner-card" id="b300PlanningInputs">
      <div class="rl-card-head"><div><span class="eyebrow">HGX B300 · CONCEPT LAYOUT</span><h3>前期机房落位规划参数</h3><p>冻结源：SU / 节点与设备数量来自 BOM；机柜比例与全系统电源、冷却及机架 U 位为项目输入。<b>不是厂商施工图。</b></p></div><span class="badge amber">${ib ? '节点密度必填' : 'RD 密度参考'}</span></div>
      <div class="rl-planner-facts"><span><b>RD / frozen BOM</b> ${esc(source.densityText || `${state.current.backbone.suCount} SU`)}</span><span>预计功率下限（仅 SXM 分量小计）：<b>${reservations.gpuOnlyPowerKw === undefined ? '待复核' : n(reservations.gpuOnlyPowerKw) + ' kW'}</b>，不含整节点其他部件与 AC/DC 损耗。</span></div>
      <div class="rl-planner-inputs">
        <label class="rl-field"><span>每柜 HGX 节点数 <small>${ib ? 'IB 必填' : 'RD 参考'}</small></span><input id="b300DensityInput" data-room="density" type="number" min="1" step="1" value="${value('density')}" placeholder="${ib ? '按 OEM 方案必填' : '按部署密度'}" /></label>
        <label class="rl-field"><span>单节点总功耗 <small>项目必填</small></span><input id="b300PowerInput" data-room="powerKw" type="number" min="0.01" step="0.1" value="${value('nodePowerKw')}" placeholder="kW / 节点" /></label>
        <label class="rl-field"><span>单节点机架高度 <small>项目假设</small></span><input id="b300RuInput" data-room="nodeRu" type="number" min="1" step="1" value="${esc(nodeRu)}" /> U</label>
      </div>
      <p class="rl-planner-note">${ib ? 'B300 IB RD 未给通用节点/机柜固定数，须由 OEM/项目选择并记录比例。' : '液冷 8 / 风冷 4 节点/柜为 RD 参考密度；真实机柜类型和行配置仍须项目核定。'} 节点 U 位初始 4U 是项目假设，并不代表 OEM 规格。每节点 8×1.1kW 仅是 SXM 功率小计，不能代替整节点功耗。</p>
      <p class="rl-planner-note">管理控制节点 ${n(reservations.controlNodes || 0)}（BOM 样例策略）、UFM ${n(reservations.ufm || 0)} 台需纳入服务区；PDU/CDU/电源架当前保持 <b>待工程确认</b>，不按 GB300 比例自动补齐。${source.id ? ` 依据 ${esc(source.id)}${source.doc ? ` · <a href="${esc(source.doc)}" target="_blank" rel="noopener">打开本地 RD</a>` : ''}` : ''}</p>
    </section>`;
  }

  function rawExport() {
    const result = clone(sourceResult());
    if (state.current) state.current.resultRevision = result.revision;
    return {
      schema: global.ProjectStore.SCHEMA,
      schemaVersion: 1,
      projectId: state.project?.id || null,
      projectName: saveName(),
      exportedAt: new Date().toISOString(),
      draft: !state.project || state.project.source.revision !== result.revision || state.current?.dirty,
      source: { result, revision: result.revision, overrides: result.architectureOverrides || {}, presentationSession: global.ArchitectureSync?.PRESENTATION_SESSION },
      sourceBomId: state.sourceBomId,
      dataHall: state.hall,
      layout: state.current,
      checks: global.LayoutModel.validate(state.current)
    };
  }
  function download(content, type, filename) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function safeFile() { return saveName().replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_'); }

  function exportSvg() {
    const svg = svgContent();
    download(svg, 'image/svg+xml;charset=utf-8', `${safeFile()}_rack-layout_rev${state.sourceBom.generatorRevision}.svg`);
    toast('已导出 Layout SVG；保留机柜行、机房大小、功率与来源信息。');
  }
  function exportJson() {
    download(JSON.stringify(rawExport(), null, 2), 'application/json;charset=utf-8', `${safeFile()}_rack-layout_rev${rawExport().source.revision}.json`);
    toast('已导出布局与项目 JSON，可交给架构呈现会话复核。');
  }

  let bomBaselineCache = { key: '', baseline: null };

  function deviceTokenKey(part) {
    return [String(part?.label || '').trim(), String(part?.model || '').trim(), String(part?.unit || '').trim()].join('|');
  }

  function deviceTokenLabel(key) {
    const [label, model, unit] = String(key || '').split('|');
    return `${label}${model ? ` / ${model}` : ''}（${unit || '台'}）`;
  }

  function summarizeRackEquipment(racks) {
    const tokens = new Map();
    const types = new Map();
    for (const rack of racks || []) {
      if (!rack) continue;
      const type = String(rack.type || 'unknown');
      types.set(type, (types.get(type) || 0) + 1);
      if (type === 'cdu') continue;
      for (const part of rack.components || []) {
        const qty = Number(part?.qty || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const key = deviceTokenKey(part);
        tokens.set(key, (tokens.get(key) || 0) + qty);
      }
    }
    return { tokens, types };
  }

  function expectedBomBaseline(layout, sourceResultOverride) {
    if (!layout) return null;
    const result = sourceResultOverride || state.sourceBom?.result || layout.sourceResult || null;
    if (!result?.valid || result.input?.platform === 'b300') return null;
    if (result.layoutDerived && Array.isArray(result.layoutDerived.tokens)) {
      return {
        tokens: new Map(result.layoutDerived.tokens.map(([key, value]) => [String(key), Number(value) || 0])),
        types: new Map((result.layoutDerived.types || []).map(([type, value]) => [String(type), Number(value) || 0]))
      };
    }
    const fingerprint = global.LayoutRecommendation?.sourceFingerprint ? global.LayoutRecommendation.sourceFingerprint(result) : JSON.stringify(result.input || {});
    const key = `${sourceResultOverride ? 'candidate' : (state.sourceBomId || 'live')}:${fingerprint}`;
    if (bomBaselineCache.key === key && bomBaselineCache.baseline) return bomBaselineCache.baseline;
    try {
      const seedSettings = Object.assign({}, global.LayoutModel ? { ...layout.settings, rows: null, dataHall: null, evidenceOk: true } : {});
      const base = global.LayoutModel.defaultState(result, seedSettings);
      const composed = global.HotAisleLayout ? global.HotAisleLayout.compose(base, result) : base;
      const baseline = summarizeRackEquipment(composed.racks || []);
      bomBaselineCache = { key, baseline };
      return baseline;
    } catch (error) {
      console.warn('BOM 基准设备清单生成失败', error);
      return null;
    }
  }

  function computeBomDiff(layout, sourceResultOverride) {
    if (!layout) return { consistent: false, diffs: ['当前没有机柜布局。'], summary: '' };
    if (layout.backbone?.layoutKind === 'b300') return { consistent: true, diffs: [], summary: 'HGX B300 布局按自身规划校验' };
    applyRackDetailOverrides(layout);
    const actual = summarizeRackEquipment(layout.racks || []);
    const expected = expectedBomBaseline(layout, sourceResultOverride);
    const diffs = [];
    if (expected) {
      const allTokens = new Set([...actual.tokens.keys(), ...expected.tokens.keys()]);
      const racksByToken = new Map();
      for (const rack of layout.racks || []) {
        if (!rack || rack.type === 'cdu') continue;
        const code = rack.rackCode || rack.label || rack.id || '未知机柜';
        for (const part of rack.components || []) {
          const qty = Number(part?.qty || 0);
          if (!Number.isFinite(qty) || qty <= 0) continue;
          const token = deviceTokenKey(part);
          if (!racksByToken.has(token)) racksByToken.set(token, new Set());
          racksByToken.get(token).add(code);
        }
      }
      for (const token of [...allTokens].sort((a, b) => deviceTokenLabel(a).localeCompare(deviceTokenLabel(b)))) {
        const got = Number(actual.tokens.get(token) || 0);
        const want = Number(expected.tokens.get(token) || 0);
        if (got !== want) {
          const refs = [...(racksByToken.get(token) || [])].sort();
          const where = got > want && refs.length ? `；涉及机柜：${refs.slice(0, 12).join('、')}${refs.length > 12 ? ' 等' : ''}` : '';
          diffs.push(`${deviceTokenLabel(token)} 与 BOM 不一致：布局 ${got} / BOM ${want}（${got > want ? '多' : '少'} ${Math.abs(got - want)}）${where}`);
        }
      }
      for (const rack of layout.racks || []) {
        if (!rack || ['gpu', 'spare', 'cdu'].includes(rack.type)) continue;
        const componentSum = (rack.components || []).reduce((sum, part) => sum + (Number(part?.qty) || 0), 0);
        if (componentSum > 0 && Number(rack.member) !== componentSum) {
          diffs.push(`机柜 ${rack.rackCode || rack.id} 成员数量 ${Number(rack.member) || 0} 与设备清单合计 ${componentSum} 不一致；请通过“编辑设备清单与 U 位”修改设备数量或同步成员数量。`);
        }
      }
      if (!diffs.length) {
        const rackTotal = (layout.racks || []).filter(rack => rack && rack.type !== 'cdu').length;
        const gpuCount = actual.types.get('gpu') || 0;
        const tokenTotal = [...actual.tokens.values()].reduce((sum, value) => sum + value, 0);
        return { consistent: true, diffs: [], summary: `GB300 ${gpuCount} 柜 / 可落位设备 ${tokenTotal} 项（型号与数量逐项匹配 BOM） / 机柜 ${rackTotal + (actual.types.get('cdu') || 0)} 台` };
      }
      return { consistent: false, diffs, summary: '' };
    }
    // Fallback if no valid source BOM baseline is available (should be rare).
    const inventory = layout.inventory || {};
    const labels = { gpu: 'GB300 机柜', computeSwitch: '计算网交换机', coreSwitch: 'Core / 共享核心 / Border', convergedSwitch: '融合网交换机', oobExternal: '外部 OOB 交换机', hps: 'HPS 服务器', app: '普通服务器', cdu: 'CDU' };
    for (const role of Object.keys(labels)) {
      const want = Number(inventory[role] || 0);
      const got = Number(actual.types.get(role) || 0);
      if (got !== want) diffs.push(`${labels[role]}：布局 ${got} / BOM ${want}`);
    }
    return { consistent: diffs.length === 0, diffs, summary: '' };
  }

  function renderBomCheckStage(key, stage, pendingText) {
    const status = $(`rlBomDiffStatus${key}`);
    const out = $(`rlBomDiffResult${key}`);
    if (!status || !out) return;
    if (!stage) {
      status.textContent = '待比对';
      status.className = 'rl-site-status';
      out.innerHTML = `<p class="rl-site-source">${esc(pendingText)}</p>`;
      return;
    }
    const consistent = !!stage.consistent;
    status.textContent = consistent ? 'BOM 一致' : `发现 ${(stage.diffs || []).length} 项差异`;
    status.className = `rl-site-status ${consistent ? 'ok' : 'fail'}`;
    const action = stage.action ? `最近比对：${stage.action}。` : '';
    if (consistent) {
      out.innerHTML = `<p class="rl-site-ok-line">${esc(action)}当前设备清单与 BOM 一致：${esc(stage.summary || '')}。</p>`;
    } else {
      const source = stage.source ? `（来源：${stage.source}）` : '';
      out.innerHTML = `<div class="rl-site-errors"><strong>${esc(action)}与 BOM 存在 ${(stage.diffs || []).length} 项差异${esc(source)}，请修改正确后重新校验：</strong><ul>${(stage.diffs || []).map(item => `<li>${esc(item)}</li>`).join('')}</ul><p class="rl-site-block">不一致时禁止生成初步资产机架位与保存为云端项目版本；修正布局 / RackLayout 后点击“立即比对 RackLayout”重新校验。</p></div>`;
    }
  }

  function updateBomCheckPanel() {
    const bar = $('rlBomCheckBar');
    if (!bar) return;
    const visible = !!state.current;
    bar.hidden = !visible;
    if (!visible) return;
    applyRackDetailOverrides(state.current);
    renderBomCheckStage('Position', state.positionBomCheck, '尚未执行机柜落位 BOM 比对：生成 / 重新生成机柜落位、应用机房结构或上传机柜落位 Excel 后会自动比对。');
    renderBomCheckStage('RackLayout', state.rackLayoutBomCheck, '尚未执行 RackLayout BOM 比对：请先完成机柜落位比对，再由机柜落位生成 RackLayout，并上传 RackLayout Excel、修改 RackLayout 明细或点击“立即比对 RackLayout”。');
    const rackLayoutBar = $('rlRackLayoutExcelBar');
    if (rackLayoutBar) {
      const stage1Ok = state.positionBomCheck?.consistent === true;
      const downloadBtn = rackLayoutBar.querySelector('[data-layout-action="download-racklayout-xlsx"]');
      const uploadInput = $('rlRackLayoutImport');
      if (downloadBtn) { downloadBtn.disabled = !stage1Ok; downloadBtn.title = stage1Ok ? '下载当前机柜落位生成的 RackLayout Excel' : '请先完成机柜落位并确保机柜落位 BOM 比对一致'; }
      if (uploadInput) { uploadInput.disabled = !stage1Ok; }
    }
  }

  function runPositionBomCheck(action, override) {
    if (override) {
      state.positionBomCheck = {
        consistent: false, diffs: override.diffs || [], summary: '', source: override.source || '',
        action, at: new Date().toISOString()
      };
    } else {
      const diff = computeBomDiff(state.current);
      state.positionBomCheck = Object.assign({}, diff, { action, at: new Date().toISOString() });
    }
    state.rackLayoutBomCheck = null;
    updateBomCheckPanel();
  }

  function comparePositionBomNow() {
    if (!state.current) return;
    runPositionBomCheck('手动比对机柜落位');
    const result = state.positionBomCheck;
    toast(result?.consistent
      ? `机柜落位 BOM 比对一致：${result.summary}`
      : `机柜落位与 BOM 存在 ${result?.diffs?.length || 0} 项差异，请查看机柜落位比对结果。`);
  }

  function resetManualUStarts(layout) {
    if (!layout) return layout;
    for (const rack of layout.racks || []) delete rack.uStarts;
    if (layout.detailOverrides && typeof layout.detailOverrides === 'object') {
      for (const rackId of Object.keys(layout.detailOverrides)) {
        const patch = layout.detailOverrides[rackId];
        if (patch && typeof patch === 'object') delete patch.uStarts;
        if (!patch || !Object.keys(patch).length) delete layout.detailOverrides[rackId];
      }
    }
    return layout;
  }

  function runRackLayoutBomCheck(action, override) {
    if (override) {
      state.rackLayoutBomCheck = {
        consistent: false, diffs: override.diffs || [], summary: '', source: override.source || '',
        action, at: new Date().toISOString()
      };
    } else {
      const diff = computeBomDiff(state.current);
      state.rackLayoutBomCheck = Object.assign({}, diff, { action, at: new Date().toISOString() });
    }
    updateBomCheckPanel();
  }

  function compareRackLayoutBomNow() {
    if (!state.current) return;
    runRackLayoutBomCheck('手动比对 RackLayout');
    const result = state.rackLayoutBomCheck;
    toast(result?.consistent
      ? `RackLayout BOM 比对一致：${result.summary}`
      : `RackLayout 与 BOM 存在 ${result?.diffs?.length || 0} 项差异，请查看比对面板。`);
  }

  function assetProjectReadiness() {
    if (!state.current) return { ok: false, status: '无布局', reason: '当前没有可生成资产表的机柜布局。' };
    applyRackDetailOverrides(state.current);
    if (state.current.recommendation || !state.project) {
      return { ok: false, status: '待保存项目', reason: '请先完成机柜落位与 RackLayout，并点击页面顶部“保存为项目”；保存成功后再计算并下载资产表。' };
    }
    if (state.current.dirty === true || state.current.draft === true) {
      return { ok: false, status: '有未保存修改', reason: '当前项目有未保存修改，请先点击页面顶部“保存为项目”，保存后再重新计算并下载资产表。' };
    }
    if (isB300Layout()) {
      let b300Validation = state.current.status;
      try { if (global.B300Planning?.validate) b300Validation = global.B300Planning.validate(state.current); } catch (error) { b300Validation = { valid: false, errors: [{ text: error.message || '校验失败' }] }; }
      if (!b300Validation?.valid) return { ok: false, status: '布局校验未通过', reason: `B300 布局校验未通过：${b300Validation?.errors?.slice(0, 2).map(item => item.text || item).join('；') || '请检查 B300 参数'}` };
      return { ok: true, status: '已保存项目（初步/待工程确认）', reason: '' };
    }
    if (state.current.siteCheck && !state.current.siteCheck.ok) {
      return { ok: false, status: '机房条件不满足', reason: '机房条件不满足 RD 要求，请先调整机房条件后再保存项目和计算资产表。' };
    }
    if (state.current.siteCheck) {
      if (state.positionBomCheck?.consistent !== true) {
        return { ok: false, status: '机柜落位 BOM 未确认', reason: '请先完成机柜落位 BOM 比对并确保一致。' };
      }
      if (state.rackLayoutBomCheck?.consistent !== true) {
        return { ok: false, status: 'RackLayout BOM 未确认', reason: '请先完成 RackLayout BOM 比对（上传 RackLayout Excel、修改明细或点击“立即比对 RackLayout”）并确保一致。' };
      }
    }
    const bomDiff = computeBomDiff(state.current);
    if (!bomDiff.consistent) {
      return { ok: false, status: 'BOM 存在差异', reason: `当前落位设备清单与 BOM 存在 ${bomDiff.diffs.length} 项差异，请先修正：${bomDiff.diffs.slice(0, 2).join('；')}` };
    }
    let validation = state.current.status;
    try { if (global.LayoutModel?.validate) validation = global.LayoutModel.validate(state.current); } catch (error) { validation = { valid: false, errors: [{ text: error.message || '校验失败' }] }; }
    if (!validation?.valid) return { ok: false, status: '布局校验未通过', reason: `当前 RackLayout 校验未通过：${validation?.errors?.slice(0, 2).map(item => item.text).join('；') || '请检查布局'}` };
    return { ok: true, status: '已保存项目', reason: '' };
  }

  function updateAssetRegisterPanel() {
    const bar = $('rlAssetRegisterBar');
    if (!bar) return;
    const visible = !!state.current && !isB300Layout();
    bar.hidden = !visible;
    if (!visible) return;
    const status = $('rlAssetConfirmStatus');
    const summary = $('rlAssetRegisterSummary');
    const downloadButton = bar.querySelector('[data-layout-action="download-assets-xlsx"]');
    const readiness = assetProjectReadiness();
    if (downloadButton) {
      downloadButton.disabled = !readiness.ok;
      downloadButton.title = readiness.ok ? '按当前已保存项目布局生成资产表' : readiness.reason;
    }
    if (status) {
      status.textContent = readiness.status;
      status.className = `rl-site-status${readiness.ok ? ' ok' : ''}`;
    }
    if (!summary) return;
    if (!readiness.ok) {
      summary.textContent = readiness.reason;
      return;
    }
    try {
      const data = global.RackAssetRegister.referenceData(state.current, {
        projectName: $('rlProjectName')?.value?.trim() || state.project?.name || saveName()
      });
      const b300Note = data.preliminary ? ` · B300 六表 v1 初步/待工程确认${(data.warnings || []).length ? `（${data.warnings.length} 条提示）` : ''}` : '';
      summary.textContent = `项目已保存：${n(data.counts.buildings)} 个 Building / ${n(data.counts.rooms)} 个 Room / ${n(data.counts.rows)} 行 / ${n(data.counts.racks)} 个机柜 / ${n(data.counts.rackSpaces)} 条 RackSpace${b300Note}；点击“下载资产表”生成 IDC / Building / Room / Row / Rack / RackSpace 六表。`;
    } catch (error) {
      if (downloadButton) downloadButton.disabled = true;
      summary.textContent = `资产位置计算失败：${error.message || error}`;
    }
  }

  function downloadAssetsWorkbook() {
    try {
      if (!state.current) return toast('当前没有可生成资产表的机柜布局。');
      const readiness = assetProjectReadiness();
      if (!readiness.ok) return toast(readiness.reason);
      if (!global.RackAssetRegister || typeof global.RackAssetRegister.referenceData !== 'function') return toast('资产表组件尚未加载，请强制刷新页面后重试。');
      if (!isB300Layout() && (!global.RackULayout || typeof global.RackULayout.planRack !== 'function')) return toast('Rack U 位布局组件尚未加载，请强制刷新页面后重试。');
      if (!state.current) return toast('当前没有可生成资产表的机柜布局。');
      if (state.current?.recommendation && state.current.siteCheck && !state.current.siteCheck.ok) return toast('机房条件不满足 RD 要求，请先调整机房条件后再下载资产表。');
      const meta = {
        projectName: $('rlProjectName')?.value?.trim() || state.project?.name || saveName(),
        projectId: state.project?.id || '',
        sourceBomId: state.sourceBomId || '',
        revision: state.sourceBom?.result?.revision != null ? state.sourceBom.result.revision : (state.current.resultRevision ?? ''),
        result: state.sourceBom?.result || null,
        projectVersionNo: state.project?.versionNo || null,
        projectVersionId: state.project?.versionId || '',
        hallId: state.hall?.identity?.hallId || state.current.settings?.dataHall?.identity?.hallId || '',
        roomName: state.hall?.identity?.name || '',
        generatedAt: new Date().toISOString()
      };
      const summary = global.RackAssetRegister.referenceData(state.current, meta);
      const workbook = global.RackAssetRegister.workbook(state.current, meta);
      download(workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${safeFile()}_资产表.xlsx`);
      toast(`已导出项目 v${state.project?.versionNo || 1} 机架位信息表（IDC / Building / Room / Row / Rack / RackSpace）：${summary.counts.buildings} 个 Building、${summary.counts.rooms} 个 Room、${summary.counts.rows} 行、${summary.counts.racks} 个机柜、${summary.counts.rackSpaces} 条机架位。`);
    } catch (error) {
      console.warn('资产表生成失败', error);
      toast(`资产表生成失败：${error.message || error}`);
    }
  }

  function rackVisualHeight(layout, rack, roomU) {
    if (!rack) return Number(roomU) || 48;
    if (rack.type === 'gpu') return 48;
    return Math.max(1, Number(rack.rackUHeight) || Number(roomU) || Number(layout.settings?.ruin) || Number(layout.siteConditions?.rackUHeight) || 48);
  }

  function rackTileMeta(rack, item) {
    const text = `${item?.rawLabel || ''} ${item?.label || ''} ${item?.model || ''} ${item?.role || ''}`.toUpperCase();
    if (/Q3400/.test(text)) return { code: 'Q3400', style: 'rackTileLightPurple' };
    if (/SN5610|SN5600/.test(text)) return { code: 'SN5610', style: 'rackTileLightGreen' };
    if (/SN4700/.test(text)) return { code: 'SN4700', style: 'rackTileSky' };
    if (/SN2201/.test(text)) return { code: 'SN2201', style: 'rackTileCyan' };
    if (/防火墙|FIREWALL/.test(text)) return { code: 'FW', style: 'rackTileOrange' };
    if (/HPS\s*服务器/.test(text)) return { code: 'HPS', style: 'rackTilePurple' };
    if (/普通服务器/.test(text)) return { code: 'SRV', style: 'rackTileGreen' };
    if (/扩容预留/.test(text)) return { code: '预留', style: 'rackTileGray' };
    if (rack?.type === 'custom') return { code: 'CUSTOM', style: 'rackTileLightOrange' };
    const category = String(item?.category || '').toLowerCase();
    if (category === 'oob') return { code: 'OOB', style: 'rackTileLightYellow' };
    if (category === 'server') return { code: 'SRV', style: 'rackTileLightBlue' };
    if (category === 'network') return { code: 'NET', style: 'rackTileSky' };
    if (category === 'custom') return { code: 'CUSTOM', style: 'rackTileLightOrange' };
    return { code: 'DEV', style: 'rackTileGray' };
  }

  function gpuTileStyleKey(deviceType) {
    const key = String(deviceType || '').toUpperCase();
    if (key === 'PWRS') return 'rackTileRed';
    if (key === 'CTRAY') return 'rackTileYellow';
    if (key === 'STRAY') return 'rackTileLightYellow';
    if (key === 'NVMS') return 'rackTileGray';
    return 'rackTileGray';
  }

  function rackLayoutSheetName(base, used) {
    let name = String(base || 'RackLayout').replace(/[\\\/?*\[\]:]/g, '-').replace(/'/g, '').replace(/\s+/g, ' ').trim() || 'RackLayout';
    if (name.length > 31) name = name.slice(0, 31);
    let candidate = name;
    let index = 2;
    while (used.has(candidate.toLowerCase())) {
      const suffix = `_${index}`;
      candidate = `${name.slice(0, 31 - suffix.length)}${suffix}`;
      index += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  }

  function rackLayoutExportRows(layout) {
    const headers = ['Rack ID', '机柜编号', '显示名称', '机房', '行', '柜位', '机柜U高', '额定功率(kW)', 'PDU容量(kW)', '行号', '设备名称', '型号', '数量', '单位', '设备U高', '角色', 'U位（起始U，逗号分隔）', '设备类型', '占U范围', '备注'];
    const rows = [headers];
    for (const rack of layout.racks || []) {
      if (!rack || rack.type === 'cdu') continue;
      const loc = slotLocationForRack(rack.id);
      const rackU = rackUHeightFor(rack);
      const plan = global.RackULayout.planRack(rack, rackU);
      const components = rack.components || [];
      const startsByComp = new Map();
      const rangesByComp = new Map();
      const codeByComp = new Map();
      let allPlaced = true;
      for (const item of plan.items || []) {
        const placement = (plan.placements || []).find(entry => entry.item === item);
        if (!placement) { allPlaced = false; continue; }
        if (item.componentIndex !== undefined && item.componentIndex !== null) {
          const list = startsByComp.get(item.componentIndex) || [];
          list.push(placement.uStart);
          startsByComp.set(item.componentIndex, list);
          const ranges = rangesByComp.get(item.componentIndex) || [];
          ranges.push({ start: placement.uStart, end: placement.uEnd });
          rangesByComp.set(item.componentIndex, ranges);
          if (!codeByComp.has(item.componentIndex)) codeByComp.set(item.componentIndex, rackTileMeta(rack, item).code);
        }
      }
      const canWriteU = rack.type !== 'gpu' && allPlaced && (plan.items || []).length > 0 && (plan.unplaced || []).length === 0;
      const roomText = [loc.building, loc.room].filter(Boolean).join(' / ') || loc.hall || '';
      const meta = {
        rackId: rack.id, rackCode: loc.rackCode || rack.rackCode || '',
        label: rack.label || '', room: roomText, rowCode: loc.rowCode || '', position: loc.position ?? '',
        rackU, power: Number(rack.power) || 0, pdu: rack.pduCapacityKw === null || rack.pduCapacityKw === undefined ? '' : Number(rack.pduCapacityKw)
      };
      if (!components.length) {
        rows.push([meta.rackId, meta.rackCode, meta.label, meta.room, meta.rowCode, meta.position, meta.rackU, meta.power, meta.pdu, 0, '', '', '', '', '', '', '', '', '', '']);
        continue;
      }
      components.forEach((component, index) => {
        const first = index === 0;
        const uList = canWriteU ? (startsByComp.get(index) || []).join(',') : '';
        const ranges = (rangesByComp.get(index) || []).slice().sort((a, b) => b.start - a.start)
          .map(range => range.start === range.end ? `U${range.start}` : `U${range.start}–U${range.end}`).join('、');
        const deviceType = rack.type === 'gpu' ? 'NVL72整柜' : (codeByComp.get(index) || '');
        const uRange = rack.type === 'gpu' ? 'U1–U48（固定模板）' : ranges;
        rows.push([
          meta.rackId, meta.rackCode,
          first ? meta.label : '', first ? meta.room : '', first ? meta.rowCode : '', first ? meta.position : '',
          first ? meta.rackU : '', first ? meta.power : '', first ? meta.pdu : '',
          index + 1, String(component.label || ''), String(component.model || ''), Number(component.qty) || 0,
          String(component.unit || '台'), component.uHeight === undefined || component.uHeight === null ? '' : Number(component.uHeight),
          (component.roleCode ? `${component.roleCode} ${component.role || ''}`.trim() : String(component.role || '')), uList, deviceType, uRange, '机柜样式图见对应排工作表'
        ]);
      });
    }
    return { headers, rows };
  }

  function rackRowVisualDescriptors(layout) {
    const descriptions = [];
    const used = new Set(['设备清单', '说明', '机柜总览']);
    const groups = (layout.aislePlan?.groups || []).filter(group => group && group.hasAisle !== false && Array.isArray(group.rows));
    groups.forEach(group => {
      group.rows.forEach(row => {
        if (!row || !Array.isArray(row.slots)) return;
        const explicitCount = row.columnRackCountExplicit && Number.isInteger(Number(row.columnRackCount)) && Number(row.columnRackCount) >= 0 ? Number(row.columnRackCount) : null;
        const capacity = explicitCount !== null
          ? Math.max(1, explicitCount)
          : Math.max(1, Number(row.columnRackCount) || 0, Number(group.siteRacksPerColumn) || 0, (row.slots || []).length);
        const building = String(group.siteBuildingName || 'DC1').trim() || 'DC1';
        let roomShort = String(group.siteRoomName || group.siteHallCode || layout.settings?.roomId || 'Room').trim() || 'Room';
        if (roomShort.includes('/')) roomShort = roomShort.split('/').pop().trim();
        if (building && roomShort.toLowerCase().startsWith(`${building.toLowerCase()}_`)) roomShort = roomShort.slice(building.length + 1);
        if (building && roomShort.toLowerCase().startsWith(`${building.toLowerCase()}-`)) roomShort = roomShort.slice(building.length + 1);
        const rowCode = String(row.code || '').trim() || 'A';
        const roomU = Number(group.siteRackUHeight) || Number(layout.settings?.ruin) || Number(layout.siteConditions?.rackUHeight) || 48;
        let canvasU = Math.max(48, roomU);
        for (const slot of row.slots) {
          if (slot && slot.rack) canvasU = Math.max(canvasU, rackVisualHeight(layout, slot.rack, roomU));
        }
        const sheetName = rackLayoutSheetName(`${building}-${roomShort}_${rowCode}`, used);
        descriptions.push({ layout, group, row, building, roomShort, rowCode, sheetName, capacity, canvasU, roomU });
      });
    });
    return descriptions;
  }

  function buildRackElevationSheet(desc) {
    const C = (value, style = 'value') => global.XLSXWriter.dataCell(value, global.XLSXWriter.NS[style]);
    const NS = global.XLSXWriter.NS;
    const colLetter = index => { let result = ''; let n = index + 1; while (n > 0) { const mod = (n - 1) % 26; result = String.fromCharCode(65 + mod) + result; n = Math.floor((n - mod - 1) / 26); } return result; };
    const { group, row, building, roomShort, rowCode, capacity, canvasU } = desc;
    const endCol = capacity + 1;
    const lastColLetter = colLetter(endCol - 1);
    const rows = [];
    const merges = [];
    const titleRow = (text, style) => {
      const arr = Array.from({ length: endCol }, () => C('', style));
      arr[0] = C(text, style);
      return arr;
    };
    const slots = [];
    for (let pos = 1; pos <= capacity; pos += 1) {
      const slot = row.slots[pos - 1] || null;
      slots.push({ pos, slot, rack: slot && slot.rack ? slot.rack : null });
    }
    const rackCount = slots.filter(item => item.rack).length;
    const emptyCount = capacity - rackCount;
    rows.push(titleRow(`${building} · ${roomShort} · ${rowCode}排 · 单排连续 Rack Layout`, 'rackTitle'));
    rows.push(titleRow('Unit No 底部向上｜灰色=空机柜位｜彩色=设备占U位｜深灰=机柜模板外U位｜纵向合并范围=实际占U位｜网络角色：GS0 东西向接入 / GS1 东西向Spine / GS2 东西向Core；S0 南北向接入 / S1 南北向Spine / S2 南北向Core；border Border Leaf；MS0/MS1/MS2 OOB网络设备接入/汇聚/核心；BS0/BS1/BS2 服务器管理口接入/汇聚/核心', 'rackSubtitle'));
    const infoCells = Array.from({ length: endCol }, () => C('', 'value'));
    const infoSegment = (start, end, style, text) => {
      if (start >= endCol) return;
      const clippedEnd = Math.min(end, endCol - 1);
      if (clippedEnd < start) return;
      for (let colIndex = start; colIndex <= clippedEnd; colIndex += 1) infoCells[colIndex] = C(colIndex === start ? text : '', style);
      if (clippedEnd > start) merges.push(`${colLetter(start)}3:${colLetter(clippedEnd)}3`);
    };
    if (endCol >= 12) {
      infoSegment(0, 2, 'rackInfoLink', 'Rack Layout · 机柜立面');
      infoSegment(3, 5, 'rackInfoGreen', `实放机柜 ${rackCount} 个 · 空位 ${emptyCount} 个 · 总位置 ${capacity}`);
      infoSegment(6, 10, 'rackInfoGrayLeft', '设备色块纵向合并 = 实际占 U 位 · 颜色区分设备类型');
      infoSegment(11, endCol - 1, 'rackInfoGrayRight', `${building} · ${roomShort} · ${rowCode}排 · U高 ${canvasU}U`);
    } else {
      infoSegment(0, endCol - 1, 'rackInfoGrayLeft', `实放机柜 ${rackCount} 个 · 空位 ${emptyCount} 个 · 总位置 ${capacity}`);
    }
    rows.push(infoCells);
    rows.push(titleRow(`连续编号：01–${String(capacity).padStart(2, '0')}；空位仅示意、不计资产。每个设备块标注设备类型代码（SN5610/SN4700/SN2201/Q3400…），设备类型与网络角色代码配合使用；纵向合并即实际占 U 位（Unit No 底部向上）。`, 'rackInfo'));
    merges.push(`A1:${lastColLetter}1`, `A2:${lastColLetter}2`, `A4:${lastColLetter}4`);
    const header = [C('U位', 'rackCorner')];
    for (const item of slots) {
      const label = `${roomShort}-${rowCode}-${String(item.pos).padStart(2, '0')}`;
      header.push(item.rack ? C(label, 'rackHeader') : C(`${label}\n空位`, 'rackHeaderEmpty'));
    }
    rows.push(header);
    const uRows = new Map();
    const visualHeights = new Map(slots.filter((item) => item.rack).map((item) => [item.rack.id, rackVisualHeight(desc.layout || state.current, item.rack, desc.roomU)]));
    for (let u = canvasU; u >= 1; u -= 1) {
      const cells = [C(u, u % 5 === 0 ? 'rackU' : 'rackUAlt')];
      for (const item of slots) {
        if (!item.rack) { cells.push(C('', 'rackEmpty')); continue; }
        const outsideGpuTemplate = item.rack.type === 'gpu' && u > (visualHeights.get(item.rack.id) || 48);
        cells.push(C('', outsideGpuTemplate ? 'rackGpuUnused' : (u % 2 === 0 ? 'rackGridAlt' : 'rackGrid')));
      }
      rows.push(cells);
      uRows.set(u, rows.length - 1);
    }
    // Empty cabinet positions: continuous grey placeholders.
    slots.forEach((item, slotIndex) => {
      if (item.rack) return;
      const colIndex = slotIndex + 1;
      const letter = colLetter(colIndex);
      rows[5][colIndex].value = '空\n机\n柜\n位';
      rows[5][colIndex].style = NS.rackEmpty;
      merges.push(`${letter}6:${letter}${5 + canvasU}`);
    });
    // Rack device U tiles.
    slots.forEach((item, slotIndex) => {
      if (!item.rack) return;
      const colIndex = slotIndex + 1;
      const rack = item.rack;
      if (rack.type === 'gpu') {
        const spaces = global.RackAssetRegister?.gpuSpaces?.() || [];
        for (const entry of spaces) {
          const rowIndex = uRows.get(Number(entry.unit));
          if (rowIndex === undefined) continue;
          const cell = rows[rowIndex][colIndex];
          const styleKey = gpuTileStyleKey(entry.deviceType);
          cell.value = String(entry.deviceType);
          cell.style = NS[styleKey] || NS.rackTileGray;
        }
        return;
      }
      const rackU = visualHeights.get(rack.id) || rackVisualHeight(desc.layout || state.current, rack, desc.roomU);
      const plan = global.RackULayout.planRack(rack, rackU);
      for (const placement of plan.placements || []) {
        const start = Math.max(1, Number(placement.uStart));
        const end = Math.min(canvasU, Number(placement.uEnd));
        if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) continue;
        const topRowIndex = uRows.get(end);
        const bottomRowIndex = uRows.get(start);
        if (topRowIndex === undefined || bottomRowIndex === undefined) continue;
        const meta = rackTileMeta(rack, placement.item);
        const styleId = NS[meta.style] || NS.rackTileGray;
        for (let ri = topRowIndex; ri <= bottomRowIndex; ri += 1) rows[ri][colIndex].style = styleId;
        const itemRoleCode = placement.item.roleCode || (global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(placement.item.rawLabel || placement.item.label, placement.item.role, rack.type) : '');
        rows[topRowIndex][colIndex].value = itemRoleCode ? `${itemRoleCode} · ${meta.code}` : meta.code;
        if (bottomRowIndex > topRowIndex) {
          const letter = colLetter(colIndex);
          merges.push(`${letter}${topRowIndex + 1}:${letter}${bottomRowIndex + 1}`);
        }
      }
    });
    const widths = [7, ...Array.from({ length: capacity }, () => 14)];
    return {
      name: desc.sheetName, widths, rows, merges, orientation: 'landscape', tabColor: 'FF008C95',
      defaultColWidth: 9, defaultRowHeight: 16.8,
      freeze: { xSplit: 1, ySplit: 5, topLeftCell: 'B6', activePane: 'bottomRight' },
      rowHeight: (index) => {
        if (index === 1) return 34;
        if (index === 2) return 32;
        if (index === 3) return 22;
        if (index === 4) return 22;
        if (index === 5) return 32;
        return 12;
      }
    };
  }

  function exportRackLayoutWorkbook(layout) {
    if (!global.XLSXWriter) throw new Error('Excel 写入组件尚未加载。');
    if (global.HotAisleLayout?.annotateNetworkRoles) global.HotAisleLayout.annotateNetworkRoles(layout, { refreshSummaries: true });
    if (!global.XLSXWriter.NS || !global.XLSXWriter.NS.rackGpuUnused || !global.XLSXWriter.NS.rackCorner) {
      throw new Error('Excel 样式组件版本过旧（被浏览器缓存），请强制刷新页面（Ctrl/⌘+Shift+R）后重新下载。');
    }
    const visualSheets = rackRowVisualDescriptors(layout).map(desc => buildRackElevationSheet(desc));
    if (!visualSheets.length) throw new Error('当前布局没有可生成的机柜排工作表。');
    return global.XLSXWriter.makeWorkbook(visualSheets, {
      title: `${$('rlProjectName')?.value?.trim() || state.project?.name || 'GB300'} · RackLayout（机柜样式）`,
      description: '机柜样式 Rack Layout（逐 U 设备位置）；按 Room/排 分表展示连续机柜列与设备占U范围',
      generatedAt: new Date().toISOString()
    });
  }

  function downloadRackLayoutWorkbook() {
    try {
      if (!state.current) return toast('当前没有机柜布局。');
      if (isB300Layout()) return toast('HGX B300 的 RackLayout Excel 编辑暂未开放');
      if (state.positionBomCheck?.consistent !== true) return toast('请先完成机柜落位并确保“机柜落位 BOM 比对”一致，再下载 RackLayout Excel。');
      const bytes = exportRackLayoutWorkbook(state.current);
      const rev = state.sourceBom?.generatorRevision ?? state.sourceBom?.result?.revision ?? state.current.resultRevision ?? 1;
      download(bytes, XLSX_MIME, `${safeFile()}_RackLayout_rev${rev}.xlsx`);
      toast('已下载机柜样式 RackLayout Excel（按 Room/排 分表，设备按 U 位合并显示具体位置；不含设备清单/说明表）。');
    } catch (error) {
      toast(`RackLayout Excel 生成失败：${error.message || error}`);
    }
  }

  function normalizeVisualTileCode(raw) {
    const text = String(raw || '').trim();
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length > 1) return lines[lines.length - 1];
    return text.replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+|border)\s*·\s*/i, '').replace(/^(?:GS\d+|S\d+|MS\d+|BS\d+)\s+/i, '').trim();
  }

  function parseRackLayoutVisualWorkbook(workbook, layout) {
    const errors = [];
    const descriptors = rackRowVisualDescriptors(layout);
    if (!descriptors.length) return { valid: false, errors: ['当前布局没有机柜排工作表。'], mode: 'visual' };
    const patches = {};
    let changedBlocks = 0;
    const readUStarts = (rack, plan) => (plan.items || []).map(item => {
      const placement = (plan.placements || []).find(entry => entry.item === item);
      return placement ? placement.uStart : null;
    });
    for (const desc of descriptors) {
      const sheet = workbook.Sheets[desc.sheetName];
      if (!sheet) {
        errors.push(`缺少机柜排工作表“${desc.sheetName}”；请重新下载最新 RackLayout Excel。`);
        continue;
      }
      const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: true, defval: '' });
      const merges = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];
      const mergeByStart = new Map();
      for (const merge of merges) mergeByStart.set(`${merge.s.r}|${merge.s.c}`, merge);
      for (let pos = 1; pos <= desc.capacity; pos += 1) {
        const slot = desc.row.slots[pos - 1];
        const rack = slot && slot.rack ? slot.rack : null;
        if (!rack) continue;
        const colIndex = pos; // A=0, slot 1 => column B (index 1)
        const headerText = String(rows[4]?.[colIndex] ?? '').trim();
        const expectedLabel = `${desc.roomShort}-${desc.rowCode}-${String(pos).padStart(2, '0')}`;
        if (!headerText || !headerText.startsWith(expectedLabel)) {
          errors.push(`工作表 ${desc.sheetName} 第 ${pos + 1} 列：机柜表头“${headerText}”与预期“${expectedLabel}”不一致。`);
          continue;
        }
        if (rack.type === 'gpu') continue; // GPU rack follows fixed reference template
        const blocks = [];
        let rIndex = 5;
        while (rIndex < 5 + desc.canvasU) {
          const rawValue = String(rows[rIndex]?.[colIndex] ?? '').trim();
          const merge = mergeByStart.get(`${rIndex}|${colIndex}`);
          if (rawValue && rawValue !== '空\n机\n柜\n位' && !rawValue.includes('空机柜位')) {
            const endRowIndex = merge ? merge.e.r : rIndex;
            const uEnd = desc.canvasU - (rIndex - 5);
            const uStart = desc.canvasU - (endRowIndex - 5);
            blocks.push({ code: normalizeVisualTileCode(rawValue), uStart, uEnd });
            rIndex = endRowIndex + 1;
            continue;
          }
          rIndex += 1;
        }
        const items = global.RackULayout.expandDevices(rack);
        const expectedByCode = new Map();
        items.forEach((item, index) => {
          const code = rackTileMeta(rack, item).code;
          if (!expectedByCode.has(code)) expectedByCode.set(code, []);
          expectedByCode.get(code).push({ item, index });
        });
        const blocksByCode = new Map();
        for (const block of blocks) {
          if (!blocksByCode.has(block.code)) blocksByCode.set(block.code, []);
          blocksByCode.get(block.code).push(block);
        }
        const allCodes = new Set([...expectedByCode.keys(), ...blocksByCode.keys()]);
        const mismatches = [];
        for (const code of allCodes) {
          const expectedCount = (expectedByCode.get(code) || []).length;
          const actualCount = (blocksByCode.get(code) || []).length;
          if (expectedCount !== actualCount) mismatches.push(`${code} 应为 ${expectedCount} 块 / 图中 ${actualCount} 块`);
        }
        if (mismatches.length) {
          errors.push(`机柜 ${rack.id}（${expectedLabel}）机柜样式图中的设备代码/数量与当前设备清单不一致：${mismatches.join('，')}；修改设备数量/型号请在页面“编辑设备清单与 U 位”中操作。`);
          continue;
        }
        const starts = new Array(items.length).fill(null);
        const usedU = new Map();
        let valid = true;
        for (const [code, expectedItems] of expectedByCode.entries()) {
          const codeBlocks = (blocksByCode.get(code) || []).slice().sort((a, b) => a.uStart - b.uStart);
          expectedItems.forEach((entry, index) => {
            const block = codeBlocks[index];
            if (!block || block.uStart < 1 || block.uEnd > desc.canvasU || block.uStart > block.uEnd) {
              errors.push(`机柜 ${rack.id}（${expectedLabel}）设备块范围无效。`);
              valid = false;
              return;
            }
            starts[entry.index] = block.uStart;
            for (let unit = block.uStart; unit <= block.uEnd; unit += 1) {
              if (usedU.has(unit)) {
                errors.push(`机柜 ${rack.id}（${expectedLabel}）U${unit} 位冲突：「${usedU.get(unit)}」与「${code}」重叠。`);
                valid = false;
                break;
              }
              usedU.set(unit, code);
            }
          });
        }
        if (!valid) continue;
        const cleanStarts = starts.filter(value => value !== null);
        if (cleanStarts.length !== items.length) {
          errors.push(`机柜 ${rack.id}（${expectedLabel}）部分设备没有识别到 U 位。`);
          continue;
        }
        // Compare with the current effective U starts so unchanged racks are not written as overrides.
        const currentPlan = global.RackULayout.planRack(rack, rackVisualHeight(layout, rack, desc.roomU));
        const currentStarts = readUStarts(rack, currentPlan);
        if (JSON.stringify(currentStarts) !== JSON.stringify(cleanStarts)) {
          patches[rack.id] = { uStarts: cleanStarts };
          changedBlocks += 1;
        }
      }
    }
    if (errors.length) return { valid: false, errors, mode: 'visual' };
    return { valid: true, errors: [], patches, mode: 'visual', changed: changedBlocks };
  }

  function parseRackLayoutWorkbook(workbook) {
    const normalize = value => String(value ?? '').toLowerCase().replace(/[\s（）()\[\]【】,，:：\/_\-]/g, '');
    const aliases = {
      rackId: ['rackid'], rackCode: ['机柜编号'], label: ['显示名称'], room: ['机房', '机房房间'], rowCode: ['行'],
      position: ['柜位'], rackU: ['机柜u高'], power: ['额定功率kw'], pdu: ['pdu容量kw'], rowNo: ['行号'],
      deviceLabel: ['设备名称'], deviceModel: ['型号'], deviceQty: ['数量'], deviceUnit: ['单位'],
      deviceUHeight: ['设备u高'], deviceRole: ['角色'], uStarts: ['u位起始u逗号分隔', 'u位']
    };
    const sheetName = workbook.SheetNames.find(name => String(name).trim() === '设备清单')
      || workbook.SheetNames.find(name => /racklayout明细/i.test(name))
      || workbook.SheetNames.find(name => /设备清单/.test(String(name)));
    if (!sheetName) return parseRackLayoutVisualWorkbook(workbook, state.current);
    if (!sheetName) return { valid: false, errors: ['RackLayout Excel 中没有工作表'] };
    const rows = global.XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: true, defval: '', blankrows: false });
    let headerIndex = -1;
    let col = {};
    for (let i = 0; i < Math.min(rows.length, 12); i += 1) {
      const map = {};
      for (let c = 0; c < (rows[i] || []).length; c += 1) {
        const key = normalize(rows[i][c]);
        for (const [field, list] of Object.entries(aliases)) {
          if (map[field] !== undefined) continue;
          if (list.some(alias => key === normalize(alias) || (field === 'uStarts' && key.startsWith('u位起始')))) map[field] = c;
        }
      }
      if (map.rackId !== undefined && map.deviceLabel !== undefined && map.rackU !== undefined) { headerIndex = i; col = map; break; }
    }
    if (headerIndex < 0) return { valid: false, errors: ['未识别到 RackLayout 表头；请重新下载最新的 RackLayout Excel 再修改上传。'] };
    const required = ['rackId', 'rackCode', 'label', 'room', 'rowCode', 'position', 'rackU', 'power', 'pdu', 'rowNo', 'deviceLabel', 'deviceModel', 'deviceQty', 'deviceUnit', 'deviceUHeight', 'deviceRole', 'uStarts'];
    const missingCols = required.filter(field => col[field] === undefined);
    if (missingCols.length) return { valid: false, errors: [`RackLayout Excel 缺少必要列：${missingCols.join('、')}`] };
    const str = value => String(value ?? '').trim();
    const read = (row, field) => row[col[field]] ?? '';
    const rackMap = new Map((state.current.racks || []).filter(rack => rack && rack.type !== 'cdu').map(rack => [rack.id, rack]));
    const entries = new Map();
    const errors = [];
    for (let r = headerIndex + 1; r < rows.length; r += 1) {
      const row = rows[r] || [];
      if (row.every(cell => str(cell) === '')) continue;
      const rackId = str(read(row, 'rackId'));
      if (!rackId) { errors.push(`第 ${r + 1} 行：Rack ID 不能为空`); continue; }
      const target = rackMap.get(rackId);
      if (!target) { errors.push(`第 ${r + 1} 行：未知机柜 Rack ID「${rackId}」`); continue; }
      let entry = entries.get(rackId);
      if (!entry) { entry = { rackId, target, meta: {}, comps: [] }; entries.set(rackId, entry); }
      const setMeta = (field, raw) => {
        const text = str(raw);
        if (!text) return;
        if (entry.meta[field] === undefined) entry.meta[field] = text;
        else if (String(entry.meta[field]) !== text) errors.push(`第 ${r + 1} 行：机柜 ${rackId} 的 ${field === 'label' ? '显示名称' : field === 'power' ? '额定功率' : field === 'pdu' ? 'PDU容量' : '机柜U高'} 在多行中不一致`);
      };
      setMeta('label', read(row, 'label'));
      setMeta('room', read(row, 'room'));
      setMeta('rowCode', read(row, 'rowCode'));
      setMeta('position', read(row, 'position'));
      setMeta('rackU', read(row, 'rackU'));
      setMeta('power', read(row, 'power'));
      setMeta('pdu', read(row, 'pdu'));
      const deviceLabel = str(read(row, 'deviceLabel'));
      const deviceModel = str(read(row, 'deviceModel'));
      const deviceQty = str(read(row, 'deviceQty'));
      const uRaw = str(read(row, 'uStarts'));
      if (!deviceLabel && !deviceModel && !deviceQty && !uRaw) continue;
      entry.comps.push({
        line: r + 1, order: Number(read(row, 'rowNo')) || entry.comps.length + 1,
        label: deviceLabel, model: deviceModel, qtyRaw: read(row, 'deviceQty'),
        unit: str(read(row, 'deviceUnit')) || '台', uHeightRaw: str(read(row, 'deviceUHeight')),
        role: str(read(row, 'deviceRole')), uRaw
      });
    }
    for (const rackId of rackMap.keys()) {
      if (!entries.has(rackId)) errors.push(`缺少机柜 ${rackId} 的 RackLayout 明细行；请保留所有机柜行（不要删除机柜）。`);
    }
    const patches = {};
    for (const entry of entries.values()) {
      const { rackId, target } = entry;
      const rackU = rackUHeightFor(target);
      if (entry.meta.rackU !== undefined && Number(entry.meta.rackU) !== rackU) {
        errors.push(`机柜 ${rackId}：机柜 U 高由 Room 配置决定（${rackU}U），不能在 RackLayout Excel 中修改。`);
      }
      const label = entry.meta.label !== undefined ? String(entry.meta.label) : String(target.label || '');
      if (!label.trim()) errors.push(`机柜 ${rackId}：显示名称不能为空。`);
      let power = Number(target.power) || 0;
      if (entry.meta.power !== undefined) {
        power = Number(entry.meta.power);
        if (!Number.isFinite(power) || power < 0) errors.push(`机柜 ${rackId}：额定功率必须为非负数字，当前为“${entry.meta.power}”。`);
      }
      let pdu = target.pduCapacityKw === undefined ? null : target.pduCapacityKw;
      if (entry.meta.pdu !== undefined) {
        const rawPdu = String(entry.meta.pdu).replace(/\s*kW/i, '').trim();
        if (rawPdu === '' || /^(RD未标注|待确认|未确认)$/.test(rawPdu)) pdu = null;
        else {
          pdu = Number(rawPdu);
          if (!Number.isFinite(pdu) || pdu < 0) errors.push(`机柜 ${rackId}：PDU 容量必须为非负数字或留空，当前为“${entry.meta.pdu}”。`);
        }
      }
      const sorted = entry.comps.slice().sort((a, b) => a.order - b.order || a.line - b.line);
      if (!sorted.length && target.type !== 'spare') errors.push(`机柜 ${rackId}：没有设备行；请保留该机柜至少一个设备行。`);
      const components = [];
      sorted.forEach((item, index) => {
        if (!item.label) { errors.push(`第 ${item.line} 行：设备名称不能为空。`); return; }
        const qty = Number(item.qtyRaw);
        if (!Number.isInteger(qty) || qty < 1) { errors.push(`第 ${item.line} 行：设备「${item.label}」数量必须为正整数。`); return; }
        let uHeight;
        if (item.uHeightRaw !== '') {
          uHeight = Number(item.uHeightRaw);
          if (!Number.isInteger(uHeight) || uHeight < 1) { errors.push(`第 ${item.line} 行：设备「${item.label}」U 高必须为正整数或留空。`); return; }
        }
        const component = { label: item.label, model: item.model, qty, unit: item.unit || '台', role: item.role };
        if (uHeight !== undefined) component.uHeight = uHeight;
        component._uRaw = item.uRaw;
        component._line = item.line;
        components.push(component);
      });
      let uStarts = null;
      if (target.type !== 'gpu' && components.length) {
        const temp = { id: rackId, type: target.type, rackUHeight: rackU, components: components.map(item => { const copy = Object.assign({}, item); delete copy._uRaw; delete copy._line; return copy; }) };
        const items = global.RackULayout.expandDevices(temp);
        const itemsByComp = new Map();
        for (const item of items) {
          if (item.componentIndex === undefined || item.componentIndex === null) continue;
          const list = itemsByComp.get(item.componentIndex) || [];
          list.push(item);
          itemsByComp.set(item.componentIndex, list);
        }
        const startsByComp = new Map();
        let anyProvided = false;
        components.forEach((component, index) => {
          const compItems = itemsByComp.get(index) || [];
          if (!compItems.length) return;
          const rawParts = String(component._uRaw || '').split(/[,，\s]+/).map(part => part.trim()).filter(Boolean);
          if (!rawParts.length) return;
          anyProvided = true;
          if (rawParts.length !== compItems.length) {
            errors.push(`机柜 ${rackId} 设备「${component.label}」数量 ${compItems.length} 台，但 U 位填写了 ${rawParts.length} 个起始 U：${component._uRaw}。`);
            return;
          }
          const starts = rawParts.map(Number);
          if (starts.some(value => !Number.isInteger(value) || value < 1)) {
            errors.push(`机柜 ${rackId} 设备「${component.label}」的 U 位必须为正整数：${component._uRaw}。`);
            return;
          }
          startsByComp.set(index, starts);
        });
        const placeableIndices = [...itemsByComp.keys()];
        if (anyProvided) {
          const missing = placeableIndices.filter(index => !startsByComp.has(index));
          if (missing.length) {
            errors.push(`机柜 ${rackId}：请为所有可落位设备填写起始 U 位，或全部留空自动排布（缺少：${missing.map(index => components[index]?.label || `第${index + 1}项`).join('、')}）。`);
          } else {
            let cursorByComp = new Map();
            const starts = [];
            for (const item of items) {
              const compStarts = startsByComp.get(item.componentIndex);
              if (!compStarts) continue;
              const index = cursorByComp.get(item.componentIndex) || 0;
              cursorByComp.set(item.componentIndex, index + 1);
              starts.push(compStarts[index]);
            }
            // Validate range & overlap.
            const usedU = new Map();
            let validU = true;
            for (let index = 0; index < items.length; index += 1) {
              const item = items[index];
              const start = starts[index];
              const end = start + item.uHeight - 1;
              if (!Number.isInteger(start) || start < 1 || end > rackU) {
                errors.push(`机柜 ${rackId} 设备「${item.label}」起始 U 位 ${start} 无效：设备占 ${item.uHeight}U，需在 1–${rackU - item.uHeight + 1} 范围内。`);
                validU = false; continue;
              }
              for (let u = start; u <= end; u += 1) {
                if (usedU.has(u)) {
                  errors.push(`机柜 ${rackId} U${u} 位冲突：「${usedU.get(u)}」与「${item.label}」重叠。`);
                  validU = false; break;
                }
                usedU.set(u, item.label);
              }
            }
            if (validU) uStarts = starts;
          }
        }
      }
      const cleanComponents = components.map(component => {
        const clean = { label: component.label, model: component.model, qty: component.qty, unit: component.unit, role: component.role };
        const roleCode = global.HotAisleLayout?.roleCodeFor ? global.HotAisleLayout.roleCodeFor(component.label, component.role) : (component.roleCode || '');
        if (roleCode) clean.roleCode = roleCode;
        if (component.uHeight !== undefined) clean.uHeight = component.uHeight;
        return clean;
      });
      const member = target.type === 'gpu' ? target.member : cleanComponents.reduce((sum, component) => sum + Number(component.qty || 0), 0);
      patches[rackId] = { label, power, pduCapacityKw: pdu, components: cleanComponents, uStarts, member };
    }
    return { valid: errors.length === 0, errors, patches };
  }

  async function uploadRackLayoutWorkbook(file) {
    try {
      if (!state.current || !state.sourceBom) throw new Error('请先生成或打开一个落位方案。');
      if (isB300Layout()) throw new Error('HGX B300 的 RackLayout Excel 编辑暂未开放');
      if (state.positionBomCheck?.consistent !== true) throw new Error('请先完成机柜落位并确保“机柜落位 BOM 比对”一致，再上传 RackLayout Excel。');
      if (!file) return;
      if (api()?.ensureXLSX) await api().ensureXLSX();
      if (!global.XLSX || typeof global.XLSX.read !== 'function') throw new Error('Excel 读取组件尚未加载，请稍后再试。');
      const workbook = global.XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', raw: true });
      const parsed = parseRackLayoutWorkbook(workbook);
      if (!parsed.valid) {
        const shown = parsed.errors.slice(0, 3).join('；');
        const more = parsed.errors.length > 3 ? `（共 ${parsed.errors.length} 项，已显示前 3 项）` : '';
        throw new Error(shown + more);
      }
      const next = clone(state.current);
      next.detailOverrides = Object.assign({}, next.detailOverrides || {});
      for (const [rackId, patch] of Object.entries(parsed.patches)) {
        const target = next.racks.find(rack => rack.id === rackId);
        if (!target) continue;
        if (parsed.mode === 'visual') {
          if (patch.uStarts && patch.uStarts.length) target.uStarts = patch.uStarts.slice();
          else delete target.uStarts;
          const override = Object.assign({}, next.detailOverrides[rackId] || {});
          if (patch.uStarts && patch.uStarts.length) override.uStarts = patch.uStarts.slice();
          else delete override.uStarts;
          if (Object.keys(override).length) next.detailOverrides[rackId] = override;
          else delete next.detailOverrides[rackId];
          continue;
        }
        target.label = patch.label;
        target.power = patch.power;
        if (patch.pduCapacityKw === null || patch.pduCapacityKw === undefined) delete target.pduCapacityKw;
        else target.pduCapacityKw = patch.pduCapacityKw;
        target.components = clone(patch.components);
        if (patch.uStarts) target.uStarts = patch.uStarts.slice();
        else delete target.uStarts;
        if (patch.member !== undefined) target.member = patch.member;
        const override = Object.assign({}, next.detailOverrides[rackId] || {});
        override.label = patch.label;
        override.power = patch.power;
        override.pduCapacityKw = patch.pduCapacityKw;
        override.components = clone(patch.components);
        if (patch.member !== undefined) override.member = patch.member;
        if (patch.uStarts) override.uStarts = patch.uStarts.slice();
        else delete override.uStarts;
        next.detailOverrides[rackId] = override;
      }
      applyRackDetailOverrides(next);
      if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(next);
      next.status = global.LayoutModel.validate(next);
      next.dirty = true;
      if (state.current.recommendation) next.draft = true;
      state.undo.push(clone(state.current));
      if (state.undo.length > 20) state.undo.shift();
      state.redo = [];
      state.current = next;
      if (state.current.recommendation && global.LayoutRecommendation?.saveDraft && state.sourceBom?.result) {
        global.LayoutRecommendation.saveDraft(state.sourceBom.result, next);
      }
      const diff = computeBomDiff(next);
      state.rackLayoutBomCheck = Object.assign({}, diff, { action: 'RackLayout Excel 上传', at: new Date().toISOString() });
      render();
      updateBomCheckPanel();
      const changeText = parsed.mode === 'visual' ? `已调整 ${n(parsed.changed || 0)} 个机柜的 U 位` : '设备清单与逐 U 位已更新';
      toast(diff.consistent
        ? `已应用 RackLayout Excel：${changeText}，RackLayout BOM 比对一致（${diff.summary}）。`
        : `已应用 RackLayout Excel：${changeText}；但设备清单与 BOM 存在 ${diff.diffs.length} 项差异，请查看 RackLayout BOM 比对结果并修正后再保存项目。`);
    } catch (error) {
      console.warn(error);
      toast(`RackLayout Excel 未应用：${error.message || error}`);
    }
  }

  function downloadLayoutWorkbook() {
    if (!state.current || !state.sourceBom || !global.LayoutRecommendation) return toast('当前没有可下载的推荐落位。');
    if (state.current?.recommendation && state.current.siteCheck && !state.current.siteCheck.ok) return toast('机房条件不满足 RD 要求，请先调整机房条件后再下载推荐布局。');
    try {
      const bytes = global.LayoutRecommendation.exportWorkbook(state.current, state.sourceBom.result, {
        basis: state.current.recommendation?.baseline || '已编辑 GB300 机柜落位',
        generatedAt: new Date().toISOString()
      });
      const rev = state.sourceBom.generatorRevision ?? state.sourceBom.result.revision ?? state.current.resultRevision ?? 1;
      download(bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${safeFile()}_GB300推荐落位_rev${rev}.xlsx`);
      const multiHall = state.current?.siteCheck?.ok && (state.current.siteCheck.distribution || []).filter(hall => hall.blocks > 0).length > 1;
      toast(multiHall
        ? '已下载多 Data Hall 竖放布局 Excel：可将整台机柜移到任意柜位/留空后上传；系统核对总 BOM 与落位设备清单一致即可应用。'
        : '已下载单张竖放布局 Excel：可将整台机柜的四个字段移到任意柜位/留空后上传；系统只核对总 BOM 与落位设备清单一致。');
    } catch (error) {
      toast(`推荐落位 Excel 生成失败：${error.message || error}`);
    }
  }

  function layoutBomDerivedSummary(layout) {
    const summary = summarizeRackEquipment(layout?.racks || []);
    const tokens = [...summary.tokens.entries()]
      .filter(([key]) => !/^扩容预留位/.test(key))
      .map(([key, qty]) => [String(key), Number(qty) || 0]);
    const types = [...summary.types.entries()].map(([type, qty]) => [String(type), Number(qty) || 0]);
    const racks = (layout?.racks || []).filter((rack) => rack && rack.type !== 'cdu');
    const powerKw = (layout?.racks || []).reduce((sum, rack) => sum + (Number(rack?.power) || 0), 0);
    return {
      tokens, types,
      rackCount: racks.length,
      gpuRacks: racks.filter((rack) => rack.type === 'gpu').length,
      powerKw: Math.round(powerKw * 10) / 10
    };
  }

  function syncLayoutPowerFromEquipment(layout) {
    if (!layout) return layout;
    if (layout.detailOverrides && typeof layout.detailOverrides === 'object') {
      for (const rackId of Object.keys(layout.detailOverrides)) {
        const patch = layout.detailOverrides[rackId];
        if (!patch || typeof patch !== 'object') continue;
        delete patch.power;
        delete patch.pduCapacityKw;
        if (!Object.keys(patch).length) delete layout.detailOverrides[rackId];
      }
    }
    for (const rack of layout.racks || []) {
      if (!rack) continue;
      if (global.HotAisleLayout?.ratedPowerFor) {
        const expected = Number(global.HotAisleLayout.ratedPowerFor(rack));
        if (Number.isFinite(expected)) rack.power = expected;
      }
      if (global.HotAisleLayout?.pduCapacityFor) {
        const pdu = global.HotAisleLayout.pduCapacityFor(rack);
        if (pdu !== null && pdu !== undefined && Number.isFinite(Number(pdu))) rack.pduCapacityKw = Number(pdu);
      }
    }
    return layout;
  }

  function layoutDeviceCounts(layout) {
    const counts = {
      gpu: 0, computeLeaf: 0, computeSpine: 0, computeSuper: 0,
      ciLeaf: 0, ciSpine: 0, sharedCore: 0, hpsLeaf: 0, hpsSpine: 0, cpLeaf: 0, cpSpine: 0,
      oobLeaf: 0, oobSpine: 0, oobCore: 0, oobForOob: 0, oobCorePod: 0, oobInRack: 0,
      borderLease: 0, borderInternet: 0, firewall: 0, hpsQty: 0, appQty: 0
    };
    for (const rack of layout?.racks || []) {
      if (!rack || rack.type === 'cdu') continue;
      const components = Array.isArray(rack.components) ? rack.components : [];
      if (rack.type === 'gpu') {
        counts.gpu += 1;
        for (const component of components) {
          const qty = Number(component?.qty) || 0;
          if (/随柜附带|SN2201_M|机架内\s*TOR/i.test(String(component?.label || ''))) counts.oobInRack += qty;
        }
        continue;
      }
      for (const component of components) {
        const qty = Number(component?.qty) || 0;
        if (!(qty > 0)) continue;
        const label = String(component?.label || '');
        if (/^HPS 服务器/.test(label)) { counts.hpsQty += qty; continue; }
        if (/^普通服务器/.test(label)) { counts.appQty += qty; continue; }
        const classified = global.HotAisleLayout?.classifyComponent ? global.HotAisleLayout.classifyComponent(rack.type, label) : null;
        const code = String(component?.roleCode || classified?.roleCode || '').toLowerCase();
        const role = String(component?.role || classified?.role || '');
        if (!code) continue;
        if (code === 'gs0') counts.computeLeaf += qty;
        else if (code === 'gs1') counts.computeSpine += qty;
        else if (code === 'gs2') counts.computeSuper += qty;
        else if (code === 'border') {
          if (/Firewall|防火墙/.test(label) || role === '防火墙') counts.firewall += qty;
          else if (/SN4700/.test(label)) counts.borderInternet += qty;
          else if (/SN5610/.test(label)) counts.borderLease += qty;
        } else if (code === 'ms0') {
          if (/Core Pod/i.test(label) || /Core Pod/i.test(role)) counts.oobCorePod += qty;
          else if (/OOB for OOB|管理扩展/i.test(label + role)) counts.oobForOob += qty;
          else counts.oobLeaf += qty;
        } else if (code === 'ms1') counts.oobSpine += qty;
        else if (code === 'ms2') counts.oobCore += qty;
        else if (code === 'bs0') counts.oobInRack += qty;
        else if (code === 's0') {
          if (rack.type === 'hps' || /HPS Leaf/i.test(label + role)) counts.hpsLeaf += qty;
          else if (rack.type === 'app' || /Control Leaf|普通服务器 Leaf/i.test(label + role)) counts.cpLeaf += qty;
          else counts.ciLeaf += qty;
        } else if (code === 's1') {
          if (rack.type === 'hps' || /HPS Spine/i.test(label + role)) counts.hpsSpine += qty;
          else if (rack.type === 'app' || /Control Spine|普通服务器 Spine/i.test(label + role)) counts.cpSpine += qty;
          else counts.ciSpine += qty;
        } else if (code === 's2') counts.sharedCore += qty;
      }
    }
    return counts;
  }

  function buildLayoutSyncedBomResult(layout, fileName) {
    const baseRaw = state.sourceBom?.result || api()?.getResult() || null;
    if (!baseRaw || !baseRaw.valid || !baseRaw.bom || !baseRaw.input) throw new Error('当前没有可更新的有效 BOM 来源');
    const result = clone(baseRaw);
    const derived = layoutBomDerivedSummary(layout);
    const counts = layoutDeviceCounts(layout);
    result.arch = Object.assign({}, result.arch || {});
    result.compute = Object.assign({}, result.compute || {}, {
      leaves: counts.computeLeaf, spines: counts.computeSpine, superspines: counts.computeSuper
    });
    result.converged = Object.assign({}, result.converged || {}, {
      ciLeaf: counts.ciLeaf, ciSpine: counts.ciSpine, hpsLeaf: counts.hpsLeaf, hpsSpine: counts.hpsSpine,
      cpLeaf: counts.cpLeaf, cpSpine: counts.cpSpine, hpsQty: counts.hpsQty, appQty: counts.appQty,
      ciCore: counts.sharedCore, hpsCore: counts.sharedCore,
      border: Object.assign({}, result.converged?.border || {}, {
        lease: counts.borderLease, internet: counts.borderInternet, firewall: counts.firewall
      })
    });
    result.oob = Object.assign({}, result.oob || {}, {
      suMgmtLeaf: counts.oobLeaf, oobSpine: counts.oobSpine, oobCore: counts.oobCore,
      oobForOob: counts.oobForOob, coreLeaf: counts.oobCorePod, corePodLeaf: counts.oobCorePod,
      inRackTor: counts.oobInRack
    });
    if (derived.gpuRacks > 0) {
      result.arch.racks = derived.gpuRacks;
      result.arch.gpus = derived.gpuRacks * 72;
      result.input = Object.assign({}, result.input || {}, { racks: derived.gpuRacks });
    }
    if (result.bom && Array.isArray(result.bom.items)) {
      const updateItems = (pattern, qty, unit) => {
        for (const item of result.bom.items) {
          if (!item || !pattern.test(String(item.model || ''))) continue;
          if (unit && item.unit !== unit) continue;
          item.qty = qty;
        }
      };
      updateItems(/^NVIDIA GB300 NVL72 计算整机柜$/, counts.gpu, '柜');
      updateItems(/^HPS 服务器（.*）$/, counts.hpsQty, '台');
      updateItems(/^普通服务器（.*）$/, counts.appQty, '台');
      updateItems(/计算 Leaf$/, counts.computeLeaf, '台');
      updateItems(/计算 Spine$/, counts.computeSpine, '台');
      updateItems(/TAN Leaf$/, counts.ciLeaf, '台');
      updateItems(/共用 Spine$/, counts.ciSpine, '台');
      updateItems(/HPS Leaf$/, counts.hpsLeaf, '台');
      updateItems(/HPS Spine$/, counts.hpsSpine, '台');
      updateItems(/OBJ&CP Leaf$/, counts.cpLeaf, '台');
      updateItems(/行末 OOB 管理/, counts.oobLeaf, '台');
      updateItems(/SN2201_M/, counts.oobInRack, '台');
      updateItems(/OOB Core$/, counts.oobCore, '台');
      updateItems(/Border Leaf - 专线/, counts.borderLease, '台');
      updateItems(/Border Leaf - 互联网/, counts.borderInternet, '台');
      updateItems(/^Firewall/, counts.firewall, '台');
      updateItems(/OOB for OOB/, counts.oobForOob, '台');
    }
    if (result.stats) {
      result.stats = Object.assign({}, result.stats, {
        totalRacks: derived.gpuRacks,
        gpus: derived.gpuRacks * 72,
        hpsServers: counts.hpsQty,
        appServers: counts.appQty,
        serverCount: counts.hpsQty + counts.appQty
      });
    }
    let maxRevision = Math.max(0, Number(baseRaw.revision) || 0);
    try {
      for (const item of (global.BomVersions?.list?.().versions || [])) maxRevision = Math.max(maxRevision, Number(item.generatorRevision) || 0);
    } catch (error) { /* best effort */ }
    try { maxRevision = Math.max(maxRevision, Number(api()?.getResult?.()?.revision) || 0); } catch (error) { /* ignore */ }
    result.revision = maxRevision + 1;
    result.layoutDerived = Object.assign({
      schema: 'aolani.layout-derived-bom/v1',
      createdAt: new Date().toISOString(),
      sourceName: state.sourceBom?.name || '',
      sourceVersionId: state.sourceBomId || '',
      sourceFile: fileName || '',
      sourceFingerprint: global.LayoutRecommendation?.sourceFingerprint ? global.LayoutRecommendation.sourceFingerprint(baseRaw) : '',
      deviceCounts: counts
    }, derived);
    const signatureText = JSON.stringify({ tokens: derived.tokens, types: derived.types, powerKw: derived.powerKw });
    let hash = 2166136261;
    for (let i = 0; i < signatureText.length; i += 1) { hash ^= signatureText.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    result.adjustmentSignature = `layout-sync:${signatureText.length}:${(hash >>> 0).toString(16)}`;
    result.notes = Array.isArray(result.notes) ? result.notes.slice() : [];
    result.notes.push({
      title: 'BOM 按上传落位同步',
      body: `${fileName || '机柜落位 Excel'}：按上传落位设备清单调整 BOM，并同步机柜额定功率/PDU（${derived.rackCount} 柜 / ${derived.powerKw} kW）。`
    });
    result.valid = true;
    return result;
  }

  async function uploadLayoutWorkbook(file) {
    let parsed = null;
    try {
      if (!state.current || !state.sourceBom) throw new Error('请先生成或打开一个落位方案。');
      if (state.current?.recommendation && state.current.siteCheck && !state.current.siteCheck.ok) throw new Error('机房条件不满足 RD 要求，请先调整机房条件后再上传推荐布局。');
      if (!file) return;
      if (api()?.ensureXLSX) await api().ensureXLSX();
      if (!global.XLSX || typeof global.XLSX.read !== 'function') throw new Error('Excel 读取组件尚未加载，请稍后再试。');
      const wb = global.XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', raw: true, cellStyles: true });
      const grids = {};
      wb.SheetNames.forEach((name) => {
        grids[name] = global.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: true, defval: '' });
      });
      parsed = global.LayoutRecommendation.parseWorkbookRows(grids, state.current, state.sourceBom.result, { sheets: wb.Sheets });
      const bomMismatches = Array.isArray(parsed.bomMismatches) ? parsed.bomMismatches : [];
      const bomDiffItems = (parsed.errors || []).filter(item => /落位设备清单与 BOM 不一致/.test(item));
      const hardErrors = parsed.valid ? [] : (parsed.errors || []).filter(item => !/落位设备清单与 BOM 不一致/.test(item));
      if (!parsed.valid && (hardErrors.length || !bomMismatches.length)) {
        if (bomDiffItems.length) {
          runPositionBomCheck('上传机柜落位 Excel 失败（未应用）', {
            source: file.name || '上传的机柜落位 Excel',
            diffs: bomDiffItems.map(item => item.replace(/^落位设备清单与 BOM 不一致：/, ''))
          });
        }
        const shown = (hardErrors.length ? hardErrors : parsed.errors || []).slice(0, 3).join('；');
        const total = hardErrors.length || (parsed.errors || []).length;
        const more = total > 3 ? `（共 ${total} 项，已显示前 3 项）` : '';
        throw new Error(shown + more);
      }
      let syncBom = false;
      if (bomMismatches.length) {
        const diffs = bomMismatches.map(item => item.replace(/^落位设备清单与 BOM 不一致：/, ''));
        const preview = diffs.slice(0, 5).join('；');
        const extra = diffs.length > 5 ? `\n…共 ${diffs.length} 项差异` : '';
        const message = `上传的机柜落位设备清单与当前 BOM 不一致：\n${preview}${extra}\n\n确认后将按这份规划修改 BOM，并同步重新计算各机柜额定功率 / PDU。\n是否确认并继续上传？`;
        const confirmed = typeof global.confirm === 'function' ? global.confirm(message) : false;
        if (!confirmed) {
          runPositionBomCheck('上传机柜落位 Excel 未应用（BOM 不一致）', {
            source: file.name || '上传的机柜落位 Excel',
            diffs
          });
          throw new Error('落位设备清单与 BOM 不一致（已取消按该规划调整 BOM）：' + diffs.slice(0, 2).join('；'));
        }
        syncBom = true;
      }
      const next = clone(state.current);
      if (syncBom) next.detailOverrides = {};
      next.racks = next.racks.map((rack) => {
        let copy = rack;
        if (parsed.labels[rack.id] !== undefined) copy = Object.assign({}, copy, { label: parsed.labels[rack.id] });
        const pdu = parsed.pduUpdates && parsed.pduUpdates[rack.id];
        if (Object.prototype.hasOwnProperty.call(parsed.pduUpdates || {}, rack.id)) {
          copy = copy === rack ? Object.assign({}, copy) : copy;
          if (pdu === null) delete copy.pduCapacityKw;
          else copy.pduCapacityKw = Number(pdu);
        }
        return copy;
      });
      if (parsed.freePlacement) {
        const removed = new Set(parsed.removedRackIds || []);
        next.racks = next.racks.filter((rack) => !removed.has(rack.id) || rack.type === 'cdu');
        if (parsed.rackUpdates) {
          next.racks = next.racks.map((rack) => parsed.rackUpdates[rack.id] ? Object.assign({}, rack, parsed.rackUpdates[rack.id]) : rack);
          if (next.detailOverrides) {
            for (const rackId of Object.keys(parsed.rackUpdates)) {
              const patch = next.detailOverrides[rackId];
              if (!patch) continue;
              delete patch.power;
              delete patch.pduCapacityKw;
              if (!Object.keys(patch).length) delete next.detailOverrides[rackId];
            }
          }
        }
        if (Array.isArray(parsed.newRacks) && parsed.newRacks.length) next.racks = next.racks.concat(clone(parsed.newRacks));
        next.freePlacement = Object.assign({ active: true }, parsed.freePlacement);
        delete next.placement;
      } else {
        next.placement = {
          schema: global.LayoutRecommendation.PLACEMENT_SCHEMA,
          sourceFingerprint: parsed.sourceFingerprint,
          groups: parsed.groups
        };
      }
      next.upload = {
        fileName: file.name || '上传的推荐落位.xlsx',
        uploadedAt: new Date().toISOString(),
        changed: parsed.changed,
        positioned: parsed.positioned,
        freePlacement: !!parsed.freePlacement,
        bomAdjusted: syncBom,
        verified: parsed.verified || null
      };
      next.dirty = true;
      next.draft = true;
      if (parsed.columnRackCounts && typeof parsed.columnRackCounts === 'object') next.columnRackCounts = Object.assign({}, parsed.columnRackCounts);
      resetManualUStarts(next);
      const candidate = global.HotAisleLayout.compose(next, state.sourceBom.result);
      applyRackDetailOverrides(candidate);
      if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(candidate);
      // Uploaded power/PDU cells can be stale after equipment edits or BOM sync:
      // calibrate every cabinet from its device list before validation so a
      // power-only drift never blocks applying the layout.
      syncLayoutPowerFromEquipment(candidate);
      let finalResult = state.sourceBom.result;
      if (syncBom) {
        candidate.detailOverrides = {};
        candidate.inventory = null;
        candidate.bomSyncedFromLayout = true;
        const gpuRacks = (candidate.racks || []).filter((rack) => rack && rack.type === 'gpu').length;
        candidate.backbone = Object.assign({}, candidate.backbone, { racks: gpuRacks, gpus: gpuRacks * 72 });
        const preparedResult = buildLayoutSyncedBomResult(candidate, file.name || '上传的机柜落位 Excel');
        const validation = global.LayoutModel.validate(candidate);
        if (!validation.valid) throw new Error('上传内容未通过校验：' + validation.errors.slice(0, 3).map((error) => error.text).join('；'));
        const baseName = String(state.sourceBom?.name || preparedResult.input?.projectName || 'BOM').replace(/\s*·\s*布局调整(?:（\d+）)?$/, '');
        const version = global.BomVersions.create(preparedResult, `${baseName} · 布局调整`, state.project?.id || null, {
          origin: 'upload-adjust',
          originDetail: file.name || '机柜落位 Excel 调整 BOM'
        });
        finalResult = version.result || preparedResult;
        state.sourceBom = version;
        state.sourceBomId = version.id;
        candidate.sourceBomId = version.id;
        candidate.sourceRevision = finalResult.revision;
        candidate.resultRevision = finalResult.revision;
        candidate.inputKey = sourceKey(finalResult);
      } else {
        const validation = global.LayoutModel.validate(candidate);
        if (!validation.valid) throw new Error('上传内容未通过校验：' + validation.errors.slice(0, 3).map((error) => error.text).join('；'));
      }
      const candidateDiff = computeBomDiff(candidate, syncBom ? finalResult : undefined);
      if (!candidateDiff.consistent) {
        runPositionBomCheck('上传机柜落位 Excel 未应用（BOM 不一致）', {
          source: file.name || '上传的机柜落位 Excel',
          diffs: candidateDiff.diffs
        });
        throw new Error('总 BOM 与落位设备清单不一致：' + candidateDiff.diffs.slice(0, 2).join('；'));
      }
      state.current = candidate;
      runPositionBomCheck('机柜落位 Excel 上传');
      state.undo = [];
      state.redo = [];
      if (syncBom) refreshSourceVersions(state.sourceBomId);
      render();
      updateBomCheckPanel();
      global.LayoutRecommendation.saveDraft(state.sourceBom.result, state.current);
      renderState();
      const adjustedNote = parsed.columnAdjustments && parsed.columnAdjustments.length
        ? `；列机柜数已自动调整：${parsed.columnAdjustments.map(item => `${item.groupId} ${item.rowCode}列 ${item.from}→${item.to}`).join('、')}`
        : '';
      const positionDiff = state.positionBomCheck;
      if (syncBom) {
        toast(`已上传并应用新的机柜落位，并按该规划调整 BOM、按设备清单校准机柜功率/PDU（${n(parsed.positioned)} 台机柜，${n(parsed.changed)} 项位置变化）${adjustedNote}；请继续执行 RackLayout BOM 比对后保存项目。`);
      } else {
        toast(positionDiff?.consistent
          ? `已上传并应用新的机柜落位：总 BOM 与落位设备清单一致，已按设备清单校准机柜功率/PDU（${n(parsed.positioned)} 台机柜，${n(parsed.changed)} 项位置变化）${adjustedNote}；已按新机柜落位重新生成 RackLayout，请继续执行 RackLayout BOM 比对。`
          : `已上传并应用新的机柜落位：但总 BOM 与落位设备清单存在 ${positionDiff?.diffs?.length || 0} 项差异，请查看机柜落位比对结果并修正后再保存项目。`);
      }
    } catch (error) {
      toast(`上传未应用：${error.message || error}`);
      console.warn(error);
    }
  }

  function action(name, control) {
    if (name === 'save') save(false);
    else if (name === 'save-as') save(true);
    else if (name === 'load') loadProject($('rlProjectSelect').value);
    else if (name === 'load-version') {
      const versionId = $('rlProjectVersionSelect')?.value || '';
      const projectId = state.project?.id || $('rlProjectSelect')?.value || '';
      if (!projectId) { toast('请先打开一个项目，再选择历史版本'); return; }
      if (!versionId) { toast('请选择要加载的历史版本'); return; }
      loadProject(projectId, versionId);
    }
    else if (name === 'recommend') {
      try {
        const selectedId = $('layoutBomVersion')?.value;
        if (selectedId) useFrozenVersion(frozenVersion(selectedId));
        else {
          const frozen = preferredFrozenSource();
          if (frozen) useFrozenVersion(frozen); else useLiveBom();
        }
      } catch (error) { toast(error.message || '无法生成推荐落位'); }
    }
    else if (name === 'regenerate-recommendation') {
      if (state.current?.upload && !confirm('重新生成推荐将清除本机保存的推荐草稿（包括已上传的 Excel 调整），恢复自动推荐。确定吗？')) return;
      global.LayoutRecommendation.clearDraft();
      const currentVersion = state.sourceBomId ? frozenVersion(state.sourceBomId) : null;
      const source = currentVersion ? currentVersion.result : (state.sourceBom?.result || api()?.getResult());
      if (!source) { toast('当前没有可用 BOM 来源'); return; }
      showRecommendation(source, { sourceVersion: currentVersion });
    }
    else if (name === 'apply-bom-source') {
      try { applyBomSourceFromSelect(); } catch (error) { toast(error.message || '切换 BOM 来源失败'); }
    }
    else if (name === 'delete-bom-version') {
      try { deleteBomVersion(); } catch (error) { toast(error.message || '删除 BOM 版本失败'); }
    }
    else if (name === 'clear-bom-versions') {
      try { clearBomVersions(); } catch (error) { toast(error.message || '清空 BOM 版本失败'); }
    }
    else if (name === 'add-site-building') {
      try { addSiteBuilding(); } catch (error) { toast(error.message || '添加 DC 失败'); }
    }
    else if (name === 'remove-site-building') {
      try { removeSiteBuilding(Number(control?.dataset?.building ?? 0)); } catch (error) { toast(error.message || '删除 DC 失败'); }
    }
    else if (name === 'add-site-room') {
      try { addSiteRoom(Number(control?.dataset?.building ?? 0)); } catch (error) { toast(error.message || '添加 Room 失败'); }
    }
    else if (name === 'remove-site-room') {
      try { removeSiteRoom(Number(control?.dataset?.building ?? 0), Number(control?.dataset?.room ?? 0)); } catch (error) { toast(error.message || '删除 Room 失败'); }
    }
    else if (name === 'apply-site-conditions') {
      try { applySiteConditions(); } catch (error) { toast(error.message || '机房条件核对失败'); }
    }
    else if (name === 'bomlist-cancel') {
      closeBomListFormatDialog();
    }
    else if (name === 'bomlist-apply') {
      try { applyBomListFormat(); } catch (error) { toast(`BOMList 格式化应用失败：${error.message || error}`); }
    }
    else if (name === 'refresh-u-layout') {
      render();
      toast('已按当前机柜落位重新生成机柜内部 U 位落位');
    }
    else if (name === 'download-bom-adjust-xlsx') downloadBomAdjustTemplate();
    else if (name === 'edit-rack-detail') openRackDetailEditor();
    else if (name === 'close-rack-detail') closeRackDetailEditor();
    else if (name === 'recalc-rack-u') { try { recalcRackDetailUFromDom(); } catch (error) { toast(error.message || '重算 U 位失败'); } }
    else if (name === 'add-rd-component') { try { addRackDetailComponent(); } catch (error) { toast(error.message || '添加设备失败'); } }
    else if (name === 'remove-rd-component') { try { removeRackDetailComponent(Number(control?.dataset?.index ?? -1)); } catch (error) { toast(error.message || '删除设备失败'); } }
    else if (name === 'save-rack-detail') { try { saveRackDetailFromDialog(); } catch (error) { toast(error.message || '保存机柜明细失败'); } }
    else if (name === 'compare-placement-bom') {
      try { comparePositionBomNow(); } catch (error) { toast(error.message || '机柜落位 BOM 比对失败'); }
    }
    else if (name === 'compare-racklayout-bom') {
      try { compareRackLayoutBomNow(); } catch (error) { toast(error.message || 'RackLayout BOM 比对失败'); }
    }
    else if (name === 'download-racklayout-xlsx') downloadRackLayoutWorkbook();
    else if (name === 'download-layout-xlsx') downloadLayoutWorkbook();
    else if (name === 'download-assets-xlsx') downloadAssetsWorkbook();
    else if (name === 'manual-setup') {
      state.manualEntry = true;
      state.current = null;
      state.sourceBom = null;
      state.sourceBomId = null;
      state.hall = null;
      state.project = null;
      state.positionBomCheck = null;
      state.rackLayoutBomCheck = null;
      state.undo = [];
      state.redo = [];
      initializeMarkup();
      refreshSourceVersions();
      renderState();
    }
    else if (name === 'choose-bom') {
      try { chooseBom(); } catch (error) { toast(error.message); }
    }
    else if (name === 'hall-form') openHallEditor();
    else if (name === 'start-layout') commitInputsNew();
    else if (name === 'hall-cancel') $('hallDialog').close();
    else if (name === 'back-bom') global.WorkspaceNavigation.switchTo('bom');
    else if (name === 'export-bom') {
      if (!state.sourceBom) return toast('请先选择冻结 BOM');
      download(JSON.stringify(state.sourceBom, null, 2), 'application/json;charset=utf-8', `${safeFile()}_bom-version.json`);
    }
    else if (name === 'download-hall-excel') downloadHallExcelTemplate();
    else if (name === 'download-hall-schema') downloadHallSchemaTemplate();
    else if (name === 'regenerate') {
      if (!state.sourceBom) return toast('请先选择一个冻结 BOM 版本；重新分不会使用实时 BOM 替代源。');
      const rebuildScale = state.sourceBom.result.input.platform === 'b300' ? `${n(state.sourceBom.result.arch.servers)} HGX 节点` : `${n(state.sourceBom.result.arch.racks)} 柜`;
      if (confirm(`将依据冻结源「${state.sourceBom.name}」（${rebuildScale}）重新生成默认落位，并保留机房参数与 Row 台账。已编辑的位置会重置。确定吗？`)) {
        const next = buildFromSource();
        next.dirty = true;
        next.draft = true;
        state.current = next;
        state.selected = next.racks[0]?.id;
        initializeRoomFields();
        render();
        renderState();
        toast('已按选定冻结源和 RA 参考重建机柜落位。');
      }
    } else if (name === 'undo' && state.undo.length) {
      state.redo.push(clone(state.current));
      state.current = state.undo.pop();
      state.current.dirty = true;
      render();
      persistRecommendationDraft();
    } else if (name === 'redo' && state.redo.length) {
      state.undo.push(clone(state.current));
      state.current = state.redo.pop();
      state.current.dirty = true;
      render();
      persistRecommendationDraft();
    }
    else if (name === 'open-topology') {
      // The topology editor lives in BOM Studio; switch workspace before opening.
      global.WorkspaceNavigation?.switchTo('bom');
      api().openPhysicalEditor();
    }
    else if (name === 'zoom') {
      $('rlZoomDialog').dataset.focus = selectedGroupId() ? 'hac' : 'hall';
      $('rlZoomDialog').showModal();
    }
    else if (name === 'close-zoom') $('rlZoomDialog').close();
    else if (name === 'export-json') exportJson();
    else if (name === 'export-svg') exportSvg();
    else if (name === 'check') {
      const valid = global.LayoutModel.validate(state.current).valid;
      state.status = valid; render(); toast(valid ? '布局检查通过，可保存项目' : '布局检查未通过，请修正错误项。');
    }
  }

  function downloadHallExcelTemplate() {
    const demo = global.DataHall.template();
    try {
      const workbook = global.DataHallExcel.exportESX(demo, { template: true });
      download(workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${demo.identity.hallId || 'data-hall'}-rack-plan.xlsx`);
      toast('已下载 Excel 输入模板：不含证据门禁字段，填好后通过「导入 Excel」录入。');
    } catch (error) {
      toast(`Excel 模板生成失败：${error.message || error}`);
    }
  }

  function downloadHallSchemaTemplate() {
    try {
      const demo = global.DataHall.template();
      download(JSON.stringify(demo, null, 2), 'application/json;charset=utf-8', `${demo.identity.hallId || 'data-hall'}-input-template.json`);
      toast('已下载 Data Hall 输入模板（JSON）：请填写 surveyBy / surveyDate / confirmedBy 与真实尺寸后导入。');
    } catch (error) {
      toast(`JSON 模板生成失败：${error.message || error}`);
    }
  }

  function bind() {
    document.addEventListener('click', (evt) => {
      const control = evt.target.closest('[data-layout-action]');
      if (!control) return;
      const name = control.dataset.layoutAction;
      if (name !== 'download-hall-excel' && name !== 'download-hall-schema') return;
      evt.preventDefault();
      evt.stopImmediatePropagation();
      if (name === 'download-hall-excel') downloadHallExcelTemplate();
      else downloadHallSchemaTemplate();
    }, true);
    document.addEventListener('click', (evt) => {
      if (evt.target.closest && evt.target.closest('#hallValidateBtn')) validateHall(true);
    }, true);
    document.addEventListener('change', async (evt) => {
      if (!evt.target || evt.target.id !== 'hallExcelImport') return;
      const file = evt.target.files[0];
      evt.target.value = '';
      if (!file) return;
      try {
        if (api()?.ensureXLSX) await api().ensureXLSX();
        if (!global.XLSX || !global.XLSX.read) throw new Error('Excel 组件未加载，无法读取导入文件');
        const buf = await file.arrayBuffer();
        const wb = global.XLSX.read(new Uint8Array(buf), { type: 'array', raw: true });
        const rows = {};
        wb.SheetNames.forEach(name => { rows[name] = global.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, blankrows: false, defval: '' }); });
        const parsed = global.DataHallExcel.importRows(rows);
        if (!parsed.valid) throw new Error(parsed.errors.join('；'));
        if (!parsed.hall.metadata?.surveyBy || !parsed.hall.metadata?.surveyDate || !parsed.hall.evidence?.confirmedBy || parsed.hall.evidence?.source === 'template') throw new Error('导入表格的 surveyBy、surveyDate、证据来源与 confirmedBy 必须齐全且有效');
        state.hall = global.DataHall.save(parsed.hall);
        $('hallSourceSummary').textContent = `${parsed.hall.identity.name} · ${parsed.hall.rackAssignments.length} 实盘机柜 · ${parsed.hall.cabinetTemplates.length} 个可复用柜型`;
        renderState();
        toast(`已导入实际 Excel：${parsed.hall.rackAssignments.length} 个机柜，${parsed.hall.cabinetTemplates.length} 个机柜模板`);
      } catch (error) { toast(error.message || 'Excel 解析失败'); console.warn(error); }
    });
    document.addEventListener('change', async (evt) => {
      if (!evt.target || evt.target.id !== 'hallJsonImport') return;
      const file = evt.target.files[0]; evt.target.value = ''; if (!file) return;
      try {
        const input = JSON.parse(await file.text());
        const parsed = global.DataHall.normalize(input);
        if (!parsed.valid) throw new Error('Data Hall 未通过证据/结构校验：' + parsed.errors.join('；'));
        state.hall = global.DataHall.save(parsed.hall);
        $('hallSourceSummary').textContent = `${parsed.hall.identity.name} · 导入 Data Hall · ${parsed.hall.rows.length} 行 · ${parsed.hall.evidence.confirmedBy} 已确认`;
        renderState();
        toast('已导入通过校验的 Data Hall');
      } catch (error) { toast(error.message || 'Data Hall JSON 格式不正确'); }
    });
    document.addEventListener('change', async (evt) => {
      if (!evt.target) return;
      if (evt.target.id === 'rlLayoutImport') {
        const file = evt.target.files[0];
        evt.target.value = '';
        if (file) await uploadLayoutWorkbook(file);
      } else if (evt.target.id === 'rlRackLayoutImport') {
        const file = evt.target.files[0];
        evt.target.value = '';
        if (file) await uploadRackLayoutWorkbook(file);
      }
    });
    document.addEventListener('input', (evt) => {
      if (!evt.target?.closest?.('#rlSiteConditionBar')) return;
      const draft = readSiteDraftFromDom();
      if (draft) state.siteDraft = draft;
    });
    document.addEventListener('change', (evt) => {
      if (!evt.target || evt.target.id !== 'rlBomSourceSelect') return;
      try { applyBomSourceFromSelect(); } catch (error) { toast(error.message || '切换 BOM 来源失败'); }
    });
    document.addEventListener('change', async (evt) => {
      if (!evt.target || typeof evt.target.matches !== 'function' || !evt.target.matches('[data-bom-adjust-input]')) return;
      const file = evt.target.files?.[0];
      evt.target.value = '';
      if (file) await uploadBomAdjustWorkbook(file);
    });
    $('layoutStudio').addEventListener('click', (evt) => {
      const button = evt.target.closest('[data-layout-action]');
      if (button) return action(button.dataset.layoutAction, button);
      const rack = evt.target.closest('[data-rack-id]');
      if (rack) {
        state.selected = rack.dataset.rackId;
        if (evt.target.closest('input,select,textarea')) { updateInspector(); return; }
        render();
      }
    });
    // Zoom dialog is appended to body, not the studio root, so it needs its own
    // action listener for close and other dialog controls.
    $('rlZoomDialog').addEventListener('click', (evt) => {
      const button = evt.target.closest('[data-layout-action]');
      if (button) action(button.dataset.layoutAction, button);
    });
    if ($('rlRackDetailDialog')) $('rlRackDetailDialog').addEventListener('click', (evt) => {
      const button = evt.target.closest('[data-layout-action]');
      if (button) action(button.dataset.layoutAction, button);
    });
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', () => { state.drag = null; });
    document.addEventListener('keydown', (evt) => {
      if (evt.target.closest) {
        const box = evt.target.closest('[data-rack-id]');
        if (box && (evt.key === 'Enter' || evt.key === ' ')) { evt.preventDefault(); state.selected = box.dataset.rackId; render(); }
      }
      if (evt.key === 'Enter' && evt.target?.closest?.('#rlSiteConditionBar input')) { evt.preventDefault(); action('apply-site-conditions'); }
      if (evt.key === 'Escape' && $('rlZoomDialog')?.open) $('rlZoomDialog').close();
    });
    $('layoutStudio').addEventListener('input', (evt) => {
      if (evt.target.matches?.('[data-rl-bomlist-field]')) updateBomListDraftField(evt.target);
    });
    $('layoutStudio').addEventListener('change', (evt) => {
      const target = evt.target;
      if (target.matches('[data-rack-field]')) updateField(target.dataset.rackField, target.value);
      if (target.matches('[data-rack-detail-field]')) updateRackDetailField(target.dataset.rackId, target.dataset.rackDetailField, target.value);
      if (target.matches('[data-room]')) updateRoom(target.dataset.room, target.value);
      if (target.matches('[data-rl-bomlist-field]')) updateBomListDraftField(target);
      if (target.id === 'rlBomListSheetSelect') switchBomListScenario(target.value);
      if (target.id === 'rlProjectName') {
        if (state.project) state.project.name = global.ProjectStore.safeName(target.value);
      }
    });
    document.addEventListener('change', async (evt) => {
      if (!evt.target || evt.target.id !== 'rlImportFile') return;
      const file = evt.target.files[0];
      evt.target.value = '';
      if (!file) return;
      try {
        const packet = JSON.parse(await file.text());
        if (packet.schema !== global.ProjectStore.SCHEMA || !packet.layout || !packet.source?.result) throw new Error('非法项目 JSON：缺少网络快照或机柜布局');
        const source = clone(packet.source.result);
        if (!source.valid || !source.arch || !source.compute || !source.converged || !source.oob || !source.bom) throw new Error('所导入项目的 BOM 数据不完整或 revision 无效');
        if (!Number.isInteger(Number(source.revision)) || Number(source.revision) < 1) throw new Error('所导入项目的 BOM revision 无效');
        const expectedKey = sourceKey(source);
        if (!packet.layout.inputKey || packet.layout.inputKey !== expectedKey) {
          throw new Error('导入项目 JSON 的布局指纹与源 BOM 不一致，不能混用不同项目来源');
        }
        let existingBom = null;
        if (packet.sourceBomId) {
          try { existingBom = global.BomVersions.get(packet.sourceBomId) || null; } catch (error) { existingBom = null; }
          if (existingBom && sourceKey(existingBom.result) !== expectedKey) {
            throw new Error('导入项目声明的源 BOM 版本与网络快照不一致');
          }
        }
        const sourceType = source.networkType || source.arch?.plane || '';
        const layoutType = packet.layout.backbone?.networkType || packet.layout.input?.networkType || '';
        if (layoutType && sourceType && layoutType !== sourceType) throw new Error('导入项目 JSON 的网络类型与源 BOM 不一致');
        if (packet.layout.backbone && source.arch?.racks !== undefined && Number(packet.layout.backbone.racks) !== Number(source.arch.racks)) {
          throw new Error('导入项目 JSON 的机柜数量与源 BOM 不一致');
        }
        let hall = null;
        if (packet.dataHall) {
          const hallCheck = global.DataHall.normalize(packet.dataHall);
          if (!hallCheck.valid) throw new Error(hallCheck.errors.join('；'));
          hall = hallCheck.hall;
        } else if (!packet.layout.recommendation) {
          throw new Error('导入项目 JSON 缺少 Data Hall 证据，不能复用当前项目机房');
        }
        let candidate = clone(packet.layout);
        if (hall) {
          const hallSettings = global.DataHall.toRackSettings(hall);
          const layoutSettings = candidate.settings || {};
          const mismatches = [];
          const numericFields = [
            ['widthMm', '房间宽度'], ['depthMm', '房间深度'], ['ruin', '标准 U 高'], ['maxRacksPerRow', '每行柜位上限'],
            ['widthMmPerRack', '单机柜宽'], ['depthMmPerRack', '单机柜深'], ['aisleMm', '通道宽度'],
            ['sitePowerMw', '可用电力'], ['coolingMw', '冷却能力']
          ];
          for (const [key, label] of numericFields) {
            const layoutValue = Number(layoutSettings[key]);
            const hallValue = Number(hallSettings[key]);
            if (!Number.isFinite(layoutValue) || !Number.isFinite(hallValue) || Math.abs(layoutValue - hallValue) > 0.01) {
              mismatches.push(`${label} 布局 ${layoutSettings[key] ?? '缺失'} ≠ Data Hall ${hallSettings[key]}`);
            }
          }
          const normalizeRowLedger = (rows) => (Array.isArray(rows) ? rows.map((row) => ({
            id: String(row?.id ?? row?.rowId ?? ''),
            maxRacks: Number(row?.maxRacks) || 1
          })) : []);
          const sameRows = (left, right) => {
            if (left.length !== right.length) return false;
            const rightMap = new Map(right.map((row) => [row.id, row.maxRacks]));
            return left.every((row) => rightMap.get(row.id) === row.maxRacks);
          };
          const hallRows = normalizeRowLedger(hall.rows);
          const ledgerRows = normalizeRowLedger(candidate.rowLedger);
          const settingsRows = normalizeRowLedger(layoutSettings.rows);
          const roomRows = normalizeRowLedger(candidate.room?.rows);
          if (!ledgerRows.length && !settingsRows.length) mismatches.push('布局缺少 Row 台账，无法与真实 Data Hall 核对');
          if (ledgerRows.length && !sameRows(ledgerRows, hallRows)) mismatches.push('布局 rowLedger 与真实 Data Hall Row 台账不一致');
          if (settingsRows.length && !sameRows(settingsRows, hallRows)) mismatches.push('布局 settings.rows 与真实 Data Hall Row 台账不一致');
          if (roomRows.length && !sameRows(roomRows, hallRows)) mismatches.push('布局 room.rows 与真实 Data Hall Row 台账不一致');
          if (layoutSettings.dataHall && typeof layoutSettings.dataHall === 'object') {
            const embeddedSpace = layoutSettings.dataHall.space || {};
            for (const [key, label] of [['widthMm', '房间宽度'], ['depthMm', '房间深度']]) {
              if (embeddedSpace[key] !== undefined && Math.abs(Number(embeddedSpace[key]) - Number(hallSettings[key])) > 0.01) {
                mismatches.push(`布局内嵌 Data Hall ${label} ${embeddedSpace[key]} ≠ 导入 Data Hall ${hallSettings[key]}`);
              }
            }
          }
          if (mismatches.length) throw new Error('导入项目与真实 Data Hall 不一致：' + mismatches.slice(0, 3).join('；'));
          candidate.settings = Object.assign({}, layoutSettings, {
            dataHall: hall,
            rows: Array.isArray(hall.rows) ? hall.rows.map(row => ({ id: row.id, label: row.label, maxRacks: row.maxRacks })) : layoutSettings.rows
          });
        } else {
          candidate.settings = Object.assign({}, candidate.settings || {}, { dataHall: null });
        }
        candidate.inputKey = expectedKey;
        applyRackDetailOverrides(candidate);
        if (global.LayoutRecommendation?.applyColumnRackCounts) global.LayoutRecommendation.applyColumnRackCounts(candidate);
        if (candidate.backbone?.layoutKind === 'b300' && global.B300Planning) candidate = global.B300Planning.normalize(candidate);
        else candidate = global.LayoutModel.normalize(candidate);
        if (global.LayoutModel?.refreshRoomBounds && candidate.backbone?.layoutKind !== 'b300') global.LayoutModel.refreshRoomBounds(candidate);
        const candidateValidation = candidate.backbone?.layoutKind === 'b300' && global.B300Planning
          ? global.B300Planning.validate(candidate)
          : global.LayoutModel.validate(candidate);
        if (!candidateValidation.valid) throw new Error('导入布局校验未通过：' + candidateValidation.errors.slice(0, 3).map(error => error.text).join('；'));
        const candidateDiff = computeBomDiff(candidate, source);
        if (!candidateDiff.consistent) throw new Error('导入布局设备清单与源 BOM 不一致：' + candidateDiff.diffs.slice(0, 3).join('；'));
        let bom = existingBom;
        if (!bom) bom = global.BomVersions.create(source, `${packet.projectName || '导入项目'} · 源版本`, null, { origin: 'import' });
        candidate.sourceBomId = bom.id;
        const previousTopology = clone(api().getResult());
        try {
          api().applyTopologyResult(clone(source));
        } catch (error) {
          api().applyTopologyResult(previousTopology);
          throw error;
        }
        state.sourceBom = bom;
        state.sourceBomId = bom.id;
        state.hall = hall;
        state.current = candidate;
        state.current.dirty = true;
        state.current.draft = true;
        state.current.sourceBomId = bom.id;
        state.current.inputKey = expectedKey;
        state.selected = state.current.racks[0]?.id;
        state.project = null;
        state.manualEntry = false;
        state.undo = [];
        state.redo = [];
        state.positionBomCheck = Object.assign({}, candidateDiff, { action: '项目导入（机柜落位）', at: new Date().toISOString() });
        state.rackLayoutBomCheck = Object.assign({}, candidateDiff, { action: '项目导入（RackLayout）', at: new Date().toISOString() });
        initializeMarkup(); initializeRoomFields();
        if (packet.projectName) $('rlProjectName').value = global.ProjectStore.safeName(packet.projectName);
        renderState();
        render();
        toast(`已导入${packet.projectName ? `「${packet.projectName}」` : '草稿布局'}为未保存草稿：旧项目未被修改，请点击“保存为项目”后再生成资产表。`);
      } catch (error) { toast(error.message || '项目 JSON 无法导入'); }
    });
  }

  function init() {
    if (state.initialized || !api()?.getResult()) return;
    state.initialized = true;
    initializeMarkup();
    bind();
    refreshSourceVersions();
    renderState();
    // If the presenting session produced a result while initialising, sync it.
    sync(api().getResult());
  }

  global.RackLayoutStudio = {
    init, sync, save, loadProject, refreshSourceVersions, onBomFrozen, useFrozenVersion, useLiveBom,
    applyBomSourceFromSelect, downloadBomAdjustTemplate, uploadBomAdjustWorkbook,
    getState: () => state.current, getHandoff: () => rawExport(), currentProject: () => state.project,
    loadCloudVersion: loadCloudVersion
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
