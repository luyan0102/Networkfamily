"""End-to-end tests for hierarchical fabric views and custom topology -> BOM."""
from pathlib import Path
from xml.etree import ElementTree
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright
import json

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://127.0.0.1:8765'
passed = []


def check(condition, message):
    assert condition, message
    passed.append(message)
    print('PASS', message, flush=True)


def new_page(browser, errors):
    page = browser.new_page(viewport={'width':1600,'height':1200}, accept_downloads=True)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(BASE, wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    return page


def add_device(page, label, role):
    page.locator('#ptAddNode').click()
    page.locator('#customDeviceForm [name="label"]').fill(label)
    page.locator('#customDeviceForm [name="role"]').fill(role)
    page.locator('#customDeviceSubmit').click()
    page.wait_for_selector('#customDevice', state='hidden')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    errors = []
    page = new_page(browser, errors)
    page.locator('#ptNetworkLayout').click()
    page.wait_for_selector('.pt-ew-detail .pt-detail-switch-section.spine')
    check(page.locator('.pt-ew-detail .pt-detail-switch-section.spine .pt-detail-switch').count() == 128, 'Full 128-device Spine inventory is individually represented')
    check(page.locator('.pt-su-leaf').count() == 16 and page.locator('.pt-rack-card').count() == 7, 'One SU expands its 16 Leaf and 7 racks without duplicating inventory')
    page.select_option('#ptSuSelector', '7')
    check(page.locator('.pt-su-leaf b').first.inner_text() == 'Leaf-97' and page.locator('.pt-rack-card b').first.inner_text() == 'GB300-R043', 'Selecting SU-7 shows the corresponding Leaf and rack identifiers')
    page.evaluate("BOMStudio.applySource({hpsPortForm:'200Gx4', hpsServers:10, appServerGroups:[{form:'100Gx4',qty:24},{form:'200Gx2',qty:8}]})")
    profiles = '\n'.join(page.locator('.pt-server-profile').all_inner_texts())
    check(all(item in profiles for item in ['100G×4','200G×2','4×200G']), 'Different server port forms have separate access views')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#physicalTopology [data-action="material"]').click()
    text = page.locator('#ptMaterialBody').inner_text()
    check('MPO-12' in text and '8192' in text and '源' in text and '目的' in text, 'Clicking a cable reveals module, MPO and endpoint quantities')
    page.keyboard.press('Escape')
    check(not page.locator('#ptMaterialDialog').is_visible(), 'Cable details can be dismissed without changing topology or BOM')
    page.close()

    page = new_page(browser, errors)
    page.locator('#networkType [data-value="custom"]').click()
    page.wait_for_selector('#x6MainCanvas')
    check(page.locator('#ptStencilPanel').is_visible(), 'Custom canvas shows the device template palette (official Stencil plugin)')
    page.wait_for_timeout(400)
    check(page.locator('#ptStencilPanel .x6-node').count() == 3, 'Template palette offers spine/leaf/server drag-out templates')
    add_device(page, 'Custom Spine 01', 'spine')
    add_device(page, 'Custom Leaf 01', 'leaf')
    page.wait_for_function('document.querySelectorAll("#x6MainCanvas .x6-node").length === 2')
    check(page.locator('#x6MainCanvas .x6-node').count() == 2, 'Blank custom design accepts explicit non-NV device specifications')
    page.locator('#ptAddLink').click()
    page.locator('#customLinkNewForm [name="source"]').select_option(label='Custom Leaf 01')
    page.locator('#customLinkNewForm [name="target"]').select_option(label='Custom Spine 01')
    page.locator('#customLinkNewForm [name="count"]').fill('4')
    page.locator('#customLinkNewForm [name="cable"]').select_option('MPO-12/APC SMF')
    page.locator('#customLinkNewSubmit').click()
    page.locator('#physicalTopology [data-action="save"]').click()
    page.wait_for_timeout(200)
    value = page.evaluate('BOMStudio.getResult()')
    check(value['networkType'] == 'custom' and value['stats']['totalSwitchCount'] == 2 and value['stats']['totalOptics'] == 4, 'UI-drawn custom Leaf-Spine generates the actual BOM quantities')
    check('用户自定义' in page.locator('.source-chip').inner_text() and value['revision'] >= 2, 'Custom source is visible and saving increments the project revision')
    revision = value['revision']
    page.locator('#x6MainCanvas').scroll_into_view_if_needed()
    point = page.evaluate('''()=>{const path=document.querySelector('#x6MainCanvas .x6-edge path[stroke-width="10"]');const p=path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM());return {x:p.x,y:p.y};}''')
    page.mouse.click(point['x'], point['y'])
    page.locator('#ptInspector [data-action="edit-link"]').click()
    page.locator('#customLinkEditForm [name="count"]').fill('40')
    page.locator('#customLinkEditSubmit').click()
    check('16' in page.locator('#ptValidation').inner_text() and '20' in page.locator('#ptValidation').inner_text(), 'Custom cage overflow reports the actual 16-port limit and 20-port demand')
    page.locator('#customLinkEditForm button[value="cancel"]').first.click()
    page.locator('#physicalTopology [data-action="save"]').click()
    protection = page.evaluate('({revision:BOMStudio.getResult().revision,optics:BOMStudio.getResult().stats.totalOptics,links:PhysicalTopology._state.graph.links})')
    print('protection evidence', protection, flush=True)
    check(protection['optics'] == 4 and protection['revision'] == revision and len(protection['links']) == 1, 'Invalid custom connection neither destroys links nor overwrites the valid BOM')
    page.close()

    # ---- Canvas-first editing: palette templates, port drag-connect, model-level undo/redo ----
    page = new_page(browser, errors)
    page.locator('#networkType [data-value="custom"]').click()
    page.wait_for_selector('#x6MainCanvas')
    page.wait_for_timeout(400)
    check(page.locator('#ptStencilPanel').is_visible(), 'Custom canvas shows the official Stencil device palette')
    check(page.locator('#ptStencilPanel .x6-node').count() == 3, 'Palette provides spine / leaf / server drag-out templates')

    # -> drag template onto canvas, dialog opens, spec must be user-confirmed
    # （模板面板的 DOM/网格顺序不保证与装载顺序一致，必须按标题文本定位；
    #   画布在长页面下方，先把画布滚入视口，避免拖拽坐标被视口裁剪。）
    page.locator('#x6MainCanvas').scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    template = page.locator('#ptStencilPanel .x6-node:has-text("Spine/Core")')
    template.scroll_into_view_if_needed()
    tpl_box = template.bounding_box()
    canvas_box = page.locator('#x6MainCanvas').bounding_box()
    page.mouse.move(tpl_box['x'] + tpl_box['width'] / 2, tpl_box['y'] + tpl_box['height'] / 2, steps=2)
    page.mouse.down()
    page.mouse.move(canvas_box['x'] + canvas_box['width'] - 320, canvas_box['y'] + 220, steps=15)
    page.mouse.up()
    page.wait_for_selector('#customDevice', state='visible')
    page.locator('#customDeviceForm [name="label"]').fill('Drop Spine')
    page.locator('#customDeviceSubmit').click()
    page.wait_for_selector('#customDevice', state='hidden')
    page.wait_for_function('PhysicalTopology._state.graph.nodes.length === 1')
    first_drop = page.evaluate('(() => { const g = PhysicalTopology._state.graph; const n = g.nodes[0]; return {x: n.x, y: n.y, ports: g.models[n.model].data.count}; })()')
    check(first_drop['ports'] >= 1 and first_drop['x'] > 0 and first_drop['y'] > 0,
          'Palette drop creates the device at the drop point only after the user confirms a real port spec')

    # -> drop a second template, then a third one at the SAME spot: it must be nudged clear
    template2 = page.locator('#ptStencilPanel .x6-node:has-text("服务器 / 端点")')
    tpl2_box = template2.bounding_box()
    drop_x = canvas_box['x'] + 320
    drop_y = canvas_box['y'] + canvas_box['height'] - 160
    page.mouse.move(tpl2_box['x'] + tpl2_box['width'] / 2, tpl2_box['y'] + tpl2_box['height'] / 2, steps=2)
    page.mouse.down()
    page.mouse.move(drop_x, drop_y, steps=15)
    page.mouse.up()
    page.wait_for_selector('#customDevice', state='visible')
    page.locator('#customDeviceForm [name="label"]').fill('Drop Server')
    page.locator('#customDeviceSubmit').click()
    page.wait_for_selector('#customDevice', state='hidden')
    page.wait_for_function('document.querySelectorAll("#x6MainCanvas .x6-node").length === 2')

    leaf_tpl = page.locator('#ptStencilPanel .x6-node:has-text("交换机 · Leaf")')
    leaf_box = leaf_tpl.bounding_box()
    page.mouse.move(leaf_box['x'] + leaf_box['width'] / 2, leaf_box['y'] + leaf_box['height'] / 2, steps=2)
    page.mouse.down()
    page.mouse.move(drop_x, drop_y, steps=15)
    page.mouse.up()
    page.wait_for_selector('#customDevice', state='visible')
    page.locator('#customDeviceForm [name="label"]').fill('Drop Leaf')
    page.locator('#customDeviceSubmit').click()
    page.wait_for_selector('#customDevice', state='hidden')
    page.wait_for_function('document.querySelectorAll("#x6MainCanvas .x6-node").length === 3')
    spread = page.evaluate('''() => {
        const g = PhysicalTopology._state.graph;
        const pts = g.nodes.map(n => ({id: n.id, x: Math.round(n.x), y: Math.round(n.y)}));
        const overlapping = [];
        for (let i = 0; i < pts.length; i += 1)
            for (let j = i + 1; j < pts.length; j += 1)
                if (Math.abs(pts[i].x - pts[j].x) < 262 && Math.abs(pts[i].y - pts[j].y) < 172) overlapping.push([pts[i].id, pts[j].id]);
        return {pts: pts.length, overlapping};
    }''')
    check(spread['pts'] == 3 and not spread['overlapping'],
          'Dropping a template onto an occupied spot nudges the new device clear instead of stacking it')

    # 端口拖线前先把节点带入可视区域，避免在 1200px 视口外向屏幕外发送鼠标事件。
    page.locator('#x6MainCanvas .x6-node').first.evaluate('(el) => el.scrollIntoView({ block: "center", behavior: "instant" })')
    page.wait_for_timeout(300)
    page.locator('#x6MainCanvas').scroll_into_view_if_needed()
    port_drag = page.evaluate('''() => {
        const byLabel = (label) => {
            const modelNode = PhysicalTopology._state.graph.nodes.find(n => n.label === label);
            return [...document.querySelectorAll('#x6MainCanvas .x6-node')]
                .map(n => ({ n, cell: n.getAttribute('data-cell-id') || '' }))
                .find(entry => modelNode && (entry.cell === modelNode.id || entry.cell.endsWith(`/${modelNode.id}`)));
        };
        const targetId = byLabel('Drop Server');
        const spineId = byLabel('Drop Spine');
        const pick = (node, port) => {
            const el = [...node.querySelectorAll('[port]')].find(p => p.getAttribute('port') === port);
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        };
        if (!spineId || !targetId) return { missing: true };
        return { from: pick(spineId.n, 'down'), to: pick(targetId.n, 'up'), spine: spineId.cell, target: targetId.cell };
    }''')
    assert not port_drag.get('missing'), 'port drag anchors not found'
    page.mouse.move(port_drag['from']['x'], port_drag['from']['y'], steps=2)
    page.mouse.down()
    page.mouse.move(port_drag['to']['x'], port_drag['to']['y'], steps=12)
    page.mouse.up()
    page.wait_for_function('PhysicalTopology._state.graph.links.length === 1')
    check(page.locator('#x6MainCanvas .x6-edge').count() == 1, 'Port-to-port drag creates a visible edge backed by a real model link')
    drag_created = page.evaluate('(() => { const l = PhysicalTopology._state.graph.links[0]; return {s: l.source, t: l.target, c: l.count, m: l.mediaId, k: l.kind}; })()')
    check(drag_created['c'] == 1 and drag_created['k'] == 'data' and drag_created['m'], 'Dragged link lands as a 1-count data link with an explicit medium')

    page.keyboard.press('Control+z')
    page.wait_for_function('PhysicalTopology._state.graph.links.length === 0 && document.querySelectorAll("#x6MainCanvas .x6-edge").length === 0')
    check(page.locator('#x6MainCanvas .x6-edge').count() == 0, 'Ctrl+Z removes the canvas-drawn link from model and view')
    page.locator('#ptRedo').click()
    page.wait_for_function('PhysicalTopology._state.graph.links.length === 1 && document.querySelectorAll("#x6MainCanvas .x6-edge").length === 1')
    check(page.locator('#x6MainCanvas .x6-edge').count() == 1, 'Toolbar redo re-applies the link exactly as drawn')
    page.keyboard.press('Control+z')
    page.wait_for_function('PhysicalTopology._state.graph.links.length === 0 && document.querySelectorAll("#x6MainCanvas .x6-edge").length === 0')
    page.keyboard.press('Control+z')
    page.wait_for_function('PhysicalTopology._state.graph.nodes.length === 2 && document.querySelectorAll("#x6MainCanvas .x6-node").length === 2')
    page.keyboard.press('Control+z')
    page.wait_for_function('PhysicalTopology._state.graph.nodes.length === 1 && document.querySelectorAll("#x6MainCanvas .x6-node").length === 1')
    check(page.locator('#x6MainCanvas .x6-node').count() == 1, 'Undo stack walks back through each device creation step without breaking the canvas')
    check(not errors, f'No JavaScript errors in canvas-first custom editing: {errors}')
    page.close()

    # ---- Seed a custom design from the RA calculation snapshot ----
    page = new_page(browser, errors)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_timeout(900)
    snapshot = page.evaluate('TopologyDesigner.raSnapshotInfo()')
    check(snapshot.get('captured', False) and snapshot.get('nodes', 0) == 20 and snapshot.get('links', 0) == 33 and 'SN5610' in snapshot.get('models', []),
          'Opening the RA physical view caches the calculation snapshot (20 devices / 33 links / catalog models)')
    page.once('dialog', lambda d: d.dismiss())
    page.locator('#networkType [data-value="custom"]').click()
    page.wait_for_selector('#x6MainCanvas')
    page.wait_for_timeout(400)
    page.locator('#ptCfgFromResult').click()
    page.wait_for_timeout(800)
    seeded = page.evaluate('''() => ({
        nodes: PhysicalTopology._state.graph.nodes.length,
        links: PhysicalTopology._state.graph.links.length,
        spine: (PhysicalTopology._state.graph.nodes.find(n => n.id === 'compute-spine') || {}).qty,
        leafSpine: (PhysicalTopology._state.graph.links.find(l => l.id === 'leaf-spine') || {}).count,
        derived: Object.values(PhysicalTopology._state.graph.media).filter(m => /RA 快照端点声明/.test(m.label)).map(m => m.id),
        valid: CustomFabric.validateGraph(PhysicalTopology._state.graph).valid,
        canUndo: TopologyDesigner.canUndo(),
        stats: CustomFabric.buildBom(PhysicalTopology._state.graph).stats
    })''')
    check(seeded['nodes'] >= 16 and seeded['links'] >= 10 and seeded['spine'] == 128 and seeded['leafSpine'] == 64,
          'From-current-result converts snapshot equipment and connections into an editable custom graph (spine 128, leaf-spine 64)')
    check(seeded['derived'] and all(('-osfp-' in m or '-qsfp' in m) for m in seeded['derived']),
          'Cross-interface segments migrate as declared derived media, not guessed compatibility')
    check(seeded['valid'] and not seeded['canUndo'], 'Converted graph validates and becomes the fresh undo baseline')
    check(seeded['stats']['totalSwitchCount'] == 786 and seeded['stats']['totalOptics'] == 18280,
          'Converted graph rebuilds switch/optics BOM from model facts (786 switches incl. remapped firewall, 18280 optics)')
    disclosure = page.locator('#ptValidation').inner_text()
    check('已从 RA 计算快照生成可编辑拓扑' in disclosure and '连接未迁移' in disclosure and '管理口预算超限' in disclosure,
          'Non-migratable RA illustrative segments are disclosed by category instead of being written as physical facts')

    # Simplified canvas: identity and quantity only, without changing the BOM model.
    model_before_toggle = page.evaluate('JSON.stringify(PhysicalTopology._state.graph)')
    check(page.evaluate('TopologyDesigner.plainDisplay()') and page.locator('#ptNetworks [data-plain-toggle]').get_attribute('aria-pressed') == 'true',
          'Custom topology defaults to simplified display')
    check(page.evaluate('(() => { const image = document.querySelector("#x6MainCanvas .x6-node image"); const box = image.getBBox(); return box.width === 170 && box.height === 44; })()'),
          'Simplified nodes collapse to a compact role/name/quantity card')
    page.locator('#ptNetworks [data-plain-toggle]').click()
    page.wait_for_function('(() => { const image = document.querySelector("#x6MainCanvas .x6-node image"); return image && image.getBBox().height === 148; })()')
    check(not page.evaluate('TopologyDesigner.plainDisplay()'), 'Detailed front-panel view remains available on demand')
    page.locator('#ptNetworks [data-plain-toggle]').click()
    page.wait_for_function('(() => { const image = document.querySelector("#x6MainCanvas .x6-node image"); return image && image.getBBox().height === 44; })()')
    check(page.evaluate('JSON.stringify(PhysicalTopology._state.graph)') == model_before_toggle and page.evaluate('TopologyDesigner.plainDisplay()'),
          'Switching simplified/detailed display never changes devices, links or BOM inputs')
    check(not errors, f'No JavaScript errors during RA snapshot seeding: {errors}')
    page.close()

    page = new_page(browser, errors)
    page.set_input_files('#ptTopologyImport', str(ROOT/'assets/custom-topology-example.json'))
    page.locator('#physicalTopology [data-action="save"]').click()
    page.wait_for_timeout(200)
    value = page.evaluate('BOMStudio.getResult()')
    check(value['stats']['totalSwitchCount'] == 3 and value['stats']['totalOptics'] == 20 and value['stats']['serverCount'] == 1, 'Imported non-NV redundant fabric produces a machine-generated BOM')
    with page.expect_download() as event:
        page.locator('#physicalTopology [data-action="export-json"]').click()
    event.value.save_as(str(ROOT/'artifacts/custom-designer-test.json'))
    with page.expect_download() as event:
        page.locator('#physicalTopology [data-action="export-svg"]').click()
    event.value.save_as(str(ROOT/'assets/custom-topology.svg'))
    ElementTree.parse(str(ROOT/'assets/custom-topology.svg'))
    recompute = page.evaluate("CustomFabric.buildBom(CustomFabric.normalizeGraph(document.querySelector('body').dataset.none || %%PAYLOAD%%)).stats"
        .replace('%%PAYLOAD%%', json.dumps((ROOT/'artifacts/custom-designer-test.json').read_text())))
    check(recompute['totalSwitchCount'] == 3 and recompute['totalOptics'] == 20, 'Exported topology JSON remains structured, valid and reproducible')
    page.locator('#exportCsvBtn').click()
    with page.expect_download() as event:
        page.locator('[data-excel-lang="zh"]').click()
    event.value.save_as(str(ROOT/'artifacts/custom-designer-test.xlsx'))
    rows = list(load_workbook(ROOT/'artifacts/custom-designer-test.xlsx')['BOM'].iter_rows(values_only=True))
    check(any(3 in row and any('ACME 32Q' in str(v) for v in row if v is not None) for row in rows), 'Excel contains the custom switch quantity, not an RA substitute')
    optics = sum(next(v for v in row if isinstance(v,int)) for row in rows if any('双端口 OSFP' in str(v) for v in row if v is not None))
    cables = sum(next(v for v in row if isinstance(v,int)) for row in rows if any('MPO-8' in str(v) for v in row if v is not None))
    check(optics == 20 and cables == 20, 'Excel retains 20 dual-port modules and 20 chosen MPO cables')
    Path(ROOT/'artifacts/bad-topology.json').write_text('{"schema":"physical-topology-v1","mode":"custom","nodes":[],"links":[],"unknown":true}', encoding='utf-8')
    page.set_input_files('#ptTopologyImport',str(ROOT/'artifacts/bad-topology.json'))
    check('unknown' in page.locator('#ptValidation').inner_text() and page.evaluate('BOMStudio.getResult().stats.totalSwitchCount') == 3, 'Invalid imported schema is rejected without altering the last valid project')
    page.reload(wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    print('before restore',page.evaluate('({type:BOMStudio.getResult().networkType,mode:PhysicalTopology._state.graph?.mode,packet:JSON.parse(localStorage.getItem("aolani.physical-topology.v1:custom")).graph.nodes.length})'),flush=True)
    page.once('dialog',lambda d:d.accept())
    page.locator('#networkType [data-value="custom"]').click()
    page.wait_for_timeout(300)
    print('after restore',page.evaluate('({type:BOMStudio.getResult().networkType,mode:PhysicalTopology._state.graph?.mode,nodes:PhysicalTopology._state.graph?.nodes?.length,validation:document.getElementById("ptValidation").innerText})'),flush=True)
    page.wait_for_selector('#x6MainCanvas .x6-edge')
    check(page.evaluate('PhysicalTopology._state.graph.nodes.length') == 4 and page.evaluate('BOMStudio.getResult().stats.totalOptics') == 20, 'Explicit saved-design restore preserves topology and BOM after reload')
    check(not errors, f'No JavaScript errors across hierarchical/custom tests: {errors}')
    page.close()
    browser.close()

print(f'{len(passed)} hierarchical/custom tests passed')
