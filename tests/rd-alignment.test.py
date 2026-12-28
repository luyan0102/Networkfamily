"""Focused DOM/BOM invariants for the supplied current NVIDIA RD layouts."""
from playwright.sync_api import sync_playwright


def check(condition, message):
    assert condition, message
    print('PASS', message, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1650, 'height': 1100})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('http://127.0.0.1:8765/', wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#x6MainCanvas .x6-node').first.wait_for(state='visible')
    stats = page.evaluate('BOMStudio.getResult().stats')
    check(stats['totalSwitchCount'] == 778 and stats['totalOptics'] == 41054, 'RoCE default component and optics counts stay unchanged')
    check(page.locator('[data-cell-id*="device/compute-leaf/plane-1-rail-"]').count() == 4,
          'Quad SU-1 exposes one Leaf for each of four Rails in Plane 1 (no invented pair)')
    spines = page.locator('[data-cell-id*="device/compute-spine"]').evaluate_all('es=>es.map(e=>e.getAttribute("data-cell-id"))')
    check(len(spines) == 4 and spines[-1].endswith('/32'), 'Current Plane 1 uses local Spine 1..32, not global 128th index')
    page.click('#networkType [data-value="ib"]')
    page.wait_for_function('BOMStudio.getResult().networkType === "ib"')
    page.locator('#x6MainCanvas .x6-node').first.wait_for(state='visible')
    text = page.locator('#x6MainCanvas').text_content()
    check(page.locator('[data-cell-id*="frame/rail-"]').count() == 4, 'IB retains four rails')
    check('144×400G' not in text, 'IB never uses RoCE-only split-rate description')
    page.click('#tierMode [data-value="three"]')
    page.wait_for_function('BOMStudio.getResult().arch.computeTier === "three"')
    page.locator('#x6MainCanvas [data-cell-id*="core-group"]').first.wait_for(state='visible')
    text = page.evaluate("document.querySelector('#x6MainCanvas').textContent.replace(/\\s/g, ' ')")
    check('Core Group' in text and 'RoCE Shuffling' not in text, 'IB tier-three has distinct core groups without RoCE shuffling')
    result = page.evaluate('BOMStudio.getResult().compute')
    check(page.locator('[data-cell-id*="/frame/core-group-"]').count() == 4, 'IB tier-three renders four actual core-group panels')
    check(result['hostOptics'] == 20736 and result['optics'] == 72576, 'IB single-port host optics and both Spine-Core ends are retained')
    check(not errors, f'No script errors: {errors}')
    browser.close()
