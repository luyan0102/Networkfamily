"""Run local axe-core checks on the real RoCE/IB views and architecture editor."""
from pathlib import Path
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
import json

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts/accessibility-report.json'
REPORTS = []
OPTIONS = {
    'runOnly': {
        'type': 'tag',
        'values': ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']
    },
    'resultTypes': ['violations', 'incomplete']
}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto('http://127.0.0.1:8765/', wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid')
    page.add_script_tag(path=str(ROOT / 'tests/vendor/axe.min.js'))
    # The over-budget notice must be announced and must not trap keyboard focus.
    page.fill('#racks', '896')
    page.wait_for_timeout(700)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_selector('#ptInvalidNotice:not([hidden])')
    notice_role = page.evaluate("document.getElementById('ptInvalidNotice').getAttribute('role')")
    assert notice_role == 'alert', notice_role
    page.locator('#ptInvalidNotice [data-notice-action="dismiss"]').focus()
    page.keyboard.press('Enter')
    page.wait_for_timeout(300)
    focused_action = page.evaluate("document.activeElement.dataset.action || ''")
    assert focused_action == 'fit', f'focus should return to the toolbar, got {focused_action!r}'
    page.fill('#racks', '112')
    page.wait_for_timeout(700)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_timeout(300)

    version = page.evaluate('axe.version')

    for name in ['roce', 'ib', 'editor', 'physical']:
        if name == 'ib':
            page.click('#networkType [data-value="ib"]')
            page.wait_for_function('() => BOMStudio.getResult().networkType === "ib"')
        elif name == 'editor':
            page.evaluate('BOMArchitectureEditor.open("computeLeaf")')
            page.locator('#architectureDialog').wait_for(state='visible')
        elif name == 'physical':
            if page.locator('#architectureDialog').is_visible():
                page.locator('#architectureDialog [data-close]').first.click()
            page.evaluate('BOMStudio.openPhysicalEditor()')
            page.locator('#ptLinkCount').wait_for(state='visible')
        context = {'editor': '#architectureDialog', 'physical': '#physicalTopology'}.get(name, 'document')
        report = page.evaluate('''async ({options, context}) => {
          const root = context === 'document' ? document : document.querySelector(context);
          return await axe.run(root, options);
        }''', {'options': OPTIONS, 'context': context})
        REPORTS.append({
            'view': name,
            'violations': [{
                'id': item['id'], 'impact': item['impact'], 'help': item['help'], 'helpUrl': item['helpUrl'],
                'nodes': [{'target': node['target'], 'summary': node['failureSummary']} for node in item['nodes']]
            } for item in report['violations']],
            'incomplete': [{'id': item['id'], 'impact': item['impact'], 'help': item['help'], 'nodes': [{'target': node['target'], 'summary': node.get('failureSummary', '')} for node in item.get('nodes', [])]} for item in report['incomplete']]
        })
        print(name, 'violations=', len(report['violations']), 'incomplete=', len(report['incomplete']))
        for item in report['violations']:
            print(' ', item['id'], item['impact'], item['help'])
            for node in item['nodes'][:5]:
                print('   ', node['target'], node['failureSummary'])
    page.evaluate('''() => {
      const dialog = document.getElementById('architectureDialog');
      if (dialog.open) dialog.close();
    }''')
    page.set_viewport_size({'width': 390, 'height': 844})
    report = page.evaluate('(options) => axe.run(document, options)', OPTIONS)
    REPORTS.append({
        'view': 'mobile',
        'violations': [{'id': item['id'], 'impact': item['impact'], 'help': item['help'], 'helpUrl': item['helpUrl'], 'nodes': [{'target': node['target'], 'summary': node['failureSummary']} for node in item['nodes']]} for item in report['violations']],
        'incomplete': [{'id': item['id'], 'impact': item['impact'], 'help': item['help'], 'nodes': [{'target': node['target'], 'summary': node.get('failureSummary', '')} for node in item.get('nodes', [])]} for item in report['incomplete']]
    })
    print('mobile violations=', len(report['violations']), 'incomplete=', len(report['incomplete']))
    for item in report['violations']:
        print(' ', item['id'], item['impact'], item['help'])
    browser.close()

result = {
    'tool': 'axe-core', 'version': version,
    'source': 'https://www.npmjs.com/package/axe-core',
    'checkedAt': datetime.now(timezone.utc).isoformat(),
    'pageErrors': errors,
    'reports': REPORTS
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print('Saved', OUT)
assert not errors, errors
violations = [(report['view'], issue) for report in REPORTS for issue in report['violations']]
assert not violations, f'{len(violations)} accessibility violation(s) found; see {OUT}'
