"""GB300 BOM -> recommended vertical hot aisles -> single-sheet XLSX -> upload update."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re
import openpyxl

BASE = 'http://127.0.0.1:8765'
OUT = Path(__file__).resolve().parents[1] / 'artifacts' / 'gb300-planning'
OUT.mkdir(parents=True, exist_ok=True)
passed = []


def check(value, text):
    assert value, text
    passed.append(text)
    print('PASS', text, flush=True)


def find_record(ws, code):
    for row in ws.iter_rows():
        for cell in row:
            if str(cell.value or '').strip() == code:
                return {'row': cell.row, 'col': cell.column, 'cells': [ws.cell(cell.row, cell.column + i) for i in range(4)]}
    raise AssertionError(f'code not found: {code}')


def field_values(record):
    return [cell.value for cell in record['cells']]


def set_fields(record, values):
    for cell, value in zip(record['cells'], values):
        cell.value = value


def code_count(ws):
    return sum(1 for row in ws.iter_rows() for cell in row if re.fullmatch(r'[A-Z]\d{2}', str(cell.value or '').strip()))


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1200}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid && window.LayoutRecommendation', timeout=15000)

    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => !document.getElementById("layoutResultView").hidden && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    check(page.locator('#layoutResultView').is_visible() and page.locator('#layoutInputPanel').is_hidden(), '进入 Rack 布局即显示推荐落位（无需先冻结 / 填机房）')
    check('当前 BOM 推荐落位' in page.locator('#rlRecommendationTitle').inner_text(), '页面明确标记为 BOM 推荐落位')
    check('非现场实测' in page.locator('#rlRecommendationSummary').inner_text(), '页面明确标记推荐基线非现场实测')
    preview = page.locator('#rlDetailed')
    html = preview.inner_html()
    check(preview.is_visible() and '热通道' in preview.inner_text(), 'Web 预览里实际可见竖向热通道布局')
    check('机柜编号' in html and '设备信息' in html and '额定功率' in html and 'PDU功率' in html and 'A01' in html and 'GB300 NVL72' in html and '135 kW' in html and '22 kW' in html and 'RD未标注' not in html, '网页机柜四字段分开显示编号、设备信息、额定功率与PDU功率')
    initial = page.evaluate('''() => { const s=RackLayoutStudio.getState(); return {valid:s.status.valid, racks:s.racks.length, gpus:s.racks.filter(r=>r.type==='gpu').length, cdu:s.racks.filter(r=>r.type==='cdu').length, hac:s.aislePlan.groups.filter(g=>g.tier==='hac').length, rows:s.aislePlan.groups.every(g=>g.hasAisle && g.rows.length===2 && g.rows.every(r=>r.slots.length===11)), rec:!!s.recommendation}; }''')
    check(initial == {'valid': True, 'racks': 240, 'gpus': 112, 'cdu': 32, 'hac': 8, 'rows': True, 'rec': True}, f'推荐方案结构与库存正确: {initial}')
    check(not page.locator('[data-layout-action="save"]').is_disabled(), '推荐落位可直接保存为正式项目')
    check(page.locator('#rlBomCheckBar').is_visible() and page.locator('#rlBomDiffStatusPosition').inner_text() == 'BOM 一致' and '机柜落位生成' in page.locator('#rlBomDiffResultPosition').inner_text() and page.locator('#rlBomDiffStatusRackLayout').inner_text() == '待比对', '生成机柜落位后先自动执行机柜落位 BOM 比对并显示一致；RackLayout 比对单独待执行')
    check(page.locator('#rlPlacementExcelBar').is_visible() and page.locator('#rlPlacementExcelBar [data-layout-action="download-layout-xlsx"]').count() == 1 and page.locator('#rlLayoutImport').count() == 1 and '下载推荐落位 Excel' in page.locator('#rlPlacementExcelBar').inner_text() and '上传机柜落位 Excel' in page.locator('#rlPlacementExcelBar').inner_text(), '机柜落位 Excel 下载 / 上传按钮独立放在明细区上方且名称明确')
    page.screenshot(path=str(OUT / 'recommendation-entry.png'))

    with page.expect_download() as download:
        page.click('[data-layout-action="download-layout-xlsx"]')
    original = OUT / 'GB300-recommended-layout.xlsx'
    download.value.save_as(str(original))
    wb = openpyxl.load_workbook(original)
    check(wb.sheetnames == ['竖放布局'], '下载的 Excel 仅保留一张竖放布局表')
    ws = wb['竖放布局']
    header_rows = [row for row in ws.iter_rows(values_only=True) if row[0] == '机柜编号']
    field_headers = ['机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)', '热通道', '机柜编号', '设备信息', '额定功率(kW)', 'PDU功率(kW)']
    check(len(header_rows) == 1 and list(header_rows[0][:9]) == field_headers and list(header_rows[0][10:19]) == field_headers, '每个热通道块保留机柜编号/设备信息/额定功率/PDU功率四字段表头并左右分列 A/B 排')
    check(ws.cell(2, 1).value == 'A01' and ws.cell(2, 6).value == 'B01' and ws.cell(2, 11).value == 'C01' and ws.cell(2, 16).value == 'D01' and ws.cell(3, 1).value == 'A02' and ws.cell(3, 11).value == 'C02', '不同排（A/B/C/D）横向并列，同一排柜位（A01→A02）纵向向下排列')
    vertical_aisles = [r for r in ws.merged_cells.ranges if r.min_col == r.max_col and (r.max_row - r.min_row + 1) == 11]
    check(len(vertical_aisles) == 10 and ws.page_setup.orientation == 'landscape', 'Excel 有 10 个纵向合并的热通道列，纸向为 landscape 以容纳多排横向排列')
    check(sum(1 for row in ws.iter_rows(values_only=True) for value in row if value == '机柜编号') == 20, '每个热通道块都保留左右两列独立字段表头')
    check(code_count(ws) == 220, '竖放布局单元格含 220 个全局唯一柜号（A01…T11）')
    meta_cells = [str(cell.value or '') for row in ws.iter_rows() for cell in row if 'schema aolani.rack-layout-sheet/v3' in str(cell.value or '')]
    check(len(meta_cells) == 1 and 'fingerprint fnv1a-' in meta_cells[0], '竖放布局表包含 schema 与 BOM 指纹')
    check(field_values(find_record(ws, 'A03')) == ['A03', 'GB300 NVL72 ×1', 135, 135], 'A03 四字段分开为编号 / 设备信息 / 额定功率135 / PDU 135（RD MaxP）')
    check(field_values(find_record(ws, 'A01')) == ['A01', 'S0 · SN5610 ×4', 8.8, 24], 'Eth 机柜四字段包含 RD Designed for 24 kW 的 PDU 功率')
    check(field_values(find_record(ws, 'A02'))[3] == 21 and field_values(find_record(ws, 'S01'))[3] == 22 and field_values(find_record(ws, 'R08'))[3] == 22, '低载 OOB 柜 PDU=21kW；HPS 高载柜与东西向 Spine 柜保持22kW')
    check(field_values(find_record(ws, 'A10')) == ['A10', 'GS0 · SN5610 ×8', 17.6, 22], '交换机柜 A10 的设备信息列有具体型号 SN5610')

    # Offline edit in the four-field vertical sheet: swap the four fields of A03 and B03,
    # rename the A03 equipment label and fill its PDU capacity.
    a, b = find_record(ws, 'A03'), find_record(ws, 'B03')
    av, bv = field_values(a), field_values(b)
    set_fields(a, bv)
    set_fields(b, av)
    # Deliberately stale power/PDU cells must be auto-calibrated from the equipment list on upload.
    a['cells'][2].value = 999
    a['cells'][3].value = 999
    edited = OUT / 'GB300-recommendation-edited.xlsx'
    wb.save(edited)

    page.set_input_files('#rlLayoutImport', str(edited))
    page.wait_for_function('() => RackLayoutStudio.getState()?.upload', timeout=20000)
    after = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const g=s.aislePlan.groups.find(x=>x.id==='HAC-01'); return {a3:g.rows[0].slots[2].rack.id,b3:g.rows[1].slots[2].rack.id,b3code:g.rows[1].slots[2].code,label:g.rows[1].slots[2].rack.label,pdu:g.rows[1].slots[2].rack.pduCapacityKw,valid:s.status.valid, rec:!!s.recommendation, upload:s.upload, sameCount:s.racks.length}; }''')
    check(after['a3'] == 'gpu-008' and after['b3'] == 'gpu-001' and after['b3code'] == 'B03', '上传后实际竖放热通道按四字段换位')
    check(page.evaluate("() => { const r=RackLayoutStudio.getState().racks.find(x=>x.id==='gpu-008'); return r.power===135 && r.pduCapacityKw===135; }"), '上传文件中错误的功率/PDU 会按设备清单自动校准（999→135）而不是拦截上传')
    check(after['pdu'] == 135 and after['valid'] and after['rec'] and after['sameCount'] == 240, '上传后 PDU 仍为 RD 标注的 135kW，方案有效且机柜总数不变')
    check(after['upload']['changed'] == 2 and after['upload']['positioned'] == 208, '上传结果报告 208 台机柜、2 项换位变更')
    check('PDU功率' in page.locator('#rlDetailed').inner_html() and '135 kW' in page.locator('#rlDetailed').inner_html() and 'GB300 NVL72 ×1' in page.locator('#rlDetailed').inner_text(), '上传后的换位立即出现在 Web 竖放布局中，设备信息无前缀')
    check('最近上传' in page.locator('#rlRecommendationSummary').inner_text(), '页面显示最近上传文件名提示')
    check(page.locator('#rlBomDiffStatusPosition').inner_text() == 'BOM 一致' and '机柜落位 Excel 上传' in page.locator('#rlBomDiffResultPosition').inner_text() and page.locator('#rlBomDiffStatusRackLayout').inner_text() == '待比对', '机柜落位 Excel 上传成功后更新机柜落位 BOM 比对，并按新落位重新生成 RackLayout（RackLayout 比对待执行）')
    page.screenshot(path=str(OUT / 'recommendation-after-upload.png'))

    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid && window.LayoutRecommendation', timeout=15000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.upload && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    persisted = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const g=s.aislePlan.groups.find(x=>x.id==='HAC-01'); return {a3:g.rows[0].slots[2].rack.id,b3:g.rows[1].slots[2].rack.id,label:g.rows[1].slots[2].rack.label,pdu:g.rows[1].slots[2].rack.pduCapacityKw}; }''')
    check(persisted == {'a3': 'gpu-008', 'b3': 'gpu-001', 'label': 'NVL72 01', 'pdu': 135}, '刷新 Web 页面后仍保留已上传的换位，PDU 仍为 RD 标注')
    check('最近上传' in page.locator('#rlRecommendationSummary').inner_text(), '刷新后仍能看到最近上传文件提示')

    with page.expect_download() as download:
        page.click('[data-layout-action="download-layout-xlsx"]')
    second = OUT / 'GB300-recommendation-after-upload.xlsx'
    download.value.save_as(str(second))
    wb2 = openpyxl.load_workbook(second)
    check(wb2.sheetnames == ['竖放布局'], '再次下载仍只有一张竖放布局表')
    ws2 = wb2['竖放布局']
    check(field_values(find_record(ws2, 'B03')) == ['B03', 'GB300 NVL72 ×1', 135, 135], '再次下载的 B03 设备信息无前缀，PDU 保持 RD 的 135')
    check(field_values(find_record(ws2, 'A03')) == ['A03', 'GB300 NVL72 ×1', 135, 135], '再次下载的新位置保持 A03 = gpu-008（设备信息无前缀）')

    # Removing one rack makes the total placed device list disagree with the BOM and must be rejected.
    before = page.evaluate('() => JSON.stringify(RackLayoutStudio.getState().upload)')
    wb_bad = openpyxl.load_workbook(original)
    bad_ws = wb_bad['竖放布局']
    bad_b = find_record(bad_ws, 'B03')
    set_fields(bad_b, [bad_b['cells'][0].value, '', '', ''])
    invalid = OUT / 'GB300-recommendation-invalid.xlsx'
    wb_bad.save(invalid)
    page.set_input_files('#rlLayoutImport', str(invalid))
    page.wait_for_function('() => document.getElementById("toast").textContent.includes("上传未应用")', timeout=15000)
    toast = page.locator('#toast').inner_text()
    check('落位设备清单与 BOM 不一致' in toast, '删除一台机柜后上传因总BOM与落位设备清单不一致被拒绝')
    check(page.locator('#rlBomDiffStatusPosition').inner_text().startswith('发现') and ('GB300' in page.locator('#rlBomDiffResultPosition').inner_text() or 'NVL72' in page.locator('#rlBomDiffResultPosition').inner_text()), '机柜落位 Excel 上传与 BOM 存在差异时在机柜落位比对阶段列明明细')
    check(page.evaluate('() => JSON.stringify(RackLayoutStudio.getState().upload)') == before, '上传失败不会污染当前已上传的布局')

    # Stale BOM fingerprint in the single-sheet metadata row is rejected.
    wb_old = openpyxl.load_workbook(original)
    ws_old = wb_old['竖放布局']
    for row in ws_old.iter_rows():
        for cell in row:
            if cell.value and 'fingerprint fnv1a-' in str(cell.value):
                cell.value = re.sub(r'fingerprint fnv1a-[0-9a-f]+', 'fingerprint fnv1a-deadbeef', str(cell.value))
    stale = OUT / 'GB300-recommendation-stale.xlsx'
    wb_old.save(stale)
    page.set_input_files('#rlLayoutImport', str(stale))
    page.wait_for_function('() => document.getElementById("toast").textContent.includes("指纹不匹配")', timeout=15000)
    check('BOM' in page.locator('#toast').inner_text() and page.evaluate('() => JSON.stringify(RackLayoutStudio.getState().upload)') == before, '来自不同 BOM 指纹的竖放布局被拒绝且不修改布局')

    # Old formal workflow stays available behind an explicit entry.
    page.click('[data-layout-action="manual-setup"]')
    page.wait_for_function('() => !document.getElementById("layoutInputPanel").hidden')
    check(page.locator('#layoutInputPanel').is_visible() and page.locator('#recommendEntry').is_visible(), '仍可切换到“按真实机房录入”的原有流程')
    page.locator('#recommendEntry [data-layout-action="recommend"]').click()
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=15000)
    check(page.locator('#layoutResultView').is_visible(), '从原流程可一键回到当前 BOM 推荐落位')
    page.once('dialog', lambda dialog: dialog.accept())
    page.click('[data-layout-action="regenerate-recommendation"]')
    page.wait_for_function('() => { const s=RackLayoutStudio.getState(); return s?.recommendation && !s.upload && !s.placement && !s.freePlacement; }', timeout=15000)
    reset = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const g=s.aislePlan.groups.find(x=>x.id==='HAC-01'); return {a3:g.rows[0].slots[2].rack.id,b3:g.rows[1].slots[2].rack.id,label:g.rows[1].slots[2].rack.label,pdu:g.rows[1].slots[2].rack.pduCapacityKw||null}; }''')
    check(reset == {'a3': 'gpu-001', 'b3': 'gpu-008', 'label': 'NVL72 08', 'pdu': 135}, '“重新生成推荐”清理上传草稿并恢复自动推荐（RD PDU 保持 135）')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page.click('[data-workspace="rack"]')
    page.wait_for_function('() => RackLayoutStudio.getState()?.recommendation', timeout=15000)
    check(page.evaluate('() => !RackLayoutStudio.getState()?.upload && !RackLayoutStudio.getState()?.placement && !RackLayoutStudio.getState()?.freePlacement'), '清除草稿后刷新仍回到自动推荐（不复活旧修改）')
    page.click('[data-layout-action="compare-racklayout-bom"]')
    page.wait_for_function('() => document.getElementById("rlBomDiffStatusRackLayout")?.textContent === "BOM 一致"', timeout=15000)
    page.fill('#rlProjectName', 'GB300 NVL72 集群 · 落位项目')
    page.click('[data-layout-action="save"]')
    page.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation', timeout=15000)
    saved = page.evaluate('''() => { const s=RackLayoutStudio.getState(); const p=RackLayoutStudio.currentProject(); return {valid:s.status.valid, name:p?.name, sourceBomId:p?.sourceBomId, hallId:p?.dataHall?.identity?.hallId, hallRows:p?.dataHall?.rows?.length, hasRecommendation:!!s.recommendation, projectCount:ProjectStore.list().records.length}; }''')
    check(saved['valid'] and saved['name'] == 'GB300 NVL72 集群 · 落位项目' and bool(saved['sourceBomId']) and saved['hallId'] == 'REC-GB300' and saved['hallRows'] == 20 and not saved['hasRecommendation'] and saved['projectCount'] >= 1, f'推荐落位固化正式项目：冻结BOM、规划Data Hall 20行、无推荐标记: {saved}')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page.click('[data-workspace="projects"]')
    page.wait_for_selector('#projectList [data-open-project]', timeout=15000)
    check('GB300 NVL72 集群 · 落位项目' in page.locator('#projectList').inner_text(), '项目页列出已保存的落位项目')
    page.locator('#projectList [data-open-project]').first.click()
    page.wait_for_function('() => RackLayoutStudio.currentProject() && !RackLayoutStudio.getState()?.recommendation', timeout=15000)
    reopened = page.evaluate('''() => { const s=RackLayoutStudio.getState(); return {valid:s.status.valid, racks:s.racks.length, gpu:s.racks.filter(r=>r.type==='gpu').length, rec:!!s.recommendation, hall:!!s.settings.dataHall}; }''')
    check(reopened == {'valid': True, 'racks': 240, 'gpu': 112, 'rec': False, 'hall': True}, f'从项目页回载正式项目成功且不丢机柜: {reopened}')
    with page.expect_download() as asset_download:
        page.click('[data-layout-action="download-assets-xlsx"]')
    asset_file = OUT / 'GB300-资产表.xlsx'
    asset_download.value.save_as(str(asset_file))
    asset_wb = openpyxl.load_workbook(asset_file, read_only=True)
    check(asset_wb.sheetnames == ['IDC', 'Building', 'Room', 'Row', 'Rack', 'RackSpace'], '下载资产表为 IDC / Building / Room / Row / Rack / RackSpace 六级机架位信息表')
    idc_rows = list(asset_wb['IDC'].iter_rows(values_only=True))
    room_rows = list(asset_wb['Room'].iter_rows(values_only=True))
    row_rows = list(asset_wb['Row'].iter_rows(values_only=True))
    rack_rows = list(asset_wb['Rack'].iter_rows(values_only=True))
    space_rows = list(asset_wb['RackSpace'].iter_rows(values_only=True))
    check(idc_rows[0] == ('Name', 'Label', 'Category', 'Room Address') and rack_rows[0] == ('IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Rack Label', 'Rack Name', 'State', 'Use State', 'Category', 'Height', 'Electricity', 'Elasticity Rack', 'Elasticity Capacity'), 'IDC / Rack 表头与 GDS 机架位参考模板一致')
    check(len(room_rows) - 1 == 1 and len(row_rows) - 1 == 20 and len(rack_rows) - 1 == 208, f'六级台账层级完整：1 个 Data Hall / 20 行 / 208 个机柜: {len(room_rows)-1}/{len(row_rows)-1}/{len(rack_rows)-1}')
    check(len(space_rows) - 1 > 4000 and space_rows[0] == ('IDC Label', 'Building Label', 'Room Label', 'Row Label', 'Rack Label', 'RackSpace Label', 'Unit No', 'Hpos', 'SN', 'Use State', 'DeviceType', 'Category', 'DeviceType', '网络角色'), 'RackSpace 表头与机架位定义一致并生成逐 U/设备机架位记录')
    gpu_spaces = [r for r in space_rows[1:] if r[12] in ('CTRAY', 'STRAY', 'PWRS', 'NVMS')]
    check(len([r for r in gpu_spaces if r[12] == 'CTRAY']) == 112 * 18 and len([r for r in gpu_spaces if r[12] == 'STRAY']) == 112 * 9, '每个 GB300 机柜生成参考模板定义的 CTRAY/STRAY/PWRS/NVMS 机架位')
    check(all(isinstance(r[6], int) and r[6] > 0 and str(r[5]).startswith(str(r[4]) + '-') for r in space_rows[1:]), 'RackSpace Label 均由 Rack Label + U 位组成且 Unit No 为正整数')
    check(not errors, f'无页面 JavaScript 错误: {errors}')

    # UI: project IDC -> DC1/DC2 -> Room hierarchy with per-Room columns, racks and U height.
    page2 = browser.new_page(viewport={'width': 1600, 'height': 1300}, accept_downloads=True)
    errors2 = []
    page2.on('pageerror', lambda e: errors2.append(str(e)))
    page2.goto(BASE, wait_until='networkidle')
    page2.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page2.click('[data-workspace="rack"]')
    page2.wait_for_function('() => !document.getElementById("layoutResultView").hidden && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    page2.fill('#rlProjectName', '结构化机房测试')
    page2.wait_for_selector('#rlSiteConditionBar:not([hidden])')
    def set_site_room(building_index, room_index, values):
        card = page2.locator('.rl-site-building').nth(building_index).locator('.rl-site-room').nth(room_index)
        for field, value in values.items():
            card.locator(f'[data-site-field="{field}"]').fill(value)
    set_site_room(0, 0, {'name': '101', 'columns': '6', 'racksPerColumn': '30', 'rackUHeight': '60'})
    page2.locator('.rl-site-building').nth(1).locator('[data-layout-action="add-site-room"]').click()
    page2.wait_for_timeout(200)
    set_site_room(1, 0, {'name': '201', 'columns': '14', 'racksPerColumn': '20', 'rackUHeight': '52'})
    page2.click('[data-layout-action="apply-site-conditions"]')
    page2.wait_for_function('() => document.getElementById("rlSiteConditionStatus")?.textContent.includes("满足")', timeout=15000)
    check(page2.locator('.rl-site-building').count() == 2 and page2.locator('.rl-site-building-head strong').all_inner_texts() == ['DC1', 'DC2'], '机房结构 UI 显示 DC1 / DC2 两个 Building 与可编辑 Room 列表')
    site_dist = page2.evaluate('() => RackLayoutStudio.getState().siteCheck.distribution.map(h => [h.buildingName, h.roomName, h.blocks, h.columns, h.racksPerColumn, h.rackUHeight])')
    check(site_dist == [['DC1', '101', 3, 6, 30, 60], ['DC2', '201', 7, 14, 20, 52]], f'按 Room 顺序依次分配热通道块并应用每 Room 列数/柜位/U 高: {site_dist}')
    check(page2.locator('#rlAssetRegisterBar').is_visible() and page2.locator('#rlAssetRegisterBar [data-layout-action="download-assets-xlsx"]').is_disabled() and page2.locator('#rlAssetConfirmStatus').inner_text() == '待保存项目', '推荐落位未保存为项目时：资产表位于底部且下载按钮禁用（不计算资产位置）')
    page2.click('[data-layout-action="compare-racklayout-bom"]')
    page2.wait_for_function('() => document.getElementById("rlBomDiffStatusRackLayout")?.textContent === "BOM 一致"', timeout=15000)
    page2.click('[data-layout-action="save"]')
    page2.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation && !!RackLayoutStudio.currentProject()', timeout=15000)
    page2.wait_for_function('() => !document.querySelector("#rlAssetRegisterBar [data-layout-action=\'download-assets-xlsx\']").disabled', timeout=10000)
    check(page2.locator('#rlAssetConfirmStatus').inner_text() == '已保存项目' and '项目已保存' in page2.locator('#rlAssetRegisterSummary').inner_text(), '保存为项目后资产位置信息才计算并开放下载')
    with page2.expect_download() as site_asset_download:
        page2.click('[data-layout-action="download-assets-xlsx"]')
    site_asset_file = OUT / 'GB300-结构化资产表.xlsx'
    site_asset_download.value.save_as(str(site_asset_file))
    swb = openpyxl.load_workbook(site_asset_file, read_only=True)
    sbuilding = list(swb['Building'].iter_rows(values_only=True))
    sroom = list(swb['Room'].iter_rows(values_only=True))
    srack = list(swb['Rack'].iter_rows(values_only=True))
    sspace = list(swb['RackSpace'].iter_rows(values_only=True))
    check(swb.sheetnames == ['IDC', 'Building', 'Room', 'Row', 'Rack', 'RackSpace'] and len(sbuilding) - 1 == 2 and len(sroom) - 1 == 2 and len(srack) - 1 == 208 and len(sspace) - 1 > 4000, '结构化机房下载资产表包含 2 个 Building / 2 个 Room / 208 个机柜及 RackSpace')
    check(sbuilding[0][0] == 'IDC Label' and sbuilding[1][2] == 'DC1' and sbuilding[2][2] == 'DC2' and sroom[1][3] == '101' and sroom[2][3] == '201', '资产表 Building/Room 名称与页面配置一致')
    room101 = [r for r in srack[1:] if r[2].endswith('_101')]
    room201 = [r for r in srack[1:] if r[2].endswith('_201')]
    check(len(room101) == 66 and all(r[9] in (48, 60) for r in room101) and any(r[9] == 60 for r in room101) and len(room201) == 142 and all(r[9] in (48, 52) for r in room201) and any(r[9] == 52 for r in room201), 'Rack.Height 按 Room 分别应用（GB300 固定 48U，DC1/101 普通柜 60U，DC2/201 普通柜 52U）')

    check(not errors2, f'结构化机房 UI 无页面 JavaScript 错误: {errors2}')

    # UI: add a third DC building (DC3) with its own Room, save as project, then asset table follows.
    page2b = browser.new_page(viewport={'width': 1600, 'height': 1300}, accept_downloads=True)
    errors2b = []
    page2b.on('pageerror', lambda e: errors2b.append(str(e)))
    page2b.goto(BASE, wait_until='networkidle')
    page2b.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page2b.click('[data-workspace="rack"]')
    page2b.wait_for_function('() => !document.getElementById("layoutResultView").hidden && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    page2b.fill('#rlProjectName', '多DC机房测试')
    page2b.wait_for_selector('#rlSiteConditionBar:not([hidden])')
    def set_room2b(building_index, room_index, values):
        card = page2b.locator('.rl-site-building').nth(building_index).locator('.rl-site-room').nth(room_index)
        for field, value in values.items():
            card.locator(f'[data-site-field="{field}"]').fill(value)
    set_room2b(0, 0, {'name': '101', 'columns': '6', 'racksPerColumn': '30', 'rackUHeight': '60'})
    page2b.locator('.rl-site-building').nth(1).locator('[data-layout-action="add-site-room"]').click()
    page2b.wait_for_timeout(200)
    set_room2b(1, 0, {'name': '201', 'columns': '14', 'racksPerColumn': '20', 'rackUHeight': '52'})
    page2b.click('[data-layout-action="add-site-building"]')
    page2b.wait_for_function('() => document.querySelectorAll(".rl-site-building").length === 3', timeout=10000)
    check(page2b.locator('.rl-site-building-head strong').all_inner_texts() == ['DC1', 'DC2', 'DC3'], '可添加第三个 DC（DC3）而不限制只有 DC1/DC2')
    page2b.locator('.rl-site-building').nth(2).locator('[data-layout-action="add-site-room"]').click()
    page2b.wait_for_timeout(200)
    set_room2b(2, 0, {'name': '301', 'columns': '2', 'racksPerColumn': '20', 'rackUHeight': '48'})
    page2b.click('[data-layout-action="apply-site-conditions"]')
    page2b.wait_for_function('() => document.getElementById("rlSiteConditionStatus")?.textContent.includes("满足")', timeout=15000)
    dc_dist = page2b.evaluate('() => RackLayoutStudio.getState().siteCheck.distribution.map(h => [h.buildingName, h.roomName, h.blocks])')
    check(dc_dist == [['DC1', '101', 3], ['DC2', '201', 7], ['DC3', '301', 0]], f'多 DC 按顺序分配热通道块（DC3 可保留空闲容量）: {dc_dist}')
    # RackLayout detail editing in recommendation mode: inline table + inspector, with BOM reconciliation.
    spx_id = page2b.evaluate("() => RackLayoutStudio.getState().racks.find(r => r.type === 'spx').id")
    check(page2b.locator(f'#rlRackRows [data-rack-detail-field="member"]').count() == 0, 'members are read-only derived values; inline member inputs are removed')
    page2b.locator(f'#rlRackRows tr[data-rack-id="{spx_id}"] td').first.click()
    page2b.click('[data-layout-action="edit-rack-detail"]')
    page2b.wait_for_selector('#rlRackDetailDialog[open]')
    spx_qty_inputs = page2b.locator('#rlRackDetailBody [data-rd-comp-field="qty"]')
    spx_original_qty = int(spx_qty_inputs.nth(0).input_value())
    spx_qty_inputs.nth(0).fill('1' if spx_original_qty != 1 else '2')
    page2b.click('[data-layout-action="recalc-rack-u"]')
    page2b.wait_for_timeout(200)
    page2b.click('[data-layout-action="save-rack-detail"]')
    page2b.wait_for_timeout(500)
    spx_components_sum = page2b.evaluate("(id) => { const r=RackLayoutStudio.getState().racks.find(x=>x.id===id); return (r.components||[]).reduce((s,c)=>s+Number(c.qty||0),0); }", spx_id)
    spx_member_now = page2b.evaluate("(id) => RackLayoutStudio.getState().racks.find(x=>x.id===id).member", spx_id)
    check(spx_member_now == spx_components_sum == 1, f'member is derived from edited component list: member={spx_member_now} sum={spx_components_sum}')
    check(page2b.locator('#rlBomDiffStatusRackLayout').inner_text().startswith('发现') and ('与 BOM 不一致' in page2b.locator('#rlBomDiffResultRackLayout').inner_text() or '成员数量' in page2b.locator('#rlBomDiffResultRackLayout').inner_text()) and page2b.locator('#rlBomDiffStatusPosition').inner_text() == 'BOM 一致', '修改 RackLayout 组件数量导致设备数量与 BOM 不一致时自动执行 RackLayout 比对并列出差异，机柜落位比对保持不变')
    page2b.fill('#rlProjectName', '多DC机房测试')
    page2b.click('[data-layout-action="save"]')
    page2b.wait_for_timeout(300)
    check(page2b.evaluate('() => !!RackLayoutStudio.getState().recommendation') and ('差异' in page2b.locator('#toast').inner_text() or 'RackLayout BOM' in page2b.locator('#toast').inner_text()), 'BOM 存在差异时阻止保存项目')
    page2b.click('[data-layout-action="edit-rack-detail"]')
    page2b.wait_for_selector('#rlRackDetailDialog[open]')
    spx_qty_inputs = page2b.locator('#rlRackDetailBody [data-rd-comp-field="qty"]')
    spx_qty_inputs.nth(0).fill(str(spx_original_qty))
    page2b.click('[data-layout-action="recalc-rack-u"]')
    page2b.wait_for_timeout(200)
    page2b.click('[data-layout-action="save-rack-detail"]')
    page2b.wait_for_timeout(500)
    check(page2b.locator('#rlBomDiffStatusRackLayout').inner_text() == 'BOM 一致', '恢复组件数量后 RackLayout BOM 重新一致且 member 由组件自动汇总')
    gpu_id = page2b.evaluate("() => RackLayoutStudio.getState().racks.find(r => r.type === 'gpu').id")
    gpu_power = page2b.locator(f'#rlRackRows [data-rack-detail-field="power"][data-rack-id="{gpu_id}"]')
    gpu_power.fill('99.9')
    gpu_power.dispatch_event('change')
    page2b.wait_for_timeout(500)
    page2b.locator(f'#rlRackRows tr[data-rack-id="{gpu_id}"] td').first.click()
    page2b.fill('[data-rack-field="pduCapacityKw"]', '55.5')
    page2b.locator('[data-rack-field="pduCapacityKw"]').dispatch_event('change')
    page2b.wait_for_timeout(500)
    edited_rack = page2b.evaluate(f"() => {{ const r=RackLayoutStudio.getState().racks.find(r=>r.id==='{gpu_id}'); return {{power:r.power,pdu:r.pduCapacityKw,label:r.label}}; }}")
    check(edited_rack == {'power': 99.9, 'pdu': 55.5, 'label': 'NVL72 01'} and page2b.locator('#rlBomDiffStatusRackLayout').inner_text() == 'BOM 一致' and page2b.locator('#rlBomDiffStatusPosition').inner_text() == 'BOM 一致', 'RackLayout 明细表格与右侧编辑项可修改且重算后不被覆盖；修改后两阶段 BOM 均一致')
    page2b.click('[data-layout-action="save"]')
    page2b.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation && !!RackLayoutStudio.currentProject()', timeout=15000)
    page2b.wait_for_function('() => !document.querySelector("#rlAssetRegisterBar [data-layout-action=\'download-assets-xlsx\']").disabled', timeout=10000)
    with page2b.expect_download() as dc_asset_download:
        page2b.click('[data-layout-action="download-assets-xlsx"]')
    dc_asset_file = OUT / 'GB300-多DC资产表.xlsx'
    dc_asset_download.value.save_as(str(dc_asset_file))
    dcb = openpyxl.load_workbook(dc_asset_file, read_only=True)
    dcb_building = list(dcb['Building'].iter_rows(values_only=True))
    dcb_room = list(dcb['Room'].iter_rows(values_only=True))
    check(len(dcb_building) - 1 == 3 and [r[2] for r in dcb_building[1:]] == ['DC1', 'DC2', 'DC3'] and len(dcb_room) - 1 == 3 and dcb_room[3][3] == '301', '资产表 Building / Room 导出全部 3 个 DC 与 Room')
    dcb_rack = list(dcb['Rack'].iter_rows(values_only=True))
    check(any(r[10] == '99.9kw' for r in dcb_rack[1:]), '保存项目后计算资产表：RackLayout 明细中修改的机柜功率反映到资产表 Electricity')
    check(not errors2b, f'多 DC 机房结构 UI 无页面 JavaScript 错误: {errors2b}')

    # UI: BOM sources distinguish computed vs uploaded, dedupe names, and support deleting unneeded versions.
    page3 = browser.new_page(viewport={'width': 1700, 'height': 1200})
    page3.on('dialog', lambda dialog: dialog.accept())
    errors3 = []
    page3.on('pageerror', lambda e: errors3.append(str(e)))
    page3.goto(BASE, wait_until='networkidle')
    page3.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid && window.BomVersions', timeout=15000)
    page3.fill('#savedBomName', '同名校验BOM')
    page3.click('#saveBomSnapshot')
    page3.wait_for_timeout(150)
    page3.click('#saveBomSnapshot')
    page3.wait_for_timeout(150)
    versions = page3.evaluate('() => BomVersions.list().versions.map(v => [v.name, v.origin, v.originLabel])')
    check(len(versions) == 1 and versions[0] == ['同名校验BOM', 'studio', 'BOM 计算冻结'], f'BOM Studio 连续冻结相同内容/名称不产生重复版本: {versions}')
    page3.click('[data-workspace="rack"]')
    page3.wait_for_function('() => !document.getElementById("layoutResultView").hidden && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    page3.evaluate("() => { BomVersions.create(BOMStudio.getResult(), '同名校验BOM', null, { origin: 'upload-adjust', originDetail: 'adjusted.xlsx' }); RackLayoutStudio.refreshSourceVersions(); BOMSourceHub.refresh(); }")
    page3.wait_for_timeout(200)
    options = page3.locator('#bomSourceHub [data-bsh-source]').all_inner_texts()
    upload_version = page3.evaluate("() => BomVersions.list().versions.find(v => v.origin === 'upload-adjust')")
    check(any('同名校验BOM（2）' in text and '【上传版本】' in text for text in options) and any('同名校验BOM' in text and '【BOM计算】' in text for text in options), f'统一 BOM 来源入口区分【BOM计算】与【上传版本】且同名不同来源自动编号: {options}')
    page3.click(f'#bomSourceHub [data-bsh-source="{upload_version["id"]}"] [data-bsh-action="activate"]')
    page3.wait_for_timeout(500)
    active_text = page3.locator('#bomSourceHub .bsh-active-card').inner_text()
    check('BOM 调整模板' in active_text and 'adjusted.xlsx' in active_text and '【上传版本】' in active_text, f'统一 BOM 来源入口显示上传版本来源与文件说明: {active_text}')
    page3.click(f'#bomSourceHub [data-bsh-source="{upload_version["id"]}"] [data-bsh-action="delete"]')
    page3.wait_for_timeout(800)
    remaining = page3.evaluate('() => BomVersions.list().versions.map(v => [v.name, v.origin])')
    check(remaining == [['同名校验BOM', 'studio']], f'删除不需要的上传 BOM 版本后列表只保留 BOM 计算版本: {remaining}')
    check(not errors3, f'BOM 来源区分/去重/删除 UI 无页面 JavaScript 错误: {errors3}')

    # UI: column cabinet count edit via RackLayout Excel upload, device/U editing, project version history.
    page4 = browser.new_page(viewport={'width': 1700, 'height': 1400}, accept_downloads=True)
    errors4 = []
    page4.on('pageerror', lambda e: errors4.append(str(e)))
    page4.goto(BASE, wait_until='networkidle')
    page4.wait_for_function('() => window.BOMStudio && BOMStudio.getResult()?.valid', timeout=15000)
    page4.click('[data-workspace="rack"]')
    page4.wait_for_function('() => !document.getElementById("layoutResultView").hidden && RackLayoutStudio.getState()?.recommendation', timeout=15000)
    with page4.expect_download() as layout_download:
        page4.click('#rlPlacementExcelBar [data-layout-action="download-layout-xlsx"]')
    col_layout = OUT / 'GB300-columns-edit.xlsx'
    layout_download.value.save_as(str(col_layout))
    wb_col = openpyxl.load_workbook(col_layout)
    ws_col = wb_col['竖放布局']
    check(ws_col.cell(1, 1).value == '机柜编号' and ws_col.cell(2, 1).value == 'A01' and not any(str(cell.value or '').startswith('左列实际机柜数') for row in ws_col.iter_rows() for cell in row), '机柜落位 Excel 已删除顶部块标题行和实际机柜数配置行，直接以字段表头与机柜数据开始')
    page4.set_input_files('#rlLayoutImport', str(col_layout))
    page4.wait_for_function('() => RackLayoutStudio.getState()?.upload', timeout=20000)
    check(page4.locator('#rlBomDiffStatusPosition').inner_text() == 'BOM 一致' and page4.locator('#rlBomDiffStatusRackLayout').inner_text() == '待比对', '上传简化后的机柜落位 Excel：机柜落位 BOM 一致并重建 RackLayout，RackLayout 比对待执行')
    # Stage 2: download RackLayout Excel, edit device list & per-U positions, upload and compare BOM.
    eth_id = page4.evaluate("() => RackLayoutStudio.getState().racks.find(r => r.type === 'eth').id")
    check(not page4.locator('#rlRackLayoutExcelBar [data-layout-action="download-racklayout-xlsx"]').is_disabled() and page4.locator('#rlRackLayoutExcelBar').is_visible(), '机柜落位 BOM 一致后开放 RackLayout Excel 下载 / 上传')
    with page4.expect_download() as rl_download:
        page4.click('#rlRackLayoutExcelBar [data-layout-action="download-racklayout-xlsx"]')
    rl_file = OUT / 'GB300-racklayout-edit.xlsx'
    rl_download.value.save_as(str(rl_file))
    rl_wb = openpyxl.load_workbook(rl_file)
    check('设备清单' not in rl_wb.sheetnames and '说明' not in rl_wb.sheetnames, 'RackLayout Excel 不包含设备清单和说明工作表，仅保留机柜样式排表')
    visual_names = [name for name in rl_wb.sheetnames if re.match(r'^DC1-.*_[A-Z]$', str(name))]
    check(len(visual_names) == len(rl_wb.sheetnames) and len(visual_names) >= 20 and 'DC1-DH-01_A' in visual_names and 'DC1-DH-01_S' in visual_names, f'RackLayout Excel 为每个 Room/排生成机柜样式工作表: {len(visual_names)} 张')
    vis_a = rl_wb['DC1-DH-01_A']
    vis_merges = {str(rng) for rng in vis_a.merged_cells.ranges}
    check('单排连续 Rack Layout' in str(vis_a['A1'].value) and vis_a.freeze_panes == 'B6' and vis_a.sheet_view.showGridLines is False, '机柜样式表冻结窗格 B6、隐藏网格线并带机柜排标题')
    check(vis_a['A6'].value == 48 and vis_a['A53'].value == 1 and vis_a['B5'].value == 'DH-01-A-01' and vis_a['D20'].value == 'CTRAY' and vis_a['B34'].value == 'S0 · SN5610' and 'B34:B35' in vis_merges, f"机柜样式表按 U 位自下而上排列：设备按占U范围合并色块并标识代码（SN5610 / CTRAY 等） A6={vis_a['A6'].value} A53={vis_a['A53'].value} B5={vis_a['B5'].value} D20={vis_a['D20'].value} B34={vis_a['B34'].value} B_merges={sorted(m for m in vis_merges if m.startswith('B'))}")
    check(vis_a['A1'].fill.fill_type and vis_a['A1'].fill.fgColor.rgb == 'FF17324D' and vis_a['D20'].fill.fgColor.rgb == 'FFFFC000' and vis_a['B34'].fill.fgColor.rgb == 'FFA9D18E', '机柜样式表包含标题栏、设备类型颜色与占用 U 位色块')
    vis_s = rl_wb['DC1-DH-01_S']
    check(sum(1 for r in vis_s.iter_rows(min_row=6, max_row=vis_s.max_row) for c in r if isinstance(c.value, str) and '空' in c.value and '机' in c.value and '柜' in c.value) >= 6 and len([x for x in vis_s.merged_cells.ranges if x.min_col > 1 and x.min_row == 6 and x.max_row == vis_s.max_row]) >= 6, '空机柜位在机柜样式表中以灰色合并“空机柜位”列显示')
    # Edit a device block in the visual rack sheet: move eth A01's U21-U22 SN5610 block to U1-U2.
    from copy import copy as copy_style
    b_merges = sorted([rng for rng in vis_a.merged_cells.ranges if rng.min_col == 2 and rng.max_col == 2 and vis_a.cell(rng.min_row, 2).value == 'S0 · SN5610'], key=lambda rng: rng.min_row)
    src_range = b_merges[-1]
    src_top = vis_a.cell(src_range.min_row, 2)
    saved_style = (copy_style(src_top.font), copy_style(src_top.fill), copy_style(src_top.border), copy_style(src_top.alignment))
    vis_a.unmerge_cells(str(src_range))
    for rr in range(src_range.min_row, src_range.max_row + 1):
        vis_a.cell(rr, 2).value = None
    canvas_u = vis_a.max_row - 5
    new_top_row = vis_a.max_row - 1
    vis_a.cell(new_top_row, 2).value = 'S0 · SN5610'
    for rr in (new_top_row, vis_a.max_row):
        cell = vis_a.cell(rr, 2)
        cell.font, cell.fill, cell.border, cell.alignment = saved_style
    vis_a.merge_cells(f'B{new_top_row}:B{vis_a.max_row}')
    rl_wb.save(rl_file)
    page4.set_input_files('#rlRackLayoutImport', str(rl_file))
    page4.wait_for_timeout(1200)
    rl_fixed_state = page4.evaluate(f"() => ({{uStarts: RackLayoutStudio.getState().racks.find(r => r.id === '{eth_id}').uStarts, status: document.querySelector('#rlBomDiffStatusRackLayout').innerText}})")
    check(rl_fixed_state['uStarts'] == [1, 22, 25, 28] and rl_fixed_state['status'] == 'BOM 一致', '机柜样式表中移动 SN5610 设备色块至 U1–U2 后上传：U 位生效且 RackLayout BOM 比对一致')
    page4.fill('#rlProjectName', '列数及版本测试')
    page4.click('[data-layout-action="save"]')
    page4.wait_for_function('() => !RackLayoutStudio.getState()?.recommendation && RackLayoutStudio.currentProject()?.versionNo === 1', timeout=15000)
    page4.wait_for_function('() => !document.querySelector("#rlAssetRegisterBar [data-layout-action=\'download-assets-xlsx\']").disabled', timeout=10000)
    with page4.expect_download() as col_asset_download:
        page4.click('#rlAssetRegisterBar [data-layout-action="download-assets-xlsx"]')
    col_asset = OUT / 'GB300-columns-asset.xlsx'
    col_asset_download.value.save_as(str(col_asset))
    cwb2 = openpyxl.load_workbook(col_asset, read_only=True)
    c_racks = list(cwb2['Rack'].iter_rows(values_only=True))
    check(len(c_racks) - 1 == 208 and not any(r[4].endswith('-A-12') for r in c_racks[1:]), '列机柜数上传后保存项目 v1：资产表 Rack 仍只列实际机柜（208 行），不把空闲柜位列为机柜')
    gpu4_id = page4.evaluate("() => RackLayoutStudio.getState().racks.find(r => r.type === 'gpu').id")
    power4 = page4.locator(f'#rlRackRows [data-rack-detail-field="power"][data-rack-id="{gpu4_id}"]')
    power4.fill('88.8')
    power4.dispatch_event('change')
    page4.wait_for_timeout(400)
    page4.click('[data-layout-action="save"]')
    page4.wait_for_function('() => RackLayoutStudio.currentProject()?.versionNo === 2', timeout=15000)
    versions4 = page4.evaluate('() => ProjectStore.versionHistory(RackLayoutStudio.currentProject().id).map(v => v.versionNo)')
    check(versions4 == [1, 2], f'每次保存生成新版本快照并保留历史版本: {versions4}')
    first_version = page4.evaluate('() => ProjectStore.versionHistory(RackLayoutStudio.currentProject().id).find(v => v.versionNo === 1).versionId')
    page4.select_option('#rlProjectVersionSelect', first_version)
    page4.click('[data-layout-action="load-version"]')
    page4.wait_for_function('() => RackLayoutStudio.currentProject()?.versionNo === 1', timeout=15000)
    restored_power = page4.evaluate(f"() => RackLayoutStudio.getState().racks.find(r => r.id === '{gpu4_id}').power")
    check(restored_power == 135, '可按项目历史版本加载 v1 快照，恢复当时的机柜功率 135')
    latest_version = page4.evaluate('() => ProjectStore.versionHistory(RackLayoutStudio.currentProject().id).find(v => v.versionNo === 2).versionId')
    page4.select_option('#rlProjectVersionSelect', latest_version)
    page4.click('[data-layout-action="load-version"]')
    page4.wait_for_function('() => RackLayoutStudio.currentProject()?.versionNo === 2', timeout=15000)
    check(page4.evaluate(f"() => RackLayoutStudio.getState().racks.find(r => r.id === '{gpu4_id}').power") == 88.8, '加载历史 v2 快照恢复修改后的功率 88.8')

    # Device list & per-U editing with strict BOM reconciliation.
    eth4_id = page4.evaluate("() => RackLayoutStudio.getState().racks.find(r => r.type === 'eth').id")
    page4.locator(f'#rlRackRows tr[data-rack-id="{eth4_id}"] td').first.click()
    page4.click('[data-layout-action="edit-rack-detail"]')
    page4.wait_for_selector('#rlRackDetailDialog[open]')
    comp_qty = page4.locator('#rlRackDetailBody [data-rd-comp-field="qty"]').first
    comp_qty.fill('3')
    page4.click('[data-layout-action="recalc-rack-u"]')
    page4.wait_for_timeout(200)
    page4.click('[data-layout-action="save-rack-detail"]')
    page4.wait_for_timeout(500)
    check(page4.locator('#rlBomDiffStatusRackLayout').inner_text().startswith('发现') and 'SN5610' in page4.locator('#rlBomDiffResultRackLayout').inner_text(), '编辑机柜设备清单数量后与 BOM 严格比对：型号/数量差异被列出')
    page4.click('[data-layout-action="edit-rack-detail"]')
    page4.wait_for_selector('#rlRackDetailDialog[open]')
    page4.locator('#rlRackDetailBody [data-rd-comp-field="qty"]').first.fill('4')
    page4.click('[data-layout-action="recalc-rack-u"]')
    page4.wait_for_timeout(200)
    page4.locator('#rlRackDetailBody [data-rd-u-index="0"]').fill('1')
    page4.click('[data-layout-action="save-rack-detail"]')
    page4.wait_for_timeout(500)
    eth_u = page4.evaluate(f"() => RackLayoutStudio.getState().racks.find(r => r.id === '{eth4_id}').uStarts")
    check(eth_u == [1, 22, 25, 28] and page4.locator('#rlBomDiffStatusRackLayout').inner_text() == 'BOM 一致', f'设备清单修改回 BOM 一致并手动调整逐 U 位（首台起始 U=1）: {eth_u}')
    page4.click('[data-layout-action="save"]')
    page4.wait_for_function('() => RackLayoutStudio.currentProject()?.versionNo === 3', timeout=15000)
    with page4.expect_download() as u_asset_download:
        page4.click('#rlAssetRegisterBar [data-layout-action="download-assets-xlsx"]')
    u_asset = OUT / 'GB300-u-position-asset.xlsx'
    u_asset_download.value.save_as(str(u_asset))
    uwb = openpyxl.load_workbook(u_asset, read_only=True)
    u_spaces = list(uwb['RackSpace'].iter_rows(values_only=True))
    check(any(r[4].endswith('-A-01') and r[6] == 1 and r[12] == 'SN5610' for r in u_spaces[1:]), '逐 U 位修改保存项目 v3 后资产表 RackSpace 反映手动 U 位（A01-01 SN5610）')
    check(not errors4, f'列机柜数 / 明细编辑 / 历史版本 UI 无页面 JavaScript 错误: {errors4}')
    browser.close()

print(f'\n{len(passed)} GB300 recommendation browser checks passed')
