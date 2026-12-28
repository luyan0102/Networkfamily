"""Usable full-screen BOM workspace, including native and in-page fallback modes."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'research' / 'ui-review'
OUT.mkdir(parents=True, exist_ok=True)
checks = []


def check(condition, message):
    assert condition, message
    checks.append(message)
    print('PASS', message, flush=True)


def dimensions(page):
    return page.evaluate('''() => {const c=document.getElementById('bomCard'),b=document.getElementById('bomFullscreenBtn');return {native:document.fullscreenElement?.id || null,modal:c.getAttribute('aria-modal'),expanded:b.getAttribute('aria-expanded'),width:c.clientWidth,height:c.clientHeight,view:innerWidth,vh:innerHeight,table:c.querySelector('.table-wrap').clientHeight,active:document.activeElement.id,doc:document.documentElement.scrollWidth};}''')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width':1600,'height':1000},accept_downloads=True)
    errors = []
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto('http://127.0.0.1:8765/',wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid',timeout=15000)
    page.click('.tab[data-tab="bom"]')
    check(page.is_visible('#bomFullscreenBtn'), 'BOM toolbar provides a dedicated fullscreen control')

    page.click('#bomFullscreenBtn')
    page.wait_for_timeout(350)
    d=dimensions(page)
    check(d['native']=='bomCard','Chrome native fullscreen opens the real BOM card')
    check(d['expanded']=='true' and d['width']==1600 and d['height']==1000,'Fullscreen button/state and full-viewport geometry are synchronized')
    check(d['table']>700,'Existing table grows to fill the viewport instead of remaining a fixed 720px panel')
    check(d['active']=='bomSearch','Focus enters the BOM search input')
    page.screenshot(path=str(OUT/'final-bom-fullscreen.png'))

    page.fill('#bomSearch','SN5610')
    page.locator('#bomBody .group-row').first.click()
    page.keyboard.press('Escape')
    page.wait_for_timeout(350)
    d=dimensions(page)
    check(d['expanded']=='false' and d['active']=='bomFullscreenBtn','Escape exits and restores focus to the fullscreen toggle')
    check(page.input_value('#bomSearch')=='SN5610','Filtering survives native fullscreen entry/exit')
    check(not page.eval_on_selector('#bomCard','el=>el.classList.contains("bom-fullscreen")'),'Exiting restores the in-page card and scroll behavior')

    # Simulate an unavailable API rather than treating the promised API as if
    # it were native fullscreen. This exercises the documented fallback directly.
    page.evaluate('HTMLElement.prototype.requestFullscreen = undefined')
    page.click('#bomFullscreenBtn')
    page.wait_for_timeout(350)
    d=dimensions(page)
    check(d['modal']=='true' and d['native'] is None,'API-unavailable environment falls back to an accessible in-page dialog')
    check(d['width']==1600 and d['height']==1000 and d['table']>700,'Fallback receives the same viewport layout as native fullscreen')

    # Focus must stay in the existing full-screen card's real controls rather
    # than being restored to the top-level navigation shell after every Tab.
    focus_ids = page.evaluate('''() => {const c=document.getElementById('bomCard'),all=[...c.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex="0"]')].filter(el=>el.getClientRects().length && getComputedStyle(el).visibility!=='hidden');return [all[0].id || all[0].dataset.view || all[0].className,all[all.length-1].id || all[all.length-1].className];}''')
    page.evaluate('''() => {const c=document.getElementById('bomCard'),all=[...c.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href],[tabindex="0"]')].filter(el=>el.getClientRects().length && getComputedStyle(el).visibility!=='hidden');all[all.length-1].focus();}''')
    page.keyboard.press('Tab')
    check(page.evaluate(f'document.activeElement.id || document.activeElement.dataset.view || document.activeElement.className') == focus_ids[0], 'Tab wraps from last control to first within fullscreen')
    page.keyboard.press('Shift+Tab')
    check(page.evaluate(f'document.activeElement.id || document.activeElement.dataset.view || document.activeElement.className') == focus_ids[1], 'Shift+Tab wraps back to the last control without leaking focus')
    page.keyboard.press('Escape')
    page.wait_for_timeout(250)
    check(dimensions(page)['expanded']=='false','Escape also exits an in-page fallback')

    page.click('#bomFullscreenBtn')
    page.wait_for_timeout(200)
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(200)
    d=dimensions(page)
    check(d['width']==390 and d['height']==844 and d['doc']==390,'390px fullscreen is responsive without page-level horizontal overflow')
    check(d['table']>450,'Phone keeps more than half of its viewport available for BOM scrolling')
    page.keyboard.press('Escape')
    page.wait_for_timeout(200)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    check(page.locator('#physicalTopology').is_visible(),'BOM fullscreen does not interfere with physical topology navigation')
    check(not errors,f'No JavaScript errors during fullscreen/fallback/mobile flow: {errors}')
    browser.close()

print(f'\n{len(checks)} BOM fullscreen checks passed')
