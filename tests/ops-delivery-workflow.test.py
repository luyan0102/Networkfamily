"""Browser smoke regression for PART 2 version loading, PART 3 delivery workflow, PART 4 ops dashboard and admin permission grants."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
errors = []
checks = []
requests = []
grant_payloads = []
impl_puts = []
impl_state = {'lock': 2, 'links': {'link-1': {'install_status': 'installed', 'cable_ref': 'CAB-1', 'installed_by': 'old-team', 'installed_at': None, 'verified_by': None, 'verified_at': None, 'notes': None, 'actual_a_port': None, 'actual_b_port': None, 'module_a_serial': 'MOD-A', 'module_b_serial': None}}}


def ok(name):
    checks.append(name)
    print('PASS', name, flush=True)


admin = {
    'id': 'u1', 'username': 'admin', 'display_name': 'Admin', 'roles': ['admin'], 'status': 'active',
    'created_at': '2026-01-01T00:00:00Z', 'updated_at': '2026-01-01T00:00:00Z', 'last_login_at': None,
}
perms = ['bom:access', 'design:access', 'delivery:access', 'ops:access', 'alerts:operate', 'ops:config', 'assets:access']
grants = [{
    'id': 'g1', 'subject_type': 'user', 'subject_id': 'u2', 'permission': 'delivery:access',
    'created_by_id': 'u1', 'created_at': '2026-12-25T01:00:00Z',
}]


def fulfill_json(route, payload, status=200):
    route.fulfill(status=status, content_type='application/json', body=json.dumps(payload))


def handle_permissions(route):
    if route.request.method == 'POST':
        body = json.loads(route.request.post_data or '{}')
        grant_payloads.append(('POST', body))
        created = {'id': 'g-new', **body, 'created_by_id': 'u1', 'created_at': '2026-12-25T02:00:00Z'}
        grants.append(created)
        return fulfill_json(route, created, 201)
    return fulfill_json(route, {
        'roles': ['admin', 'planner', 'asset', 'ops', 'auditor', 'viewer'],
        'permissions': perms + ['projects:read'], 'grantable': ['delivery:access', 'ops:config'],
        'rolePermissions': {'admin': perms, 'planner': [], 'asset': [], 'ops': ['ops:config'], 'auditor': [], 'viewer': []},
        'grants': grants,
    })


def handle_grant_delete(route):
    grant_id = route.request.url.rsplit('/', 1)[-1]
    grant_payloads.append(('DELETE', grant_id))
    grants[:] = [item for item in grants if item['id'] != grant_id]
    fulfill_json(route, {'status': 'ok'})


def handle_projects(route):
    fulfill_json(route, {'items': [
        {'id': 'p1', 'name': 'AL03', 'code': 'AL03', 'stage': 'planned'},
        {'id': 'p2', 'name': 'AL04', 'code': 'AL04', 'stage': 'operations'},
    ], 'total': 2})


def handle_versions(route):
    fulfill_json(route, {'items': [
        {'id': 'pv2', 'project_id': 'p1', 'version_no': 2, 'name': 'AL03 设计快照', 'stage': 'planning', 'notes': 'v2',
         'created_at': '2026-12-25T01:00:00Z', 'source_bom_id': 'bom-1', 'data_hall_id': 'hall-1',
         'asset_counts': {'racks': 1, 'rackSpaces': 2}, 'summary_json': {}},
        {'id': 'pv1', 'project_id': 'p1', 'version_no': 1, 'name': 'AL03 v1', 'stage': 'planning', 'notes': 'v1',
         'created_at': '2026-12-24T01:00:00Z', 'source_bom_id': 'bom-1', 'data_hall_id': 'hall-1',
         'asset_counts': {'racks': 1, 'rackSpaces': 1}, 'summary_json': {}},
    ], 'total': 2})


def handle_version_detail(route):
    fulfil = route.request.url
    if '/project-versions/pv2' in fulfil:
        return fulfill_json(route, {
            'id': 'pv2', 'project_id': 'p1', 'version_no': 2, 'name': 'AL03 设计快照',
            'layout_json': {'schema': 'aolani.rack-layout/v1', 'racks': [{'id': 'rack-1'}]},
            'asset_rack_json': {'racks': [], 'rackSpaces': []},
            'source_bom_json': {'id': 'bom-1', 'name': 'AL03 BOM', 'result': None, 'data_hall': None},
        })
    return fulfill_json(route, {'detail': 'not found'}, 404)


def handle_topology(route):
    fulfill_json(route, {
        'project': {'id': 'p1', 'name': 'AL03', 'stage': 'planned'},
        'version': {'id': 'pv2', 'version_no': 2, 'stage': 'planning'},
        'revision': {'id': 'rev1', 'plan_id': 'plan1', 'revision_no': 1},
        'nodes': [
            {'id': 'rack:A01', 'type': 'rack', 'label': 'A01', 'rack_code': 'A01', 'room': '103', 'source': 'rack_position'},
            {'id': 'rack:A02', 'type': 'rack', 'label': 'A02', 'rack_code': 'A02', 'room': '104', 'source': 'rack_position'},
            {'id': 'asset:0', 'type': 'device', 'label': 'S0 SN5610', 'rack_code': 'A01', 'room': '103', 'role_code': 'S0', 'source': 'asset_rack'},
            {'id': 'asset:1', 'type': 'device', 'label': 'S1 SN5610', 'rack_code': 'A02', 'room': '104', 'role_code': 'S1', 'source': 'asset_rack'},
            {'id': 'dev:sw-1', 'type': 'device', 'label': 'Leaf A', 'rack_code': 'A01', 'source': 'connection', 'device_id': 'sw-1'},
        ],
        'edges': [
            {'from': 'asset:0', 'to': 'rack:A01', 'kind': 'located_in', 'label': 'U1'},
            {'from': 'dev:sw-1', 'to': 'dev:sw-1', 'kind': 'link', 'label': 'peer'},
        ],
        'alerts': [{'id': 'a1', 'severity': 'critical', 'title': 'Leaf port down', 'rack_code': 'A01', 'match_nodes': ['rack:A01', 'asset:0']}],
    })


def handle_summary(route):
    requests.append(('summary', route.request.url))
    fulfill_json(route, {
        'project_id': 'p1', 'total': 2, 'open': 2,
        'by_severity': {'critical': 1, 'high': 1, 'warning': 0, 'info': 0},
        'by_status': {'open': 2, 'acknowledged': 0, 'in_progress': 0, 'closed': 0},
        'by_source': {'tacacs': 1, 'switch': 1, 'syslog': 0, 'nightingale': 0},
        'trend': [
            {'date': '2026-12-24', 'critical': 1, 'high': 0, 'warning': 0, 'info': 0},
            {'date': '2026-12-25', 'critical': 1, 'high': 1, 'warning': 0, 'info': 0},
        ],
    })


def handle_alerts(route):
    requests.append(('alerts', route.request.url))
    fulfill_json(route, {'items': [
        {'id': 'a1', 'project_id': 'p1', 'source': 'tacacs', 'severity': 'critical', 'status': 'open', 'title': 'Leaf port down',
         'message': 'Eth1 down', 'device_ip': '10.0.0.1', 'rack_code': 'A01', 'last_seen_at': '2026-12-25T01:00:00Z'},
        {'id': 'a2', 'project_id': 'p1', 'source': 'switch', 'severity': 'high', 'status': 'open', 'title': 'Spine cpu high',
         'message': 'CPU 90%', 'device_ip': '10.0.0.2', 'rack_code': 'A02', 'last_seen_at': '2026-12-25T01:10:00Z'},
    ], 'total': 2})


def handle_implementation(route):
    if route.request.method == 'PUT':
        body = json.loads(route.request.post_data or '{}')
        impl_puts.append(body)
        impl_state['links'] = (body.get('document') or {}).get('links') or {}
        impl_state['lock'] += 1
    fulfill_json(route, {
        'revision_id': 'rev1', 'document': {'links': impl_state['links']}, 'lock_version': impl_state['lock'],
        'revision': {'id': 'rev1', 'status': 'published', 'revision_no': 1},
    })


def handle_impl_import(route):
    fulfill_json(route, {'applied': False, 'dry_run': True, 'document': {'links': {}}, 'lock_version': impl_state['lock'], 'errors': []})


def handle_task_generate(route):
    body = json.loads(route.request.post_data or '{}')
    requests.append(('generate', body))
    fulfill_json(route, {
        'tasks': [{'id': 't1', 'task_type': 'device', 'task_key': 'sw-1', 'task_name': 'Leaf A', 'rack_code': 'A01', 'status': 'pending'}],
        'summary': {'total': 1, 'counts': {'pending': 1}, 'all_complete': False, 'blocking_count': 1},
        'created': 1, 'project_version_id': body.get('project_version_id'), 'asset_rack_matched': 1,
    })


def handle_tasks(route):
    fulfill_json(route, {
        'tasks': [{'id': 't1', 'task_type': 'device', 'task_key': 'sw-1', 'task_name': 'Leaf A', 'rack_code': 'A01', 'status': 'pending'}],
        'summary': {'total': 1, 'counts': {'pending': 1}, 'all_complete': False, 'blocking_count': 1},
    })


def handle_device_access(route):
    fulfill_json(route, {'records': [{
        'device_id': 'sw-1', 'device_name': 'Leaf A', 'device_kind': 'switch', 'rack_code': 'A01', 'unit_no': '1',
        'sn': 'SN-LEAF-A', 'mgmt_ip': '', 'oob_ip': '', 'login_protocol': '', 'port': '', 'username': '',
        'auth_method': '', 'credential_ref': '', 'connectivity_status': 'pending', 'auth_status': 'pending', 'collect_status': 'pending',
    }], 'summary': {'total': 1, 'all_passed': False, 'failed_count': 1}})


def handle_login_checks(route):
    # Intentionally returns empty records like a minimal mock; UI must not wipe device-access records.
    fulfill_json(route, {'records': [], 'summary': {'total': 1, 'all_passed': False, 'failed_count': 1, 'counts': {'pending': 1, 'pass': 0, 'fail': 0}}})


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1500, 'height': 1100}, reduced_motion='reduce')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('nf_project', JSON.stringify({userId: 'u1', project: {id: 'p1', name: 'AL03'}}));")
    page.route('**/api/v1/auth/me', lambda r: fulfill_json(r, {'user': admin, 'csrf_token': 'tok', 'permissions': perms}))
    page.route('**/api/v1/permissions', handle_permissions)
    page.route('**/api/v1/permissions/grants', handle_permissions)
    page.route('**/api/v1/permissions/grants/*', handle_grant_delete)
    page.route('**/api/v1/users**', lambda r: fulfill_json(r, {'items': [
        {'id': 'u1', 'username': 'admin', 'display_name': 'Admin', 'roles': ['admin'], 'status': 'active'},
        {'id': 'u2', 'username': 'builder', 'display_name': '实施工程师', 'roles': ['viewer'], 'status': 'active'},
    ], 'total': 2}))
    page.route('**/api/v1/ops/projects', handle_projects)
    page.route('**/api/v1/ops/topology-guide**', handle_topology)
    page.route('**/api/v1/ops/alerts/summary**', handle_summary)
    page.route('**/api/v1/ops/alerts?**', handle_alerts)
    page.route('**/api/v1/ops/monitor', lambda r: fulfill_json(r, {'configured': False, 'api_configured': False, 'status': 'deferred'}))
    page.route('**/api/v1/projects/p1/project-versions/pv2', handle_version_detail)
    page.route('**/api/v1/projects/p1/project-versions', handle_versions)
    page.route('**/api/v1/connection-revisions/rev1/implementation', handle_implementation)
    page.route('**/api/v1/connection-revisions/rev1/implementation/import.xlsx**', handle_impl_import)
    page.route('**/api/v1/connection-revisions/rev1/deployment-tasks/generate', handle_task_generate)
    page.route('**/api/v1/connection-revisions/rev1/deployment-tasks', handle_tasks)
    page.route('**/api/v1/connection-revisions/rev1/device-access', handle_device_access)
    page.route('**/api/v1/connection-revisions/rev1/login-checks', handle_login_checks)

    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => NF.auth && NF.auth.isAuthenticated && NF.auth.isAuthenticated()')
    page.wait_for_timeout(350)

    # 1) PART 4 ops dashboard: KPI + trend + room filter.
    page.click('[data-workspace="ops"]')
    page.wait_for_selector('.oa-kpis article')
    assert page.locator('.oa-kpis article').count() == 4
    assert page.locator('.oa-trend-col').count() == 2, 'trend chart should render daily buckets'
    assert page.locator('.oa-alerts-card tbody tr').count() == 2
    room_options = page.locator('[data-oa-room] option').all_inner_texts()
    assert '103' in room_options and '104' in room_options, room_options
    page.select_option('[data-oa-room]', '103')
    page.wait_for_timeout(450)
    room_requests = [url for kind, url in requests if kind in {'alerts', 'summary'} and 'room=103' in url]
    assert room_requests and any('hours=168' in url for kind, url in requests if kind == 'summary')
    assert page.locator('.oa-rack').count() == 1, 'room filter should restrict topology racks'
    assert 'A01' in page.locator('.oa-rack').inner_text()
    ok('Ops dashboard renders KPIs/trend and filters alerts + topology by room')

    # 2) PART 2 project versions panel exposes load-to-Rack; missing BOM snapshot gives actionable error.
    page.click('[data-workspace="rack"]')
    page.wait_for_selector('#projectVersionsPanel:not([hidden])')
    assert page.locator('#projectVersionsPanel [data-pv-action="load-rack"]').count() == 2
    page.locator('#projectVersionsPanel [data-pv-action="load-rack"]').first.click()
    page.wait_for_timeout(450)
    assert '完整 BOM 源快照' in page.locator('#projectVersionsPanel').inner_text()
    ok('Cloud project version panel exposes load-to-Rack with clear missing-snapshot error')

    # 3) PART 3 delivery workflow: project version picker, generate payload, device records preserved.
    page.click('[data-workspace="delivery"]')
    page.wait_for_timeout(200)
    page.evaluate("""() => document.dispatchEvent(new CustomEvent('nf:connection-revision-changed', { detail: {
      revision: { id: 'rev1', status: 'published', revision_no: 1, lock_version: 3, endtable_confirmed_at: '2026-12-25T00:00:00Z' },
      plan: { id: 'plan1' }, document: {
        devices: [{ id: 'sw-1', name: 'Leaf A', kind: 'switch' }, { id: 'sw-2', name: 'Leaf B', kind: 'switch' }],
        ports: [{ id: 'p1', device_id: 'sw-1', name: 'Eth1/1' }, { id: 'p2', device_id: 'sw-2', name: 'Eth1/2' }],
        links: [{ id: 'link-1', name: 'Fabric link', kind: 'switch_interconnect', a: { device_id: 'sw-1', port_id: 'p1' }, b: { device_id: 'sw-2', port_id: 'p2' } }]
      }
    }}))""")
    page.wait_for_selector('#deliveryWorkflowPanel:not([hidden])')
    page.wait_for_selector('[data-dw-device="sw-1"]')
    page.wait_for_selector('[data-dw-impl-link="link-1"]')
    assert page.locator('#projectImplementationPanel').count() == 0, 'legacy implementation panel must not render separately'
    assert '已安装' in page.locator('[data-dw-impl-link="link-1"]').inner_text()
    # Legacy implementation fields are merged into the single deployment panel and save via the implementation lock.
    page.click('[data-dw-impl-link="link-1"] [data-dw-action="edit-impl"]')
    page.wait_for_selector('[data-dw-impl-dialog]')
    page.select_option('[data-dw-impl-dialog] [name="install_status"]', 'verified')
    page.fill('[data-dw-impl-dialog] [name="cable_ref"]', 'CAB-1-UPDATED')
    page.click('[data-dw-impl-dialog] button[type="submit"]')
    page.wait_for_timeout(500)
    assert impl_puts and impl_puts[-1]['expected_lock_version'] == 2, impl_puts
    saved_link = impl_puts[-1]['document']['links']['link-1']
    assert saved_link['install_status'] == 'verified' and saved_link['cable_ref'] == 'CAB-1-UPDATED'
    assert page.locator('[data-dw-impl-dialog]').count() == 0
    assert page.locator('[data-dw-project-version] option').count() == 3
    page.select_option('[data-dw-project-version]', 'pv2')
    page.click('[data-dw-action="generate"]')
    page.wait_for_timeout(450)
    generated = [payload for kind, payload in requests if kind == 'generate']
    assert generated and generated[-1].get('project_version_id') == 'pv2', generated
    assert '匹配资产机架位 1 台' in page.locator('#deliveryWorkflowPanel').inner_text()
    ok('Delivery panel passes selected project version and preserves device-access records')

    # 4) Admin permission grants UI: list, create and delete.
    page.click('[data-workspace="projects"]')
    page.wait_for_selector('#permissionAdminPanel:not([hidden])')
    assert page.locator('[data-pa-grant="g1"]').count() == 1
    page.select_option('[data-pa-form] [name="subject_type"]', 'user')
    page.select_option('[data-pa-form] [name="subject_id"]', 'u2')
    page.select_option('[data-pa-form] [name="permission"]', 'ops:config')
    page.click('[data-pa-form] button[type="submit"]')
    page.wait_for_timeout(500)
    assert any(kind == 'POST' and payload.get('subject_id') == 'u2' and payload.get('permission') == 'ops:config' for kind, payload in grant_payloads), grant_payloads
    assert page.locator('[data-pa-grant="g1"]').count() == 1
    page.click('[data-pa-grant="g1"] [data-pa-action="delete"]')
    page.wait_for_timeout(500)
    assert ('DELETE', 'g1') in grant_payloads, grant_payloads
    assert page.locator('[data-pa-grant="g1"]').count() == 0
    ok('Permission admin panel creates and removes role/user grants with audit-backed API')

    assert not errors, errors
    ok('No JavaScript errors in project versions / delivery / ops / permission admin flows')
    print(f'\n{len(checks)} ops-delivery-workflow checks passed')
    browser.close()
