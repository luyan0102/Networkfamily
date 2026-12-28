'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/project-cloud.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let total = 0;
let passed = 0;

async function test(name, run) {
  total += 1;
  try {
    await run();
    passed += 1;
    console.log('PASS', name);
  } catch (error) {
    process.exitCode = 1;
    console.error('FAIL', name);
    console.error(error.stack || error);
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

async function harness(items, selected) {
  const listeners = { document: {}, panel: {} };
  const refreshButton = { hidden: true };
  const body = { dataset: {}, innerHTML: '', textContent: '' };
  const panel = {
    id: 'cloudProjectsPanel',
    dataset: {},
    innerHTML: '',
    setAttribute() {},
    addEventListener(name, handler) { (listeners.panel[name] ||= []).push(handler); },
    querySelector(selector) {
      if (selector === '[data-cloud-projects-body]') return body;
      if (selector === '[data-cloud-refresh]') return refreshButton;
      return null;
    },
    querySelectorAll() { return []; }
  };
  const workspace = {
    children: [],
    querySelector() { return null; },
    prepend(element) { this.children.unshift(element); },
    insertBefore(element) { this.children.push(element); }
  };
  const document = {
    readyState: 'complete',
    getElementById(id) {
      if (id === 'workspace-projects') return workspace;
      if (id === 'cloudProjectsPanel') return panel.id ? panel : null;
      return null;
    },
    createElement() { return panel; },
    addEventListener(name, handler) { (listeners.document[name] ||= []).push(handler); }
  };
  const calls = { set: [], clear: 0 };
  let current = selected || null;
  const auth = {
    mode: 'online',
    isOffline: () => false,
    isAuthenticated: () => true,
    can: (role) => role === 'planner' || role === 'admin',
    getProjectId: () => current?.id || null,
    getProject: () => current,
    setProject(project) { calls.set.push(project); current = project; },
    clearProject() { calls.clear += 1; current = null; }
  };
  const sandbox = {
    console,
    document,
    CustomEvent: class CustomEvent { constructor(name, options) { this.type = name; this.detail = options?.detail; } },
    NF: {
      auth,
      escapeHtml,
      toast() {},
      api: { get: async () => ({ items }), post: async () => { throw new Error('not used'); } }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: 'js/project-cloud.js' });
  await sandbox.ProjectCloud.refresh();

  function click(selector, target) {
    const eventTarget = {
      closest(requested) { return requested === selector ? target : null; }
    };
    for (const handler of listeners.panel.click || []) handler({ target: eventTarget });
  }
  return {
    sandbox, body, panel, listeners, calls,
    html: () => body.innerHTML,
    clickProject(id, disabled = false) {
      click('[data-cloud-project]', { disabled, dataset: { cloudProject: id } });
    },
    clear() { click('[data-cloud-clear]', { dataset: {} }); },
    projectChanged() {
      for (const handler of listeners.document['nf:project-changed'] || []) handler({ detail: { projectId: current?.id || null, project: current } });
    },
    get current() { return current; }
  };
}

function buttonFor(html, id) {
  const position = html.indexOf(`data-cloud-project="${id}"`);
  assert.ok(position >= 0, `missing project ${id}`);
  const start = html.lastIndexOf('<button', position);
  const end = html.indexOf('>', position);
  return html.slice(start, end + 1);
}

(async () => {
  const records = [
    { id: 'archived-1', name: 'Completed site', status: 'archived', code: 'OLD', updated_at: '2026-12-01T00:00:00Z' },
    { id: 'active-1', name: 'Live site', status: 'active', code: 'LIVE', customer: 'Customer', site: 'DC1', updated_at: '2026-12-02T00:00:00Z' }
  ];

  await test('active projects lead and archived records are collapsed into a read-only disclosure', async () => {
    const page = await harness(records);
    const html = page.html();
    assert.ok(html.indexOf('data-cloud-project="active-1"') < html.indexOf('<details class="nf-cloud-archived"'));
    assert.match(html, /<details class="nf-cloud-archived"(?![^>]*\bopen\b)[^>]*>/);
    assert.match(html, /已归档[^<]*只读|只读[^<]*已归档/);
    assert.match(buttonFor(html, 'archived-1'), /\bdisabled\b/);
    assert.doesNotMatch(buttonFor(html, 'active-1'), /\bdisabled\b/);
  });

  await test('selectProject refuses an archived record even through a synthetic enabled click', async () => {
    const page = await harness(records);
    page.clickProject('archived-1');
    assert.equal(page.calls.set.length, 0);
    assert.equal(page.calls.clear, 0);
    assert.equal(page.current, null);
  });

  await test('the current active project has no duplicate ordinary row; explicit clear remains the only clear path', async () => {
    const normalizedCurrent = { id: 'active-1', name: 'Live site', code: 'LIVE' };
    const page = await harness(records, normalizedCurrent);
    assert.match(page.html(), /class="nf-cloud-current"[^>]*data-cloud-current-state="active"/);
    assert.equal((page.html().match(/data-cloud-project="active-1"/g) || []).length, 0);
    assert.match(page.html(), /data-cloud-other-empty/);
    assert.equal(page.calls.clear, 0);
    assert.equal(page.calls.set.length, 0);
    assert.equal(page.current.id, 'active-1');
    page.clear();
    assert.equal(page.calls.clear, 1);
    assert.equal(page.current, null);
  });

  await test('other active rows exclude only the selected ID and report an accurate other-project count', async () => {
    const selectableRecords = [...records, { id: 'active-2', name: 'Second site', status: 'active', code: 'SECOND', updated_at: '2026-12-03T00:00:00Z' }];
    const page = await harness(selectableRecords, { id: 'active-1', name: 'Live site', code: 'LIVE' });
    const html = page.html();
    assert.equal((html.match(/data-cloud-project="active-1"/g) || []).length, 0);
    assert.equal((html.match(/data-cloud-project="active-2"/g) || []).length, 1);
    assert.match(html, /data-cloud-other-projects[^>]*data-cloud-other-count="1"/);
    assert.match(html, /其他可选项目 · 1 个/);
    assert.match(html, /云端共 3 个项目/);
  });

  await test('promotion restores the old current as an other choice without duplicating the new current', async () => {
    const selectableRecords = [...records, { id: 'active-2', name: 'Second site', status: 'active', code: 'SECOND', updated_at: '2026-12-03T00:00:00Z' }];
    const page = await harness(selectableRecords, { id: 'active-1', name: 'Live site', code: 'LIVE' });
    page.clickProject('active-2');
    page.projectChanged();
    const html = page.html();
    assert.equal(page.current.id, 'active-2');
    assert.match(html, /<h3>Second site<\/h3>/);
    assert.equal((html.match(/data-cloud-project="active-2"/g) || []).length, 0);
    assert.equal((html.match(/data-cloud-project="active-1"/g) || []).length, 1);
    assert.match(html, /data-cloud-other-projects[^>]*data-cloud-other-count="1"/);
    assert.equal(page.calls.set.length, 1);
  });

  await test('with no current selection the real active records remain available and all are counted', async () => {
    const selectableRecords = [...records, { id: 'active-2', name: 'Second site', status: 'active', code: 'SECOND', updated_at: '2026-12-03T00:00:00Z' }];
    const page = await harness(selectableRecords);
    const html = page.html();
    assert.ok(html.indexOf('data-cloud-project="active-1"') < html.indexOf('data-cloud-project="active-2"'));
    assert.match(html, /data-cloud-other-projects[^>]*data-cloud-other-count="2"/);
    assert.match(html, /其他可选项目 · 2 个/);
  });

  await test('an already selected archived project stays preserved with a read-only notice and enabled clear', async () => {
    const normalizedCurrent = { id: 'archived-1', name: 'Completed site', code: 'OLD' };
    const page = await harness(records, normalizedCurrent);
    const html = page.html();
    assert.match(html, /class="nf-cloud-current"[^>]*data-cloud-current-state="archived"/);
    assert.match(html, /Completed site/);
    assert.match(html, /已归档[^<]*只读|只读[^<]*已归档/);
    assert.doesNotMatch(buttonFor(html, 'archived-1'), /is-active/);
    const clearPosition = html.indexOf('data-cloud-clear');
    const clearStart = html.lastIndexOf('<button', clearPosition);
    const clearEnd = html.indexOf('>', clearPosition);
    assert.doesNotMatch(html.slice(clearStart, clearEnd + 1), /\bdisabled\b/);
  });

  await test('a preserved context with unknown status is not promoted to active', async () => {
    const preserved = { id: 'preserved-1', name: 'Preserved current', code: 'KEEP', status: 'pending-review' };
    const page = await harness(records, preserved);
    const html = page.html();
    assert.match(html, /class="nf-cloud-current"[^>]*data-cloud-current-state="preserved"/);
    assert.match(html, /Preserved current/);
    assert.match(html, /pending-review/);
    assert.doesNotMatch(html, /class="nf-cloud-current"[^>]*data-cloud-current-state="active"/);
  });

  await test('creation is collapsed but keeps one real form, error region, and delegated handlers', async () => {
    const page = await harness(records);
    const html = page.html();
    assert.match(html, /<details class="nf-cloud-create-fold"(?![^>]*\bopen\b)[^>]*>/);
    assert.equal((html.match(/id="nfCloudProjectForm"/g) || []).length, 1);
    assert.equal((html.match(/id="nfCloudProjectError"/g) || []).length, 1);
    assert.match(html, /<form[^>]*id="nfCloudProjectForm"/);
    assert.equal(page.listeners.panel.submit.length, 1);
    assert.equal(page.listeners.panel.click.length, 1);
    assert.equal(page.sandbox.NF.projects, page.sandbox.ProjectCloud);
    assert.equal(typeof page.sandbox.ProjectCloud.refresh, 'function');
    assert.equal(typeof page.sandbox.ProjectCloud.onShow, 'function');
  });

  await test('workspace and browser-local Rack wrappers retain their IDs and open-Rack contract', () => {
    assert.equal((index.match(/id="workspace-projects"/g) || []).length, 1);
    assert.equal((index.match(/id="projectList"/g) || []).length, 1);
    assert.match(index, /class="nf-cloud-local-note"/);
    assert.doesNotMatch(index, /project-phase-grid/);
    const navigation = fs.readFileSync(path.join(root, 'js/workspace-navigation.js'), 'utf8');
    assert.match(navigation, /data-open-project/);
    assert.match(navigation, /RackLayoutStudio\.loadProject/);
  });

  await test('managed asset versions, coordinated T3 source registration, and design primitives are explicit', () => {
    for (const asset of ['cloud-auth.css', 'js/project-cloud.js']) {
      assert.ok(index.includes(`${asset}?v=20261223-managed2`), asset);
    }
    for (const asset of ['project-connection-source.css', 'js/project-connection-source.js']) {
      assert.ok(index.includes(`${asset}?v=20261223-assets2`), asset);
    }
    assert.ok(index.includes('js/workspace-navigation.js?v=20261225-v83'));
    assert.ok(index.includes('project-connection.css?v=20261225-perm'));
    assert.ok(index.indexOf('js/project-connection-model.js') < index.indexOf('js/project-connection-source.js'));
    assert.ok(index.indexOf('js/project-editor-shared.js') < index.indexOf('js/project-connection-source.js'));
    assert.ok(index.indexOf('js/project-connection-source.js') < index.indexOf('js/project-connection-forms.js'));
    assert.ok(index.indexOf('js/project-connection-source.js') < index.indexOf('js/project-connection-view.js'));
    assert.ok(index.indexOf('js/project-connection-view.js') < index.indexOf('js/project-connection.js'));
    const design = fs.readFileSync(path.join(root, 'DESIGN.md'), 'utf8');
    for (const primitive of ['pc-steps', 'pc-source-card', 'pc-source-picker', 'pc-source-warnings', 'pc-source-warning-groups', 'pc-merge-summary', 'nf-cloud-current', 'data-cloud-other-projects', 'data-cloud-other-empty', 'nf-cloud-archived', 'nf-cloud-create-fold', 'nf-cloud-local-note']) {
      assert.ok(design.includes(`\`${primitive}\``), primitive);
    }
    assert.doesNotMatch(design, /backend routes are not present|后端路由尚未/);
  });

  console.log(`\n${passed}/${total} project cloud management tests passed`);
})().catch((error) => {
  process.exitCode = 1;
  console.error(error.stack || error);
});
