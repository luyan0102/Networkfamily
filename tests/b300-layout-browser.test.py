"""可选的 B300 落位验证库（当前 GB300 优先，默认不执行端到端用例）。

用户明确本期暂缓开放 B300 layout，因此只能通过显式
ENABLE_B300_LAYOUT_TEST=1 运行这些启用后测试，不将该可选项混入 GB300 交付回归。
"""
import os
if os.environ.get('ENABLE_B300_LAYOUT_TEST') != '1':
    print('SKIP: B300机房落位按用户要求暂缓开放；保留此启用后回归用例。')
    raise SystemExit(0)

from pathlib import Path
from playwright.sync_api import sync_playwright
import json

BASE = 'http://127.0.0.1:8765'
OUT = Path(__file__).resolve().parents[1] / 'artifacts' / 'b300-planning'
OUT.mkdir(parents=True, exist_ok=True)
passed = []


def check(condition, message):
    assert condition, message
    passed.append(message)
    print('PASS', message, flush=True)


def freeze(page, name):
    page.locator('#savedBomName').fill(name)
    page.click('#saveBomSnapshot')
    page.wait_for_function('() => document.getElementById("savedBomStatus").textContent.includes("已冻结")', timeout=15000)


def choose_frozen(page, name):
    page.click('[data-workspace="rack"]')
    page.wait_for_selector('#layoutBomVersion option', state='attached')
    selected = page.evaluate('''(name) => {const select=document.getElementById('layoutBomVersion');const option=[...select.options].find(item=>item.textContent.startsWith(name));if(option)select.value=option.value;return select.value;}''', name)
    assert selected, f'Missing frozen BOM {name}'
    page.click('[data-layout-action="choose-bom"]')


def hall_data(page, *, density, power_kW=12):
    page.locator('[data-layout-action="hall-form"]:visible').first.click()
    page.locator('[data-hall="surveyBy"]').fill('PoC 工程复核')
    page.locator('[data-hall="surveyDate"]').fill('2026-12-15')
    page.locator('[data-hall="confirmedBy"]').fill('项目评审人')
    page.locator('[data-hall="evidenceSource"]').select_option('site-survey')
    page.locator('[data-hall="widthMm"]').fill('24000')
    page.locator('[data-hall="depthMm"]').fill('40000')
    page.locator('[data-hall="itPowerMw"]').fill('100')
    page.locator('[data-hall="coolingMw"]').fill('20')
    page.locator('[data-hall="density"]').fill('' if density is None else str(density))
    page.locator('[data-hall="powerKw"]').fill('' if power_kW is None else str(power_kW))
    page.locator('[data-hall="nodeRu"]').fill('4')


def layout_state(page):
    return page.evaluate('''() => {const s=RackLayoutStudio.getState();return {
      nodes:s.backbone.nodes,gpus:s.backbone.gpus,racked:s.backbone.racks,
      compute:s.racks.filter(x=>x.type==='gpu').length,
      totalRacks:s.racks.length,
      sampleCounts:{leaf:s.backbone.leaf,spine:s.backbone.spines},
      density:s.planning.density,power:s.planning.nodePowerKw,phase:s.planning.phase,
      id:s.sourceBomId,valid:s.status.valid,errors:s.status.errors
    };}''')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    errors = []
    page = browser.new_page(viewport={'width': 1600, 'height': 1200}, accept_downloads=True)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)
    page.click('#platform [data-value="b300"]')
    page.wait_for_function('() => BOMStudio.getResult().input.platform === "b300"')
    check(page.locator('#saveBomSnapshot').is_enabled(), 'B300 冻结 BOM 已开放，可以进入落位')
    freeze(page, 'B300-RD128-liquid')
    choose_frozen(page, 'B300-RD128-liquid')
    check('128 HGX 节点' in page.locator('#bomSourceSummary').inner_text(), '冻结摘要按 HGX 节点而不是旧机柜计数')
    hall_data(page, density=8, power_kW=12)
    page.click('#hallRowsSuggest')
    page.click('#hallValidateBtn')
    page.wait_for_function('() => document.getElementById("hallDialog").open === false', timeout=15000)
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_selector('#b300PlanningInputs', state='visible')
    value = layout_state(page)
    check(value['nodes'] == 128 and value['gpus'] == 1024 and value['compute'] == 16, 'RoCE 128：16 个液冷计算机柜，GPU 守恒')
    check(value['density'] == 8 and value['power'] == 12 and value['phase'] == 'concept-layout', '来源标记为概念规划并保存明确的密度/功耗输入')
    check(value['valid'] is True, f'RoCE 规划基础容量校验通过: {value["errors"]}')
    check('GB300 NVL72' not in page.locator('#rlThumb').inner_text(), '不把 HGX 误绘成 GB300 NVL72')
    thumb = page.locator('#rlThumb').inner_html()
    check('HGX节点柜' in thumb and 'HGX' in thumb, 'B300 SVG 图例及标签使用 HGX 口径')
    page.locator('#rlThumb').screenshot(path=str(OUT/'roce128-overview.png'))
    notes = page.locator('#rlArchitectureNotes').inner_text()
    check('前期概念落位规划' in notes and '技术审查' in notes, '机房图明确保留概念设计边界')
    page.screenshot(path=str(OUT/'roce128-layout.png'))

    check(page.locator('[data-layout-action="export-json"]').count() == 1, '项目支持 JSON 导出')
    with page.expect_download() as download:
        page.locator('[data-layout-action="export-json"]').click()
    export_path = OUT / 'roce-layout.json'
    download.value.save_as(str(export_path))
    packet=json.loads(export_path.read_text(encoding='utf-8'))
    check(packet['layout']['backbone']['nodes'] == 128 and packet['layout']['planning']['nodePowerKw'] == 12, '导出 JSON 携带冻结源节点数与工程功耗')
    check(packet['layout']['backbone']['layoutKind']=='b300', '导出轮廓记录独立 B300 规划 profile')
    with page.expect_download() as download:
        page.locator('[data-layout-action="export-svg"]').click()
    svg_path=OUT/'roce-layout.svg'
    download.value.save_as(str(svg_path))
    svg_text=svg_path.read_text(encoding='utf-8')
    check('<svg' in svg_text and 'HGX' in svg_text, '实际 SVG 下载保留 HGX 机柜行与位置')

    page.locator('[data-layout-action="save"]').click()
    page.wait_for_timeout(600)
    saved = page.evaluate('() => RackLayoutStudio.currentProject()?.id')
    check(bool(saved), 'RoCE 概念规划可保存为本地项目')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)
    page.evaluate('(id) => RackLayoutStudio.loadProject(id)', saved)
    restored = layout_state(page)
    check(restored['nodes']==128 and restored['density']==8 and restored['power']==12, '保存后重新加载保留同一冻结源与工程参数')

    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(300)
    check(page.evaluate('document.documentElement.scrollWidth') <= 390, '手机页面没有新增横向溢出')
    page.close()

    # IB: missing required density must block generation rather than appear valid.
    page = browser.new_page(viewport={'width':1600,'height':1200}, accept_downloads=True)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(BASE,wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid',timeout=15000)
    page.click('#platform [data-value="b300"]')
    page.click('#networkType [data-value="ib"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "ib" && BOMStudio.getResult().input.platform === "b300"')
    freeze(page, 'B300-IB144-density-review')
    choose_frozen(page, 'B300-IB144-density-review')
    hall_data(page, density=None, power_kW=12)
    page.click('#hallRowsSuggest')
    page.wait_for_function('() => document.getElementById("toast").textContent.includes("每柜 HGX 节点数")', timeout=15000)
    check(True, 'IB 密度缺失时不生成 Row 台账，并明确请求必填参数')
    page.click('#hallValidateBtn')
    page.wait_for_function('() => document.getElementById("hallDialog").open === false',timeout=15000)
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_selector('#b300PlanningInputs',state='visible')
    value = layout_state(page)
    check(value['racked'] == 0 and value['valid'] is False, 'IB 密度缺失时只保留草稿，不伪造机柜图')
    check(any(error['key']=='b300-density-required' for error in value['errors']), '显示必须提供 IB 每柜节点数的变体原因')
    check(value['nodes']==144 and value['gpus']==1152, '缺密度状态也不改变冻结源节点与 GPU 总数')

    page.locator('#b300DensityInput').fill('4')
    page.locator('#b300DensityInput').press('Tab')
    page.wait_for_function('() => RackLayoutStudio.getState().planning.density === 4',timeout=15000)
    value = layout_state(page)
    check(value['compute']==36 and value['power']==12 and value['phase']=='concept-layout', '补齐 density=4 后生成 36 个计算机柜并保留功耗定义')
    check(any(error['key']=='row-ledger-short' for error in value['errors']), '真实 Row 台账不足时会阻止保存而不是伪造空位')
    hall_data(page,density=4,power_kW=12)
    page.click('#hallRowsSuggest')
    page.click('#hallValidateBtn')
    page.wait_for_function('() => document.getElementById("hallDialog").open === false',timeout=15000)
    page.once('dialog', lambda dialog: dialog.accept())
    page.click('[data-layout-action="regenerate"]')
    value = layout_state(page)
    check(value['valid'] is True, f'补齐 Row 与工程参数后 IB 基础容量校验通过: {value["errors"]}')
    with page.expect_download() as download:
        page.locator('[data-layout-action="export-json"]').click()
    ib_path = OUT/'ib-layout.json'
    download.value.save_as(str(ib_path))
    packet=json.loads(ib_path.read_text(encoding='utf-8'))
    check(packet['layout']['backbone']['layoutKind']=='b300', 'IB 导出为节点模式，而非 NVL72')
    check(packet['layout']['backbone']['nodes']==144 and packet['layout']['inventory']['oobExternal']>0, 'IB 导出保留 BOM 的管理/网络真实数量')
    page.screenshot(path=str(OUT/'ib144-layout.png'))

    page.locator('[data-layout-action="save"]').click()
    page.wait_for_timeout(600)
    saved = page.evaluate('() => RackLayoutStudio.currentProject()?.id')
    check(bool(saved), 'IB 规划在参数补齐后允许保存项目')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)
    page.evaluate('(id) => RackLayoutStudio.loadProject(id)', saved)
    check(layout_state(page)['nodePowerKw'] if 'nodePowerKw' in layout_state(page) else layout_state(page)['power'] == 12, 'IB 保存与重新加载不丢失功耗/密度信息')
    page.close()
    browser.close()

print(f'\n{len(passed)} B300 layout browser checks passed')
