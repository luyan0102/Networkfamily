'use strict';

const assert = require('node:assert/strict');
const Model = require('../js/project-connection-model.js');
require('../js/project-editor-shared.js');
require('../js/project-connection-forms.js');

function fixture() {
  const document = Model.normalizeDocument({
    devices: [
      { id: 'sw', kind: 'switch', name: 'Switch', site_added: false },
      { id: 'srv', kind: 'server', name: 'Server', site_added: false }
    ],
    ports: [
      { id: 'sw-eth', device_id: 'sw', name: 'Eth1/1', role: 'switch_port', breakout_lanes: 1 },
      { id: 'srv-a', device_id: 'srv', name: 'NIC-A port', role: 'nic_port', nic_id: 'NIC-A', breakout_lanes: 1 },
      { id: 'srv-b', device_id: 'srv', name: 'NIC-B port', role: 'nic_port', nic_id: 'NIC-B', breakout_lanes: 1 },
      { id: 'srv-free', device_id: 'srv', name: 'Unassigned port', role: 'nic_port', nic_id: null, breakout_lanes: 1 }
    ],
    links: [{ id: 'l1', name: 'Access B', kind: 'server_access', a: { device_id: 'srv', port_id: 'srv-b', lane: null }, b: { device_id: 'sw', port_id: 'sw-eth', lane: null } }]
  });
  document.links.push({ id: 'l2', name: 'Access unassigned', kind: 'server_access', a: { device_id: 'srv', port_id: 'srv-free', lane: null }, b: { device_id: 'sw', port_id: 'sw-eth', lane: null } });
  return document;
}

const sourceDevice = { id: 's1', kind: 'server', name: 'Site', site_added: true, source_ref: 'batch-1' };
assert.match(globalThis.ProjectConnectionForms.deviceForm(sourceDevice), /value="site-added" selected/);
assert.doesNotMatch(globalThis.ProjectConnectionForms.deviceForm(sourceDevice), /value="planned" selected/);
assert.match(globalThis.ProjectConnectionForms.deviceForm({ ...sourceDevice, site_added: false, source_ref: 'site-added' }), /value="planned" selected/);
assert.match(globalThis.ProjectConnectionForms.deviceForm({ id: 'legacy', kind: 'switch', name: 'Legacy', source_ref: 'site-added' }), /value="site-added" selected/);

const secondNic = globalThis.ProjectConnectionForms.linkForm(fixture(), 'server_access', fixture().links[0]);
assert.match(secondNic, /value="NIC-B" selected/);
assert.match(secondNic, /value="srv-b" selected/);

const unassignedNic = globalThis.ProjectConnectionForms.linkForm(fixture(), 'server_access', fixture().links[1]);
assert.match(unassignedNic, /value="__unassigned__" selected/);
assert.match(unassignedNic, /value="srv-free" selected/);

const legacyNormalized = Model.normalizeDocument({ devices: [{ id: 'legacy', kind: 'switch', name: 'Legacy', source_ref: 'site-added' }] });
assert.equal(legacyNormalized.devices[0].site_added, undefined);
assert.match(globalThis.ProjectConnectionForms.deviceForm(legacyNormalized.devices[0]), /value="site-added" selected/);
assert.doesNotMatch(JSON.stringify(legacyNormalized), /site_added/);

const sourceVersions = {
  versions: [
    { id: 'pv<7', version_no: 7, status: 'confirmed', lock_version: 4 },
    { id: 'pv-6', version_no: 6, status: 'draft', lock_version: 2 }
  ]
};
const sourceRevisionForm = globalThis.ProjectConnectionForms.revisionForm([], sourceVersions);
assert.match(sourceRevisionForm, /<select id="pcFieldreferenceplacementid" name="reference_placement_id"/);
assert.match(sourceRevisionForm, /value="pv&lt;7"/);
assert.match(sourceRevisionForm, /v7 · confirmed · lock 4/);
assert.match(sourceRevisionForm, /value="__manual__"/);
assert.match(sourceRevisionForm, /name="reference_placement_manual"/);
assert.match(sourceRevisionForm, /data-pc-cascade="reference-placement"/);

const blindRevisionForm = globalThis.ProjectConnectionForms.revisionForm([], { versions: [] });
assert.match(blindRevisionForm, /<input id="pcFieldreferenceplacementid" name="reference_placement_id" type="text"/);
assert.doesNotMatch(blindRevisionForm, /__manual__|reference_placement_manual/);

const sourcePrefilledRevision = globalThis.ProjectConnectionForms.revisionForm([], sourceVersions, 'pv<7');
assert.match(sourcePrefilledRevision, /value="pv&lt;7" selected/);
assert.match(sourcePrefilledRevision, /value="pv-6"(?! selected)/);

console.log('PASS project-connection form metadata and Rack source selection regressions');
