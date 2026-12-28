'use strict';
/* Physical form factor per switch family: the same canvas must visibly differ for
 * SN5610 (2U, 64 OSFP), SN4700 (1U, 32 QSFP-DD), SN2201 (1U, 48×1G + 4×100G) and
 * Q3400 (4U, 72 OSFP). Guards against one generic chassis for every model. */
const assert = require('node:assert/strict');
for (const file of ['topology-catalog.js', 'x6-fabric.js']) require(`../js/${file}`);

const preview = (model) => X6Fabric._devicePreview(model, 'roce');
const faceplate = (svg) => Number((svg.match(/<rect x="13" y="\d+" width="218" height="(\d+)" rx="2" fill="#3b4651"/) || [])[1]);
const badge = (svg) => (svg.match(/<text x="143" y="20"[^>]*>([^<]+)</) || [])[1];
const psus = (svg) => (svg.match(/<rect x="228"/g) || []).length;
let passed = 0;
const test = (name, fn) => { fn(); passed += 1; console.log('PASS', name); };

test('SN5610 is drawn as a 2U 64-cage chassis', () => {
  const svg = preview('SN5610');
  assert.equal(badge(svg), '64×OSFP · 2U');
  assert.equal(faceplate(svg), 62);
  assert.equal(psus(svg), 4);
});

test('SN4700 is a 1U 32×QSFP-DD chassis with 2 PSUs', () => {
  const svg = preview('SN4700');
  assert.equal(badge(svg), '32×QSFP-DD · 1U');
  assert.equal(faceplate(svg), 46);
  assert.equal(psus(svg), 2);
});

test('SN2201 is a 1U RJ45 access switch, not an optical cage switch', () => {
  const svg = preview('SN2201');
  assert.equal(badge(svg), '48×1G + 4×100G · 1U');
  assert.equal(faceplate(svg), 46);
  // small square jacks (rx=0.4) mark RJ45 access ports
  assert.ok((svg.match(/rx="0\.4"/g) || []).length >= 40, 'expect RJ45 jack shapes');
});

test('Q3400 is a 4U 72-cage chassis with 8 PSUs', () => {
  const svg = preview('Q3400');
  assert.equal(badge(svg), '72×OSFP · 4U');
  assert.equal(faceplate(svg), 84);
  assert.equal(psus(svg), 8);
});

test('three families are visually distinct (height, badge, port style)', () => {
  const a = preview('SN5610'), b = preview('SN4700'), c = preview('SN2201');
  const signatures = new Set([`${faceplate(a)}|${badge(a)}`, `${faceplate(b)}|${badge(b)}`, `${faceplate(c)}|${badge(c)}`]);
  assert.equal(signatures.size, 3);
  assert.ok(faceplate(a) > faceplate(b), '2U chassis must be taller than 1U');
});

test('an unknown model still refuses to invent a front panel', () => {
  const svg = preview('MYSTERY-SWITCH');
  assert.ok(svg.includes('未登记型号'), 'unknown models keep the explicit warning');
  assert.equal(badge(svg), undefined);
});

console.log(`${passed} chassis form-factor checks passed`);
