"""End-to-end B300 platform + fabric selection and real export downloads."""
from pathlib import Path
import json
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts' / 'b300' / 'browser'
OUT.mkdir(parents=True, exist_ok=True)
BASE = 'http://127.0.0.1:8765'
checks = []


def check(condition, message):
    assert condition, message
    checks.append(message)
    print('PASS', message, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1200}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)
    check(page.evaluate('() => BOMStudio.getResult().input.platform || "gb300"') == 'gb300', 'GB300 stays the default project')
    check(page.locator('#platform button').count() == 2, 'Two compute platforms are peers')

    page.click('#platform [data-value="b300"]')
    page.wait_for_function('() => BOMStudio.getResult().input.platform === "b300"', timeout=15000)
    value = page.evaluate('''() => {const r=BOMStudio.getResult();return {servers:r.arch.servers,gpus:r.arch.gpus,su:r.arch.su,leaves:r.compute.leaves,spines:r.compute.spines,plane:r.arch.plane,rail:r.input.railGrouping,rack:r.arch.racks,lines:r.bom.items.length};}''')
    check((value['servers'], value['gpus'], value['su'], value['leaves'], value['spines'], value['plane']) == (128,1024,2,32,16,'quad'), 'B300 RoCE 128 nodes = 1024 GPUs, 64-node SU, 32/16 switches')
    assert value['rail'] == 'grouped' and value['rack'] == 16 and value['lines'] > 0
    check('HGX B300 节点数量' in page.locator('#scaleLabel').inner_text() and page.locator('#scaleUnit').inner_text() == '节点', 'Sidebar uses real HGX node units, not NVL72 racks')
    check('NVIS138-NCPRA-B300' in page.locator('.source-chip').get_attribute('title'), 'RoCE source identifier is NVIS138-NCPRA-B300')
    page.click('.tab[data-tab="bom"]')
    page.click('#bomView [data-view="all"]')
    check('HGX B300 NVL8 计算节点' in page.locator('#bomBody').inner_text() and 'NVIDIA GB300 NVL72' not in page.locator('#bomBody').inner_text(), 'All-BOM view carries HGX B300, no NVL72 substitute')
    check(page.locator('#saveBomSnapshot').is_disabled() and '后续开放' in page.locator('#saveBomSnapshot').inner_text(), 'B300 layout activation remains deferred during the GB300-first phase')

    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.wait_for_timeout(500)
    check(page.locator('#physicalTopology [data-action="save"]').is_hidden(), 'B300 topology is RD snapshot, not GB300 editable draft')
    inspector = page.locator('#ptInspector').inner_text()
    check('128 条 200G' in inspector and '4096 条 200G' in inspector and '64' in inspector, 'Inspector distinguishes 200G native and 400G equivalent links')
    check('NV NCP RD GB300 v3' not in inspector, 'Physical property does not claim GB300 RD source')

    page.click('.tab[data-tab="calc"]')
    check('NVIS138-NCPRA-B300' in page.locator('#calcContent').inner_text(), 'Calculation/renderer uses B300 source doc ID')
    page.click('.tab[data-tab="assumptions"]')
    check('媒质' in page.locator('#assumptionsContent').inner_text() or 'AVL' in page.locator('#assumptionsContent').inner_text(), 'B300 BOM marks media/AVL assumptions')

    page.click('#coolingMode')
    page.select_option('#coolingMode','air')
    page.wait_for_function('() => BOMStudio.getResult().arch.racks === 32', timeout=15000)
    check(True, 'RoCE air-cooling is an independent 4-node/rack reference only')
    check(page.evaluate('() => BOMStudio.getResult().arch.servers') == 128, 'Cooling does not change compute-node inputs')
    page.select_option('#railGrouping','isolated')
    page.wait_for_function('() => BOMStudio.getResult().arch.nodesPerSU === 128', timeout=15000)
    check(page.evaluate('() => BOMStudio.getResult().arch.su') == 1, 'Quad rail-isolated uses 128-node SU without doubling switches')

    page.click('#platform [data-value="gb300"]')
    page.wait_for_function('() => BOMStudio.getResult().arch.racks === 112 && BOMStudio.getResult().input.platform === "gb300"', timeout=15000)
    check(page.evaluate('() => BOMStudio.getResult().arch.gpus') == 8064, 'Platform switch restores GB300 112 racks / 8064 GPUs')
    page.click('#platform [data-value="b300"]')
    page.wait_for_function('() => BOMStudio.getResult().input.platform === "b300"', timeout=15000)
    check(page.evaluate('() => BOMStudio.getResult().input.servers') == 128, 'B300 node input is remembered independently, no rack-unit leakage')

    page.click('#networkType [data-value="ib"]')
    page.wait_for_function('() => BOMStudio.getResult().input.platform === "b300" && BOMStudio.getResult().networkType === "ib"', timeout=15000)
    value = page.evaluate('''() => {const r=BOMStudio.getResult();return {servers:r.arch.servers,gpus:r.arch.gpus,su:r.arch.su,leaves:r.compute.leaves,spines:r.compute.spines,rack:r.arch.racks,estimate:r.arch.racksEstimated,model:r.input.switchModel,linked:BOMStudio.getResult().topology};}''')
    check((value['servers'], value['gpus'], value['su'], value['leaves'], value['spines']) == (144,1152,2,16,8), 'B300 IB 144 nodes = 1152 GPUs, 72-node SU, 16/8 switches')
    check(value['rack'] is None and value['estimate'] is False, 'IB does not invent an OEM rack quantity')
    check('RD-12520-001-V4.1' in page.locator('.source-chip').get_attribute('title'), 'IB source is RD-12520-001-V4.1')
    check(page.locator('#switchModel [data-value="Q3401-RD"]').is_visible(), 'IB can choose Q3400-RA / Q3401-RD explicitly')
    page.click('#switchModel [data-value="Q3401-RD"]')
    page.wait_for_function('() => BOMStudio.getResult().input.switchModel === "Q3401-RD"', timeout=15000)
    labels = page.evaluate('''() => {const g=PhysicalTopology._state.graph;return {compute:g.nodes.find(n=>n.id==='compute-leaf').model,ci:g.nodes.find(n=>n.id==='ci-leaf').model,saveHidden:document.querySelector('#physicalTopology [data-action="save"]').hidden};}''')
    check(labels['compute'] == 'Q3401-RD' and labels['ci'] == 'SN5610' and labels['saveHidden'], 'Compute can be Q3401-RD while CI/HPS/Control remain Ethernet SN5610')

    # Exercise the one explicitly shared Converged Table 5 design point.
    page.fill('#racks','648')
    page.wait_for_function('() => BOMStudio.getResult().arch.su === 9 && BOMStudio.getResult().arch.servers === 648', timeout=15000)
    value = page.evaluate('''() => {const r=BOMStudio.getResult();return {leaf:r.converged.ciLeaf,spine:r.converged.ciSpine,hps:r.converged.hpsLeaf,links:r.converged.ciTrayLeaf,estimate:r.arch.racksEstimated};}''')
    check(value == {'leaf':18,'spine':4,'hps':4,'links':1296,'estimate':False}, '648-node IB matches Converged Table 5 and HPS Figure 15 sample capacity')

    with page.expect_download() as event:
        page.click('#exportJsonBtn')
    package_path = OUT / 'b300-package.json'
    event.value.save_as(str(package_path))
    package = json.loads(package_path.read_text(encoding='utf-8'))
    check(package['profile']['id'] == 'nvidia-ncp-rd-b300-quantum3-v4.1' and package['input']['platform'] == 'b300', 'Exported BOM JSON keeps the B300 IB profile')
    check(package['handoff']['revisionKey'].startswith('b300:ib:'), 'Export handoff revision key isolates B300 from GB300')
    check('B300' in package['architecture']['rackEstimateBasis'] or 'OEM' in package['architecture']['rackEstimateBasis'], 'Exported JSON preserves OEM/facility boundaries')

    with page.expect_download() as event:
        page.click('#exportCsvBtn')
        page.click('#exportCsvMenu [data-lang="zh"]')
    event.value.save_as(str(OUT / 'b300-export.csv'))
    check('HGX B300 NVL8' in (OUT / 'b300-export.csv').read_text(encoding='utf-8-sig'), 'Native CSV keeps HGX server data')

    with page.expect_download() as event:
        page.click('#exportCsvBtn')
        page.click('#exportCsvMenu [data-excel-lang="zh"]')
    workbook_path = OUT / 'b300-actual-browser.xlsx'
    event.value.save_as(str(workbook_path))
    wb = load_workbook(workbook_path, data_only=False)
    check(wb.sheetnames == ['Summary','BOM','Link Calc','Calc','Inputs'], 'Downloaded workbook contains Summary/BOM/Link Calc/Calc/Inputs')
    check(wb['Inputs']['A5'].value == 'Compute nodes' and wb['Inputs']['B5'].value == 648, 'Workbook Inputs label and true HGX node quantity survive')
    optic_sum = sum((row[6] or 0) for row in wb['BOM'].iter_rows(min_row=7,values_only=True) if row[3]=='光模块')
    check(optic_sum == package['stats']['totalOptics'], 'Workbook M2 quantity equals engine total; no switch misclassification')
    check('RD-12520-001-V4.1' in wb['Summary']['B6'].value and 'v5.1' not in ' '.join(str(c.value or '') for row in wb['Summary'].iter_rows() for c in row), 'Workbook carries B300 reference source, never GB300 v5.1')
    check(all(row[3] != '光模块' or '计算 Leaf' not in str(row[4]) for row in wb['BOM'].iter_rows(min_row=7,values_only=True)), 'Q3400 compute Leaf is Network Switches, not an optic')

    # Existing custom-authoring and back-to-RD state is still isolated from the new platform.
    page.click('#networkType [data-value="custom"]')
    page.wait_for_function('() => PhysicalTopology._state.graph.mode === "custom"', timeout=15000)
    check(page.locator('#platform button').first.is_disabled(), 'Custom mode cannot silently reassign a platform to the graph')
    page.click('#networkType [data-value="roce"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "roce" && BOMStudio.getResult().input.platform === "b300"', timeout=15000)
    check(page.locator('#tab-bom').is_visible(), 'Custom to B300 RoCE returns to aligned BOM, not a stale graph')

    check(not errors, f'No B300 JavaScript runtime errors: {errors}')
    browser.close()

print(f'\n{len(checks)} B300 browser checks passed')
