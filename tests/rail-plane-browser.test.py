"""Visual contract: Layer-2 RoCE Plane != Rail, every rail has one leaf per SU/plane."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://127.0.0.1:8765'


def check(condition, message):
    assert condition, message
    print('PASS', message, flush=True)


def rails(page, plane_count):
    check(page.locator('[data-cell-id*="frame/plane-summary-"]').count() == plane_count,
          f'All {plane_count} plane summaries are explicit')
    check(page.locator('[data-cell-id*="frame/plane-1-rail-"]').count() == 4,
          'Four rails exist within the selected plane, not four independent network planes')
    check(page.locator('[data-cell-id*="device/compute-leaf/plane-1-rail-"]').count() == 4,
          'One physical Leaf card is shown per rail / per plane / selected SU')
    check(page.locator('[data-cell-id*="frame/leaf-pair-"]').count() == 0,
          'No fictitious two-Leaf pair is drawn within one SU rail')
    check('Rail ≠ Plane' in page.locator('#ptNetworks').inner_text().replace('\xa0', ' '),
          'The canvas distinguishes GPU rails from independent network planes')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1150})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE, wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_selector('#ptSuSelector')
    rails(page, 4)

    expected = page.evaluate('''() => {
      const r = BOMStudio.getResult();
      return { leaves: r.compute.leaves, spines: r.compute.spines, optics: r.stats.totalOptics };
    }''')
    page.locator('#ptSuSelector').select_option('7')
    page.wait_for_timeout(400)
    plan = page.evaluate('X6Integration.render(PhysicalTopology._state.graph, {selectedSu: 7}).getAuditPlan()')
    labels = [entry['label'] for entry in plan['nodes'] if entry.get('rail') is not None]
    check(all(f'SU-7 · Leaf' in label for label in labels) and len(labels) == 4,
          'SU switch preserves a single per-rail leaf relationship (4 leaf cards, not 8)')
    current = page.evaluate('''() => {
      const r = BOMStudio.getResult();
      return { leaves: r.compute.leaves, spines: r.compute.spines, optics: r.stats.totalOptics };
    }''')
    check(current == expected, 'Switching presentation SU / planes never changes any BOM quantities')
    check(len([node for node in plan['nodes'] if node.get('shared')]) == 2,
          'First and last racks of selected SU are representative shared endpoints, not multiplied by planes')
    check('32 Spine' in page.locator('#ptNetworks').inner_text().replace('\xa0', ' '), '112-rack default splits 128 spines as 32 per plane')
    page.locator('#x6MainCanvas').scroll_into_view_if_needed()
    page.locator('[data-action="fit"]').first.click()
    page.locator('#x6MainCanvas').screenshot(path=str(ROOT / 'assets/rd-plane-rails-clear.png'))

    page.evaluate('BOMStudio.applySource({racks: 64})')
    page.locator('#planeMode [data-value="dual"]').click()
    page.wait_for_function('BOMStudio.getResult().arch.plane === "dual"')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_timeout(650)
    rails(page, 2)
    check('无需 Shuffle' in page.locator('#ptNetworks').inner_text().replace('\xa0', ' '),
          'Dual-plane shows direct two-MPO to two-plane rail mapping rather than quad shuffling')
    check(not errors, f'No JavaScript errors: {errors}')
    page.close()
    browser.close()
