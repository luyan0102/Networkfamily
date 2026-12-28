"""Current priority: GB300 frozen-BOM -> rack planning -> save / restore."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json

BASE='http://127.0.0.1:8765'
OUT=Path(__file__).resolve().parents[1]/'artifacts'/'gb300-planning'
OUT.mkdir(parents=True,exist_ok=True)
checks=[]


def check(condition, message):
    assert condition, message
    checks.append(message)
    print('PASS',message,flush=True)


with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    page=browser.new_page(viewport={'width':1600,'height':1200},accept_downloads=True)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(BASE,wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult() && BOMStudio.getResult().valid',timeout=15000)
    check(page.evaluate('() => document.querySelector("#platform button.active").dataset.value')=='gb300','GB300 是默认计算平台')
    check(page.locator('#saveBomSnapshot').is_enabled(),'GB300 冻结入口保持开放')

    # Fill and freeze one real GB300 revision.
    page.locator('#savedBomName').fill('GB300-RD112-layout')
    page.click('#saveBomSnapshot')
    page.wait_for_function('() => document.getElementById("savedBomStatus").textContent.includes("已冻结")',timeout=15000)
    check('冻结' in page.locator('#savedBomStatus').inner_text(),'112柜 GB300 BOM 可冻结用于机柜规划')
    page.click('[data-workspace="rack"]')
    page.click('[data-layout-action="manual-setup"]')
    version=page.evaluate('''() => [...document.getElementById('layoutBomVersion').options].find(o=>o.textContent.startsWith('GB300-RD112-layout')).value''')
    page.select_option('#layoutBomVersion',version)
    page.click('[data-layout-action="choose-bom"]')
    check('112' in page.locator('#bomSourceSummary').inner_text(),'Rack 布局选中 GB300 源版本')

    page.locator('[data-layout-action="hall-form"]:visible').first.click()
    for key,value in {
        'surveyBy':'PoC 工程复核','surveyDate':'2026-12-15','confirmedBy':'项目评审人',
        'widthMm':'24000','depthMm':'40000','itPowerMw':'100','coolingMw':'25'
    }.items():page.locator(f'[data-hall="{key}"]').fill(value)
    page.locator('[data-hall="evidenceSource"]').select_option('site-survey')
    page.click('#hallRowsSuggest')
    page.click('#hallValidateBtn')
    page.wait_for_function('() => !document.getElementById("hallDialog").open',timeout=15000)
    page.click('[data-layout-action="start-layout"]')
    page.wait_for_selector('#layoutResultView',state='visible')
    state=page.evaluate('''() => {const r=RackLayoutStudio.getState();return {racks:r.backbone.racks,gpus:r.backbone.gpus,total:r.racks.length,cdus:r.racks.filter(x=>x.type==='cdu').length,valid:r.status.valid,errors:r.status.errors,compute:r.computeSwitchCount};}''')
    check(state['racks']==112 and state['gpus']==8064,'GB300 112柜 / 8,064 GPU 信息正确生成')
    check(state['cdus']==32,'GB300 每 HAC 4 CDU 管理规则保持（8 HAC / 32 CDU）')
    check(state['valid'] is True,f'GB300 真实站点和容量校验通过: {state["errors"]}')
    thumb=page.locator('#rlThumb').inner_html()
    check('GB300' in thumb and 'HAC' in thumb,'缩略图使用 GB300 / HAC 术语，而不是 HGX / SU')
    page.locator('#rlThumb').screenshot(path=str(OUT/'gb300-rack-overview.png'))

    with page.expect_download() as download:
        page.click('[data-layout-action="export-svg"]')
    svg_path=OUT/'gb300-rack-layout.svg'
    download.value.save_as(str(svg_path))
    check('<svg' in svg_path.read_text(encoding='utf-8'),'GB300 SVG 文件可正常下载')

    with page.expect_download() as download:
        page.click('[data-layout-action="export-json"]')
    json_path=OUT/'gb300-rack-layout.json'
    download.value.save_as(str(json_path))
    packet=json.loads(json_path.read_text(encoding='utf-8'))
    check(packet['layout']['backbone']['racks']==112 and packet['layout']['backbone']['gpus']==8064,'导出 JSON 保留 GB300 冻结柜数与 GPU 数')
    check('dataHall' in packet and packet['layout']['inventory']['gpu']==112,'机房输入与库存随项目导出')

    page.click('[data-layout-action="save"]')
    page.wait_for_timeout(600)
    saved=page.evaluate('() => RackLayoutStudio.currentProject()?.id')
    check(bool(saved),'GB300 规划成功保存为本地项目')
    page.reload(wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult() && BOMStudio.getResult().valid',timeout=15000)
    page.evaluate('(id) => RackLayoutStudio.loadProject(id)',saved)
    restored=page.evaluate('() => ({racks:RackLayoutStudio.getState().backbone.racks,gpus:RackLayoutStudio.getState().backbone.gpus,valid:RackLayoutStudio.getState().status.valid})')
    check(restored['racks']==112 and restored['gpus']==8064 and restored['valid'] is True,'GB300 保存后重新加载恢复正确布局和容量校验')
    page.evaluate('WorkspaceNavigation.switchTo("rack")')
    page.wait_for_selector('#layoutResultView',state='visible')
    page.screenshot(path=str(OUT/'gb300-layout-workflow.png'))

    # Explicit scope requested by user: B300 layout may not activate unexpectedly.
    page.evaluate('WorkspaceNavigation.switchTo("bom")')
    page.wait_for_selector('#workspace-bom',state='visible')
    page.click('#platform [data-value="b300"]')
    page.wait_for_function('() => BOMStudio.getResult().input.platform === "b300"')
    check(page.locator('#saveBomSnapshot').is_disabled() and '后续开放' in page.locator('#saveBomSnapshot').inner_text(),'B300 落位入口当前明确暂缓，不会误开放')
    check(not errors,f'无页面 JavaScript 错误: {errors}')
    browser.close()

print(f'\n{len(checks)} GB300 layout browser checks passed')
