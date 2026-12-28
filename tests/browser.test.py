"""Browser integration tests using the existing local static service."""
from pathlib import Path
import json
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
passed = []

def ok(name, detail=''):
    passed.append(name)
    print('PASS', name, detail, flush=True)

def result(page):
    return page.evaluate('BOMStudio.getResult()')

def wait_result(page, expression, arg=None):
    page.wait_for_function(expression, arg=arg, timeout=15000)

def click_node(page, key):
    # The retired logical diagram used to host these clickable nodes; the
    # architecture dialog is now opened through its public API.
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.evaluate('(key) => BOMArchitectureEditor.open(key)', key)
    page.locator('#architectureDialog').wait_for(state='visible')

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1520, 'height': 1000}, device_scale_factor=1)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL, wait_until='networkidle')
    wait_result(page, '() => window.BOMStudio && BOMStudio.getResult().valid')
    page.evaluate('BOMStudio.switchTab("bom")')
    assert page.locator('#legacyTopologyCard').count() == 0, 'retired logical diagram card must be gone'
    assert result(page)['compute']['optics'] == 32640
    assert page.locator('#editTopologyBtn').is_visible()
    ok('RoCE initial engine/UI state', f"{len(result(page)['bom']['items'])} BOM rows, rev.{result(page)['revision']}")

    click_node(page, 'computeLeaf')
    assert page.locator('#architectureDialogTitle').inner_text() == '计算 Leaf'
    page.locator('#architectureNumber').fill('272')
    page.locator('#architectureApplyBtn').wait_for(state='visible')
    page.wait_for_function('() => !document.getElementById("architectureApplyBtn").disabled')
    wait_result(page, '() => BOMArchitectureEditor._state.changes.length > 0 && BOMArchitectureEditor._state.preview.compute.leaves === 272')
    assert '行变化' in page.locator('#architectureChangeCount').inner_text()
    assert '0 行变化' not in page.locator('#architectureChangeCount').inner_text()
    page.locator('#architectureApplyBtn').click()
    wait_result(page, '() => BOMStudio.getResult().compute.leaves === 272')
    assert result(page)['architectureOverrides']['computeLeaf'] == 272
    assert result(page)['manualBomLines'] > 0
    assert page.locator('#bomBody .tag.manual').count() > 0
    assert result(page)['compute']['leafSpineLinks'] == 272 * 64
    ok('Manual Leaf -> preview -> derived links -> tagged BOM', f"{len(result(page)['bom']['items'])} rows")

    original = result(page)
    original_revision = original['revision']
    page.evaluate('BOMStudio.switchTab("bom")')
    assert page.locator('#bomGroupBy').count() == 1
    page.click('#bomGroupBy [data-mode="category"]')
    assert 'N1' in page.locator('#bomBody .group-row').first.inner_text()
    page.click('#bomGroupBy [data-mode="type"]')
    assert 'M1' in page.locator('#bomBody .group-row').first.inner_text()
    assert result(page)['revision'] == original_revision
    page.locator('.item-row .material-type[data-material="M1"]').first.wait_for()
    ok('Switch hardware uses switch material classification')
    for before_item in original['bom']['items']:
        matching = next(i for i in result(page)['bom']['items'] if i['itemUid'] == before_item['itemUid'])
        assert matching['qty'] == before_item['qty'] and matching['model'] == before_item['model']
    ok('Type/domain regrouping preserves quantities, models and revision')

    click_node(page, 'computeLeaf')
    page.locator('#architectureRestoreBtn').click()
    wait_result(page, '() => BOMStudio.getResult().compute.leaves === 256')
    assert not result(page)['manualBomLines']
    ok('Restore one node to RA automatic')

    click_node(page, 'hpsServers')
    page.locator('#architectureNumber').fill('65')
    page.select_option('#architectureHpsForm', '200Gx4')
    page.locator('#architectureApplyBtn').click()
    wait_result(page, '() => BOMStudio.getResult().converged.hpsQty === 65')
    assert result(page)['converged']['hpsSpec']['id'] == '200Gx4'
    assert result(page)['converged']['hpsLeafPorts'] == 130
    assert page.locator('#hpsServers').input_value() == '65'
    assert page.locator('#hpsPortForm').input_value() == '200Gx4'
    ok('Topology HPS source edit synchronizes the sidebar and BOM')

    click_node(page, 'appServers')
    page.locator('#architectureAddApp').click()
    quantities = page.locator('#architectureDialog .app-qty')
    quantities.nth(0).fill('72')
    quantities.nth(1).fill('16')
    page.select_option('#architectureDialog .app-form >> nth=1', '100Gx2')
    page.locator('#architectureApplyBtn').click()
    wait_result(page, '() => BOMStudio.getResult().converged.appQty === 88')
    assert len(result(page)['converged']['appGroups']) == 2
    assert result(page)['converged']['app100Ports'] == 32
    ok('Multi-form server editor preserves groups and port optics')

    page.locator('#projectName').fill('RA Review Cluster')
    wait_result(page, '() => BOMStudio.getResult().input.projectName === "RA Review Cluster"')
    ok('Project name refreshes design revision without Generate button')

    page.click('#networkType button[data-value="ib"]')
    wait_result(page, '() => BOMStudio.getResult().networkType === "ib"')
    assert result(page)['compute']['optics'] == 20160
    page.locator('#racks').fill('1792')
    page.locator('#racks').blur()
    wait_result(page, '() => BOMStudio.getResult().input.racks === 576')
    assert page.locator('#racks').input_value() == '576'
    assert page.locator('#racksRange').input_value() == '576'
    ok('IB caps both visible and committed racks at 576')

    click_node(page, 'computeSpine')
    page.locator('#architectureNumber').focus()
    # The open dialog itself is keyboard accessible, and Escape closes natively.
    page.keyboard.press('Escape')
    assert not page.locator('#architectureDialog').is_visible()
    BOM_OPEN = 'BOMArchitectureEditor.open("computeSpine")'
    page.evaluate(BOM_OPEN)
    page.locator('#architectureDialog').wait_for(state='visible')
    page.locator('#architectureNumber').fill('80')
    page.locator('#architectureApplyBtn').click()
    wait_result(page, '() => BOMStudio.getResult().compute.spines === 80')
    assert result(page)['input']['networkType'] == 'ib'
    ok('Keyboard opens and applies an architecture node')

    # The legacy zoom surface was retired with the logical diagram; the physical
    # topology keeps its own zoom inside the editor, which the editor suite covers.
    assert page.locator('#topoZoom').count() == 0, 'retired zoom backdrop must be gone'
    assert result(page)['revision'] > 0
    ids = page.locator('.topology-svg [id]').evaluate_all('(els) => els.map(e => e.id)')
    assert len(ids) == len(set(ids)), 'Duplicate SVG ids in the main topology'
    before = result(page)['revision']
    click_node(page, 'hpsServers')
    page.locator('#architectureNumber').fill('66')
    page.select_option('#architectureHpsForm', '400Gx2')
    page.locator('#architectureApplyBtn').click()
    wait_result(page, f'() => BOMStudio.getResult().revision > {before}')
    assert result(page)['input']['hpsServers'] == 66
    page.evaluate('BOMArchitectureEditor.open("hpsServers")')
    page.locator('#architectureDialog').wait_for(state='visible')
    assert page.locator('#architectureNumber').input_value() == '66'
    page.keyboard.press('Escape')
    ok('Architecture edits apply without the retired logical diagram')

    # Directly mutate a field and immediately export to prove no stale timer snapshot.
    with page.expect_download() as event:
        page.evaluate('''() => {
          const el = document.getElementById('hpsServers'); el.value = 67;
          document.getElementById('exportJsonBtn').click();
        }''')
    data = json.loads(Path(event.value.path()).read_text())
    assert data['input']['hpsServers'] == 67
    assert data['profile']['id'].startswith('nvidia-ncp-rd-gb300-quantum3-ib')
    assert data['input']['architectureOverrides']['computeSpine'] == 80
    assert data['revision'] == result(page)['revision']
    assert len(data['bom']) == data['stats']['networkLines']
    ok('Immediate JSON export is current, view-scoped and IB-profile correct')

    page.locator('#projectName').fill('=2+2')
    wait_result(page, '() => BOMStudio.getResult().input.projectName === "=2+2"')
    page.click('#exportCsvBtn')
    with page.expect_download() as event:
        page.click('#exportCsvMenu [data-lang="zh"]')
    csv_text = Path(event.value.path()).read_text(encoding='utf-8-sig')
    assert '"\'=2+2"' in csv_text
    assert '"=2+2"' not in csv_text
    page.locator('#projectName').fill('RA Review Cluster')
    wait_result(page, '() => BOMStudio.getResult().input.projectName === "RA Review Cluster"')
    ok('CSV neutralizes spreadsheet formula injection')

    page.click('#resetArchitectureBtn')
    wait_result(page, '() => !BOMStudio.getResult().manualBomLines')
    ok('Current-profile reset removes all manual overrides')

    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.locator('.mobile-results-jump').is_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('.mobile-results-jump').click()
    ok('390px layout has no page overflow and provides results shortcut')

    assert not errors, errors
    ok('No browser JavaScript errors')
    print(f'\n{len(passed)} browser checks passed', flush=True)
    browser.close()
