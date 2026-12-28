"""Independent, browser-driven network topology contract audit."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width':1500, 'height':1100})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((ROOT / 'index.html').as_uri(), wait_until='load')
    page.wait_for_timeout(750)
    view = page.evaluate('''() => {
      const host = document.getElementById('x6MainCanvas');
      if(!host) return { error: 'missing graph host' };
      const ex = host.getElementsByClassName('x6-graph');
      const graph = ex.length ? ex[0].__x6_graph : null;
      return { hasX6: Boolean(window.X6), mount: ex.length, rootSource: host.dataset.sourceRevision || null }
    }''')
    prop = page.evaluate('''() => {
      const nodeIds = [...document.querySelectorAll('.x6-node')].map(e => e.getAttribute('data-cell-id') || e.id);
      const linkIds = [...document.querySelectorAll('.x6-edge')].map(e => e.getAttribute('data-cell-id') || e.id);
      const text = document.getElementById('ptNetworks')?.innerText || '';
      const edges = [...document.querySelectorAll('.x6-edge')].map(el => {
        const source = el.querySelector('[data-source],.x6-edge-source');
        return { id: el.getAttribute('data-cell-id') || el.id, source: source?.getAttribute('source') || null };
      });
      return { humanText: text, nodeIds, linkIds, edges };
    }''')
    output = {'view':view, 'graph':prop, 'pageErrors': errors}
    (ROOT / 'artifacts/topology-runtime-audit.json').write_text(json.dumps(output, ensure_ascii=False, indent=2))
    print(json.dumps({'nodes':len(prop['nodeIds']), 'edges':len(prop['linkIds']), 'linkIds':prop['linkIds'], 'errors':errors}, ensure_ascii=False, indent=2))
    browser.close()
