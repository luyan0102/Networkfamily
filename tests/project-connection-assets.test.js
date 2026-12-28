'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Model = require('../js/project-connection-model.js');
require('../js/project-editor-shared.js');
require('../js/api-client.js');
require('../js/project-connection-source.js');
require('../js/project-connection-forms.js');
require('../js/project-connection-view.js');
require('../js/project-connection-actions.js');

const Shared = globalThis.ProjectEditorShared;
const Source = globalThis.ProjectConnectionSource;
const Forms = globalThis.ProjectConnectionForms;
const View = globalThis.ProjectConnectionView;
const NF = globalThis.NF;
NF.toast = () => {};

const SHA = 'a'.repeat(64);
const OTHER_SHA = 'b'.repeat(64);
const tests = [];
function test(name, run) { tests.push({ name, run }); }

function assetId(assetNo, kind) {
  return `ast-${kind === 'switch' ? 'w' : 's'}-${crypto.createHash('sha1').update(assetNo).digest('hex').slice(0, 20)}`;
}

// Mirrors a source DTO produced by the supported raw ledger headers; no local-path authority.
const RAW_SUPPORTED_LEDGER_ROW = Object.freeze({
  资产编号: 'SN-0001', 设备型号: 'SN5610', 设备角色: 'GS0 Compute Leaf', 机柜编号: 'A01',
  ports_json: '{"ports":[{"name":"Ethernet1/1","type":"switch_port","speed":"800G","breakout_lanes":2}]}'
});

function sourceDevice(sourceRef) {
  return {
    id: assetId(RAW_SUPPORTED_LEDGER_ROW.资产编号, 'switch'), kind: 'switch',
    name: RAW_SUPPORTED_LEDGER_ROW.资产编号, model: RAW_SUPPORTED_LEDGER_ROW.设备型号,
    rack_code: RAW_SUPPORTED_LEDGER_ROW.机柜编号, source_ref: sourceRef,
    notes: `role=${RAW_SUPPORTED_LEDGER_ROW.设备角色}`, site_added: false
  };
}

function explicitPort() {
  return {
    id: 'ast-p-explicit', device_id: assetId('SN-0001', 'switch'), name: 'Ethernet1/1',
    role: 'switch_port', nic_id: null, speed: '800G', breakout_lanes: 2
  };
}

function registryPayload(filterId = null) {
  return {
    source: { project_id: 'project-1', source_kind: 'asset_registry', source_placement_version_id: filterId },
    document: { devices: [sourceDevice('asset-registry:registered-1:SN-0001')], ports: [explicitPort()], links: [] },
    warnings: [{ code: 'unsupported_role', path: 'assets[2].role', message: 'Unsupported role excluded' }],
    quality: { racks_read: 0, racks_skipped: 0, components_read: 2, devices: 1, switches: 1, servers: 0, warnings: 1 }
  };
}

function documentPayload(fileId = 'file-ledger', name = '现场资产.xlsx', sha256 = SHA) {
  return {
    source: {
      project_id: 'project-1', source_kind: 'asset_document', asset_file_id: fileId,
      asset_file_name: name, asset_file_sha256: sha256
    },
    document: { devices: [sourceDevice(`asset-document:${fileId}:SN-0001`)], ports: [explicitPort()], links: [] },
    warnings: [], quality: { racks_read: 0, racks_skipped: 0, components_read: 1, devices: 1, switches: 1, servers: 0, warnings: 0 }
  };
}

function placementPayload() {
  return {
    source: {
      project_id: 'project-1', source_kind: 'placement', placement_plan_id: 'rack-1',
      placement_plan_name: 'Rack', placement_version_id: 'placement-7', version_no: 7,
      status: 'confirmed', lock_version: 2, layout_schema: 'nf.rack-layout/v2'
    },
    document: { devices: [], ports: [], links: [] }, warnings: [],
    quality: { racks_read: 0, racks_skipped: 0, components_read: 0, devices: 0, switches: 0, servers: 0, warnings: 0 }
  };
}

function fileOut(id = 'file-ledger', projectId = 'project-1', kind = 'asset-ledger', sha256 = SHA, filename = '现场资产.xlsx') {
  return {
    id, project_id: projectId, sha256, filename, size: 2048,
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind,
    uploaded_by_id: 'actor-1', created_at: '2026-12-23T00:00:00Z'
  };
}

function controllerFixture() {
  const source = Source.emptyState();
  source.kind = 'asset_document';
  source.files = [fileOut()];
  source.selectedAssetFileId = 'file-ledger';
  const state = {
    projectKey: 'project-1', source, plan: { id: 'plan-1' }, revisions: [],
    revision: { id: 'rev-1', status: 'draft', lock_version: 7, reference_asset_file_id: null },
    status: 'draft', lockVersion: 7, dirty: false, busy: '', loading: false,
    document: Model.emptyDocument(), notes: '', selectedRevisionId: 'rev-1',
    error: '', notice: '', issues: []
  };
  const calls = { renders: 0, adoptions: 0, loads: [] };
  const controller = {
    state, calls, projectId: () => 'project-1',
    editable: () => Boolean(state.revision?.id && state.status !== 'published' && !state.busy && !state.loading),
    render() { calls.renders += 1; }, emitRevision() {},
    adoptRevision(response) {
      const parts = Model.revisionParts(response);
      state.revision = parts.revision; state.document = parts.document;
      state.lockVersion = parts.lockVersion; state.status = parts.status; state.notes = parts.notes;
      state.dirty = false; calls.adoptions += 1;
    },
    async loadPlan(...args) { calls.loads.push(args); },
    async perform(name, work) {
      if (state.busy) return false;
      state.busy = name;
      try { return await work(); } finally { state.busy = ''; }
    }
  };
  return controller;
}

function mockApi(overrides) {
  NF.api = {
    get: async () => { throw new Error('unexpected GET'); },
    post: async () => { throw new Error('unexpected POST'); },
    patch: async () => { throw new Error('unexpected PATCH'); },
    upload: async () => { throw new Error('unexpected upload'); },
    raw: async () => { throw new Error('unexpected raw'); },
    ...overrides
  };
}

function revisionResponse(revision, document = Model.emptyDocument()) {
  return { ...revision, revision, document_json: document, lock_version: revision.lock_version, status: revision.status, notes: revision.notes || '' };
}

test('registry/document/placement DTO discovery preserves typed source identity and explicit facts', () => {
  const registry = Source.prefillParts(registryPayload(), { projectId: 'project-1', sourceKind: 'asset_registry' });
  assert.equal(registry.source.source_kind, 'asset_registry');
  assert.equal(registry.source.source_placement_version_id, null);
  assert.equal(registry.document.ports[0].role, 'switch_port');
  assert.deepEqual(registry.document.links, []);
  const document = Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'file-ledger' });
  assert.equal(document.source.asset_file_sha256, SHA);
  assert.equal(document.source.asset_file_name, '现场资产.xlsx');
  const placement = Source.prefillParts(placementPayload(), { projectId: 'project-1', sourceKind: 'placement', placementPlanId: 'rack-1', placementVersionId: 'placement-7' });
  assert.equal(placement.source.source_kind, 'placement');
  assert.equal(placement.source.lock_version, 2);
});

test('source-kind, required identity and optional registry filter mismatches fail closed', () => {
  assert.throws(() => Source.prefillParts(registryPayload(), { projectId: 'project-1', sourceKind: 'placement', placementVersionId: 'placement-7' }), /来源类型/);
  assert.throws(() => Source.prefillParts(placementPayload(), { projectId: 'project-1', sourceKind: 'placement' }), /版本/);
  assert.throws(() => Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document' }), /asset_file_id|资产文档/);
  assert.throws(() => Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'stale-file' }), /asset_file_id|资产文档/);
  assert.throws(() => Source.prefillParts(registryPayload('placement-7'), { projectId: 'project-1', sourceKind: 'asset_registry', sourcePlacementVersionId: 'placement-8' }), /筛选|版本/);
  assert.throws(() => Source.prefillParts(registryPayload(), { projectId: 'project-2', sourceKind: 'asset_registry' }), /项目/);
  const missingKind = registryPayload(); delete missingKind.source.source_kind;
  assert.throws(() => Source.prefillParts(missingKind, { projectId: 'project-1', sourceKind: 'asset_registry' }), /来源类型/);
});

test('immutable file discovery accepts only same-project asset-ledger metadata and strips storage paths', () => {
  const records = Source.fileRecords({ items: [
    { ...fileOut(), storage_path: '/private/asset.xlsx' },
    fileOut('attachment', 'project-1', 'attachment'),
    fileOut('other-project', 'project-2'),
    { ...fileOut('bad-digest'), sha256: 'not-a-sha' },
    { ...fileOut('missing-id'), id: '' }
  ] }, 'project-1');
  assert.deepEqual(records.map((file) => file.id), ['file-ledger']);
  assert.equal(Object.hasOwn(records[0], 'storage_path'), false);
  assert.equal(records[0].kind, 'asset-ledger');
  assert.equal(records[0].sha256, SHA);
});

test('document preview exposes immutable file identity and empty sources stay explicit without fake endpoints', () => {
  const source = Source.emptyState();
  source.kind = 'asset_document'; source.selectedAssetFileId = 'file-ledger';
  source.preview = Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'file-ledger' });
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1', reference_asset_file_id: null }, status: 'draft', view: 'switch_interconnect', dirty: false });
  assert.match(html, /data-pc-source-kind="asset_document"/);
  assert.match(html, /file-ledger/);
  assert.match(html, /现场资产\.xlsx/);
  assert.match(html, new RegExp(SHA));
  assert.match(html, /Ports: 1/);
  assert.match(html, /Links: 0/);
  assert.doesNotMatch(html, /storage_path|data-pc-action="prefill-download"|下载来源预填工作簿/);

  const empty = documentPayload(); empty.document = { devices: [], ports: [], links: [] };
  source.preview = Source.prefillParts(empty, { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'file-ledger' });
  const emptyHtml = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', view: 'server_access', dirty: false });
  assert.match(emptyHtml, /没有可用于连线的设备|未解析出可用于连线的设备/);
  assert.match(emptyHtml, /Ports: 0/);
  assert.doesNotMatch(emptyHtml, /uplink|Ethernet1\/2|fake|placeholder/i);
});

test('registry mode is preferred and reads actual counts without presenting document binding as registered assets', () => {
  assert.equal(Source.emptyState().kind, 'asset_registry');
  const source = Source.emptyState(); source.preview = Source.prefillParts(registryPayload(), { projectId: 'project-1', sourceKind: 'asset_registry' });
  source.status = 'ready';
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', view: 'switch_interconnect' });
  assert.match(html, /data-pc-source-kind="asset_registry" data-pc-source-kind-value="asset_registry" aria-pressed="true"/);
  assert.match(html, /读取当前项目资产/);
  assert.match(html, /data-pc-source-kind="asset_registry"/);
  assert.match(html, /已登记资产|资产注册表/);
  assert.doesNotMatch(html, /asset_file_id|已上传文档|上传资产文档后已登记/);
});

test('stale file/source selection cannot merge a previous document into a draft', () => {
  const controller = controllerFixture();
  const { state } = controller;
  state.preview = null;
  state.source.preview = Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'file-ledger' });
  state.source.selectedAssetFileId = 'other-file';
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  assert.equal(actions.mergePrefill(), false);
  assert.equal(state.document.devices.length, 0);
  assert.equal(state.dirty, false);
  assert.match(state.source.error, /file|文档|来源/);
  state.source.selectedAssetFileId = 'file-ledger'; state.source.kind = 'asset_registry';
  assert.equal(actions.mergePrefill(), false);
  assert.match(state.source.error, /类型|来源/);
});

test('same asset number is idempotent within one document and never overwrites registry/document source conflicts', () => {
  const registry = Source.prefillParts(registryPayload(), { projectId: 'project-1', sourceKind: 'asset_registry' });
  const document = Source.prefillParts(documentPayload(), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: 'file-ledger' });
  assert.equal(registry.document.devices[0].id, document.document.devices[0].id);
  const first = Model.mergePrefillDevices(Model.emptyDocument(), registry.document.devices);
  assert.equal(first.added.length, 1);
  const repeat = Model.mergePrefillDevices(first.document, registry.document.devices);
  assert.equal(repeat.existing.length, 1);
  assert.equal(repeat.conflicts.length, 0);
  const crossSource = Model.mergePrefillDevices(first.document, document.document.devices);
  assert.equal(crossSource.document.devices.length, 1);
  assert.equal(crossSource.added.length, 0);
  assert.equal(crossSource.conflicts.length, 1);
  assert.ok(crossSource.conflicts[0].fields.includes('source_ref'));
  assert.equal(crossSource.document.devices[0].source_ref, 'asset-registry:registered-1:SN-0001');
  assert.deepEqual(crossSource.document.ports, []);
  assert.deepEqual(crossSource.document.links, []);
});

test('asset upload uses a real File in multipart, API URL and existing CSRF transport', async () => {
  const originalApi = NF.api; const originalFetch = globalThis.fetch; const originalAuth = NF.auth;
  try {
    NF.auth = { getCsrf: () => 'csrf-asset-real' };
    const file = new File([Uint8Array.from([80, 75, 3, 4, 1, 2, 3, 4])], 'ledger.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    let captured;
    globalThis.fetch = async (url, settings) => {
      captured = { url, settings };
      return new Response(JSON.stringify({ file: fileOut(), prefill: documentPayload() }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    };
    const result = await Shared.multipartUpload(Shared.routes().assetDocumentUpload('project-1'), file);
    assert.equal(result.file.id, 'file-ledger');
    assert.equal(captured.url, '/api/v1/projects/project-1/connection-assets/prefill/upload');
    assert.equal(captured.settings.method, 'POST');
    assert.equal(captured.settings.credentials, 'same-origin');
    assert.equal(captured.settings.headers['X-CSRF-Token'], 'csrf-asset-real');
    assert.equal(captured.settings.headers['Content-Type'], undefined);
    assert.ok(captured.settings.body instanceof FormData);
    assert.equal(captured.settings.body.get('file'), file);
    assert.deepEqual(Array.from(new Uint8Array(await captured.settings.body.get('file').arrayBuffer())), [80, 75, 3, 4, 1, 2, 3, 4]);
    assert.equal(captured.url.includes('dry_run'), false);
  } finally { NF.api = originalApi; globalThis.fetch = originalFetch; NF.auth = originalAuth; }
});

test('upload preview follows returned immutable ID but never auto-binds, saves, publishes or marks draft dirty', async () => {
  const controller = controllerFixture();
  const { state } = controller;
  const file = new File([Uint8Array.from([80, 75, 3, 4])], 'actual.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  state.source.assetUploadFile = file;
  let uploadCall;
  mockApi({
    upload: async (path, body) => {
      uploadCall = { path, body };
      return { file: fileOut('server-file-id', 'project-1', 'asset-ledger', OTHER_SHA, 'actual.xlsx'), prefill: documentPayload('server-file-id', 'actual.xlsx', OTHER_SHA) };
    }
  });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  await actions.click('asset-upload');
  assert.equal(uploadCall.path, '/projects/project-1/connection-assets/prefill/upload');
  assert.equal(uploadCall.body.get('file'), file);
  assert.equal(state.source.selectedAssetFileId, 'server-file-id');
  assert.equal(state.source.preview.source.asset_file_id, 'server-file-id');
  assert.equal(state.source.preview.source.asset_file_sha256, OTHER_SHA);
  assert.equal(state.revision.reference_asset_file_id, null);
  assert.equal(state.lockVersion, 7);
  assert.equal(state.dirty, false);
  assert.doesNotMatch(state.notice, /草稿已保存|已发布|已绑定/);
});

test('existing document preview rejects wrong-kind IDs and only reads a selected immutable same-project file', async () => {
  const controller = controllerFixture();
  const paths = [];
  mockApi({ get: async (path) => { paths.push(path); return documentPayload(); } });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  await actions.loadDocumentPrefill('attachment');
  assert.equal(paths.length, 0);
  await actions.loadDocumentPrefill('file-ledger');
  assert.deepEqual(paths, ['/projects/project-1/connection-assets/prefill/file?asset_file_id=file-ledger']);
  assert.equal(controller.state.source.preview.source.asset_file_sha256, SHA);
  assert.equal(controller.state.revision.reference_asset_file_id, null);
});

test('registry loader passes only an optional placement filter and validates the returned source identity', async () => {
  const controller = controllerFixture(); const { state } = controller;
  state.source.kind = 'asset_registry'; state.source.selectedVersionId = 'placement-7';
  const paths = [];
  mockApi({ get: async (path) => { paths.push(path); return registryPayload('placement-7'); } });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  await actions.loadRegistryPrefill();
  assert.equal(paths[0], '/projects/project-1/connection-assets/prefill?source_placement_version_id=placement-7');
  assert.equal(state.source.preview.source.source_kind, 'asset_registry');
  assert.equal(state.source.preview.source.asset_file_id, undefined);
  assert.equal(state.revision.reference_asset_file_id, null);
});

test('existing draft binding PATCH carries expected lock and only reference_asset_file_id, without implicit document save', async () => {
  const controller = controllerFixture(); const { state } = controller;
  state.source.bindingRevisionId = 'rev-1'; state.source.bindingFileId = 'file-ledger';
  let patched;
  mockApi({
    patch: async (path, body) => {
      patched = { path, body };
      return revisionResponse({ ...state.revision, reference_asset_file_id: 'file-ledger', lock_version: 8 }, state.document);
    }
  });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  await actions.click('asset-bind');
  const expectedBindingBody = { expected_lock_version: 7, reference_asset_file_id: 'file-ledger' };
  assert.deepEqual(patched, { path: '/connection-revisions/rev-1', body: expectedBindingBody });
  assert.equal(state.revision.reference_asset_file_id, 'file-ledger');
  assert.equal(state.lockVersion, 8);
  assert.equal(state.document.devices.length, 0);
  assert.match(state.notice, /关联|绑定/);
});

test('dirty and published drafts reject binding mutation before HTTP and preserve lock/reference', async () => {
  const controller = controllerFixture(); const { state } = controller;
  let patches = 0; mockApi({ patch: async () => { patches += 1; } });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  state.dirty = true;
  assert.equal(await actions.bindAssetFile('file-ledger'), false);
  assert.equal(patches, 0); assert.equal(state.lockVersion, 7);
  state.dirty = false; state.status = 'published'; state.revision.status = 'published'; state.revision.reference_asset_file_id = 'original-file';
  assert.equal(await actions.bindAssetFile('file-ledger'), false);
  assert.equal(patches, 0); assert.equal(state.revision.reference_asset_file_id, 'original-file'); assert.equal(state.lockVersion, 7);
});

test('revision create binds only selected ledger IDs, preserves omitted/null clone semantics and does not mutate the old revision', async () => {
  const controller = controllerFixture(); const { state } = controller;
  const bodies = [];
  mockApi({ post: async (path, body) => { bodies.push({ path, body }); return { id: `rev-new-${bodies.length}`, revision: { id: `rev-new-${bodies.length}` } }; } });
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  await actions.createRevision('rev-1');
  assert.equal(bodies[0].body.reference_asset_file_id, undefined);
  assert.equal(Object.hasOwn(bodies[0].body, 'reference_asset_file_id'), false);
  state.revision.reference_asset_file_id = 'parent-ledger';
  await actions.createRevision('rev-1');
  assert.equal(bodies[1].body.reference_asset_file_id, 'parent-ledger');
  assert.equal(state.revision.reference_asset_file_id, 'parent-ledger');

  const originalValues = Shared.values;
  try {
    Shared.values = () => ({ parent_revision_id: '', notes: '', reference_asset_file_id: 'file-ledger' });
    await actions.createRevision('', { closest: () => null });
    assert.equal(bodies[2].body.reference_asset_file_id, 'file-ledger');
    Shared.values = () => ({ parent_revision_id: 'rev-1', notes: '', reference_asset_file_id: '__clear__' });
    await actions.createRevision('', { closest: () => null });
    assert.equal(bodies[3].body.reference_asset_file_id, null);
    Shared.values = () => ({ parent_revision_id: 'rev-1', notes: '', reference_asset_file_id: 'made-up-file' });
    await assert.rejects(() => actions.createRevision('', { closest: () => null }), /asset-ledger|资产文档/);
    assert.equal(bodies.length, 4);
  } finally { Shared.values = originalValues; }
  assert.equal(state.lockVersion, 7);
});

test('revision form and toolbar expose explicit immutable binding choices and read-only publication state', () => {
  const source = Source.emptyState(); source.files = [fileOut(), fileOut('attachment', 'project-1', 'attachment')];
  const form = Forms.revisionForm([], source);
  assert.match(form, /name="reference_asset_file_id"/);
  assert.match(form, /value="file-ledger"/);
  assert.doesNotMatch(form, /value="attachment"/);
  assert.doesNotMatch(form, /name="reference_asset_file_id" type="text"/);
  const state = {
    plan: { id: 'plan-1' }, plans: [], revisions: [{ id: 'rev-1', status: 'draft', lock_version: 7 }], selectedRevisionId: 'rev-1',
    revision: { id: 'rev-1', status: 'published', reference_asset_file_id: 'file-ledger' }, status: 'published', lockVersion: 7,
    source: { ...source, bindingRevisionId: '', bindingFileId: '' }, busy: '', dirty: false
  };
  const html = View.revisionToolbar(state);
  assert.match(html, /参考资产文档/);
  assert.match(html, /file-ledger/);
  assert.match(html, /data-pc-action="asset-bind"[^>]* disabled/);
  assert.doesNotMatch(html, /value="attachment"/);
});

test('document workflow and preview badge distinguish unbound, same-file draft/published binding and mismatched IDs', () => {
  const previewFileId = 'f'.repeat(32);
  const otherFileId = 'e'.repeat(32);
  function rendered(referenceAssetFileId, status = 'draft') {
    const source = Source.emptyState();
    source.kind = 'asset_document'; source.files = [fileOut(previewFileId)]; source.selectedAssetFileId = previewFileId;
    source.preview = Source.prefillParts(documentPayload(previewFileId), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: previewFileId });
    const state = {
      projectKey: 'project-1', source, status, view: 'switch_interconnect', dirty: false, busy: '', loading: false,
      revision: referenceAssetFileId === undefined ? null : { id: 'rev-1', status, reference_asset_file_id: referenceAssetFileId }
    };
    return { workflow: Source.workflow(state), html: Source.render(state) };
  }

  const unbound = rendered(null);
  assert.match(unbound.workflow, /data-pc-step="rack"[^>]*>.*尚未自动关联当前草稿修订/);
  assert.match(unbound.html, /data-pc-document-binding="unbound"/);
  assert.match(unbound.html, /仅预览 · 尚未关联当前修订/);
  assert.doesNotMatch(unbound.html, /已关联资产文档/);
  const noRevision = rendered(undefined);
  assert.match(noRevision.html, /data-pc-document-binding="unbound"/);
  assert.doesNotMatch(noRevision.html, /已关联资产文档/);

  const draft = rendered(previewFileId);
  assert.match(draft.workflow, /data-pc-step="rack"[^>]*>.*项目 project-1 的草稿修订已关联资产文档/);
  assert.match(draft.workflow, /data-pc-step="draft" data-pc-state="draft-clean"/);
  assert.match(draft.html, /data-pc-document-binding="bound-draft"/);
  assert.match(draft.html, /class="pc-badge[^>]*>已关联资产文档<\/span>/);
  assert.doesNotMatch(draft.html, /尚未自动关联|未自动绑定/);

  const published = rendered(previewFileId, 'published');
  assert.match(published.workflow, /已发布修订已关联资产文档 · 绑定只读/);
  assert.match(published.workflow, /data-pc-step="draft" data-pc-state="published"/);
  assert.match(published.workflow, /data-pc-step="published" data-pc-state="read-only"/);
  assert.match(published.html, /data-pc-document-binding="bound-published"/);
  assert.match(published.html, /已关联资产文档 · 已发布只读/);

  const mismatch = rendered(otherFileId);
  assert.match(mismatch.workflow, new RegExp(`关联另一资产文档 ${otherFileId}；本预览 ${previewFileId} 未关联`));
  assert.match(mismatch.html, /data-pc-document-binding="mismatch"/);
  assert.match(mismatch.html, /仅预览 · 本文档未关联/);
  assert.doesNotMatch(mismatch.html, /已关联资产文档/);
});

test('local binding choices stay pending rather than turning a preview into a committed association', () => {
  const previewFileId = 'f'.repeat(32);
  const otherFileId = 'e'.repeat(32);
  const source = Source.emptyState();
  source.kind = 'asset_document'; source.files = [fileOut(previewFileId), fileOut(otherFileId)]; source.selectedAssetFileId = previewFileId;
  source.preview = Source.prefillParts(documentPayload(previewFileId), { projectId: 'project-1', sourceKind: 'asset_document', assetFileId: previewFileId });
  source.bindingRevisionId = 'rev-1'; source.bindingFileId = previewFileId;
  const state = {
    projectKey: 'project-1', source, status: 'draft', view: 'switch_interconnect', dirty: false, busy: '', loading: false,
    revision: { id: 'rev-1', status: 'draft', reference_asset_file_id: otherFileId }
  };
  const pending = Source.render(state);
  assert.match(pending, /data-pc-document-binding="pending"/);
  assert.match(pending, /已选择资产文档 · 待绑定/);
  assert.match(Source.workflow(state), /待显式绑定；尚未关联/);
  assert.doesNotMatch(pending, /已关联资产文档/);

  state.revision.reference_asset_file_id = previewFileId; source.bindingFileId = '';
  const pendingClear = Source.render(state);
  assert.match(pendingClear, /data-pc-document-binding="pending-clear"/);
  assert.match(pendingClear, /待解除资产文档关联/);
  assert.match(Source.workflow(state), /当前修订仍关联本文档；已选择解除关联，尚未提交关联变更/);
  assert.doesNotMatch(pendingClear, /草稿修订已关联资产文档/);
});

test('source modes render three real pressed buttons while preserving the source-kind change contract', () => {
  const source = Source.emptyState();
  const html = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', view: 'switch_interconnect', dirty: false });
  assert.match(html, /<div class="segmented pc-source-mode" id="pcAssetSourceKind" data-pc-source-kind-group role="group"/);
  assert.match(html, /aria-labelledby="pcAssetSourceKindLabel" aria-busy="false"/);
  assert.doesNotMatch(html, /<select id="pcAssetSourceKind"/);
  for (const [kind, label] of [['asset_registry', '资产注册表'], ['asset_document', '资产文档'], ['placement', 'Rack落位版本']]) {
    const button = new RegExp(`<button[^>]*data-pc-source-kind="${kind}" data-pc-source-kind-value="${kind}" aria-pressed="${kind === source.kind}"[^>]*>${label}<\\/button>`);
    assert.match(html, button);
  }
  assert.equal((html.match(/<button[^>]*data-pc-source-kind-value=/g) || []).length, 3);
  source.status = 'registry-preview-loading';
  const loading = Source.render({ projectKey: 'project-1', source, revision: { id: 'rev-1' }, status: 'draft', view: 'switch_interconnect', dirty: false });
  assert.match(loading, /id="pcAssetSourceKind"[^>]*aria-busy="true"/);
  assert.equal((loading.match(/<button[^>]*data-pc-source-kind-value="[^"]+"[^>]*disabled/g) || []).length, 3);
});

test('clicking a rendered source-mode button dispatches the existing change action and updates the selected mode', () => {
  const controller = controllerFixture();
  const actions = globalThis.ProjectConnectionActions.attach(controller);
  const input = {
    value: 'asset_document',
    matches: (selector) => selector === 'select[data-pc-source-kind]',
    dispatchEvent(event) {
      assert.equal(event.type, 'change'); assert.equal(event.bubbles, true);
      actions.change(this); return true;
    }
  };
  const field = { querySelector: (selector) => selector === 'select[data-pc-source-kind]' ? input : null };
  const button = {
    disabled: false, value: 'asset_registry', dataset: { pcSourceKind: 'asset_registry', pcSourceKindValue: 'asset_registry' },
    closest: (selector) => selector === '[data-pc-source-mode]' ? field : null
  };
  assert.equal(Source.activateSourceMode(button), true);
  assert.equal(controller.state.source.kind, 'asset_registry');
  assert.equal(controller.state.source.status, 'registry-idle');
  assert.equal(controller.state.source.preview, null);
  assert.equal(controller.calls.renders, 1);
  const html = Source.render(controller.state);
  assert.match(html, /data-pc-source-kind="asset_registry" data-pc-source-kind-value="asset_registry" aria-pressed="true"/);
  assert.match(html, /data-pc-source-kind="asset_document" data-pc-source-kind-value="asset_document" aria-pressed="false"/);
});

test('small-screen root controls flow without fixed overlays and only changed assets use the focused cache version', () => {
  const root = path.join(__dirname, '..');
  const pageCss = fs.readFileSync(path.join(root, 'page-experience.css'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(pageCss, /@media \(max-width: 760px\)[\s\S]*?body\s*>\s*\.to-top\s*\{[^}]*position:\s*static;/);
  assert.match(pageCss, /body\s*>\s*:is\(#toast,\s*#nfToast\)\.toast\s*\{[^}]*position:\s*static;/);
  assert.match(pageCss, /body\s*>\s*:is\(#toast,\s*#nfToast\)\.toast\.show\s*\{[^}]*display:\s*block;[^}]*opacity:\s*1;[^}]*transform:\s*none;/);
  assert.doesNotMatch(pageCss, /body\s*>\s*:is\(#toast,\s*#nfToast\)[^{]*\{[^}]*visibility:\s*hidden/);
  for (const asset of ['page-experience.css', 'project-connection-source.css', 'js/project-connection-source.js']) {
    assert.ok(index.includes(`${asset}?v=20261223-assets2`), asset);
  }
  assert.equal((index.match(/20261223-assets2/g) || []).length, 3);
  assert.ok(index.includes('js/page-experience.js?v=20261223-r2'));
  assert.ok(index.includes('js/project-connection-actions.js?v=20261225-v77'));
});

test('typed active_kind export remains the complete revision workbook, not an invented asset-source download', () => {
  assert.equal(Shared.routes().revisionExport('rev-1', 'switch_interconnect'), '/connection-revisions/rev-1/export.xlsx?format=typed&active_kind=switch_interconnect');
  assert.equal(Shared.routes().revisionExport('rev-1', 'server_access'), '/connection-revisions/rev-1/export.xlsx?format=typed&active_kind=server_access');
  assert.equal(Shared.routes().revisionExport('rev-1', 'other'), '/connection-revisions/rev-1/export.xlsx');
  assert.equal(Shared.routes().assetRegistryDownload, undefined);
  assert.equal(Shared.routes().assetDocumentDownload, undefined);
});

(async () => {
  let passed = 0;
  for (const { name, run } of tests) {
    try { await run(); passed += 1; console.log('PASS', name); }
    catch (error) { process.exitCode = 1; console.error('FAIL', name); console.error(error.stack || error); }
  }
  console.log(`\n${passed}/${tests.length} project connection asset source/binding tests passed`);
})();
