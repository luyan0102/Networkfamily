"""Lead acceptance: injected project data must never execute script or become SVG/HTML event attributes.

Run the local static server first:  python3 -m http.server 8765
Then:  python3 -B tests/lead-acceptance-security.test.py

This suite is intentionally red while the gaps in
docs/audit/lead-audit-round2-2026-11-23.md §7 (P0-11) are open.
"""
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8765/'
failures = []


def check(condition, name, detail=''):
    if condition:
        print('PASS', name, flush=True)
    else:
        failures.append(name)
        print('FAIL', name, detail, flush=True)


PAYLOAD = '"><img src=x onerror="globalThis.__pwned=1">'
ATTR_PAYLOAD = '9000" onload="globalThis.__pwned=1'

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1500, 'height': 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=20000)

    # Build a real layout through the shipped flow so the render paths are the same ones users hit.
    page.click('[data-workspace="bom"]')
    page.wait_for_timeout(200)
    page.fill('#savedBomName', 'SEC-PROBE')
    page.click('#saveBomSnapshot')
    page.wait_for_timeout(200)
    page.click('[data-workspace="rack"]')
    page.wait_for_timeout(200)
    page.click('[data-layout-action="manual-setup"]')
    page.wait_for_timeout(200)
    page.click('[data-layout-action="choose-bom"]')
    page.wait_for_timeout(200)
    page.click('[data-layout-action="hall-form"]')
    page.wait_for_selector('#hallDialog[open]')
    page.fill('[data-hall="surveyBy"]', 'security')
    page.fill('[data-hall="surveyDate"]', '2026-11-23')
    page.fill('[data-hall="confirmedBy"]', 'security')
    page.select_option('[data-hall="evidenceSource"]', 'site-survey')
    import json
    rows = [{'id': f'R{i + 1}', 'label': f'Row {i + 1}', 'maxRacks': 16} for i in range(30)]
    page.fill('#hallRowsJson', json.dumps(rows))
    page.click('#hallValidateBtn')
    page.wait_for_timeout(200)
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_selector('#rlRackRows tr', timeout=20000)

    # 1. Rack table path: ids are interpolated into innerHTML by js/layout-studio.js.
    page.evaluate("() => { globalThis.__pwned = undefined; }")
    page.evaluate(
        """(payload) => {
            const s = RackLayoutStudio.getState();
            s.racks[0].id = payload;
            s.racks[0].rowId = payload;
            RackLayoutStudio.sync(BOMStudio.getResult());
        }""",
        PAYLOAD,
    )
    page.wait_for_timeout(400)
    injected = page.evaluate("document.querySelectorAll('#rlRackRows img, #rlRackRows script').length")
    table_html = page.evaluate("document.querySelector('#rlRackRows').innerHTML")
    check(injected == 0, 'rack table injects no img/script nodes', f'count={injected}')
    check(page.evaluate('globalThis.__pwned') is None, 'rack table payload did not execute', 'globalThis.__pwned is set')
    check('onerror=' not in table_html.lower() or '&lt;img' in table_html.lower(),
          'rack table payload is escaped, not parsed as markup', table_html[:200])
    check(page.evaluate('document.querySelectorAll("#rlRackRows tr").length') > 0,
          'rack table still renders rows after malicious input')

    # 2. SVG path: room settings are interpolated raw into attributes by js/layout-renderer.js.
    page.evaluate("() => { globalThis.__pwned = undefined; }")
    svg_report = page.evaluate(
        """(payload) => {
            const s = RackLayoutStudio.getState();
            s.racks[0].id = 'rack-1';
            s.racks[0].rowId = 'R1';
            s.settings.widthMm = payload;
            RackLayoutStudio.sync(BOMStudio.getResult());
            const host = document.querySelector('#rlDetailed');
            const svg = host.querySelector('svg');
            const bad = [];
            if (svg) {
                for (const el of svg.querySelectorAll('*')) {
                    for (const attr of el.attributes) {
                        if (/^on/i.test(attr.name)) bad.push(el.tagName + '@' + attr.name);
                    }
                }
            }
            return { hasSvg: Boolean(svg), bad, html: host.innerHTML.slice(0, 240) };
        }""",
        ATTR_PAYLOAD,
    )
    check(svg_report['hasSvg'], 'detailed SVG still renders after malicious settings')
    check(not svg_report['bad'], 'no on* attributes were created from room settings', str(svg_report['bad']))
    check(page.evaluate('globalThis.__pwned') is None, 'room-settings payload did not execute')
    check('onload=' not in svg_report['html'].lower().replace('onload=&quot;', ''),
          'room-settings payload did not break out of an attribute', svg_report['html'][:200])

    # 3. A dangerous import must not silently half-apply: either rejected with a visible error or sanitized.
    page.evaluate("() => { document.querySelector('#rlRackRows').innerHTML = ''; }")
    check(not errors, 'no uncaught page errors during security flow', '; '.join(errors[:3]))
    browser.close()

if failures:
    print(f'\n{len(failures)} security check(s) failed:', flush=True)
    for name in failures:
        print(' -', name, flush=True)
    raise SystemExit(1)
print('\nAll security checks passed', flush=True)
