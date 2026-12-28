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
    page.route('**/api/v1/ops/projects', lambda r: json_route(r, {'items': [{'id': 'p1', 'name': 'AL03', 'code': 'AL03', 'stage': 'planning'}, {'id': 'p2', 'name': 'AL04', 'code': 'AL04', 'stage': 'planning'}], 'total': 2}))
    page.route('**/api/v1/projects/p1/project-versions', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.route('**/api/v1/projects/p1/connection-plans', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.route('**/api/v1/projects/p2/project-versions', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.route('**/api/v1/projects/p2/connection-plans', lambda r: json_route(r, {'items': [], 'total': 0}))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => NF.auth && NF.auth.isAuthenticated && NF.auth.isAuthenticated()')
    page.wait_for_selector('#workspace-home:not([hidden])')
    assert page.locator('[data-workspace="home"]').get_attribute('aria-selected') == 'true'
    assert page.locator('#homeRoot .hw-step').count() == 4
    assert '继续下一步' in page.locator('#homeRoot .hw-hero-actions').inner_text()
    assert page.locator('#homeRoot [data-hw-project] option').count() == 3
    assert '阶段：规划中' in page.locator('.hw-current-meta').inner_text()
    assert 'AL03 · 规划中' in page.locator('#homeRoot [data-hw-project]').inner_text()
    assert 'planning' not in page.locator('#homeRoot').inner_text()
    directions = page.locator('.hw-progress .hw-step').evaluate_all('(els) => els.map(el => getComputedStyle(el).flexDirection)')
    assert all(direction == 'row' for direction in directions), directions
    ok('Authenticated users land on the simplified workbench with 4-step row layout and localized stage')

    assert page.locator('#homeRoot .hw-action-card').count() == 3
    assert page.locator('#homeRoot [data-hw-action="import"]').count() == 1
    assert page.locator('#homeRoot [data-hw-action="library"]').count() == 1
    page.screenshot(path='/tmp/networkfamily-home-desktop.png')
    page.locator('#homeRoot [data-hw-action="library"]').click()
    page.wait_for_selector('[data-hw-cloud-project="p2"]')
    page.locator('[data-hw-cloud-project="p2"]').click()
    page.wait_for_timeout(350)
    assert 'AL04' in page.locator('.hw-current-meta').inner_text()
    assert page.evaluate("() => NF.auth.getProject()?.id === 'p2'")
    page.evaluate("""() => {
        ProjectStore.list = () => ({ records: [{ id: 'local-draft-1', name: '测试本机草稿', versionNo: 1, totalRacks: 1 }] });
        RackLayoutStudio.loadProject = (id) => { window.__openedLocalDraft = id; };
    }""")
    page.locator('#homeRoot [data-hw-action="library"]').click()
    page.wait_for_selector('[data-hw-local-project="local-draft-1"]')
    page.locator('[data-hw-local-project="local-draft-1"]').click()
    page.wait_for_timeout(100)
    assert page.evaluate('() => window.__openedLocalDraft') == 'local-draft-1'
    assert page.locator('#workspace-rack:not([hidden])').is_visible()
    page.click('[data-workspace="home"]')
    page.locator('#homeRoot [data-hw-action="import"]').click()
    page.wait_for_selector('#bshThirdModal')
    assert page.locator('#workspace-rack:not([hidden])').is_visible()
    page.locator('#bshThirdModal [data-bsh-close]').click()
    page.wait_for_timeout(250)
    ok('Cloud and local library rows both actually switch/open the selected project; import goes directly to third-party import dialog')

    page.click('[data-workspace="home"]')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(150)
    page.screenshot(path='/tmp/networkfamily-home-mobile.png')
    assert page.evaluate('() => document.documentElement.scrollWidth <= document.documentElement.clientWidth')
    current_y = page.locator('.hw-current').bounding_box()['y']
    current_height = page.locator('.hw-current').bounding_box()['height']
    next_y = page.locator('.hw-continue .btn[data-hw-go]').bounding_box()['y']
    next_height = page.locator('.hw-continue .btn[data-hw-go]').bounding_box()['height']
    assert current_y + current_height <= 844
    assert next_y + next_height <= 844
    assert page.locator('.project-nav-items button').first.bounding_box()['height'] < 60
    ok('Task-first home remains single-column, with current project and next action visible in first viewport at 390px')
    page.set_viewport_size({'width': 1500, 'height': 1100})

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

    page.route('**/api/v1/ops/projects', lambda r: json_route(r, {'detail': 'backend unavailable'}, 500))
    page.click('[data-workspace="home"]')
    page.wait_for_timeout(350)
    error_text = page.locator('.hw-error').inner_text()
    assert '项目列表暂时无法加载' in error_text, error_text
    current_project_name = page.evaluate('() => NF.auth.getProject()?.name || ""')
    assert current_project_name in page.locator('.hw-current-meta').inner_text()
    ok('Project-list API failure preserves selected project and shows explicit error')

    restricted = browser.new_page(viewport={'width': 1200, 'height': 900}, reduced_motion='reduce')
    restricted.on('pageerror', lambda error: errors.append(str(error)))
    restricted.route('**/api/v1/auth/me', lambda r: json_route(r, {'user': {'id': 'u2', 'username': 'viewer', 'display_name': 'Viewer', 'roles': ['viewer'], 'status': 'active'}, 'csrf_token': 'tok', 'permissions': ['bom:access', 'ops:access']}))
    restricted.route('**/api/v1/ops/projects', lambda r: json_route(r, {'items': [{'id': 'p1', 'name': 'AL03', 'code': 'AL03', 'stage': 'planning'}], 'total': 1}))
    restricted.goto(URL, wait_until='networkidle')
    restricted.wait_for_function("() => NF.auth && NF.auth.isAuthenticated && NF.auth.isAuthenticated()")
    restricted.wait_for_selector('#workspace-home:not([hidden])')
    restricted.locator('#homeRoot .hw-action-card[data-hw-go="ops"]').click()
    restricted.wait_for_selector('#workspace-ops:not([hidden])')
    restricted.close()
    ok('Design-free logged-in user is guided to operations entry that actually opens workspace')

    assert not errors, errors
    ok('No JavaScript errors in simplified workbench / wizard / UI mode flow')
    print(f'\n{len(checks)} home-workbench checks passed')
    browser.close()
