"""Browser checks for the presentation-only page experience layer."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'research/ui-review/shots'
OUT.mkdir(parents=True, exist_ok=True)
URL = 'http://127.0.0.1:8765/'
errors = []
checks = []


def ok(name):
    checks.append(name)
    print('PASS', name, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1520, 'height': 1000}, reduced_motion='reduce')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid')
    page.wait_for_timeout(250)
    # The original DOM node is moved, not cloned, so the existing save binding remains intact.
    assert page.locator('.bom-version-save').count() == 1
    assert page.evaluate('document.querySelector("#designForm > .field-group").compareDocumentPosition(document.querySelector(".bom-version-save")) & Node.DOCUMENT_POSITION_FOLLOWING')
    assert page.evaluate('document.querySelector(".bom-version-save").nextElementSibling.classList.contains("field-group")')
    assert page.locator('#generateBtn span').inner_text() == '查看 BOM 结果'
    # Input group anchors must preserve IDs used by the engine's display rules.
    assert page.locator('#serverGroup').count() == 1
    assert page.locator('#shuffleGroup').count() == 1
    page.click('#networkType [data-value="ib"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "ib"')
    assert not page.locator('#planeModeField').is_visible()
    assert not page.locator('#shuffleGroup').is_visible()
    page.click('#networkType [data-value="roce"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "roce"')
    assert page.locator('#planeModeField').is_visible()
    assert page.locator('#shuffleGroup').is_visible()
    assert page.evaluate('document.querySelector(".bom-version-save").getBoundingClientRect().bottom <= document.querySelector(".sidebar").getBoundingClientRect().bottom')
    ok('Frozen BOM is visible ahead of the other design inputs; live result is a separate action')

    assert page.locator('.project-nav-title').count() == 3
    assert page.locator('[data-workspace="bom"] .project-nav-title').is_visible()
    assert page.locator('[data-workspace="rack"] small').count() == 1
    assert page.locator('#workspace-bom').get_attribute('role') is None
    assert page.locator('#workspace-bom').get_attribute('aria-labelledby') is None
    assert page.locator('#main').get_attribute('role') is None
    assert page.locator('[data-workspace="bom"]').get_attribute('aria-controls') == 'workspace-bom'
    assert page.locator('.architecture-primary-controls').get_attribute('role') == 'group'
    ok('Single readable module navigation with related tab/panel semantics')

    page.click('#exportCsvBtn')
    assert page.locator('#exportCsvMenu').is_visible()
    assert page.evaluate('document.activeElement.dataset.excelLang') == 'zh'
    described = page.locator('#exportCsvMenu [aria-describedby]').evaluate_all('(els) => els.map(e => e.getAttribute("aria-describedby"))')
    assert len(described) == len(set(described)) == 5, described
    ids = page.evaluate('''() => {
      const out = []; document.querySelectorAll('[id]').forEach(el => out.push(el.id));
      return out.filter((id, i) => out.indexOf(id) !== i);
    }''')
    assert ids == [], f'duplicate DOM ids: {ids}'
    page.keyboard.press('End')
    assert page.evaluate('document.activeElement.dataset.format') == 'architecture'
    page.keyboard.press('Escape')
    assert not page.locator('#exportCsvMenu').is_visible()
    assert page.evaluate('document.activeElement.id') == 'exportCsvBtn'
    page.click('#exportCsvBtn')
    page.click('.tab[data-tab="calc"]')
    assert not page.locator('#exportCsvMenu').is_visible()
    assert page.locator('#tab-calc').is_visible()
    page.locator('.tab[data-tab="calc"]').focus()
    page.keyboard.press('ArrowRight')
    assert page.locator('#tab-assumptions').is_visible()
    assert page.evaluate('document.activeElement.id') == 'resultTab-assumptions'
    page.keyboard.press('Home')
    assert page.locator('#tab-bom').is_visible()
    page.click('.tab[data-tab="studio"]')
    page.wait_for_timeout(350)
    assert not page.locator('#exportCsvMenu').is_visible()
    ok('Export closes with Escape/tab changes; tabs support arrow/Home navigation')

    page.click('.tab[data-tab="bom"]')
    assert '0 行变化' not in page.locator('#bomBody').inner_text()
    assert page.locator('#bomBody .group-row[role="button"]').count() > 0
    assert page.locator('#bomBody .group-row').first.get_attribute('aria-expanded') == 'true'
    page.locator('#bomBody .group-row').first.click()
    page.wait_for_function('() => document.querySelector("#bomBody .group-row").getAttribute("aria-expanded") === "false"')
    assert page.locator('#bomBody .group-row').first.get_attribute('aria-expanded') == 'false'
    page.locator('#bomBody .group-row').first.focus()
    page.keyboard.press('Enter')
    page.wait_for_function('() => document.querySelector("#bomBody .group-row").getAttribute("aria-expanded") === "true"')
    assert page.locator('#bomBody .group-row').first.get_attribute('aria-expanded') == 'true'
    page.click('#editTopologyBtn')
    page.wait_for_selector('#physicalTopology')
    assert page.locator('#legacyTopologyCard').count() == 0, 'retired logical diagram card must be gone'
    page.evaluate('BOMArchitectureEditor.open("computeLeaf")')
    page.locator('#architectureDialog').wait_for(state='visible')
    page.keyboard.press('Escape')
    ok('BOM group exposes expansion state and remains operable')
    ok('Global logical editor button opens its real target instead of silently toggling')

    page.locator('.input-section-nav button').last.click()
    page.wait_for_timeout(200)
    assert page.locator('#designSection-6').evaluate('(el) => { const parent = document.querySelector(".sidebar").getBoundingClientRect(); const box = el.getBoundingClientRect(); return box.top < parent.bottom && box.bottom > parent.top; }')
    page.evaluate('document.querySelector(".sidebar").scrollTop = 0')
    page.click('.check-card:has(#includeOptics)')
    page.wait_for_timeout(250)
    assert page.locator('#kpiGrid .kpi:visible').count() == 6
    page.click('.check-card:has(#includeOptics)')
    page.wait_for_timeout(250)
    assert page.locator('#kpiGrid .kpi:visible').count() == 6
    optics_card = page.locator('#kpiGrid .kpi', has_text='光模块总量').first
    assert optics_card.get_attribute('aria-label') is None
    badges = page.locator('#heroBadges .badge:visible')
    assert badges.count() == 5
    badge_labels = [text.strip() for text in badges.all_text_contents() if text.strip()]
    assert len(badge_labels) == len(set(badge_labels)) == 5
    ok('Section jumps work; excluded optics no longer look committed; hero labels are deduplicated')

    before = page.evaluate('BOMStudio.getForm()')
    page.click('#generateBtn')
    after = page.evaluate('BOMStudio.getForm()')
    assert after['racks'] == before['racks'] and after['hpsServers'] == before['hpsServers']
    assert page.evaluate('document.activeElement.textContent') == 'BOM 清单'
    page.evaluate('window.scrollTo(0,0);document.querySelector(".sidebar").scrollTop=0')
    page.evaluate('BOMStudio.switchTab("bom")')
    page.wait_for_timeout(200)
    page.screenshot(path=str(OUT / 'after-desktop-bom.png'))
    page.screenshot(path=str(OUT / 'after-desktop-bom-full.png'), full_page=True)
    ok('Live-result CTA does not modify source inputs')

    page.fill('#savedBomName', 'UI 验证 · 冻结源')
    page.click('#saveBomSnapshot')
    page.click('[data-workspace="rack"]')
    page.click('[data-layout-action="manual-setup"]')
    page.wait_for_selector('#layoutInputPanel', state='attached')
    assert page.locator('.app-shell').get_attribute('data-current-workspace') == 'rack'
    assert page.evaluate('getComputedStyle(document.querySelector(".top-actions")).display') == 'none'
    assert page.locator('[data-layout-action="start-layout"]').is_disabled()
    version_id = page.evaluate('BomVersions.list().versions[0].id')
    page.select_option('#layoutBomVersion', version_id)
    assert page.locator('[data-layout-action="choose-bom"]').is_enabled()
    page.click('[data-layout-action="choose-bom"]')
    assert page.locator('#stepBom').evaluate('(el) => el.classList.contains("done")')
    assert page.locator('[data-layout-action="start-layout"]').is_disabled()
    page.click('[data-layout-action="hall-form"]')
    hall = page.evaluate('DataHall.template()')
    values = {
        'name': hall['identity']['name'], 'site': hall['identity']['site'], 'hallId': hall['identity']['hallId'],
        'surveyDate': '2026-12-23', 'surveyBy': 'QA 勘测员', 'confirmedBy': 'QA 审核员',
        'widthMm': hall['space']['widthMm'], 'depthMm': hall['space']['depthMm'], 'aisleMm': hall['space']['aisleMm'],
        'maxRacksPerRow': hall['space']['maxRacksPerRow'], 'ru': hall['rack']['ru'],
        'rWidthMm': hall['rack']['widthMm'], 'rDepthMm': hall['rack']['depthMm'],
        'itPowerMw': hall['utilities']['itPowerMw'], 'coolingMw': hall['utilities']['coolingMw'],
        'redundancy': hall['utilities']['redundancy'],
        'evidenceNote': hall['evidence']['note']
    }
    for key, value in values.items():
        page.locator(f'[data-hall="{key}"]').fill(str(value))
    page.select_option('[data-hall="evidenceSource"]', 'site-survey')
    page.locator('#hallRowsJson').fill(json.dumps(hall['rows'], ensure_ascii=False))
    page.click('#hallValidateBtn')

    assert page.locator('#stepHall').evaluate('(el) => el.classList.contains("done")')
    assert page.locator('[data-layout-action="export-bom"]').is_enabled()
    assert page.locator('[data-layout-action="start-layout"]').is_enabled()
    page.wait_for_timeout(100)
    page.screenshot(path=str(OUT / 'after-desktop-rack.png'))
    ok('Rack prerequisites and export scope agree with the selected workspace')

    page.click('[data-workspace="projects"]')
    assert page.evaluate('window.scrollY') == 0
    page.wait_for_timeout(200)
    assert page.locator('[data-workspace-jump="bom"]').is_visible()
    page.screenshot(path=str(OUT / 'after-desktop-projects.png'))
    page.click('[data-workspace-jump="bom"]')
    assert page.locator('#workspace-bom').is_visible()
    ok('Empty project library provides a clear next action')

    for width, height in [(1366, 900), (1280, 800), (1024, 768), (768, 1024), (390, 844), (360, 800), (320, 720)]:
        page.set_viewport_size({'width': width, 'height': height})
        page.evaluate('window.scrollTo(0,0);document.querySelector(".sidebar").scrollTop=0')
        page.wait_for_timeout(100)
        measured = page.evaluate('() => ({inner: window.innerWidth, outer: document.documentElement.scrollWidth, sidebar: document.querySelector(".sidebar").scrollWidth})')
        assert measured['outer'] <= width, (width, measured)
        assert page.locator('.tabs').is_visible()
        assert min(page.locator('.tabs .tab').evaluate_all('(nodes) => nodes.map(n => n.getBoundingClientRect().height)')) >= 44
        print('VIEWPORT', width, 'OK', measured)
    page.set_viewport_size({'width': 390, 'height': 844})
    page.evaluate('BOMStudio.switchTab("bom");window.scrollTo(0,0)')
    page.locator('.ui-details-toggle').first.click()
    detail = page.locator('.ui-item-detail').first
    assert detail.is_visible()
    original = page.locator('#bomBody .item-row').first
    assert original.locator('.col-desc').text_content() in detail.inner_text()
    assert original.locator('.col-basis').text_content() in detail.inner_text()
    assert page.locator('.ui-details-toggle').first.get_attribute('aria-expanded') == 'true'
    page.screenshot(path=str(OUT / 'after-mobile-detail.png'))
    page.locator('.ui-details-toggle').first.click()
    assert not detail.is_visible()
    ok('Compact BOM rows expose original description and calculation basis without new data')
    assert page.locator('.mobile-cue').is_visible()
    assert page.locator('.mobile-secondary-toggle').is_visible()
    assert page.locator('#designSection-3').is_hidden()
    page.click('.mobile-secondary-toggle')
    assert page.locator('#designSection-3').is_visible()
    page.click('[data-cue="results"]')
    page.wait_for_function('() => document.getElementById("hero").getBoundingClientRect().top < window.innerHeight')
    page.evaluate('window.scrollTo(0,0)')
    page.screenshot(path=str(OUT / 'after-mobile-top.png'))
    page.locator('.mobile-results-jump').click()
    page.wait_for_function('() => document.getElementById("hero").getBoundingClientRect().top >= document.querySelector(".topbar").getBoundingClientRect().bottom - 1')
    assert page.evaluate('window.scrollY > 0')
    assert page.evaluate('document.activeElement.id') == 'heroTitle'
    assert page.locator('#heroTitle').evaluate('(el) => el.getBoundingClientRect().top >= document.querySelector(".topbar").getBoundingClientRect().bottom')
    page.evaluate('BOMStudio.switchTab("bom")')
    page.evaluate('window.scrollTo(0,document.querySelector(".tabs").offsetTop)')
    page.screenshot(path=str(OUT / 'after-mobile-bom.png'))
    ok('1280 through 320px layouts have no page overflow; mobile tabs and result jump work')

    assert not errors, errors
    ok('No JavaScript errors after all page experience checks')
    print(f'\n{len(checks)} presentation checks passed')
    browser.close()
