from pathlib import Path
from playwright.sync_api import sync_playwright
import json

OUT=Path(__file__).resolve().parents[1]/'artifacts'/'gb300-planning'
OUT.mkdir(parents=True,exist_ok=True)
passed=[]
def check(value,text):
    assert value,text
    passed.append(text)
    print('PASS',text,flush=True)

with sync_playwright() as p:
    b=p.chromium.launch(headless=True)
    page=b.new_page(viewport={'width':1600,'height':1200},accept_downloads=True)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto('http://127.0.0.1:8765',wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult() && BOMStudio.getResult().valid',timeout=15000)
    page.fill('#savedBomName','GB300-hot-aisle-review')
    page.click('#saveBomSnapshot')
    page.wait_for_function('() => document.getElementById("savedBomStatus").textContent.includes("已冻结")')
    page.click('[data-workspace="rack"]')
    page.click('[data-layout-action="manual-setup"]')
    version=page.evaluate('''() => [...document.getElementById('layoutBomVersion').options].find(o=>o.textContent.startsWith('GB300-hot-aisle-review')).value''')
    page.select_option('#layoutBomVersion',version)
    page.wait_for_function("() => !document.querySelector('[data-layout-action=\"choose-bom\"]').disabled", timeout=10000)
    page.click('[data-layout-action="choose-bom"]')
    page.locator('[data-layout-action="hall-form"]:visible').first.click()
    for k,v in {'surveyBy':'PoC','surveyDate':'2026-12-15','confirmedBy':'Reviewer','widthMm':'24000','depthMm':'40000','itPowerMw':'100','coolingMw':'25'}.items():page.locator(f'[data-hall="{k}"]').fill(v)
    page.locator('[data-hall="evidenceSource"]').select_option('site-survey')
    page.click('#hallRowsSuggest')
    page.click('#hallValidateBtn')
    page.wait_for_function('() => !document.getElementById("hallDialog").open')
    page.locator('[data-layout-action="start-layout"]').click()
    page.wait_for_function('() => RackLayoutStudio.getState() && RackLayoutStudio.getState().status.valid')

    shape=page.evaluate('''() => {
      const state=RackLayoutStudio.getState();
      const hac=state.aislePlan.groups.filter(g=>g.tier==='hac');
      return {source:state.racks.length, groups:hac.map(g=>g.rows.map(row=>row.slots.map(s=>({type:s.type,placeholder:!!s.placeholder,id:s.rack?.id||null})))),
        ids:state.aislePlan.groups.flatMap(g=>g.rows.flatMap(row=>row.slots.filter(s=>!s.placeholder).map(s=>s.rack.id))),
        nonCduSource:state.racks.filter(r=>r.type!=='cdu').length,cduSource:state.racks.filter(r=>r.type==='cdu').length,
        cduCounts:hac.map(g=>g.cduCount),
        rowLength:state.aislePlan.rowLength, allRowLens:state.aislePlan.groups.flatMap(g=>g.rows.map(r=>r.slots.length)),
        service:state.aislePlan.groups.filter(g=>g.tier==='service').map(g=>g.label),
        codes:state.aislePlan.groups.map(g=>g.rows.map(r=>r.slots.map(s=>s.code))),
        spine:state.racks.filter(r=>r.type==='spx').flatMap(r=>r.components).reduce((map,p)=>{map[p.label]=(map[p.label]||0)+p.qty;return map;},{}) };
    }''')
    expected_types=['eth','oob',*['gpu']*7,'spx','spx']
    check(all([s['type'] for s in group[0]]==[s['type'] for s in group[1]] and len(group[0])==11 for group in shape['groups']),'每个 HAC 是两条同类、等长的机柜行（每排 11 个机柜位）')
    check(all([s['type'] for s in group[0]]==expected_types for group in shape['groups']),'行内柜序符合 RD Fig.35：Eth/OOB–7×NVL72–2×Sp-X；CDU 不在行内')
    check(all(s['type']!='cdu' for group in shape['groups'] for row in group for s in row) and shape['cduSource']==32 and all(n==4 for n in shape['cduCounts']),'CDU 位置不参与排布，但 4 台/HAC、共 32 台仍保留在库存')
    check(len(shape['ids'])==shape['nonCduSource'] and len(set(shape['ids']))==shape['nonCduSource'],'每一台非 CDU 真实机柜在两条行中保留且唯一')
    check(shape['rowLength']==11 and set(shape['allRowLens'])=={11} and len(shape['allRowLens'])==20,'所有热通道块（含汇聚层、存储、服务器）统一每排 11 个机柜位')
    check(len(shape['service'])==2 and any('汇聚层' in s for s in shape['service']) and any('存储' in s for s in shape['service']),'配套区也按两排热通道展示，含 Core Pod 汇聚层与服务器/存储')
    all_codes=[code for group in shape['codes'] for row in group for code in row]
    check(shape['codes'][0][0]==[f'A{i:02d}' for i in range(1,12)] and shape['codes'][0][1]==[f'B{i:02d}' for i in range(1,12)] and shape['codes'][1][0][0]=='C01' and shape['codes'][-1][1][-1]=='T11' and len(all_codes)==220 and len(set(all_codes))==220, '每台机柜有全局唯一编号（A01…A11 / B01…B11 / 下一块 C/D…），由后端按行列生成')
    check(shape['spine'].get('Spectrum SN5610 · Compute Leaf')==256,'Compute Leaf 合计等于冻结源 256，不按机柜重复分配')
    geo=page.evaluate('''() => {
      const root=document.querySelector('#rlThumb');
      const at=id=>{const r=root.querySelector(`[data-rack-id="${id}"]`).getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
      const first=root.querySelector('[data-ha-group="HAC-01"]');
      const block=first.getBoundingClientRect();
      const leftIds=['eth-161','oob-172','gpu-001','gpu-002','gpu-003','gpu-004','gpu-005','gpu-006','gpu-007','spx-113','spx-121'];
      const rightIds=['eth-169','oob-180','gpu-008','gpu-009','gpu-010','gpu-011','gpu-012','gpu-013','gpu-014','spx-129','spx-137'];
      const left=leftIds.map(at), right=rightIds.map(at);
      const ar=first.querySelector('.ha-aisle--vertical').getBoundingClientRect();
      const cards=[...root.querySelectorAll('.ha-rack')];
      const clipped=cards.filter(el=>el.scrollHeight>el.clientHeight+1 || el.scrollWidth>el.clientWidth+1).length;
      const overlaps=cards.reduce((acc,el,i,a)=>{const r=el.getBoundingClientRect();for(let j=i+1;j<a.length;j++){const q=a[j].getBoundingClientRect(); if(r.left<q.right-1 && q.left<r.right-1 && r.top<q.bottom-1 && q.top<r.bottom-1) acc++;}return acc;},0);
      const gpuCards=cards.filter(el=>el.dataset.rackType==='gpu');
      return {block:{w:block.width,h:block.height}, left,right, aisle:{x:ar.x,y:ar.y,w:ar.width,h:ar.height},
        all:root.querySelectorAll('[data-rack-id]').length, cdu:root.querySelectorAll('[data-rack-type="cdu"]').length, svg:root.querySelectorAll('svg').length,
        cardCount:cards.length, gpuSimple:gpuCards.every(el=>{
          const labels=[...el.querySelectorAll('.ha-field-label')].map(x=>x.textContent.trim());
          const code=el.querySelector('.ha-rack-code')?.textContent.trim()||'';
          const equip=el.querySelector('.ha-rack-equip')?.textContent.trim()||'';
          const rated=el.querySelector('.ha-rack-rated')?.textContent.trim()||'';
          const pdu=el.querySelector('.ha-rack-pdu')?.textContent.trim()||'';
          return JSON.stringify(labels)===JSON.stringify(['机柜编号','设备信息','额定功率','PDU功率']) && /^[A-Z]\\d{2}$/.test(code) && /^SU\d+ · GB300 NVL72 ×1$/.test(equip) && rated==='135 kW' && pdu==='135 kW';
        }),
        overlaps, clipped, aisleText:first.textContent.includes('Hot Aisle Containment')};
    }''')
    check(geo['block']['h']>geo['block']['w'] and all(geo['left'][i]['y']<geo['left'][i+1]['y'] for i in range(10)), '整个热通道块竖放：左侧机柜列从上到下按 RD 柜序排列，整块高大于宽')
    check(max(abs(c['x']-geo['left'][0]['x']) for c in geo['left'])<2 and max(abs(c['y']-r['y']) for c,r in zip(geo['left'],geo['right']))<2 and all(c['x']>geo['aisle']['x']+geo['aisle']['w'] for c in geo['right']), 'A 排（左列）与 B 排（右列）逐行对齐，B 排在热通道右侧')
    check(geo['aisle']['h']>geo['aisle']['w']*5 and geo['left'][0]['right']<=geo['aisle']['x']+1 and geo['right'][0]['x']>=geo['aisle']['x']+geo['aisle']['w']-1 and geo['aisleText'], '热通道是位于两列机柜中间的竖向长条')
    check(geo['all']==shape['nonCduSource'] and geo['cdu']==0 and geo['cardCount']==220,'热通道总览包含全部非 CDU 机柜、显式标出热通道且不渲染 CDU 位置')
    check(geo['svg']==0 and geo['gpuSimple'], '屏幕预览使用原生 HTML/CSS 横卡竖排，机柜编号 / 设备信息 / 额定功率 / PDU功率 四字段分开显示')
    check(geo['overlaps']==0 and geo['clipped']==0,'所有机柜卡片互不重叠，文字未溢出/截断')

    # Click the actual rack card in the vertical hot-aisle HTML view.
    page.locator('#rlDetailed [data-rack-id="gpu-001"]').click()
    page.wait_for_function('() => document.getElementById("rlRackTitle").textContent.includes("gpu-001")')
    detail=page.locator('#rlContents').inner_text()
    check('GB300 NVL72 compute trays' in detail and '18 trays' in detail,'点击 GPU 机柜后能看到 18 个 compute trays 的构成')
    check('GPU（GB300 NVL72）' in detail and 'BF3240' in detail and 'SN2201' in detail,'机柜明细标明 GPU、BF3240 和附带管理口，不混入独立 OOB 柜')
    check('72 GPU' in detail,'GPU 数量从 BOM 保留在机柜内容中')
    page.locator('#rlContents').screenshot(path=str(OUT/'hot-aisle-components.png'))
    page.screenshot(path=str(OUT/'hot-aisle-workspace.png'))

    page.click('[data-layout-action="zoom"]')
    page.wait_for_selector('#rlZoomDialog[open]',state='visible')
    page.wait_for_timeout(200)
    zoom=page.locator('#rlZoomBody').inner_html()
    check('HAC-01' in zoom and '>HAC-02<' not in zoom,'放大图聚焦当前 HAC，避免所有通道挤在一屏')
    page.locator('#rlZoomDialog').screenshot(path=str(OUT/'hot-aisle-detail.png'))
    page.locator('#rlDetailed').screenshot(path=str(OUT/'hot-aisle-overview.png'))
    page.locator('[data-layout-action="close-zoom"]').click()
    page.wait_for_function('() => !document.getElementById("rlZoomDialog").open')

    with page.expect_download() as download: page.click('[data-layout-action="export-svg"]')
    svg_file=OUT/'hot-aisle-layout.svg'
    download.value.save_as(str(svg_file))
    check('热通道' in svg_file.read_text('utf-8') and '机柜编号' in svg_file.read_text('utf-8') and '设备信息' in svg_file.read_text('utf-8') and '额定功率' in svg_file.read_text('utf-8') and 'PDU功率' in svg_file.read_text('utf-8'),'原生 SVG 导出也有四字段标识与热通道')
    with page.expect_download() as download:page.click('[data-layout-action="export-json"]')
    json_file=OUT/'hot-aisle-layout.json'
    download.value.save_as(str(json_file))
    payload=json.loads(json_file.read_text('utf-8'))
    check('aislePlan' in payload['layout'] and payload['layout']['aislePlan']['schema']=='aolani.hot-aisle-plan/v4' and payload['layout']['aislePlan']['rowLength']==11,'项目 JSON 保存统一柜位长度的热通道结构、CDU 不排位置与单个机柜的内容')
    check(all(isinstance(part['qty'],int) and part['qty']>=0 for rack in payload['layout']['racks'] for part in rack.get('components',[])),'保存后的每类内容都有非负整数数量')
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(200)
    if page.evaluate('() => document.documentElement.scrollWidth > window.innerWidth + 1'):
        print('OVERFLOW',page.evaluate('''() => [...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().width>innerWidth+3).slice(0,20).map(e=>({tag:e.tagName,id:e.id,c:String(e.className),w:e.getBoundingClientRect().width,overflow:getComputedStyle(e).overflowX}))'''))
    check(page.evaluate('() => document.documentElement.scrollWidth <= window.innerWidth + 1'),'窄屏不发生整页横向溢出，大图保留容器滚动')
    check(not errors,f'没有 JavaScript 系统错误: {errors}')
    b.close()
print(f'\n{len(passed)} hot-aisle browser checks passed')
