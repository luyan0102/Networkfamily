"""Browser regression for PART 2 unified BOM source hub + third-party BOM import + cloud BOM modal."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
SAMPLE = ROOT / 'Source' / 'NCP_98_GB300_Aolani_MY v0.3 - Spectrum-X.xlsx'
errors = []
checks = []


def ok(name):
    checks.append(name)
    print('PASS', name, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1200}, accept_downloads=True)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page.click('[data-workspace="rack"]')
    page.wait_for_selector('#bomSourceHub')
    assert page.locator('#rlBomSourceBar').is_hidden(), 'legacy BOM source bar must be replaced by unified hub'
    assert page.locator('#bomSourceHub [data-bsh-source]').count() >= 1
    ok('Unified BOM source hub replaces legacy duplicated source entry')

    page.click('#bomSourceHub [data-bsh-action="open-third"]')
    page.wait_for_selector('#bshThirdModal')
    page.set_input_files('[data-bsh-third-file]', str(SAMPLE))
    page.wait_for_function('() => !document.querySelector("#bshThirdModal button[type=submit]")?.disabled', timeout=15000)
    third = page.evaluate("() => { const t=BOMSourceHub._state().third; return {preview: t.previewRows.length, mapping: t.mapping, draft: t.draft}; }")
    assert third['preview'] > 0 and third['mapping']['model'] >= 0 and third['mapping']['qty'] >= 0, third
    assert third['draft']['racks'] == 98 and third['draft']['networkType'] == 'roce', third
    page.click('#bshThirdModal button[type=submit]')
    page.wait_for_function("() => !document.getElementById('bshThirdModal')", timeout=10000)
    page.wait_for_timeout(300)
    versions = page.evaluate("() => BomVersions.list().versions.map(v => [v.name, v.origin, v.originLabel])")
    assert any(v[1] == 'third-party' and v[2] == '第三方导入 BOM' for v in versions), versions
    registry = page.evaluate("() => JSON.parse(localStorage.getItem('aolani.bom-source.registry.v1') || '{}')")
    assert any(item.get('source_type') == 'third_party_bom' and item.get('original_filename', '').endswith('.xlsx') for item in registry.values()), registry
    assert page.locator('#bomSourceHub [data-bsh-source]', has_text='第三方导入 BOM').count() >= 1
    ok('Third-party BOM upload -> field mapping -> format -> third_party_bom frozen source with registry trace')

    page.locator('#bomSourceHub [data-bsh-source]', has_text='第三方导入 BOM').locator('[data-bsh-action="activate"]').click()
    page.wait_for_timeout(600)
    active_text = page.locator('#bomSourceHub .bsh-active-card').inner_text()
    assert '第三方导入 BOM' in active_text and '第三方导入' in active_text
    ok('Third-party BOM source activates as the single active Rack BOM source')

    page.click('#bomSourceHub [data-bsh-action="open-cloud"]')
    page.wait_for_selector('#bshCloudModal')
    assert page.locator('#bshCloudModal #cloudBomPanel').count() == 1
    page.click('#bshCloudModal [data-bsh-close]')
    page.wait_for_timeout(300)
    assert page.locator('#bshCloudModal').count() == 0
    assert page.locator('#bomSourceHub [data-bsh-source]').count() >= 2
    ok('Cloud BOMList panel opens inside the unified hub modal and returns without duplicate inline entry')

    assert not errors, errors
    ok('No JavaScript errors in unified BOM source hub / third-party import flow')
    print(f'\n{len(checks)} bom-source-hub checks passed')
    browser.close()
