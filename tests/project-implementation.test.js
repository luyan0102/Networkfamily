'use strict';

const assert = require('node:assert/strict');
const Model = require('../js/project-implementation-model.js');

let total = 0;
let passed = 0;
function test(name, run) {
  total += 1;
  try { run(); passed += 1; console.log('PASS', name); }
  catch (error) { process.exitCode = 1; console.error('FAIL', name); console.error(error.stack || error); }
}

function planDocument() {
  return {
    devices: [{ id: 'srv', kind: 'server', name: 'Server 01' }, { id: 'sw', kind: 'switch', name: 'Leaf 01' }],
    ports: [{ id: 'nic', device_id: 'srv', name: 'NIC0/P1', role: 'nic_port', nic_id: 'NIC0', breakout_lanes: 1 }, { id: 'eth', device_id: 'sw', name: 'Eth1/1', role: 'switch_port', breakout_lanes: 1 }],
    links: [{ id: 'persistent-link-A', name: 'Access A', kind: 'server_access', a: { device_id: 'srv', port_id: 'nic', lane: null }, b: { device_id: 'sw', port_id: 'eth', lane: null } }]
  };
}

test('empty implementation has no fabricated implementation rows', () => {
  assert.deepEqual(Model.emptyDocument(), { links: {} });
});

test('normalization includes all fields but requires neither serials nor actual ports', () => {
  const fields = Model.normalizeFields({ install_status: 'installed', notes: 'Serial not available' });
  assert.equal(fields.install_status, 'installed');
  assert.equal(fields.module_a_serial, null);
  assert.equal(fields.module_b_serial, null);
  assert.equal(fields.actual_a_port, null);
  assert.equal(fields.notes, 'Serial not available');
  assert.equal(Model.validateDocument({ links: { 'persistent-link-A': fields } }).length, 0);
});

test('setLink uses persistent link ID and does not mutate the previous document', () => {
  const before = Model.emptyDocument();
  const after = Model.setLink(before, 'persistent-link-A', { cable_ref: 'CAB-07', install_status: 'installed' });
  assert.equal(before.links['persistent-link-A'], undefined);
  assert.equal(after.links['persistent-link-A'].cable_ref, 'CAB-07');
  assert.throws(() => Model.setLink(before, '', {}), /持久链路 ID/);
});

test('multiple links update independently, never by row index', () => {
  let document = Model.setLink({}, 'link-B', { install_status: 'verified' });
  document = Model.setLink(document, 'link-A', { cable_ref: 'A-cable' });
  document = Model.setLink(document, 'link-B', { install_status: 'verified', verified_by: 'Reviewer' });
  assert.equal(document.links['link-A'].cable_ref, 'A-cable');
  assert.equal(document.links['link-B'].verified_by, 'Reviewer');
  assert.equal(document.links['link-B'].install_status, 'verified');
});

test('parts accepts document/document_json and keeps implementation lock distinct from plan revision', () => {
  const result = Model.parts({ revision: { id: 'published-rev', lock_version: 19 }, lock_version: 4, document_json: { links: { 'persistent-link-A': { cable_ref: 'C1' } } } });
  assert.equal(result.revision.lock_version, 19);
  assert.equal(result.lockVersion, 4);
  assert.equal(result.document.links['persistent-link-A'].cable_ref, 'C1');
});

test('PUT body uses expected_lock_version plus normalized document only', () => {
  const body = Model.putDocument({ links: { A: { install_status: 'installed' } } }, 4);
  assert.deepEqual(Object.keys(body).sort(), ['document', 'expected_lock_version']);
  assert.equal(body.expected_lock_version, 4);
  assert.equal(body.document.links.A.module_a_serial, null);
  assert.throws(() => Model.putDocument({}, null), /实施锁版本缺失/);
});

test('allowed link IDs are checked without requiring any serial', () => {
  const errors = Model.validateDocument({ links: { removed: { install_status: 'installed' } } }, ['persistent-link-A']);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'unknown_link');
  assert.equal(Model.validateDocument({ links: { 'persistent-link-A': { install_status: 'installed' } } }, ['persistent-link-A']).length, 0);
});

test('filter rows retain planned endpoints and actual port/module/cable fields', () => {
  const implementation = Model.setLink({}, 'persistent-link-A', { install_status: 'installed', actual_b_port: '现场 Eth1/9', cable_ref: 'CAB-X', module_a_serial: 'SERIAL-OPTIONAL' });
  const rows = Model.rows(planDocument(), implementation, '现场 eth1/9', 'installed');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].link.id, 'persistent-link-A');
  assert.equal(rows[0].fields.cable_ref, 'CAB-X');
});

test('canonical implementation statuses include UI statuses and reject unknown values', () => {
  assert.deepEqual(Model.STATUSES, ['pending', 'in_progress', 'installed', 'verified', 'blocked']);
  for (const status of Model.STATUSES) {
    const implementation = Model.setLink({}, 'persistent-link-A', { install_status: status });
    assert.equal(Model.rows(planDocument(), implementation, '', status).length, 1);
    assert.deepEqual(Model.validateDocument(implementation, ['persistent-link-A']), []);
  }
  const custom = Model.setLink({}, 'persistent-link-A', { install_status: 'site_accepted_custom' });
  assert.equal(Model.rows(planDocument(), custom, '', 'site_accepted_custom').length, 1);
  const errors = Model.validateDocument(custom, ['persistent-link-A']);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'status');
});

test('implementation rows never appear for draft/nonexistent plan links', () => {
  assert.equal(Model.rows({ devices: [], ports: [], links: [] }, { links: { orphan: { cable_ref: 'C' } } }, '', '').length, 0);
});

test('implementation import issues retain row and field precision', () => {
  const rows = Model.issueRows({ status: 422, data: { detail: { errors: [{ row: 3, sheet: 'Implementation', field: 'cable_ref', message: 'Duplicate cable', type: 'duplicate' }] } } });
  assert.equal(rows[0].row, 3);
  assert.equal(rows[0].sheet, 'Implementation');
  assert.equal(rows[0].code, 'duplicate');
});

test('conflict JSON diff reports per-link changes without mutation', () => {
  const local = Model.setLink({}, 'persistent-link-A', { cable_ref: 'LOCAL' });
  const remote = Model.setLink({}, 'persistent-link-A', { cable_ref: 'REMOTE' });
  const original = JSON.stringify(local);
  const differences = Model.jsonDiff(local, remote);
  assert.ok(differences.some((entry) => entry.path === 'document.links.persistent-link-A.cable_ref'));
  assert.equal(JSON.stringify(local), original);
});

test('pagination and range metadata work for implementation tables', () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ link: { id: `L${index}` }, fields: {} }));
  const page = Model.paginate(rows, 2, 5);
  assert.equal(page.start, 6);
  assert.equal(page.end, 10);
  assert.equal(page.items[0].link.id, 'L5');
});

test('successful implementation dry-run enables apply by returning no issue rows', () => {
  assert.deepEqual(Model.issueRows({ updated: 3, total: 3, dry_run: true }), []);
});

test('datetime-local conversion preserves the instant, seconds and timezone', () => {
  const source = '2026-12-23T10:11:12+08:00';
  const local = Model.toDateTimeLocal(source);
  assert.match(local, /\d{2}:\d{2}:\d{2}$/);
  assert.equal(Date.parse(Model.fromDateTimeLocal(local)), Date.parse(source));
});

console.log(`\n${passed}/${total} project implementation helper tests passed`);
