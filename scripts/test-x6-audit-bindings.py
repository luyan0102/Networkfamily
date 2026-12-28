from pathlib import Path
from playwright.sync_api import sync_playwright
import json

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as playwright:
    b = playwright.chromium.launch(headless=True)
    page = b.new_page(viewport={'width': 1600, 'height': 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((ROOT / 'index.html').as_uri(), wait_until='load')
    page.wait_for_timeout(900)
    script = '''(() => {
      const host = document.getElementById('x6MainCanvas');
      // Only a read-only view hook is used. No UI or numeric input is mutated.
      const hostName = host?.className || '';
      const root = document.getElementById('ptNetworks');
      if (!window.PhysicalTopology._state.graph) return {error: 'no source graph available', hostName};
      const graph = PhysicalTopology._state.graph;
      return {
        leafCount: graph.nodes.find(n=>n.id==='compute-leaf').qty,
        spineCount: graph.nodes.find(n=>n.id==='compute-spine').qty,
        sourceRevision: graph.sourceRevision,
        nodeIds: [...document.querySelectorAll('.x6-node')].map(n=>n.getAttribute('data-cell-id') || n.id),
        edgeIds: [...document.querySelectorAll('.x6-edge')].map(n=>n.getAttribute('data-cell-id') || n.id),
        bomRevision: BOMStudio.getResult().revision
      };
    })'''
    payload = page.evaluate(script)
    assert payload['leafCount'] == 256
    assert payload['spineCount'] == 128
    links = [suffix for suffix in payload['edgeIds'] if '/leaf-spine/' in suffix]
    payload['drawnLeafSpineLinks'] = len(links)
    if len(links) != 16:
        print('FAILED_SOURCE_CONSISTENCY: 16 Leaf versus 8 explicit leaf-spine links; inspect missing or fabricated group mapping.')
    print(json.dumps(payload, ensure_ascii=False, indent=2, default=str))
    print(json.dumps(payload, ensure_ascii=False, indent=2, default=str))
    (ROOT / 'artifacts/topology-binding-contract.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2))
    (ROOT / 'artifacts/runtime-error-ledger.json').write_text(json.dumps({'pageErrors': errors}, ensure_ascii=False, indent=2))
    b.close()
