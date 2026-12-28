'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const file of ['materials.js', 'engine.js', 'architecture.js', 'engine-ib.js']) require(path.join(root, 'js', file));
const result = BOMEngine.calculate({ racks: 140, hpsServers: 64, hpsPortForm: '400Gx2', appServerGroups: [{ form: '200Gx2', qty: 64 }] });
assert.equal(result.valid, true);

const elements = new Map();
let modalInsertions = 0;
function makeElement(id) {
  return {
    id, hidden: false, open: false, disabled: false, textContent: '', innerHTML: '',
    style: {}, attributes: {}, listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute(key, value) { this.attributes[key] = String(value); },
    showModal() { this.open = true; },
    close() { this.open = false; },
    querySelectorAll() { return []; }
  };
}
const document = {
  readyState: 'complete',
  getElementById: (id) => elements.get(id) || null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  body: {
    insertAdjacentHTML(_position, html) {
      assert.equal(html.includes('id="architectureDialog"'), true);
      modalInsertions++;
      for (const match of html.matchAll(/id="([^"]+)"/g)) {
        if (!elements.has(match[1])) elements.set(match[1], makeElement(match[1]));
      }
    }
  }
};
const BOMStudio = {
  getResult: () => result,
  getForm: () => ({ networkType: 'roce' }),
  getAppGroups: () => [{ form: '200Gx2', qty: 64 }]
};
Object.assign(globalThis, { window: globalThis, document, BOMStudio });
require(path.join(root, 'js/architecture-editor.js'));
const editor = globalThis.BOMArchitectureEditor;
assert.equal(editor._state.initialized, true);
assert.equal(modalInsertions, 1, 'dialog should be created once without legacy topology anchors');
assert.doesNotThrow(() => editor.refresh(result));
assert.doesNotThrow(() => editor.open('computeLeaf'));
const numericInput = makeElement('architectureNumber');
Object.assign(numericInput, { value: '320', min: '1', max: '100000' });
elements.set('architectureNumber', numericInput);
assert.equal(elements.get('architectureDialog').open, true);
editor.init();
assert.equal(modalInsertions, 1, 'repeated initialization must not duplicate dialogs');
console.log('PASS architecture editor initializes/refreshes/opens without legacy buttons, badges or topology anchors');
