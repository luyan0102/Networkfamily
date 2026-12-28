(function (root) {
  'use strict';
  const NF = root.NF = root.NF || {};
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectConnectionModel;
  const View = root.ProjectConnectionView;
  const Source = root.ProjectConnectionSource;
  let rootElement;
  let actions;
  let initialized = false;
  let requestVersion = 0;
  let detailVersion = 0;
  let sourceVersion = 0;
  const emptySource = () => Source?.emptyState?.() || { status: 'idle', plans: [], detail: null, versions: [], selectedPlanId: '', selectedVersionId: '', preview: null, merge: null, error: '' };

  const freshState = () => ({
    gate: '', plans: [], plan: null, selectedPlanId: null, revisions: [], selectedRevisionId: null,
    revision: null, document: Model.emptyDocument(), serverDocument: null, notes: '', lockVersion: null,
    status: 'draft', dirty: false, busy: '', loading: false, error: '', notice: '', issues: [], conflict: null,
    source: emptySource(),
    view: 'switch_interconnect', query: '', page: 1, pageSize: 10, importFile: null, importPreview: null,
    importIssues: [], referenceFile: null, referenceBomId: '', referencePlacementId: '', reviewResult: null
  });
  const state = freshState();
  const render = () => View.render(state);

  const controller = {
    state,
    get root() { return rootElement; },
    projectId: () => NF.auth.getProjectId(),
    editable: () => Boolean(state.revision?.id && state.status !== 'published' && !state.busy && !state.loading),
    render,
    perform,
    refresh,
    loadPlan,
    loadRevision,
    loadSourcePlans,
    loadSourceVersions,
    loadPrefill,
    selectSourcePlan,
    selectSourceVersion,
    adoptRevision,
    emitRevision
  };

  function reset(projectKey) {
    const view = state.view;
    sourceVersion += 1;
    Object.keys(state).forEach((key) => delete state[key]);
    Object.assign(state, freshState(), { projectKey, view });
    emitRevision(); render();
  }

  function gate() {
    if (!NF.auth || NF.auth.mode === 'unknown') return '正在检测云端连接和登录状态…';
    if (!Shared.authenticated()) return '请登录并连接后端后使用实施交付。此面板不会用 localStorage 伪造服务端计划。';
    if (NF.auth.hasPermission && !NF.auth.hasPermission('delivery:access')) return '当前账号未获得 PART 3 实施交付权限，请联系管理员按角色或用户单独授予。';
    if (!controller.projectId()) return '请先在实施交付页面顶部选择当前云端项目。';
    return '';
  }

  function revisionRecords(detail) {
    const source = detail?.revisions || detail?.items || detail?.plan?.revisions || [];
    const list = Array.isArray(source) ? [...source] : [];
    const latest = detail?.latest_revision || detail?.plan?.latest_revision;
    if (latest?.id && !list.some((item) => String(item.id) === String(latest.id))) list.unshift(latest);
    return list.filter((item, index) => item?.id && list.findIndex((entry) => String(entry.id) === String(item.id)) === index);
  }

  async function refresh() {
    if (!rootElement) return;
    const ticket = ++requestVersion;
    state.gate = gate();
    if (state.gate) { reset(state.gate); state.gate = gate(); render(); return; }
    if (state.projectKey !== String(controller.projectId())) reset(String(controller.projectId()));
    state.loading = true; state.error = ''; render();
    try {
      const result = await NF.api.get(Shared.routes().plans(controller.projectId()));
      if (ticket !== requestVersion) return;
      state.plans = Array.isArray(result?.items) ? result.items : Array.isArray(result) ? result : [];
      if (!state.plans.some((plan) => String(plan.id) === String(state.selectedPlanId))) {
        state.selectedPlanId = state.plans[0]?.id || null; state.selectedRevisionId = null;
      }
      state.loading = false; render();
      await Promise.all([loadPlan(state.selectedPlanId, state.selectedRevisionId), loadSourcePlans()]);
    } catch (error) {
      if (ticket !== requestVersion) return;
      state.loading = false; state.error = Shared.errorMessage(error); render();
    }
  }

  async function loadSourcePlans() {
    if (!Source || !controller.projectId()) return;
    const projectId = String(controller.projectId());
    const ticket = ++sourceVersion;
    state.source = emptySource();
    state.source.status = 'plans-loading';
    render();
    try {
      const result = await NF.api.get(Shared.routes().placementPlans(projectId));
      if (ticket !== sourceVersion || state.projectKey !== projectId || String(controller.projectId()) !== projectId) return;
      state.source.plans = Source.planRecords(result);
      state.source.status = state.source.plans.length ? 'plans-ready' : 'plans-empty';
    } catch (error) {
      if (ticket !== sourceVersion || state.projectKey !== projectId) return;
      state.source.status = 'plans-error'; state.source.error = Shared.errorMessage(error);
    }
    render();
  }

  function selectSourcePlan(planId) {
    sourceVersion += 1;
    const source = state.source;
    source.selectedPlanId = planId || ''; source.detail = null; source.versions = [];
    source.selectedVersionId = ''; source.preview = null; source.merge = null; source.error = '';
    source.status = planId ? 'plan-selected' : source.plans.length ? 'plans-ready' : 'idle';
    render();
  }

  async function loadSourceVersions() {
    const source = state.source;
    const planId = source.selectedPlanId;
    if (!Source || !planId) return;
    const projectId = String(controller.projectId());
    const ticket = ++sourceVersion;
    source.status = 'versions-loading'; source.error = ''; source.preview = null; source.merge = null; source.selectedVersionId = '';
    render();
    try {
      const result = await NF.api.get(Shared.routes().placementPlan(planId));
      if (ticket !== sourceVersion || state.projectKey !== projectId || String(source.selectedPlanId) !== String(planId)) return;
      source.detail = result?.plan ? Model.clone(result.plan) : null;
      source.versions = Source.versionRecords(result);
      source.status = source.versions.length ? 'versions-ready' : 'versions-empty';
    } catch (error) {
      if (ticket !== sourceVersion || state.projectKey !== projectId) return;
      source.status = 'versions-error'; source.error = Shared.errorMessage(error);
    }
    render();
  }

  function selectSourceVersion(versionId) {
    sourceVersion += 1;
    const source = state.source;
    source.selectedVersionId = versionId || ''; source.preview = null; source.merge = null; source.error = '';
    source.status = versionId ? 'version-selected' : source.versions.length ? 'versions-ready' : 'versions-empty';
    render();
  }

  async function loadPrefill() {
    const source = state.source;
    const placementPlanId = source.selectedPlanId;
    const placementVersionId = source.selectedVersionId;
    if (!Source || !placementPlanId || !placementVersionId) return;
    const projectId = String(controller.projectId());
    const ticket = ++sourceVersion;
    source.status = 'preview-loading'; source.error = ''; source.preview = null; source.merge = null;
    render();
    try {
      const result = await NF.api.get(Shared.routes().prefill(projectId, placementVersionId));
      const preview = Source.prefillParts(result, { projectId, placementPlanId, placementVersionId });
      if (ticket !== sourceVersion || state.projectKey !== projectId || String(source.selectedPlanId) !== String(placementPlanId) || String(source.selectedVersionId) !== String(placementVersionId)) return;
      source.preview = preview; source.status = 'ready';
      state.notice = `已读取 Rack v${preview.source.version_no ?? '未知'} 的真实设备预览；尚未修改连线草稿`;
    } catch (error) {
      if (ticket !== sourceVersion || state.projectKey !== projectId) return;
      source.preview = null; source.status = 'preview-error'; source.error = Shared.errorMessage(error);
    }
    render();
  }

  async function loadPlan(planId, preferredRevisionId) {
    const ticket = ++detailVersion;
    state.selectedPlanId = planId || null;
    state.plan = null; state.revision = null; state.revisions = []; emitRevision();
    if (!planId) { render(); return; }
    state.loading = true; render();
    try {
      const result = await NF.api.get(Shared.routes().plan(planId));
      if (ticket !== detailVersion || String(state.selectedPlanId) !== String(planId)) return;
      state.plan = result?.plan || result;
      state.plan.revisions = state.plan.revisions || result?.revisions;
      state.revisions = revisionRecords(result);
      const selected = preferredRevisionId || state.selectedRevisionId || state.plan.latest_revision?.id || state.revisions[0]?.id || null;
      state.loading = false; render();
      await loadRevision(selected);
    } catch (error) {
      if (ticket !== detailVersion) return;
      state.loading = false; state.error = Shared.errorMessage(error); render();
    }
  }

  async function loadRevision(revisionId) {
    const ticket = ++detailVersion;
    state.selectedRevisionId = revisionId || null;
    if (!revisionId) { state.revision = null; emitRevision(); render(); return; }
    state.loading = true; render();
    try {
      const result = await NF.api.get(Shared.routes().revision(revisionId));
      if (ticket !== detailVersion || String(state.selectedRevisionId) !== String(revisionId)) return;
      adoptRevision(result); state.loading = false; render();
    } catch (error) {
      if (ticket !== detailVersion) return;
      state.loading = false; state.error = Shared.errorMessage(error); render();
    }
  }

  function adoptRevision(response) {
    const parts = Model.revisionParts(response);
    state.revision = parts.revision; state.document = parts.document; state.serverDocument = Model.clone(parts.document);
    state.lockVersion = parts.lockVersion; state.status = parts.status; state.notes = parts.notes;
    state.dirty = false; state.conflict = null; state.importFile = null; state.importPreview = null; state.importIssues = []; state.issues = [];
    if (state.source) state.source.merge = null;
    state.referenceBomId = state.revision.reference_bom_id || '';
    state.referencePlacementId = state.revision.reference_placement_id || '';
    const index = state.revisions.findIndex((item) => String(item.id) === String(state.revision.id));
    if (index >= 0) state.revisions[index] = Object.assign({}, state.revisions[index], state.revision);
    emitRevision();
  }

  function emitRevision() {
    const published = state.revision && state.status === 'published';
    document.dispatchEvent(new CustomEvent('nf:connection-revision-changed', { detail: published ? {
      revision: Model.clone(state.revision), document: Model.clone(state.document), plan: Model.clone(state.plan || {})
    } : null }));
  }

  async function perform(name, work) {
    if (state.busy) return;
    state.busy = name; state.error = ''; state.notice = ''; state.issues = []; render();
    try { await work(); }
    catch (error) {
      if (error.status === 409 && state.revision) {
        state.conflict = { message: Shared.errorMessage(error), localDocument: Model.clone(state.document), localNotes: state.notes };
      } else {
        state.error = Shared.errorMessage(error);
        if (String(name).startsWith('import')) { state.importIssues = Model.issueRows(error); state.importPreview = null; }
        else if (error.status === 422) state.issues = Model.issueRows(error);
      }
    } finally { state.busy = ''; render(); }
  }

  async function reviewConflict() {
    await perform('review-conflict', async () => {
      const remote = await NF.api.get(Shared.routes().revision(state.revision.id));
      const parts = Model.revisionParts(remote);
      const differences = Model.jsonDiff(state.conflict?.localDocument || state.document, parts.document);
      const body = `<p>以下是只读审阅。服务端 lock v${Shared.esc(parts.lockVersion ?? '?')} 尚未覆盖本地 lock v${Shared.esc(state.lockVersion ?? '?')} 的内容。</p><div class="pc-table-wrap" tabindex="0"><table class="pc-table"><thead><tr><th>路径</th><th>本地草稿</th><th>服务端修订</th></tr></thead><tbody>${differences.length ? differences.map((entry) => `<tr><td><code>${Shared.esc(entry.path)}</code></td><td><pre>${Shared.esc(JSON.stringify(entry.before))}</pre></td><td><pre>${Shared.esc(JSON.stringify(entry.after))}</pre></td></tr>`).join('') : '<tr><td colspan="3">文档内容相同，差异可能仅在 notes 或 lock_version。</td></tr>'}</tbody></table></div><p class="pc-hint">如需采用服务端版本，请关闭窗口后选择“重新加载服务端修订”。如需保留本地编辑，请先复制到外部记录，再决定后续操作。</p>`;
      Shared.openDialog(rootElement.querySelector('[data-pc-dialog-host]'), 'pc', { name: 'conflict-review', title: '锁差异只读审阅', subtitle: `${differences.length} 处文档差异；没有自动合并或覆盖操作。`, body, wide: true });
    });
  }

  function onClick(event) {
    const page = event.target.closest('[data-pc-page]');
    if (page && !page.disabled) { state.page = Number(page.dataset.pcPage); render(); return; }
    const view = event.target.closest('[data-pc-view]');
    if (view) {
      if (state.view !== view.dataset.pcView) {
        state.view = view.dataset.pcView; state.page = 1;
        state.importFile = null; state.importPreview = null; state.importIssues = [];
        state.notice = '连线类型已切换，已清除上一类型的文件与 dry-run；文档仍保持同一个';
      }
      render(); return;
    }
    const target = event.target.closest('[data-pc-action]');
    if (!target || target.disabled) return;
    const action = target.dataset.pcAction;
    if (action === 'refresh') return refresh();
    if (action === 'reload-conflict') return perform('reload-conflict', async () => { await loadRevision(state.revision.id); state.notice = '已明确重新加载服务端修订，本地未保存改动不再作为当前文档'; });
    if (action === 'review-conflict') return reviewConflict();
    actions.click(action, target.dataset.pcId);
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches('[data-pc-plan-select]')) { state.selectedRevisionId = null; return loadPlan(target.value || null); }
    if (target.matches('[data-pc-revision-select]')) return loadRevision(target.value || null);
    actions.change(target);
  }

  function init() {
    if (initialized || !(document.getElementById('workspace-delivery') || document.getElementById('deliveryRoot') || document.getElementById('workspace-projects'))) return;
    initialized = true; rootElement = View.ensureRoot(); actions = root.ProjectConnectionActions.attach(controller);
    rootElement.addEventListener('click', onClick);
    rootElement.addEventListener('change', onChange);
    rootElement.addEventListener('submit', (event) => { const form = event.target.closest('[data-pc-form]'); if (form) { event.preventDefault(); actions.submit(form); } });
    document.addEventListener('nf:auth-changed', refresh);
    document.addEventListener('nf:project-changed', refresh);
    document.addEventListener('nf:workspace-changed', (event) => { if (event.detail?.name === 'delivery' || event.detail?.name === 'projects') refresh(); });
    refresh();
  }

  root.ProjectConnection = {
    refresh, onShow: refresh,
    deriveFromPublished: (revisionId) => {
      if (!state.revision || String(state.revision.id) !== String(revisionId) || state.status !== 'published') throw new Error('当前已切换修订，请从规划面板重新选择已发布修订');
      return perform('next-draft', () => actions.createRevision(revisionId));
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(typeof window !== 'undefined' ? window : globalThis);
