"""Browser regression for simplified workbench (online default), 4-step next action, wizard and simple/expert mode."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8765/'
errors = []
checks = []


def ok(name):
    checks.append(name)
    print('PASS', name, flush=True)


admin = {'id': 'u1', 'username': 'admin', 'display_name': 'Admin', 'roles': ['admin'], 'status': 'active',
         'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z', 'last_login_at': None}
perms = ['bom:access', 'design:access', 'delivery:access', 'ops:access', 'alerts:operate', 'ops:config', 'assets:access']


def json_route(route, payload, status=200):
    route.fulfill(status=status, content_type='application/json', body=json.dumps(payload))


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1500, 'height': 1100}, reduced_motion='reduce')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.add_init_script("localStorage.setItem('nf_project', JSON.stringify({userId: 'u1', project: {id: 'p1', name: 'AL03'}}));")
    page.route('**/api/v1/auth/me', lambda r: json_route(r, {'user': admin, 'csrf_token': 'tok', 'permissions': perms}))
    page.route('**/api/v1/ops/projects', lambda r: json_route(r, {'items': [{'id': 'p1', 'name': 'AL03', 'code': 'AL03', 'stage': 'planning'}], 'total': 1}))
    page.route('**/api/v1/projects/p1/project-versions', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.route('**/api/v1/projects/p1/connection-plans', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => NF.auth && NF.auth.isAuthenticated && NF.auth.isAuthenticated()')
    page.wait_for_selector('#workspace-home:not([hidden])')
    assert page.locator('[data-workspace="home"]').get_attribute('aria-selected') == 'true'
    assert page.locator('#homeRoot .hw-step').count() == 4
    assert '继续下一步' in page.locator('#homeRoot .hw-hero-actions').inner_text()
    assert page.locator('#homeRoot [data-hw-project] option').count() == 2
    ok('Authenticated users land on the simplified workbench with 4-step flow and next action')

    assert page.evaluate("() => document.body.classList.contains('nf-simple-mode')")
    page.click('[data-workspace="bom"]')
    page.wait_for_timeout(150)
    assert page.locator('#nfSimpleBanner').is_visible()
    assert page.locator('#shuffleGroup').is_hidden()
    page.click('#nfUiModeBtn')
    page.wait_for_timeout(150)
    assert page.locator('#shuffleGroup').is_visible()
    assert not page.evaluate("() => document.body.classList.contains('nf-simple-mode')")
    page.click('#nfUiModeBtn')
    page.wait_for_timeout(100)
    ok('Simple mode hides advanced BOM groups and expert toggle restores them')

    page.click('[data-workspace="home"]')
    page.wait_for_selector('#homeRoot [data-hw-action="wizard"]')
    page.click('#homeRoot [data-hw-action="wizard"]')
    page.wait_for_selector('[data-hw-wizard-dialog]')
    page.fill('[data-hw-wizard-form] [name="name"]', '向导测试项目')
    page.select_option('[data-hw-wizard-form] [name="networkType"]', 'roce')
    page.fill('[data-hw-wizard-form] [name="racks"]', '98')
    page.click('[data-hw-wizard-form] button[type="submit"]')
    page.wait_for_selector('.hw-wizard-result')
    assert 'BOM 已生成' in page.locator('.hw-wizard-result').inner_text()
    assert '98' in page.locator('.hw-wizard-result').inner_text()
    page.click('[data-hw-wizard-form] button[type="submit"]')
    page.wait_for_selector('#workspace-rack:not([hidden])')
    page.wait_for_timeout(400)
    versions = page.evaluate("() => BomVersions.list().versions.map(v => [v.name, v.origin])")
    assert any(v[0].startswith('向导测试项目') for v in versions), versions
    assert page.evaluate("() => Boolean(RackLayoutStudio.getState())")
    ok('Two-step new-project wizard generates BOM, freezes source and lands in design planning')

    assert not errors, errors
    ok('No JavaScript errors in simplified workbench / wizard / UI mode flow')
    print(f'\n{len(checks)} home-workbench checks passed')
    browser.close()
