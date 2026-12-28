"""Verify recommendation undo/redo also persists the draft used on reload."""
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
checks = []


def check(value, text):
    assert value, text
    checks.append(text)
    print('PASS', text, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(viewport={'width': 1700, 'height': 1400}, accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)

    hps = page.evaluate("() => { const r = RackLayoutStudio.getState().racks.find(x => x.type === 'hps'); return {id: r.id, qty: r.components.find(c => /HPS 服务器/.test(c.label))?.qty}; }")
    check(hps['qty'] == 16, f'HPS rack starts with 16 servers: {hps}')
    page.locator(f'#rlRackRows tr[data-rack-id="{hps["id"]}"] td').first.click()
    page.click('[data-layout-action="edit-rack-detail"]')
    page.wait_for_selector('#rlRackDetailDialog[open]')
    page.locator('#rlRackDetailBody [data-rd-comp-field="qty"]').nth(1).fill('3')
    page.click('[data-layout-action="recalc-rack-u"]')
    page.wait_for_timeout(150)
    page.click('[data-layout-action="save-rack-detail"]')
    page.wait_for_timeout(350)

    def qty_state():
        return page.evaluate('''() => {
            const s = RackLayoutStudio.getState();
            const rack = s.racks.find(x => x.type === 'hps');
            const component = (rack.components || []).find(c => /HPS 服务器/.test(c.label));
            let draft = null;
            try { draft = JSON.parse(localStorage.getItem(LayoutRecommendation.DRAFT_KEY) || 'null'); } catch (e) {}
            const draftRack = draft?.racks?.find(x => x.type === 'hps');
            const draftComponent = (draftRack?.components || []).find(c => /HPS 服务器/.test(c.label));
            return {stateQty: component?.qty, draftQty: draftComponent?.qty};
        }''')

    after_edit = qty_state()
    check(after_edit['stateQty'] == 3 and after_edit['draftQty'] == 3, f'component edit 16 to 3 is written to draft: {after_edit}')
    page.click('#rlUndo')
    page.wait_for_timeout(350)
    after_undo = qty_state()
    check(after_undo['stateQty'] == 16 and after_undo['draftQty'] == 16, f'undo restores 16 in memory and localStorage: {after_undo}')
    page.click('#rlRedo')
    page.wait_for_timeout(350)
    after_redo = qty_state()
    check(after_redo['stateQty'] == 3 and after_redo['draftQty'] == 3, f'redo persists 3 in localStorage: {after_redo}')
    page.click('#rlUndo')
    page.wait_for_timeout(350)
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)
    after_reload = qty_state()
    check(after_reload['stateQty'] == 16 and after_reload['draftQty'] == 16, f'reload keeps the undone 16 rather than stale 3: {after_reload}')
    check(not errors, f'no page JavaScript errors: {errors}')
    print(f'\n{len(checks)} undo draft browser checks passed')
    browser.close()
