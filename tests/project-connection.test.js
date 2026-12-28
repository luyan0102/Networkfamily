'use strict';

const assert = require('node:assert/strict');
const Model = require('../js/project-connection-model.js');
require('../js/project-editor-shared.js');

let total = 0;
let passed = 0;
function test(name, run) {
  total += 1;
  try { run(); passed += 1; console.log('PASS', name); }
  catch (error) { process.exitCode = 1; console.error('FAIL', name); console.error(error.stack || error); }
}

function documentFixture() {
  return {
    devices: [
      { id: 'sw-a', kind: 'switch', name: 'Leaf A', model: 'SN5610', rack_code: null, source_ref: 'planned', notes: null, site_added: false },
      { id: 'sw-b', kind: 'switch', name: 'Spine B', model: 'SN5610', rack_code: null, source_ref: 'site-added', notes: '现场新增', site_added: true },
      { id: 'srv-a', kind: 'server', name: 'Server A', model: 'Custom node', rack_code: 'A01', source_ref: null, notes: null, site_added: false }
    ],
    ports: [
      { id: 'sw-a-1', device_id: 'sw-a', name: 'Ethernet1/1', role: 'switch_port', nic_id: null, speed: '400G', breakout_lanes: 4 },
      { id: 'sw-b-1', device_id: 'sw-b', name: 'Ethernet1/1', role: 'switch_port', nic_id: null, speed: null, breakout_lanes: 2 },
      { id: 'srv-a-cx7-1', device_id: 'srv-a', name: 'BlueField port 1', role: 'nic_port', nic_id: 'CX7-0', speed: null, breakout_lanes: 1 }
    ],
    links: [
      { id: 'link-fabric', name: 'Fabric uplink', kind: 'switch_interconnect', a: { device_id: 'sw-a', port_id: 'sw-a-1', lane: 2 }, b: { device_id: 'sw-b', port_id: 'sw-b-1', lane: null }, media: 'MPO', notes: null, source: 'site-survey' },
      { id: 'link-server', name: 'Server access', kind: 'server_access', a: { device_id: 'srv-a', port_id: 'srv-a-cx7-1', lane: null }, b: { device_id: 'sw-a', port_id: 'sw-a-1', lane: 1 }, media: null, notes: null, source: null }
    ]
  };
}

test('empty document has no engine-fabricated devices, ports, or links', () => {
  assert.deepEqual(Model.emptyDocument(), { devices: [], ports: [], links: [] });
});

test('normalization preserves persistent IDs, canonical fields, and planned/site-added metadata', () => {
  const fixture = documentFixture();
  const normalized = Model.normalizeDocument(fixture);
  assert.deepEqual(normalized, fixture);
  assert.equal(normalized.devices[0].id, 'sw-a');
  assert.equal(normalized.devices[1].source_ref, 'site-added');
  assert.equal(normalized.devices[1].site_added, true);
  assert.equal(normalized.devices[1].notes, '现场新增');
  assert.equal(normalized.links[1].id, 'link-server');
  assert.equal(normalized.ports[0].name, 'Ethernet1/1');
  assert.equal(normalized.ports[0].speed, '400G');
  assert.equal(normalized.ports.length, 3);
  assert.equal(normalized.devices[0].rack_code, null);
});

test('new IDs are generated once for imported records and are not row indexes', () => {
  const input = { devices: [{ kind: 'switch', name: 'Imported switch' }] };
  const first = Model.normalizeDocument(input);
  const second = Model.normalizeDocument(first);
  assert.match(first.devices[0].id, /^device-/);
  assert.notEqual(first.devices[0].id, '0');
  assert.equal(second.devices[0].id, first.devices[0].id);
  assert.equal(first.devices[0].site_added, false);
});

test('routes are centralized on canonical connection-plans and connection-revisions endpoints', () => {
  const routes = globalThis.ProjectEditorShared.routes();
  assert.equal(routes.plans('p 1'), '/projects/p%201/connection-plans');
  assert.equal(routes.plan('plan-1'), '/connection-plans/plan-1');
  assert.equal(routes.planTemplate(), '/connection-plans/template.xlsx');
  assert.equal(routes.revisions('plan-1'), '/connection-plans/plan-1/revisions');
  assert.equal(routes.revision('rev-1'), '/connection-revisions/rev-1');
  assert.equal(routes.revisionImport('rev-1'), '/connection-revisions/rev-1/import.xlsx');
  assert.equal(routes.revisionExport('rev-1'), '/connection-revisions/rev-1/export.xlsx');
  assert.equal(routes.revisionExport('rev 1', 'switch_interconnect'), '/connection-revisions/rev%201/export.xlsx?format=typed&active_kind=switch_interconnect');
  assert.equal(routes.revisionExport('rev 1', 'server_access'), '/connection-revisions/rev%201/export.xlsx?format=typed&active_kind=server_access');
  assert.equal(routes.revisionExport('rev-1', 'untrusted-kind'), '/connection-revisions/rev-1/export.xlsx');
  assert.equal(routes.prefill('p 1', 'placement v2'), '/projects/p%201/connection-prefill?reference_placement_id=placement%20v2');
  assert.equal(routes.prefillXlsx('p 1', 'placement v2'), '/projects/p%201/connection-prefill.xlsx?reference_placement_id=placement%20v2');
  assert.equal(routes.placementPlans('p 1'), '/projects/p%201/placement-plans');
  assert.equal(routes.placementPlan('rack 1'), '/placement-plans/rack%201');
  assert.equal(routes.publish('rev-1'), '/connection-revisions/rev-1/publish');
  assert.equal(routes.review('rev-1'), '/connection-revisions/rev-1/review');
  assert.equal(routes.implementation('rev-1'), '/connection-revisions/rev-1/implementation');
  assert.equal(routes.implementationImport('rev-1'), '/connection-revisions/rev-1/implementation/import.xlsx');
  assert.equal(routes.implementationExport('rev-1'), '/connection-revisions/rev-1/implementation/export.xlsx');
  for (const value of Object.values(routes)) {
    const sample = value('sample');
    assert.ok(!/^\/plans\//.test(sample) && !/^\/revisions\//.test(sample), sample);
  }
});

test('prefill merge adds only absent deterministic IDs and is idempotent without touching canonical neighbors', () => {
  const original = documentFixture();
  original.revision_note = 'unrelated document metadata remains untouched';
  const before = Model.clone(original);
  const previewDevices = [
    { id: 'sw-a', kind: 'switch', name: ' Leaf A ', model: 'SN5610', source_ref: 'planned', site_added: false },
    { id: 'sw-b', kind: 'server', name: 'Source conflict', model: 'Other', rack_code: 'Z99', source_ref: 'rack-v2', notes: 'incoming', site_added: false },
    { id: 'srv-new', kind: 'server', name: 'Storage new', model: null, rack_code: 'B07', source_ref: 'rack-v2', notes: null, site_added: false, ignored_extension: 'do not copy' },
    { id: '', kind: 'switch', name: 'Incomplete source row', model: 'Unknown' }
  ];
  const result = Model.mergePrefillDevices(original, previewDevices);
  assert.equal(result.added.length, 1);
  assert.equal(result.existing.length, 1);
  assert.equal(result.conflicts.length, 2);
  assert.deepEqual(result.added[0], {
    id: 'srv-new', kind: 'server', name: 'Storage new', model: null, rack_code: 'B07', source_ref: 'rack-v2', notes: null, site_added: false
  });
  assert.equal(result.existing[0].id, 'sw-a');
  assert.equal(result.document.devices.length, original.devices.length + 1);
  assert.equal(result.document.devices.find((device) => device.id === 'sw-b').name, 'Spine B');
  assert.deepEqual(result.document.ports, before.ports);
  assert.deepEqual(result.document.links, before.links);
  assert.deepEqual(original, before);
  assert.equal(result.document.revision_note, original.revision_note);
  assert.equal(Object.hasOwn(result.added[0], 'ignored_extension'), false);

  const conflict = result.conflicts.find((entry) => entry.id === 'sw-b');
  assert.deepEqual(conflict.fields, ['kind', 'name', 'model', 'rack_code', 'source_ref', 'notes', 'site_added']);
  assert.match(conflict.message, /保留草稿原值/);
  assert.equal(result.conflicts.find((entry) => !entry.id).code, 'missing_deterministic_id');

  const repeated = Model.mergePrefillDevices(result.document, previewDevices);
  assert.equal(repeated.document.devices.length, result.document.devices.length);
  assert.equal(repeated.added.length, 0);
  assert.equal(repeated.document.devices.find((device) => device.id === 'sw-b').name, 'Spine B');
  assert.deepEqual(repeated.document.ports, before.ports);
  assert.deepEqual(repeated.document.links, before.links);
  assert.equal(Object.hasOwn(repeated.document.devices.find((device) => device.id === 'srv-new'), 'ignored_extension'), false);
});

test('prefill canonical equality normalizes omitted nullable metadata but never overwrites a field difference', () => {
  const document = {
    devices: [{ id: 'same', kind: 'switch', name: 'Leaf', model: null, rack_code: null, source_ref: 'planned', notes: null, site_added: false }],
    ports: [{ id: 'p', device_id: 'same', name: '1/1', role: 'switch_port', breakout_lanes: 1 }], links: []
  };
  const equivalent = Model.mergePrefillDevices(document, [{ id: 'same', kind: 'switch', name: ' Leaf ', source_ref: 'planned' }]);
  assert.equal(equivalent.added.length, 0);
  assert.equal(equivalent.existing.length, 1);
  assert.equal(equivalent.conflicts.length, 0);
  const changed = Model.mergePrefillDevices(document, [{ id: 'same', kind: 'switch', name: 'Leaf', model: '', rack_code: 'A01', source_ref: 'planned', site_added: false }]);
  assert.equal(changed.document.devices[0].rack_code, null);
  assert.deepEqual(changed.conflicts[0].fields, ['rack_code']);
  assert.deepEqual(changed.document.ports, document.ports);
});

test('lane null means an entire physical port', () => {
  assert.equal(Model.laneValue('', { breakout_lanes: 4 }), null);
  assert.equal(Model.laneValue(null, { breakout_lanes: 4 }), null);
  assert.equal(Model.laneValue('4', { breakout_lanes: 4 }), 4);
  assert.throws(() => Model.laneValue(0, { breakout_lanes: 4 }), /1-4/);
  assert.throws(() => Model.laneValue(5, { breakout_lanes: 4 }), /1-4/);
  assert.throws(() => Model.laneValue(1.5, { breakout_lanes: 4 }), /整数/);
});

test('both explicit link views validate when endpoint kinds and lanes are correct', () => {
  const errors = Model.validateDocument(documentFixture());
  assert.deepEqual(errors, []);
});

test('server access detects reversed server/switch hierarchy', () => {
  const fixture = documentFixture();
  fixture.links[1].a.device_id = 'sw-a';
  fixture.links[1].a.port_id = 'sw-a-1';
  const errors = Model.validateDocument(fixture);
  assert.ok(errors.some((error) => error.code === 'kind' && error.path === 'links[1].a.device_id'));
});

test('whole physical port blocks all lane reuse while distinct valid lanes remain allowed', () => {
  const base = {
    devices: [{ id: 'sw-a', kind: 'switch', name: 'A' }, { id: 'sw-b', kind: 'switch', name: 'B' }],
    ports: [
      { id: 'a-1', device_id: 'sw-a', name: 'Eth1/1', role: 'switch_port', breakout_lanes: 4 },
      { id: 'b-1', device_id: 'sw-b', name: 'Eth1/1', role: 'switch_port', breakout_lanes: 4 }
    ],
    links: [
      { id: 'L1', name: 'L1', kind: 'switch_interconnect', a: { device_id: 'sw-a', port_id: 'a-1', lane: 1 }, b: { device_id: 'sw-b', port_id: 'b-1', lane: 1 } }
    ]
  };
  const distinct = Model.clone(base);
  distinct.links.push({ id: 'L2', name: 'L2', kind: 'switch_interconnect', a: { device_id: 'sw-a', port_id: 'a-1', lane: 2 }, b: { device_id: 'sw-b', port_id: 'b-1', lane: 2 } });
  assert.deepEqual(Model.validateDocument(distinct), []);
  const whole = Model.clone(distinct);
  whole.links.push({ id: 'L3', name: 'L3', kind: 'switch_interconnect', a: { device_id: 'sw-a', port_id: 'a-1', lane: null }, b: { device_id: 'sw-b', port_id: 'b-1', lane: 3 } });
  assert.ok(Model.validateDocument(whole).some((error) => error.code === 'port_conflict' && /whole-port/.test(error.message)));
  const duplicateLane = Model.clone(distinct);
  duplicateLane.links.push({ id: 'L4', name: 'L4', kind: 'switch_interconnect', a: { device_id: 'sw-a', port_id: 'a-1', lane: 1 }, b: { device_id: 'sw-b', port_id: 'b-1', lane: 3 } });
  assert.ok(Model.validateDocument(duplicateLane).some((error) => error.code === 'port_conflict' && /lane conflict/.test(error.message)));
});

test('port role must match device kind', () => {
  const fixture = documentFixture();
  fixture.ports[0].role = 'nic_port';
  assert.ok(Model.validateDocument(fixture).some((error) => error.code === 'kind_mismatch'));
});

test('duplicate persistent IDs are rejected independently of array position', () => {
  const fixture = documentFixture();
  fixture.links.reverse();
  fixture.links[1].id = fixture.links[0].id;
  assert.ok(Model.validateDocument(fixture).some((error) => error.code === 'duplicate'));
});

test('invalid/missing endpoint ports are never replaced with generated engine ports', () => {
  const fixture = documentFixture();
  fixture.links[0].a.port_id = 'not-imported';
  const normalized = Model.normalizeDocument(fixture);
  assert.equal(normalized.ports.length, 3);
  assert.ok(Model.validateDocument(normalized).some((error) => error.code === 'reference'));
});

test('NIC cascade lists only NIC IDs declared on the selected server', () => {
  const fixture = documentFixture();
  fixture.ports.push({ id: 'srv-a-other', device_id: 'srv-a', name: 'Port', role: 'nic_port', nic_id: 'BF3-1', breakout_lanes: 1 });
  assert.deepEqual(Model.nicIds(fixture, 'srv-a'), ['BF3-1', 'CX7-0']);
  assert.deepEqual(Model.nicIds(fixture, 'sw-a'), []);
  assert.equal(Model.portsForDevice(fixture, 'srv-a', 'nic_port').length, 2);
});

test('link filtering spans device, port, media, and source text without changing IDs', () => {
  const fixture = documentFixture();
  const before = fixture.links.map((link) => link.id);
  assert.deepEqual(Model.filterLinks(fixture, 'switch_interconnect', 'site-survey').map((link) => link.id), ['link-fabric']);
  assert.deepEqual(Model.filterLinks(fixture, 'server_access', 'bluefield').map((link) => link.id), ['link-server']);
  assert.deepEqual(fixture.links.map((link) => link.id), before);
});

test('pagination is clamped and has honest empty ranges', () => {
  const page = Model.paginate([1, 2, 3, 4, 5], 9, 2);
  assert.deepEqual(page, { items: [5], total: 5, page: 3, pages: 3, start: 5, end: 5 });
  assert.deepEqual(Model.paginate([], 1, 10).start, 0);
});

test('422 issue rows retain sheet, row, field, code, and message', () => {
  const error = { status: 422, data: { detail: [{ loc: ['body', 'document', 7, 'port_id'], msg: 'Unknown port', type: 'reference', sheet: 'Links' }] } };
  assert.deepEqual(Model.issueRows(error)[0], { row: 7, sheet: 'Links', field: '7.port_id', message: 'Unknown port', code: 'reference' });
});

test('backend structured path errors map to readable fields', () => {
  const error = { status: 422, data: { detail: { message: 'validation failed', errors: [{ path: 'links.0.a.port_id', code: 'reference', message: '端点端口不存在', sheet: 'Connections', row: 2 }] } } };
  assert.deepEqual(Model.issueRows(error)[0], { row: 2, sheet: 'Connections', field: 'links.0.a.port_id', message: '端点端口不存在', code: 'reference' });
});

test('nested import errors are normalized without losing row numbers', () => {
  const rows = Model.issueRows({ errors: [{ row_number: 12, worksheet: 'Ports', field: 'speed', message: 'Bad speed', code: 'format' }] });
  assert.equal(rows[0].row, 12);
  assert.equal(rows[0].sheet, 'Ports');
  assert.equal(rows[0].message, 'Bad speed');
});

test('revision response supports document_json/document and keeps plan lock separate', () => {
  const fixture = documentFixture();
  const parts = Model.revisionParts({ revision: { id: 'rev-2', lock_version: 8, status: 'published', reference_bom_id: 'bom-1' }, document_json: fixture });
  assert.equal(parts.revision.id, 'rev-2');
  assert.equal(parts.lockVersion, 8);
  assert.equal(parts.status, 'published');
  assert.equal(parts.document.links[0].id, 'link-fabric');
  assert.deepEqual(parts.document, fixture);
});

test('JSON diff exposes review differences without mutating local or remote data', () => {
  const local = Model.normalizeDocument(documentFixture());
  const remote = Model.clone(local);
  remote.links[0].name = 'Remote name';
  const before = JSON.stringify(local);
  const diff = Model.jsonDiff(local, remote);
  assert.ok(diff.some((entry) => entry.path.endsWith('links.0.name')));
  assert.equal(JSON.stringify(local), before);
  assert.equal(local.links[0].id, 'link-fabric');
});

test('successful dry-run with counts and no errors is not misclassified as an empty issue', () => {
  assert.deepEqual(Model.issueRows({ created: 0, updated: 1, total: 1, dry_run: true }), []);
  assert.deepEqual(Model.issueRows({ revision: { id: 'rev-1' }, document: documentFixture() }), []);
});

console.log(`\n${passed}/${total} project connection helper tests passed`);
