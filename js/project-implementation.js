(function (root) {
  'use strict';
  const NF = root.NF = root.NF || {};
  const Shared = root.ProjectEditorShared;
  const Model = root.ProjectImplementationModel;
  const View = root.ProjectImplementationView;
  let initialized = false;
  let panel;
  let revisionVersion = 0;

  const fresh = () => ({ published: false, revision: null, planDocument: null, document: Model.emptyDocument(),
    serverDocument: null, lockVersion: null, loaded: false, loading: false, dirty: false, busy: '', error: '', notice: '',
    issues: [], conflict: null, query: '', statusFilter: '', page: 1, pageSize: 10,
    importFile: null, importPreview: null, importIssues: [] });
  const state = fresh();
  const path = () => `${Shared.routes().implementation(state.revision.id)}`;
  const render = () => View.render(state);

  function clear() {
    revisionVersion += 1;
    Object.keys(state).forEach((key) => delete state[key]); Object.assign(state, fresh()); render();
  }

  function setPublished(detail) {
    if (!detail?.revision?.id) { if (state.published) clear(); else render(); return; }
    const same = state.published && String(state.revision?.id) === String(detail.revision.id);
    if (same) {
      state.revision = detail.revision; state.planDocument = detail.document; render();
      if (!state.loaded && !state.loading) load(); return;
    }
    revisionVersion += 1;
    Object.keys(state).forEach((key) => delete state[key]);
    Object.assign(state, fresh(), { published: true, revision: Shared.clone(detail.revision), planDocument: Shared.clone(detail.document) });
    load();
  }

  function adopt(response) {
    const parts = Model.parts(response);
    if (parts.lockVersion === null || parts.lockVersion === undefined) throw new Error('实施接口缺少独立 lock_version，无法安全编辑');
    state.document = parts.document; state.serverDocument = Shared.clone(parts.document); state.lockVersion = parts.lockVersion;
    state.loaded = true; state.dirty = false; state.conflict = null; state.issues = [];
    if (parts.revision) state.revision = Object.assign({}, state.revision, parts.revision);
  }

  async function load() {
    if (View?.embeddedInDelivery) return;
    if (!state.published || !state.revision?.id) return;
    const ticket = ++revisionVersion;
    state.loading = true; state.error = ''; render();
    try {
      const response = await NF.api.get(path());
      if (ticket !== revisionVersion || !state.published) return;
      adopt(response); state.notice = `已读取实施记录，独立锁 v${state.lockVersion}`;
    } catch (error) {
      if (ticket !== revisionVersion) return;
      state.error = Shared.errorMessage(error); state.loaded = false;
    } finally {
      if (ticket === revisionVersion) { state.loading = false; render(); }
    }
  }

  async function perform(name, work) {
    if (state.busy || !state.published) return;
    state.busy = name; state.error = ''; state.notice = ''; state.issues = []; render();
    try { await work(); }
    catch (error) {
      if (error.status === 409) state.conflict = { message: Shared.errorMessage(error), localDocument: Shared.clone(state.document) };
      else {
        state.error = Shared.errorMessage(error);
        if (name.startsWith('import')) { state.importIssues = Model.issueRows(error); state.importPreview = null; }
        else if (error.status === 422) state.issues = Model.issueRows(error);
      }
    } finally { state.busy = ''; render(); }
  }

  function save() {
    if (!state.loaded || !state.dirty) return;
    perform('save', async () => {
      const response = await Shared.jsonRequest('PUT', path(), Model.putDocument(state.document, state.lockVersion));
      adopt(response); state.notice = `实施记录已保存，实施锁 v${state.lockVersion}；规划修订未改变`;
      NF.toast?.('已发布修订的实施记录已保存');
    });
  }

  function editLink(linkId) {
    if (!state.loaded || !state.planDocument.links.some((link) => String(link.id) === String(linkId))) return;
    const link = state.planDocument.links.find((item) => String(item.id) === String(linkId));
    const dialog = Shared.openDialog(panel.querySelector('[data-pi-dialog-host]'), 'pi', {
      name: 'implementation-link', title: `回传链路：${link.name || linkId}`,
      subtitle: `持久 linkId ${linkId}。模块序列号、实际端口和核验字段均可留空。`, body: View.editForm(linkId), wide: true
    });
    const form = dialog.querySelector('[data-pi-form="link"]');
    const fields = state.document.links[linkId] || {};
    Model.FIELDS.forEach((name) => {
      const input = form.elements[name];
      if (!input) return;
      if (input.type === 'datetime-local') {
        input.value = Model.toDateTimeLocal(fields[name]);
        input.defaultValue = input.value;
      } else input.value = fields[name] || '';
    });
  }

  function applyLink(form) {
    try {
      const data = Shared.values(form);
      const previous = state.document.links[form.dataset.piLinkId] || {};
      ['installed_at', 'verified_at'].forEach((name) => {
        const input = form.elements[name];
        data[name] = previous[name] && input.value === input.defaultValue
          ? previous[name]
          : Model.fromDateTimeLocal(data[name]);
      });
      state.document = Model.setLink(state.document, form.dataset.piLinkId, data);
      state.dirty = true; state.conflict = null; state.notice = '链路字段已应用到本地实施草稿，尚未写服务端';
      form.closest('dialog')?.close(); render();
    } catch (error) { Shared.setFormError(form, error.message); }
  }

  async function importImplementation(dryRun) {
    const file = state.importFile;
    if (!file) throw new Error('请选择实施 .xlsx 文件');
    if (!/\.xlsx$/i.test(file.name)) throw new Error('实施导入仅支持 .xlsx 文件');
    const result = await Shared.upload(Shared.routes().implementationImport(state.revision.id), file, dryRun, {
      expected_lock_version: state.lockVersion
    });
    const issues = Model.issueRows(result); state.importIssues = issues;
    if (issues.length) { state.importPreview = null; return; }
    if (dryRun) { state.importPreview = { file, result }; state.notice = '实施 dry-run 通过，尚未写入，请核对后应用'; }
    else {
      state.importFile = null; state.importPreview = null; state.notice = '实施导入已应用，正在重新读取独立锁';
      await load();
    }
  }

  async function reviewConflict() {
    await perform('review-conflict', async () => {
      const remote = await NF.api.get(path());
      const parts = Model.parts(remote);
      const differences = Model.jsonDiff(state.conflict?.localDocument || state.document, parts.document);
      const body = `<p>服务端实施锁 v${Shared.esc(parts.lockVersion ?? '?')}。此窗口只比较，不会覆盖本地实施锁 v${Shared.esc(state.lockVersion ?? '?')} 的草稿。</p><div class="pi-table-wrap" tabindex="0"><table class="pi-table"><thead><tr><th>路径</th><th>本地实施</th><th>服务端实施</th></tr></thead><tbody>${differences.length ? differences.map((entry) => `<tr><td><code>${Shared.esc(entry.path)}</code></td><td><pre>${Shared.esc(JSON.stringify(entry.before))}</pre></td><td><pre>${Shared.esc(JSON.stringify(entry.after))}</pre></td></tr>`).join('') : '<tr><td colspan="3">文档相同，只有锁版本发生变化。</td></tr>'}</tbody></table></div><p class="pi-hint">没有强制覆盖入口。关闭后可选择重新加载实施记录。</p>`;
      Shared.openDialog(panel.querySelector('[data-pi-dialog-host]'), 'pi', { name: 'implementation-conflict', title: '实施锁差异只读审阅', subtitle: `${differences.length} 处差异`, body, wide: true });
    });
  }

  function click(action, id) {
    if (action === 'edit-link') return editLink(id);
    if (action === 'save') return save();
    if (action === 'reload') return load();
    if (action === 'reload-conflict') return perform('reload-conflict', async () => { await load(); state.notice = '已明确重新加载服务端实施记录'; });
    if (action === 'review-conflict') return reviewConflict();
    if (action === 'next-draft') return perform('next-draft', () => root.ProjectConnection.deriveFromPublished(state.revision.id));
    if (action === 'export') return perform('export', () => Shared.download(Shared.routes().implementationExport(state.revision.id), `implementation-${state.revision.id}.xlsx`));
    if (action === 'import-dry') return perform('import-dry', () => importImplementation(true));
    if (action === 'import-apply') return perform('import-apply', () => importImplementation(false));
  }

  function submit(form) {
    if (form.dataset.piForm === 'filters') {
      const data = Shared.values(form); state.query = data.query || ''; state.statusFilter = data.status || '';
      state.pageSize = Number(data.page_size) || 10; state.page = 1; render();
    }
    if (form.dataset.piForm === 'link') applyLink(form);
  }

  function onClick(event) {
    const page = event.target.closest('[data-pi-page]');
    if (page && !page.disabled) { state.page = Number(page.dataset.piPage); render(); return; }
    const button = event.target.closest('[data-pi-action]');
    if (button && !button.disabled) click(button.dataset.piAction, button.dataset.piId);
  }

  function init() {
    if (View?.embeddedInDelivery) return;
    if (initialized || !document.getElementById('projectConnectionPanel')) return;
    initialized = true; panel = View.ensureRoot();
    panel.addEventListener('click', onClick);
    panel.addEventListener('change', (event) => {
      if (event.target.matches('[data-pi-import-file]')) { state.importFile = event.target.files?.[0] || null; state.importPreview = null; state.importIssues = []; render(); }
    });
    panel.addEventListener('submit', (event) => { const form = event.target.closest('[data-pi-form]'); if (form) { event.preventDefault(); submit(form); } });
    document.addEventListener('nf:connection-revision-changed', (event) => setPublished(event.detail));
    document.addEventListener('nf:project-changed', clear);
    document.addEventListener('nf:auth-changed', () => { if (!Shared.authenticated()) clear(); });
    render();
  }

  root.ProjectImplementation = { refresh: load, setPublished };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})(typeof window !== 'undefined' ? window : globalThis);
