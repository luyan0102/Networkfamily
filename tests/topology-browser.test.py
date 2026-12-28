"""Interactive physical topology editing, persistence, exports and capacity tests."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import io
from lxml import etree
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
passed = []

def ok(name):
    passed.append(name)
    print('PASS', name, flush=True)

def result(page):
    return page.evaluate('BOMStudio.getResult()')

def physical_action(page, action):
    # Retired UI entries (layout-flat / legacy) no longer have buttons; drive their
    # internal layout mode through the exposed state so drag/export coverage stays.
    button = page.locator(f'#physicalTopology [data-action="{action}"]')
    if button.count() == 0:
        if action == 'layout-flat':
            page.evaluate("() => { PhysicalTopology._state.layout = 'flat'; PhysicalTopology._redraw(); }")
            return
        if action == 'layout-networks':
            page.evaluate("() => { PhysicalTopology._state.layout = 'networks'; PhysicalTopology._redraw(); }")
            return
        raise AssertionError(f'no control for {action}')
    button.click()

def click_primary_link(page):
    point = page.evaluate('''()=>{const g=document.querySelector('#ptCanvas [data-link-id="leaf-spine"]');const p=g.querySelector('path');for(let i=1;i<20;i++){const q=p.getPointAtLength(p.getTotalLength()*i/20).matrixTransform(p.getScreenCTM());const hit=document.elementFromPoint(q.x,q.y);if(hit&&hit.closest('[data-link-id="leaf-spine"]'))return {x:q.x,y:q.y};}return null;}''')
    assert point, 'Leaf–Spine 应有可点击的可见线段'
    page.mouse.click(point['x'], point['y'])

def classic_cards(page):
    for _ in range(3):
        if page.locator('#ptNetworks .pt-region').count() == 3:
            return
        page.locator('#ptNetworkLayout').click()
    raise AssertionError('经典三域视图未显示')

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1150}, device_scale_factor=1)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda message: errors.append(message.text) if message.type == 'error' and 'physical-topology' in message.text else None)
    page.goto('http://127.0.0.1:8765/', wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#ptLinkCount').wait_for(state='visible')
    # T1: plane overview and one leaf per rail / plane / selected SU.
    assert page.locator('#ptNetworks [data-cell-id*="frame/plane-summary-"]').count() == 4
    assert page.locator('#ptNetworks [data-cell-id*="frame/plane-1-rail-"]').count() == 4
    assert page.locator('#ptNetworks [data-cell-id*="device/compute-leaf/plane-1-rail-"]').count() == 4
    assert page.locator('#ptNetworks [data-cell-id*="frame/leaf-pair-"]').count() == 0
    assert 'Rail ≠ Plane' in page.locator('#ptNetworks').inner_text().replace('\xa0', ' ')
    assert page.locator('#ptNetworks image').count() <= 12
    assert '41054' in page.locator('#ptNetworks').inner_text().replace(',', '')
    assert page.locator('#ptLinkCount').input_value() == '64'
    assert '64×800G OSFP' in page.locator('#ptInspector').inner_text()
    assert '64' in page.locator('#ptInspector').inner_text()
    assert result(page)['stats']['totalOptics'] == 41054
    ok('RA-derived physical graph and independent Leaf-Spine inspector')

    classic_cards(page)
    pair = page.locator('#ptNetworks [data-fabric-role="ci"] .pt-pair-card').first
    assert '32 完整 Leaf Pair' in page.locator('[data-fabric-role="ci"] .pt-detail-subhead').inner_text()
    assert '64 台' in page.locator('[data-fabric-role="ci"] .pt-detail-subhead').inner_text()
    assert pair.locator('.pt-pair-leaves > div').count() == 2
    pair.click()
    assert '双上联冗余接入' in page.locator('#ptInspector').inner_text()
    assert '剩余' in page.locator('#ptInspector').inner_text()
    assert 'OSFP' in page.locator('#ptInspector').inner_text()
    assert result(page)['stats']['totalSwitchCount'] == 778
    assert result(page)['converged']['ciLeaf'] == 64
    ok('Converged Leaf pairs expose redundancy and port usage without recounting')

    shared = page.locator('#ptNetworks .pt-node.shared, #ptNetworks .pt-shared-inline')
    assert shared.count() == 7
    ref = page.locator('#ptNetworks .pt-node.shared[data-node-id="border-internet"]')
    assert ref.count() == 1
    assert '5' in ref.locator('.pt-node-box').evaluate('(el) => getComputedStyle(el).strokeDasharray')
    ref.click()
    assert '不会生成新的设备或重复计数' in page.locator('#ptInspector').inner_text()
    assert page.locator('#ptNodeQty').count() == 0
    assert result(page)['stats']['totalSwitchCount'] == 778
    ok('Shared references are dashed, read-only and never edit or recount equipment')

    physical_action(page, 'layout-flat')
    # 19 RA roles + the two attached HA firewalls (fw-1 / fw-2)
    assert page.locator('#ptCanvas .pt-node').count() == 20
    assert result(page)['stats']['totalSwitchCount'] == 778
    assert result(page)['stats']['totalOptics'] == 41054
    # Retired UI: the classic RA overview and the logical-diagram reference are gone.
    assert page.locator('#ptFlatLayout').count() == 0, 'retired classic overview button must be removed'
    assert page.locator('#legacyTopologyButton').count() == 0, 'retired logical diagram entry must be removed'
    ok('Retired classic overview and logical diagram entries are removed from the toolbar')

    # An over-budget configuration must explain itself and offer the way back.
    page.fill('#racks', '896')
    page.wait_for_timeout(700)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_selector('#ptInvalidNotice:not([hidden])')
    notice = page.locator('#ptInvalidNotice')
    assert '校验未通过' in notice.inner_text()
    page.locator('#ptInvalidNotice [data-notice-action="inputs"]').focus()
    assert page.evaluate("document.activeElement.dataset.noticeAction") == 'inputs'
    page.locator('#ptInvalidNotice [data-notice-action="inputs"]').click()
    page.wait_for_timeout(300)
    assert page.evaluate('document.activeElement.id') == 'racks', 'jump-to-input must focus the racks field'
    page.fill('#racks', '112')
    page.wait_for_timeout(700)
    # restore the physical editor for the remaining checks (the jump switched tabs)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#physicalTopology .pt-toolbar').wait_for(state='visible')
    ok('Invalid configuration explains itself and offers a working jump back to inputs')

    physical_action(page, 'layout-networks')
    classic_cards(page)
    assert page.locator('#ptNetworks .pt-region').count() == 3
    assert result(page)['stats']['totalSwitchCount'] == 778
    assert result(page)['stats']['totalOptics'] == 41054
    ok('Flattened and three-domain views keep identical BOM quantities')

    physical_action(page, 'layout-flat')
    # Node dragging is layout-only and must not alter BOM revision.
    revision = result(page)['revision']
    original_x = page.evaluate('PhysicalTopology._state.graph.nodes.find(n => n.id === "compute-leaf").x')
    page.locator('#ptCanvas [data-node-id="compute-leaf"]').scroll_into_view_if_needed()
    box = page.locator('#ptCanvas [data-node-id="compute-leaf"]').bounding_box()
    page.mouse.move(box['x'] + 70, box['y'] + 30)
    page.mouse.down()
    page.mouse.move(box['x'] + 105, box['y'] + 65, steps=5)
    page.mouse.up()
    assert page.evaluate('PhysicalTopology._state.graph.nodes.find(n => n.id === "compute-leaf").x') > original_x + 20
    assert result(page)['revision'] == revision
    ok('Node dragging changes layout without modifying BOM')

    page.locator('#ptCanvas [data-node-id="compute-leaf"]').click()
    page.locator('#ptNodeModel').select_option('SN5600')
    page.locator('#ptNodeQty').fill('272')
    physical_action(page, 'apply-node')
    assert page.evaluate('PhysicalTopology._state.graph.nodes.find(n => n.id === "compute-leaf").model') == 'SN5600'
    assert page.evaluate('PhysicalTopology._state.dirty')
    click_primary_link(page)
    page.locator('#ptLinkCount').fill('50')
    page.locator('#ptLinkCable').select_option('MPO-8/APC SMF')
    physical_action(page, 'apply-link')
    preview = page.locator('#ptPreview').inner_text()
    assert '272' in preview and '13712' in preview and '13600' in preview
    assert 'MPO-8/APC SMF' in preview
    ok('Node/model and logical link edits produce physical BOM preview')

    previous_revision = result(page)['revision']
    physical_action(page, 'save')
    page.locator('.pt-saved').wait_for(state='visible')
    current = result(page)
    assert current['valid'] and current['revision'] > previous_revision
    assert current['compute']['leaves'] == 272 and current['compute']['leafSpineLinks'] == 13600
    assert current['stats']['totalOptics'] == 38244
    leaf = [item for item in current['bom']['items'] if item.get('manualKey') == 'computeLeaf'][0]
    assert leaf['model'] == 'NVIDIA Spectrum SN5600 计算 Leaf' and leaf['qty'] == 272
    optical = [item for item in current['bom']['items'] if item.get('manualKey') == 'leaf-spine-media']
    cable = [item for item in current['bom']['items'] if item.get('manualKey') == 'leaf-spine-cable'][0]
    assert sum(item['qty'] for item in optical) == 13712 and cable['qty'] == 13600 and 'MPO-8' in cable['model']
    # This scenario only edits compute Leaf/edge. HPS remains automatic, not a
    # newly inherited manual override accidentally serialized from a readonly node.
    assert current['converged']['hpsLeaf'] == 8
    assert not any(item.get('manualKey') == 'hpsLeaf' for item in current['bom']['items'])
    ok('Save transaction updates project revision, BOM items and stats atomically')

    physical_action(page, 'goto-bom')
    assert page.locator('#tab-bom').is_visible() and not page.locator('#tab-studio').is_visible()
    assert page.locator('#bomBody').inner_text().find('NVIDIA Spectrum SN5600') >= 0
    assert 'MPO-8/APC SMF' in page.locator('#bomBody').inner_text()
    ok('Main BOM view shows the newly saved physical items')

    page.evaluate('BOMStudio.openPhysicalEditor()')
    with page.expect_download() as event:
        physical_action(page, 'export-svg')
    svg_file = Path(event.value.path())
    root = etree.parse(str(svg_file)).getroot()
    assert root.tag.endswith('svg')
    assert root.xpath('//*[contains(@class,"pt-node")]', namespaces={})
    svg_file = ROOT / 'assets/physical-topology.svg'
    svg_file.write_bytes(Path(event.value.path()).read_bytes())
    with page.expect_download() as event:
        physical_action(page, 'export-json')
    payload = json.loads(Path(event.value.path()).read_text())
    # 契约见 exchange/INBOX.md B20/B21：顶层导出 envelope 为 aolani.physical-topology-export/v1，
    # 图模型本体通过 graphSchema 字段回归 physical-topology-v1。
    assert payload['schema'] == 'aolani.physical-topology-export/v1'
    assert payload['graphSchema'] == 'physical-topology-v1'
    assert payload['validation']['valid']
    assert next(node for node in payload['graph']['nodes'] if node['id'] == 'compute-leaf')['qty'] == 272
    assert next(link for link in payload['graph']['links'] if link['id'] == 'leaf-spine')['cable'] == 'MPO-8/APC SMF'
    ok('Physical topology exports to real SVG and JSON')

    with page.expect_download() as event:
        page.click('#exportJsonBtn')
    project = json.loads(Path(event.value.path()).read_text())
    assert project['computeNetwork']['leafSpineLinks'] == 13600
    assert project['stats']['totalOptics'] == 38244
    assert any(item.get('manualKey') == 'leaf-spine-cable' and item['qty'] == 13600 for item in project['bom'])
    ok('Project JSON exports the committed physical BOM, not a stale engine result')

    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.click('#exportCsvBtn')
    with page.expect_download() as event:
        page.locator('#exportCsvMenu [data-format="excel"]').first.click()
    workbook = load_workbook(io.BytesIO(Path(event.value.path()).read_bytes()), data_only=False)
    assert workbook['Inputs']['B22'].value == 272
    assert any(isinstance(row[4].value, str) and 'MPO-8/APC SMF' in row[4].value and row[6].value == 13600 for row in workbook['BOM'].iter_rows(min_row=7))
    ok('Native XLSX contains the committed physical Leaf and MPO quantities')

    page.reload(wait_until='networkidle')
    assert result(page)['compute']['leaves'] == 272
    assert result(page)['stats']['totalOptics'] == 38244
    ok('Committed project BOM is restored from the saved graph on reload')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    physical_action(page, 'layout-flat')
    page.locator('#ptCanvas [data-node-id="compute-leaf"]').click()
    assert page.locator('#ptNodeModel').input_value() == 'SN5600'
    assert page.locator('#ptNodeQty').input_value() == '272'
    ok('Saved graph and model survive browser reload')

    click_primary_link(page)
    before = result(page)['revision']
    page.locator('#ptLinkCount').fill('129')
    physical_action(page, 'apply-link')
    physical_action(page, 'save')
    assert result(page)['revision'] == before
    assert '64' in page.locator('#ptValidation').inner_text()
    assert '不会写入 BOM' in page.locator('#ptValidation').inner_text()
    ok('Port overflow blocks save without overwriting last valid BOM')

    page.locator('#ptLinkCount').fill('50')
    physical_action(page, 'apply-link')
    physical_action(page, 'save')
    assert page.locator('.pt-saved').is_visible()
    assert not errors, errors
    ok('Valid edit resumes saving; no JavaScript errors')
    page.locator('.pt-shell').screenshot(path=str(ROOT / 'assets/physical-topology-preview.png'))
    print(f'\n{len(passed)} physical topology browser checks passed', flush=True)
    browser.close()
