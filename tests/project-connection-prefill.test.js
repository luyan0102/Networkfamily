'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Model = require('../js/project-connection-model.js');
require('../js/project-editor-shared.js');
require('../js/project-connection-forms.js');
const Source = require('../js/project-connection-source.js');
require('../js/project-connection-actions.js');

const sourceCss = fs.readFileSync(path.join(__dirname, '..', 'project-connection-source.css'), 'utf8');

let total = 0;
let passed = 0;
function test(name, run) {
  total += 1;
  try { run(); passed += 1; console.log('PASS', name); }
  catch (error) { process.exitCode = 1; console.error('FAIL', name); console.error(error.stack || error); }
}

function placementDetail() {
  return {
    plan: { id: 'rack-1', project_id: 'project-1', name: 'Rack <main>', kind: 'custom' },
    latest_version: { id: 'version-2', version_no: 8, status: 'confirmed', lock_version: 0 },
    versions: [
      { id: 'version-1', version_no: 7, status: 'draft', lock_version: 3 },
      { id: 'version-2', version_no: 8, status: 'confirmed', lock_version: 0 }
    ]
  };
}

function previewPayload() {
  return {
    source: {
      project_id: 'project-1', source_kind: 'placement', placement_plan_id: 'rack-1', placement_plan_name: 'Rack <main>',
      placement_version_id: 'version-2', version_no: 8, status: 'confirmed', lock_version: 0,
      layout_schema: 'nf.rack-layout/v2'
    },
    document: {
      devices: [
        { id: 'rack-device-sw-1', kind: 'switch', name: 'Leaf 01', model: 'SN5610', rack_code: 'A01', source_ref: 'rack-v8', notes: null, site_added: false },
        { id: 'rack-device-unknown', kind: 'server', name: '', model: null, rack_code: null, source_ref: null, notes: null, site_added: false }
      ],
      ports: [], links: []
    },
    warnings: [{ code: 'component_unknown', path: 'racks[1].components[0]', message: 'Unknown <component> retained' }],
    quality: { racks_read: 12, racks_skipped: 1, components_read: 30, devices: 2, switches: 1, servers: 1, warnings: 1 },
    layout_json: { devices: [{ id: 'decoy', kind: 'switch', name: 'Never trust client layout' }] }
  };
}

function expectation() {
  return { projectId: 'project-1', placementPlanId: 'rack-1', placementVersionId: 'version-2' };
}

function sourceState() {
  const state = Source.emptyState();
  state.status = 'ready';
  state.kind = 'placement';
  state.plans = Source.planRecords([placementDetail().plan]);
  state.detail = placementDetail();
  state.versions = Source.versionRecords(state.detail);
  state.selectedPlanId = 'rack-1';
  state.selectedVersionId = 'version-2';
  state.preview = Source.prefillParts(previewPayload(), expectation());
  return state;
}

test('Rack plan and selected-plan version DTOs preserve persisted identities without layout decoys', () => {
  const plans = Source.planRecords({ items: [placementDetail().plan] });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].id, 'rack-1');
  const versions = Source.versionRecords(placementDetail());
  assert.deepEqual(versions.map((version) => version.id), ['version-2', 'version-1']);
  assert.equal(versions[0].lock_version, 0);
  assert.equal(Object.hasOwn(versions[0], 'layout_json'), false);
  assert.equal(Source.versionLabel(versions[0]), 'v8 · confirmed · lock 0');
});

test('prefill DTO contract returns real source, quality, warnings and device-only document', () => {
  const parts = Source.prefillParts(previewPayload(), expectation());
  assert.equal(parts.source.version_no, 8);
  assert.equal(parts.source.lock_version, 0);
  assert.equal(parts.source.layout_schema, 'nf.rack-layout/v2');
  assert.equal(parts.document.devices.length, 2);
  assert.deepEqual(parts.document.ports, []);
  assert.deepEqual(parts.document.links, []);
  assert.equal(parts.document.devices[1].name, '');
  assert.equal(parts.quality.components_read, 30);
  assert.equal(parts.warnings[0].code, 'component_unknown');
  assert.equal(JSON.stringify(parts).includes('decoy'), false);
});

test('invalid or stale prefill DTOs are rejected before they can populate another project draft', () => {
  assert.throws(() => Source.prefillParts(previewPayload(), { ...expectation(), projectId: 'other-project' }), /项目/);
  assert.throws(() => Source.prefillParts(previewPayload(), { ...expectation(), placementPlanId: 'other-rack' }), /方案/);
  assert.throws(() => Source.prefillParts(previewPayload(), { ...expectation(), placementVersionId: 'older-version' }), /版本/);
  const malformed = previewPayload();
  malformed.document = { devices: null, ports: [], links: [] };
  assert.throws(() => Source.prefillParts(malformed, expectation()), /devices/);
});

test('source renderer exposes workflow states and actual preview metadata, counts, warnings and workbook action', () => {
  const html = Source.render({ projectKey: 'project-1', source: sourceState(), revision: { id: 'rev-1' }, status: 'draft', dirty: false, busy: '', view: 'server_access' });
  assert.match(html, /class="pc-steps"/);
  assert.match(html, /data-pc-step="rack" data-pc-state="preview-ready"/);
  assert.match(html, /data-pc-step="draft" data-pc-state="draft-clean"/);
  assert.match(html, /data-pc-step="typed" data-pc-active-kind="server_access"/);
  assert.match(html, /data-pc-source-preview="version-2"/);
  assert.match(html, /data-pc-source-lock="0"/);
  assert.match(html, /data-pc-quality="components_read"[^>]*>30</);
  assert.match(html, /data-pc-warning="component_unknown"/);
  assert.match(html, /data-pc-device-state="incomplete"/);
  assert.match(html, /data-pc-action="prefill-download"/);
  assert.match(html, /data-pc-action="prefill-merge"/);
  assert.match(html, /Ports: 0/);
  assert.match(html, /Links: 0/);
  assert.match(html, /Rack &lt;main&gt;/);
  assert.match(html, /Unknown &lt;component&gt; retained/);
  assert.doesNotMatch(html, /Rack <main>|Unknown <component>|decoy/);
});

test('17 real warning rows collapse into code/message groups while actions, devices and every path remain available', () => {
  const payload = previewPayload();
  payload.warnings = [
    ...Array.from({ length: 12 }, (_, index) => ({
      code: 'excluded_component', path: `racks[${index}].components[0]`, message: 'Excluded component retained as a source warning'
    })),
    ...Array.from({ length: 3 }, (_, index) => ({
      code: 'component_unknown', path: `racks[${index + 12}].components[0]`, message: 'Unknown <component> retained'
    })),
    ...Array.from({ length: 2 }, (_, index) => ({
      code: 'rack_skipped', path: `racks[${index + 15}]`, message: 'Rack has no readable components'
    }))
  ];
  payload.quality.warnings = payload.warnings.length;
  const source = sourceState();
  source.preview = Source.prefillParts(payload, expectation());
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', dirty: false, busy: '', view: 'server_access' });
  assert.match(html, /<details class="pc-source-warnings" data-pc-source-warnings(?![^>]*\bopen\b)[^>]*>/);
  assert.match(html, /解析警告 · 17 条 · 3 类/);
  assert.match(html, /data-pc-warning="excluded_component" data-pc-warning-count="12"/);
  assert.match(html, /data-pc-warning="component_unknown" data-pc-warning-count="3"/);
  assert.match(html, /data-pc-warning="rack_skipped" data-pc-warning-count="2"/);
  assert.equal((html.match(/data-pc-warning-path=/g) || []).length, 17);
  for (const warning of payload.warnings) {
    assert.ok(html.includes(`data-pc-warning-path="${warning.path}"`), warning.path);
    assert.ok(html.includes(warning.message.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')), warning.message);
  }
  const disclosurePosition = html.indexOf('data-pc-source-warnings');
  assert.ok(html.indexOf('data-pc-action="prefill-merge"') < disclosurePosition);
  assert.ok(html.indexOf('data-pc-action="prefill-download"') < disclosurePosition);
  assert.ok(html.indexOf('class="pc-table pc-source-devices"') < disclosurePosition);
  assert.match(html, /设备预填与合并/);
});

test('an empty warning result stays explicit without fabricating a disclosure or warning content', () => {
  const source = sourceState();
  source.preview.warnings = [];
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', dirty: false, busy: '', view: 'server_access' });
  assert.match(html, /data-pc-source-no-warnings/);
  assert.doesNotMatch(html, /data-pc-source-warnings/);
});

test('one authoritative merge summary owns added/existing/conflict/save feedback without a repeated global notice', () => {
  const source = sourceState();
  source.merge = { added: 2, existing: 1, conflicts: 1, conflictDetails: [{ id: 'device-conflict', message: 'ID already has different facts' }] };
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', dirty: true, busy: '', view: 'server_access', notice: '已从 Rack v8 添加 2 台缺失设备；请核对并手动保存草稿' });
  assert.equal((html.match(/data-pc-merge-summary/g) || []).length, 1);
  assert.match(html, /合并结果：新增 2 · 已存在 1 · 冲突\/不可合并 1/);
  assert.match(html, /保存草稿/);
  assert.match(html, /device-conflict/);
  assert.match(sourceCss, /\.pc-root:has\(\[data-pc-merge-summary\]\)\s*>\s*\[data-pc-notice\]\s*>\s*\.pc-notice\s*\{\s*display:\s*none;/);
});

test('published revisions expose preview/workbook but disable device merge and preserve read-only workflow state', () => {
  const html = Source.render({ projectKey: 'project-2', source: sourceState(), revision: { id: 'rev-pub' }, status: 'published', dirty: false, busy: '', view: 'switch_interconnect' });
  assert.match(html, /data-pc-action="prefill-merge"[^>]* disabled/);
  assert.match(html, /data-pc-action="prefill-download"(?![^>]* disabled)/);
  assert.match(html, /data-pc-step="published" data-pc-state="read-only"/);
  assert.match(html, /data-pc-step="typed" data-pc-active-kind="switch_interconnect"/);
});

test('source loading, empty and error states are explicit state containers rather than fake preview content', () => {
  for (const [status, hook] of [['plans-loading', 'loading'], ['plans-empty', 'empty'], ['versions-empty', 'empty'], ['preview-loading', 'loading']]) {
    const source = Source.emptyState(); source.status = status;
    const html = Source.render({ projectKey: 'p', source, revision: null, status: 'draft', view: 'switch_interconnect' });
    assert.match(html, new RegExp(`data-pc-source-state="${status}"`));
    assert.match(html, new RegExp(`data-pc-source-${hook}`));
    assert.doesNotMatch(html, /data-pc-source-preview/);
  }
  const source = Source.emptyState(); source.status = 'preview-error'; source.error = 'HTTP 503 <unavailable>';
  const html = Source.render({ projectKey: 'p', source, revision: null, status: 'draft', view: 'switch_interconnect' });
  assert.match(html, /data-pc-source-error role="alert"/);
  assert.match(html, /HTTP 503 &lt;unavailable&gt;/);
  assert.doesNotMatch(html, /<unavailable>/);
});

test('local merge marks dirty and emits only for actual additions while preserving revision association', () => {
  const document = Model.emptyDocument();
  document.extra = { keep: true };
  const source = sourceState();
  const state = {
    projectKey: 'project-1', source, document, revision: { id: 'rev-1', reference_placement_id: 'manual-original' },
    status: 'draft', dirty: false, busy: '', error: 'old', notice: '', issues: []
  };
  let renders = 0;
  let emissions = 0;
  const controller = {
    state, projectId: () => 'project-1', editable: () => true,
    render: () => { renders += 1; }, emitRevision: () => { emissions += 1; }
  };
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  assert.equal(actions.mergePrefill(), true);
  assert.equal(state.document.devices.length, 2);
  assert.equal(state.document.extra.keep, true);
  assert.equal(state.revision.reference_placement_id, 'manual-original');
  assert.equal(state.dirty, true);
  assert.equal(emissions, 1);
  assert.equal(renders, 1);
  assert.equal(state.source.merge.added, 2);
  assert.equal(state.notice, '', 'merge summary is the only applied-device feedback');

  assert.equal(actions.mergePrefill(), true);
  assert.equal(state.document.devices.length, 2);
  assert.equal(emissions, 1);
  assert.equal(renders, 2);
  assert.equal(state.source.merge.added, 0);
  assert.equal(state.source.merge.existing, 2);
});

test('no-addition and non-editable merges leave dirty/document state unchanged and never call Save', () => {
  const parts = Source.prefillParts(previewPayload(), expectation());
  const document = Model.normalizeDocument(parts.document);
  const source = sourceState();
  const state = { projectKey: 'project-1', source, document, revision: { id: 'rev-1' }, status: 'draft', dirty: false, busy: '', error: '', notice: '', issues: [] };
  let emissions = 0;
  const controller = { state, projectId: () => 'project-1', editable: () => true, render() {}, emitRevision: () => { emissions += 1; } };
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  const before = JSON.stringify(state.document);
  assert.equal(actions.mergePrefill(), true);
  assert.equal(state.dirty, false);
  assert.equal(emissions, 0);
  assert.equal(JSON.stringify(state.document), before);
  assert.equal(state.source.merge.added, 0);

  state.dirty = false;
  controller.editable = () => false;
  assert.equal(actions.mergePrefill(), false);
  assert.equal(JSON.stringify(state.document), before);
  assert.equal(state.dirty, false);
});

test('stale selected version cannot merge an earlier loaded preview', () => {
  const source = sourceState();
  source.selectedVersionId = 'version-1';
  const state = { projectKey: 'project-1', source, document: Model.emptyDocument(), revision: { id: 'rev-1' }, status: 'draft', dirty: false, busy: '', error: '', notice: '', issues: [] };
  const controller = { state, projectId: () => 'project-1', editable: () => true, render() {}, emitRevision() { throw new Error('must not emit'); } };
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  assert.equal(actions.mergePrefill(), false);
  assert.equal(state.document.devices.length, 0);
  assert.equal(state.dirty, false);
  assert.match(state.source.error, /版本/);
});

console.log(`\n${passed}/${total} project connection Rack prefill tests passed`);
