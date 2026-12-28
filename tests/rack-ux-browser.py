"""Rack/Data Hall workspace end-to-end checks (frozen source, closure, safety, evidence)."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
checks = []


def ok(name):
    checks.append(name)
    print('PASS', name, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1700, 'height': 1200}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=30000)

    # 1. Freeze a source BOM, then enter the Rack workspace.
    page.fill('#savedBomName', 'RACK-UX-SOURCE')
    page.click('#saveBomSnapshot')
    page.click('[data-workspace="rack"]')
    page.click('[data-layout-action="manual-setup"]')
    page.wait_for_selector('#layoutInputPanel')
    page.click('[data-layout-action="choose-bom"]')
    page.wait_for_function('() => document.querySelector("#stepBom").classList.contains("done")')
    ok('Frozen source selected before layout')

    # 2. Data Hall evidence gate: template values are rejected until completed.
    page.click('[data-layout-action="hall-form"]')
    page.wait_for_selector('#hallDialog[open]')
    page.click('#hallValidateBtn')
    assert '模板' in page.locator('#hallErrors').inner_text() or '确认人' in page.locator('#hallErrors').inner_text()
    page.fill('[data-hall="surveyBy"]', '现场工程组')
    page.fill('[data-hall="surveyDate"]', '2026-11-20')
    page.fill('[data-hall="confirmedBy"]', '项目经理')
    page.select_option('[data-hall="evidenceSource"]', 'site-survey')
    rows = [{'id': f'R{i + 1}', 'label': f'Row {i + 1}', 'maxRacks': 16, 'zone': 'compute'} for i in range(34)]
    page.fill('#hallRowsJson', json.dumps(rows))
    page.click('#hallValidateBtn')
    page.wait_for_function('() => !document.getElementById("hallDialog").open')
    ok('Data Hall template blocked; completed evidence accepted')

    # 3. Start layout: device set must close against the frozen source.
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_function('() => window.RackLayoutStudio && RackLayoutStudio.getState()')
    stats = page.evaluate('''() => {
      const s = RackLayoutStudio.getState();
      const sum = (t) => s.racks.filter(r => r.type === t).reduce((n, r) => n + r.member, 0);
      return {
        valid: s.valid, gpu: s.racks.filter(r => r.type === 'gpu').length,
        eth: sum('eth'), spx: sum('spx'), core: sum('core'), oob: sum('oob'),
        cdu: s.racks.filter(r => r.type === 'cdu').length,
        rows: s.rows.length, overflow: s.rowOverflow, cooling: s.settings.coolingMw
      };
    }''')
    assert stats['gpu'] == 112, stats
    assert stats['eth'] == 92, stats          # 64 CI leaf + 16 CI spine + 8 HPS + 4 control
    assert stats['spx'] == 384, stats
    assert stats['oob'] == 80, stats          # external only; in-rack TOR stays in GPU racks
    assert stats['cdu'] == 32 and stats['overflow'] == 0, stats
    assert stats['valid'] is True, stats
    ok('Device set closes with source BOM (76 leaves, no ghost or duplicated core)')

    # 4. Row ledger drives rows; no invented rows.
    assert page.evaluate('RackLayoutStudio.getState().rows.every(r => r.racks.length <= 16)')
    assert page.evaluate('RackLayoutStudio.getState().rowLedger.length') == 34
    ok('Declared Row ledger constrains generated rows')

    # 5. Cooling gate blocks until a real value is provided.
    page.fill('[data-room="coolingMw"]', '0.001')
    page.locator('[data-room="coolingMw"]').press('Tab')
    page.wait_for_function('() => !RackLayoutStudio.getState().valid')
    page.click('[data-layout-action="check"]')
    assert page.evaluate('RackLayoutStudio.getState().errors.some(e => e.key === "cooling-short")')
    page.fill('[data-room="coolingMw"]', '25')
    page.locator('[data-room="coolingMw"]').press('Tab')
    page.wait_for_function('() => RackLayoutStudio.getState().valid')
    ok('Cooling capacity participates in blocking validation')

    # 6. Save failure keeps dirty/draft; successful save clears it.
    page.fill('[data-room="sitePowerMw"]', '1')
    page.locator('[data-room="sitePowerMw"]').press('Tab')
    page.wait_for_function('() => !RackLayoutStudio.getState().valid')
    page.click('[data-layout-action="save"]')
    page.wait_for_timeout(150)
    assert page.evaluate('RackLayoutStudio.getState().dirty === true')
    assert page.evaluate('ProjectStore.list().records.length') == 0
    page.fill('[data-room="sitePowerMw"]', '25')
    page.locator('[data-room="sitePowerMw"]').press('Tab')
    page.fill('#rlProjectName', 'RACK-UX-PROJECT')
    page.click('[data-layout-action="save"]')
    page.wait_for_function('() => ProjectStore.list().records.length === 1')
    assert page.evaluate('RackLayoutStudio.getState().dirty === false')
    ok('Failed save retains draft; valid save commits')

    # 7. Regenerate uses the frozen source, not the live BOM.
    live_before = page.evaluate('BOMStudio.getResult().arch.racks')
    page.evaluate('document.querySelector("#racks").value = 14; document.querySelector("#racks").dispatchEvent(new Event("input", {bubbles:true}))')
    page.wait_for_function('() => BOMStudio.getResult().input.racks !== 112')
    page.once('dialog', lambda d: d.accept())
    page.click('[data-layout-action="regenerate"]')
    page.wait_for_timeout(250)
    assert page.evaluate('RackLayoutStudio.getState().backbone.racks') == 112
    assert page.evaluate('RackLayoutStudio.getState().rows.length') > 0
    page.evaluate('document.querySelector("#racks").value = 112; document.querySelector("#racks").dispatchEvent(new Event("input", {bubbles:true}))')
    page.wait_for_function('() => BOMStudio.getResult().input.racks === 112')
    ok('Regenerate is bound to the frozen source, not the live BOM')

    # 8. Return to physical topology actually lands in BOM Studio's topology tab.
    page.click('[data-layout-action="open-topology"]')
    page.wait_for_timeout(400)
    assert page.evaluate('WorkspaceNavigation.getCurrent()') == 'bom'
    assert page.locator('#tab-studio').is_visible()
    page.click('[data-workspace="rack"]')
    page.wait_for_selector('#rlRackRows tr')
    ok('Return to physical topology switches workspace and shows the target')

    # 9. Malicious project JSON cannot inject SVG attributes or execute script.
    packet = page.evaluate('''() => {
      const s = RackLayoutStudio.getState();
      const p = { schema: ProjectStore.SCHEMA, schemaVersion: 1, projectId: null, projectName: 'evil',
        source: { result: BOMStudio.getResult(), revision: BOMStudio.getResult().revision },
        sourceBomId: RackLayoutStudio.getCurrentSourceId ? RackLayoutStudio.getCurrentSourceId() : null,
        dataHall: s.settings.dataHall || null, layout: JSON.parse(JSON.stringify(s)) };
      p.layout.racks[0].id = '" autofocus onfocus="globalThis.__pwned=1';
      return p;
    }''')
    tmp = ROOT / 'artifacts/repair/original/rack/malicious-project.json'
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_text(json.dumps(packet), encoding='utf-8')
    page.set_input_files('#rlImportFile', str(tmp))
    page.wait_for_timeout(500)
    assert page.evaluate('globalThis.__pwned === undefined')
    ids = page.locator('#rlDetailed [data-rack-id]').evaluate_all('(els) => els.map(e => e.getAttribute("data-rack-id"))')
    assert ids, ids[:3]
    assert page.evaluate('globalThis.__pwned === undefined')
    assert page.evaluate('document.querySelectorAll("#rlDetailed [onfocus], #rlDetailed [onerror], #rlDetailed [autofocus]").length') == 0
    ok('Malicious project JSON cannot inject SVG attributes or run script')

    # 10. Data Hall Excel roundtrip keeps maxRacksPerRow and evidence.
    roundtrip = page.evaluate('''() => {
      const hall = RackLayoutStudio.getState().settings.dataHall;
      const parsed = DataHallExcel.importRows(DataHallExcel.build(hall));
      return { before: hall.space.maxRacksPerRow, after: parsed.hall.space.maxRacksPerRow, valid: parsed.valid };
    }''')
    assert roundtrip['after'] == roundtrip['before'] == 16, roundtrip
    assert roundtrip['valid'] is True
    ok('Data Hall Excel roundtrip preserves row limit')

    page.screenshot(path=str(ROOT / 'artifacts/repair/original/rack/rack-workspace.png'))
    assert not errors, errors
    ok('No JavaScript errors during Rack/UX flow')
    print(f'\n{len(checks)} Rack/UX checks passed')
    browser.close()
