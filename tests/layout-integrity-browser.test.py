"""End-to-end integrity checks for component authority, placement, import atomicity and BOM adjustments."""
from pathlib import Path
import json
import tempfile

import openpyxl
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
URL = 'http://127.0.0.1:8765/'
OUT = Path(tempfile.mkdtemp(prefix='nf-integrity-'))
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
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)

    # 1. Components are the single source of truth; member/U/power/PDU recalculate together.
    hps = page.evaluate('''() => { const r=RackLayoutStudio.getState().racks.find(x=>x.type==='hps'); return {id:r.id, components:r.components.map(c=>[c.label, c.qty]), member:r.member}; }''')
    check(hps['components'][1][1] == 16 and hps['member'] == 17, 'HPS rack starts with HPS Leaf + 16 HPS servers')
    page.locator(f'#rlRackRows tr[data-rack-id="{hps["id"]}"] td').first.click()
    page.click('[data-layout-action="edit-rack-detail"]')
    page.wait_for_selector('#rlRackDetailDialog[open]')
    qty_inputs = page.locator('#rlRackDetailBody [data-rd-comp-field="qty"]')
    qty_inputs.nth(1).fill('1')
    page.click('[data-layout-action="recalc-rack-u"]')
    page.wait_for_timeout(200)
    page.click('[data-layout-action="save-rack-detail"]')
    page.wait_for_timeout(500)
    hps_after = page.evaluate('''(id) => { const r=RackLayoutStudio.getState().racks.find(x=>x.id===id); const plan=RackULayout.planRack(r,48); return {member:r.member, qty:r.components.reduce((s,c)=>s+Number(c.qty),0), power:r.power, ru:r.ru, pdu:r.pduCapacityKw, items:plan.items.length, placements:plan.placements.length}; }''', hps['id'])
    check(hps_after['qty'] == 2 and hps_after['member'] == 2 and hps_after['power'] == 3.45 and hps_after['ru'] == 4 and hps_after['pdu'] == 21 and hps_after['items'] == 2 and hps_after['placements'] == 2, f'HPS 16→1 recalculates derived member, power, PDU, U positions and placements: {hps_after}')
    check(page.locator('#rlBomDiffStatusRackLayout').inner_text().startswith('发现'), 'component quantity mismatch is caught by RackLayout BOM check')
    page.fill('#rlProjectName', 'component integrity')
    page.click('[data-layout-action="save"]')
    page.wait_for_timeout(300)
    check(page.evaluate('() => !!RackLayoutStudio.getState().recommendation && !RackLayoutStudio.currentProject()'), 'mismatched component edit blocks saving project')

    # 2. Dragging between HAC groups updates real aisle placement and swaps the target slot.
    page.evaluate('() => { if (window.LayoutRecommendation?.clearDraft) LayoutRecommendation.clearDraft(); }')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)
    target = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const g=s.aislePlan.groups.find(x=>x.id==='HAC-02'); const slot=g.rows[0].slots.find(sl=>sl.rack&&sl.rack.type==='gpu'); const t=slot.rack; const source=s.racks.find(r=>r.id==='gpu-001'); return {id:t.id, sourcePayload:JSON.stringify({components:source.components,power:source.power,pdu:source.pduCapacityKw})}; }''')
    src = page.locator('#rlThumb [data-rack-id="gpu-001"]')
    dst = page.locator(f'#rlThumb [data-rack-id="{target["id"]}"]')
    src.scroll_into_view_if_needed()
    dst.scroll_into_view_if_needed()
    a, b = src.bounding_box(), dst.bounding_box()
    page.mouse.move(a['x'] + a['width'] / 2, a['y'] + a['height'] / 2)
    page.mouse.down()
    page.mouse.move(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2, steps=6)
    page.mouse.up()
    page.wait_for_timeout(500)
    drag = page.evaluate('''(targetId) => { const s=RackLayoutStudio.getState(); const loc=(id)=>{ for(const g of s.aislePlan.groups) for(const [ri,row] of g.rows.entries()) for(const [si,sl] of row.slots.entries()) if(sl.rack&&sl.rack.id===id) return {group:g.id,ri,si,code:sl.code,rowId:sl.rack.rowId,pos:sl.rack.position,payload:JSON.stringify({components:sl.rack.components,power:sl.rack.power,pdu:sl.rack.pduCapacityKw})}; return null; }; return {moved:loc('gpu-001'), target:loc(targetId), valid:s.status.valid, errors:s.status.errors.map(e=>e.key)}; }''', target['id'])
    check(drag['moved']['group'] == 'HAC-02' and drag['moved']['code'] == 'C03' and drag['target']['group'] == 'HAC-01' and drag['target']['code'] == 'A03', f'drag cross-HAC updates canonical slots and swaps target: {drag}')
    check(drag['moved']['payload'] == target['sourcePayload'] and drag['valid'], 'drag preserves rack components/power/PDU and keeps layout valid')
    page.click('[data-layout-action="compare-racklayout-bom"]')
    page.wait_for_function('() => document.getElementById("rlBomDiffStatusRackLayout")?.textContent === "BOM 一致"', timeout=15000)
    page.fill('#rlProjectName', 'moved placement project')
    page.click('[data-layout-action="save"]')
    page.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation && !!RackLayoutStudio.currentProject()', timeout=15000)
    saved_id = page.evaluate('() => RackLayoutStudio.currentProject().id')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.evaluate('(id) => RackLayoutStudio.loadProject(id)', saved_id)
    page.wait_for_function('() => RackLayoutStudio.currentProject() && RackLayoutStudio.getState()?.racks.length === 240', timeout=15000)
    restored_drag = page.evaluate("""(targetId) => { const s=RackLayoutStudio.getState(); const loc=(id)=>{ for(const g of s.aislePlan.groups) for(const [ri,row] of g.rows.entries()) for(const [si,sl] of row.slots.entries()) if(sl.rack&&sl.rack.id===id) return {group:g.id,code:sl.code,rowId:sl.rack.rowId,pos:sl.rack.position}; return null; }; return {moved:loc('gpu-001'), target:loc(targetId), valid:s.status.valid, placementLocked:!!s.placement?.locked}; }""", target['id'])
    check(restored_drag['moved']['group'] == 'HAC-02' and restored_drag['moved']['code'] == 'C03' and restored_drag['target']['group'] == 'HAC-01' and restored_drag['target']['code'] == 'A03' and restored_drag['valid'], f'saved/reloaded project preserves moved placement: {restored_drag}')
    page.click('[data-workspace="rack"]')
    page.wait_for_timeout(200)
    with page.expect_download() as moved_download:
        page.click('#rlRackLayoutExcelBar [data-layout-action="download-racklayout-xlsx"]')
    moved_file = OUT / 'moved-racklayout.xlsx'
    moved_download.value.save_as(str(moved_file))
    moved_wb = openpyxl.load_workbook(moved_file, read_only=True)
    header_values = set()
    for sheet in moved_wb.worksheets:
        for row in sheet.iter_rows(min_row=1, max_row=8, values_only=True):
            for value in row:
                if isinstance(value, str):
                    header_values.add(value)
    moved_wb.close()
    check('DH-01-C-03' in header_values and 'DH-01-A-03' in header_values, 'RackLayout Excel exported after move still uses canonical row/rack codes C-03 and A-03')
    # 3. Invalid project JSON import is atomic; valid import is an unsaved project with asset table locked.
    before = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); return {rev:h.source.revision, racks:h.layout.racks.length, first:h.layout.racks[0].id, versions:BomVersions.list().versions.length, project:!!RackLayoutStudio.currentProject()}; }''')
    bad = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); h.dataHall={invalid:true}; return h; }''')
    bad_path = OUT / 'invalid-project.json'
    bad_path.write_text(json.dumps(bad), encoding='utf-8')
    page.set_input_files('#rlImportFile', str(bad_path))
    page.wait_for_timeout(600)
    after_bad = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); return {rev:h.source.revision, racks:h.layout.racks.length, first:h.layout.racks[0].id, versions:BomVersions.list().versions.length, project:!!RackLayoutStudio.currentProject()}; }''')
    check(before == after_bad, f'failed project JSON import leaves existing draft/source untouched: {after_bad}')
    mismatched_hall = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); const layout=h.layout; const rows=(layout.rows||[]).map(r=>({id:String(r.rowId),label:r.label||('Row '+r.rowId),maxRacks:16,zone:'推荐'})); h.dataHall={schema:'aolani.data-hall/v1',metadata:{version:1,surveyBy:'tester',surveyDate:'2026-12-21'},identity:{name:'Test Hall',site:'S',hallId:'REC-GB300'},space:{widthMm:24000,depthMm:2000,aisleMm:1500,maxRacksPerRow:16},rack:{ru:48,widthMm:600,depthMm:1200},rows,utilities:{itPowerMw:100,coolingMw:25,redundancy:'N+1',notes:''},evidence:{source:'site-survey',confirmedBy:'tester',note:'ok'}}; return h; }''')
    mismatched_path = OUT / 'mismatched-hall-depth.json'
    mismatched_path.write_text(json.dumps(mismatched_hall), encoding='utf-8')
    page.set_input_files('#rlImportFile', str(mismatched_path))
    page.wait_for_timeout(700)
    after_mismatch = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); return {rev:h.source.revision, racks:h.layout.racks.length, first:h.layout.racks[0].id, versions:BomVersions.list().versions.length, project:!!RackLayoutStudio.currentProject(), toast:document.getElementById('toast').textContent}; }''')
    check(after_mismatch['rev'] == before['rev'] and after_mismatch['racks'] == before['racks'] and after_mismatch['versions'] == before['versions'] and after_mismatch['project'] == before['project'] and 'Data Hall' in after_mismatch['toast'], f'import rejects real Hall dimension mismatch atomically: {after_mismatch}')

    custom = page.evaluate('''() => { const h=RackLayoutStudio.getHandoff(); const id='机柜/01 A'; const g=h.layout.aislePlan.groups.find(x=>x.id==='HAC-01'); const slot=g.rows[0].slots.find(sl=>sl.rack&&sl.rack.id==='gpu-001'); if(slot) slot.rack.id=id; const rack=h.layout.racks.find(r=>r.id==='gpu-001'); if(rack) rack.id=id; h.projectId='fake-existing-project'; return h; }''')
    custom_path = OUT / 'custom-id-project.json'
    custom_path.write_text(json.dumps(custom), encoding='utf-8')
    page.set_input_files('#rlImportFile', str(custom_path))
    page.wait_for_timeout(1000)
    imported = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const el=document.querySelector('#rlThumb [data-rack-id="机柜/01 A"]'); return {hasRaw:!!el, exists:s.racks.some(r=>r.id==='机柜/01 A'), valid:s.status.valid, project:RackLayoutStudio.currentProject(), assetDisabled:document.querySelector('#rlAssetRegisterBar [data-layout-action="download-assets-xlsx"]').disabled}; }''')
    check(imported['hasRaw'] and imported['exists'] and imported['valid'], f'custom rack ID with slash/space/Chinese renders and remains addressable: {imported}')
    page.locator('#rlThumb [data-rack-id="机柜/01 A"]').click()
    page.wait_for_timeout(300)
    selected = page.evaluate('''() => ({thumb:document.querySelector('#rlThumb .ha-rack.is-selected')?.dataset.rackId, row:document.querySelector('#rlRackRows tr.selected')?.dataset.rackId})''')
    check(selected == {'thumb': '机柜/01 A', 'row': '机柜/01 A'}, f'custom rack ID selects correctly in thumb and detail table: {selected}')
    check(imported['project'] is None and imported['assetDisabled'], 'imported JSON is marked unsaved and cannot open asset table')

    # 4. BOM adjustment regenerates BOM, stats, revision and recommendation layout consistently.
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)
    base = page.evaluate('() => { const r=BOMStudio.getResult(); return {rev:r.revision, leaves:r.compute.leaves, bomLines:r.bom.items.length, statsSwitch:r.stats.totalSwitchCount}; }')
    with page.expect_download() as adjustment_download:
        page.locator('[data-layout-action="download-bom-adjust-xlsx"]:visible').click()
    adjustment_file = OUT / 'bom-adjust.xlsx'
    adjustment_download.value.save_as(str(adjustment_file))
    wb = openpyxl.load_workbook(adjustment_file)
    ws = wb['BOM调整']
    columns = {str(cell.value): index + 1 for index, cell in enumerate(ws[1])}
    for row_index in range(2, ws.max_row + 1):
        if str(ws.cell(row_index, columns['category']).value) == 'compute_leaf':
            ws.cell(row_index, columns['qty']).value = base['leaves'] - 4
    wb.save(adjustment_file)
    page.locator('[data-bom-adjust-input]').last.set_input_files(str(adjustment_file))
    page.wait_for_timeout(1500)
    adjusted = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const list=BomVersions.list().versions; const v=list[0]?BomVersions.get(list[0].id):null; const leafRow=v?.result?.bom?.items?.find(i=>/计算 Leaf/.test(i.model)); return {toast:document.getElementById('toast').textContent, origin:v?.origin, rev:v?.generatorRevision, leaves:v?.result?.compute?.leaves, leafQty:leafRow?.qty, statsSwitch:v?.result?.stats?.totalSwitchCount, bomLines:v?.result?.bom?.items?.length, adj:Boolean(v?.result?.adjustmentSignature), stateSpx:s.racks.filter(r=>r.type==='spx').reduce((n,r)=>n+Number(r.member||0),0), positionStatus:document.getElementById('rlBomDiffStatusPosition').textContent, positionResult:document.getElementById('rlBomDiffResultPosition').innerText.slice(0,200)}; }''')
    check(adjusted['origin'] == 'upload-adjust' and adjusted['rev'] == base['rev'] + 1, f'BOM adjustment creates a new revision and frozen version: {adjusted}')
    check(adjusted['leaves'] == base['leaves'] - 4 and adjusted['leafQty'] == base['leaves'] - 4 and adjusted['statsSwitch'] != base['statsSwitch'], 'BOM adjustment rebuilds BOM rows and stats from the recalculated engine result')
    check(adjusted['stateSpx'] == (adjusted['leaves'] or 0) + 128, f'recommendation layout is regenerated from the adjusted BOM: {adjusted}')
    check(adjusted['positionStatus'] == 'BOM 一致', f'first placement BOM check after adjustment uses the new source BOM: {adjusted}')

    # 5. Cloud capture includes association fields, hall_code and stable rack_uid.
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=30000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=20000)
    page.click('[data-layout-action="compare-racklayout-bom"]')
    page.wait_for_function('() => document.getElementById("rlBomDiffStatusRackLayout")?.textContent === "BOM 一致"', timeout=15000)
    page.fill('#rlProjectName', 'capture trip')
    page.click('[data-layout-action="save"]')
    page.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation', timeout=15000)
    captured = page.evaluate('() => CloudPlacement.captureCurrentLayout()')
    check(captured and isinstance(captured.get('data_halls'), list) and captured['racks'] and all(rack.get('rack_uid') for rack in captured['racks']) and all(rack.get('hall_code') for rack in captured['racks']), 'cloud capture includes data_halls, per-rack hall_code and stable rack_uid')
    check('data_hall_id' in captured and 'bom_version_id' in captured, 'cloud capture carries version association fields')

    check(not errors, f'no page JavaScript errors: {errors}')
    print(f'\n{len(checks)} layout integrity browser checks passed')
    browser.close()
