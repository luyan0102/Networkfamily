"""Rack layout browser regression on the current workspace shell (drag, undo, save, reload, exports)."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1700, 'height': 1400}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid')

    page.fill('#savedBomName', 'LAYOUT-BROWSER')
    page.click('#saveBomSnapshot')
    page.click('[data-workspace="rack"]')
    page.wait_for_selector('#layoutInputPanel')
    page.click('[data-layout-action="choose-bom"]')
    page.click('[data-layout-action="hall-form"]')
    page.wait_for_selector('#hallDialog[open]')
    page.fill('[data-hall="surveyBy"]', '现场工程组')
    page.fill('[data-hall="surveyDate"]', '2026-11-20')
    page.fill('[data-hall="confirmedBy"]', '项目经理')
    page.select_option('[data-hall="evidenceSource"]', 'site-survey')
    rows = [{'id': f'R{i + 1}', 'label': f'Row {i + 1}', 'maxRacks': 16} for i in range(34)]
    page.fill('#hallRowsJson', json.dumps(rows))
    page.click('#hallValidateBtn')
    page.wait_for_function('() => !document.getElementById("hallDialog").open')
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_selector('#rlRackRows tr')
    assert page.locator('#rlThumb rect[data-rack-id]').count() == page.locator('#rlDetailed [data-rack-id]').count()

    gpu_id = page.evaluate('RackLayoutStudio.getState().racks.find(r => r.type === "gpu").id')
    source = page.locator(f'#rlThumb rect[data-rack-id="{gpu_id}"]')
    dest = page.locator('#rlThumb [data-rack-row="R3"]').nth(2)
    source.scroll_into_view_if_needed(); dest.scroll_into_view_if_needed()
    a, b = source.bounding_box(), dest.bounding_box()
    page.mouse.move(a['x'] + a['width'] / 2, a['y'] + a['height'] / 2)
    page.mouse.down()
    page.mouse.move(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2, steps=6)
    page.mouse.up()
    page.wait_for_timeout(300)
    moved_row = page.evaluate(f'RackLayoutStudio.getState().racks.find(r => r.id === "{gpu_id}").rowId')
    assert str(moved_row) == 'R3', moved_row
    page.click('[data-layout-action="undo"]')
    assert str(page.evaluate(f'RackLayoutStudio.getState().racks.find(r => r.id === "{gpu_id}").rowId')) == 'R1'
    page.click('[data-layout-action="redo"]')
    assert str(page.evaluate(f'RackLayoutStudio.getState().racks.find(r => r.id === "{gpu_id}").rowId')) == 'R3'

    # Invalid power blocks save and keeps draft; then a valid save commits.
    page.fill('[data-room="sitePowerMw"]', '1')
    page.locator('[data-room="sitePowerMw"]').press('Tab')
    page.wait_for_function('() => !RackLayoutStudio.getState().valid')
    page.click('[data-layout-action="save"]')
    page.wait_for_timeout(150)
    assert page.evaluate('ProjectStore.list().records.length') == 0
    assert page.evaluate('RackLayoutStudio.getState().dirty') is True
    page.fill('[data-room="sitePowerMw"]', '25')
    page.locator('[data-room="sitePowerMw"]').press('Tab')
    page.fill('#rlProjectName', 'GB300-layout-test')
    page.click('[data-layout-action="save-as"]')
    page.wait_for_function('() => ProjectStore.list().records.length === 1')
    saved_id = page.evaluate('ProjectStore.list().records[0].id')

    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid')
    page.click('[data-workspace="projects"]')
    page.wait_for_selector(f'[data-open-project="{saved_id}"]')
    page.click(f'[data-open-project="{saved_id}"]')
    page.wait_for_selector('#rlRackRows tr')
    assert str(page.evaluate(f'RackLayoutStudio.getState().racks.find(r => r.id === "{gpu_id}").rowId')) == 'R3'
    assert page.evaluate('RackLayoutStudio.getHandoff().source.result.bom.items.length') > 0
    assert page.evaluate('RackLayoutStudio.getHandoff().layout.valid') is True

    with page.expect_download() as download:
        page.click('[data-layout-action="export-svg"]')
    download.value.save_as(str(ROOT / 'assets/BOM-GB300-roce-112racks-rack-layout.svg'))
    with page.expect_download() as download:
        page.click('[data-layout-action="export-json"]')
    download.value.save_as(str(ROOT / 'exchange/latest-rack-project.json'))
    assert not errors, errors
    page.locator('.rl-workspace').screenshot(path=str(ROOT / 'assets/rack-layout-overview.png'))
    print('PASS: SVG rendering, mouse dragging, undo/redo, invalid-save block, save, reload, project load and exports')
    browser.close()
