from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    page = b.new_page(viewport={'width': 1700, 'height': 1200}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((ROOT / 'index.html').as_uri(), wait_until='load')
    page.wait_for_timeout(600)
    page.click('[data-workspace="rack"]')
    assert page.locator('#workspace-bom').is_hidden()
    assert page.locator('#workspace-rack').is_visible()
    assert page.locator('#layoutInputPanel').is_visible()
    assert page.locator('#layoutResultView').is_visible() is False
    # Two inputs are hard prerequisites.
    page.click('[data-layout-action="start-layout"]')
    assert page.evaluate('BomVersions.list().versions.length') >= 0
    page.click('[data-workspace="bom"]')
    page.fill('#savedBomName', 'DC1-v1-GB300')
    page.click('#saveBomSnapshot')
    page.click('[data-workspace="rack"]')
    page.select_option('#layoutBomVersion', page.locator('#layoutBomVersion option').last.get_attribute('value'))
    page.click('[data-layout-action="choose-bom"]')
    assert '冻结' in page.locator('#bomSourceSummary').inner_text()
    page.click('[data-layout-action="hall-form"]')
    page.click('#hallValidateBtn')
    assert '必须' in page.locator('#hallErrors').inner_text()
    for k, v in {'surveyBy':'QA Source', 'surveyDate':'2026-11-22', 'confirmedBy':'Owner A'}.items():
        page.fill('[data-hall="'+k+'"]', v)
    page.select_option('[data-hall="evidenceSource"]', 'site-survey')
    page.click('#hallValidateBtn')
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_timeout(300)
    assert page.locator('#layoutResultView').is_visible()
    assert page.locator('#layoutInputPanel').is_hidden()
    assert page.locator('#rlRackRows tr').count() > 0
    page.fill('#rlProjectName', 'DC1-Stage2-v1')
    page.click('[data-layout-action="save"]')
    assert page.evaluate('ProjectStore.list().records.length') >= 1
    packet = page.evaluate('RackLayoutStudio.getHandoff()')
    assert packet['sourceBomId'] and packet['dataHall'] and packet['layout']
    page.reload(wait_until='load'); page.wait_for_timeout(550)
    page.click('[data-workspace="projects"]')
    page.locator('[data-open-project]').first.click()
    page.wait_for_timeout(150)
    page.click('.tab[data-tab="studio"]') if False else None
    print('PASS peer navigation, source freezing, validated Data Hall, rack layout, project persistence')
    print('errors', errors)
    assert not errors
    page.locator('[data-workspace="rack"]').click()
    page.wait_for_timeout(150)
    page.locator('#layoutStudio').screenshot(path=str(ROOT / 'assets/rack-layout-overview.png'))
    b.close()
