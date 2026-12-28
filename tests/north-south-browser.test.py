"""NCP-like Converged drawing: exports -> shared spine -> paired access domains."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://127.0.0.1:8765'


def check(condition, message):
    assert condition, message
    print('PASS', message, flush=True)


def plan(page, **extra):
    options = '{ ' + ', '.join(f'{key}: {value!r}' for key, value in extra.items()) + ' }'
    return page.evaluate(f'X6Integration.render(PhysicalTopology._state.graph, {options}).getAuditPlan()')


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1680, 'height': 1240})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE, wait_until='networkidle')
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('[data-domain="converged"]').click()
    page.wait_for_timeout(600)

    drawing = plan(page, domain='converged')
    checks = {'ciLeaf': 64, 'hpsLeaf': 8, 'cpLeaf': 4, 'hpsQty': 64, 'appQty': 64}
    for key, value in checks.items():
        assert page.evaluate(f'BOMStudio.getResult().converged.{key}') == value
    node_by_source = lambda source: [n for n in drawing['nodes'] if n['kind'] == 'device' and n.get('sourceId') == source]
    check(all(len(node_by_source(source)) == qty for source, qty in [('border-internet', 1), ('border-lease', 1), ('ci-leaf', 2), ('hps-leaf', 2), ('control-leaf', 2)]),
          'Two export groups and two Leaf devices are placed for each dual-homed access domain')
    check(page.evaluate('''() => {
      const labels = Object.fromEntries(PhysicalTopology._state.graph.nodes.map((node) => [node.id, node.label]));
      return labels['ci-leaf'] === 'TAN Leaf' && labels['hps-leaf'] === 'HPS Leaf' && labels['control-leaf'] === 'OBJ&CP Leaf';
    }'''), 'GPU-facing, storage and object/control access roles use TAN, HPS and OBJ&CP names')
    check(all(any(field in node['label'] for node in drawing['nodes'] if node['kind'] == 'frame') for field in ['SHARED CONVERGED SPINE · 16 台', 'CI Pair 1/32', 'HPS Pair 1/4', 'CONTROL Pair 1/2']),
          'Shared Spine and actual CI/HPS/Control pair totals are labelled from the model, not the reference maximum')
    check(any('Block 1 · 14柜 / 1008 GPU' in node.get('label', '') for node in drawing['nodes']),
          'CI shows the current Quad Compute Block: 14 racks / 1,008 GPUs')
    check(any('Storage · 64台' in node.get('label', '') for node in drawing['nodes']) and any('普通服务器 · 分组 1 · 64台' in node.get('label', '') for node in drawing['nodes']),
          'HPS and ordinary-server endpoints keep user-entered quantities rather than copying the appendix sample')
    check(any(node['kind'] == 'device' and node.get('originalQty') == 64 and node['id'].startswith('x6f/converged') for node in drawing['nodes']),
          'Endpoint cards retain real source model quantities for BOM verification')
    assert page.locator('#exportCsvBtn').count() == 1
    result_before = page.evaluate('({network:BOMStudio.getResult().networkType,optics:BOMStudio.getResult().stats.totalOptics,ciLeaf:BOMStudio.getResult().converged.ciLeaf})')

    page.locator('[data-pair-role="ci"]').select_option('15')
    page.wait_for_timeout(350)
    drawing = plan(page, domain='converged', pairPages={'ci': 15})
    ci_endpoints = [node for node in drawing['nodes'] if node.get('unit') == 'converged-ci-block-4']
    check(len(ci_endpoints) == 1 and '14柜 / 1008 GPU' in ci_endpoints[0]['label'],
          'Selecting CI Leaf Pair 16 opens its corresponding CI Compute Block without duplicating racks')
    page.locator('[data-pair-role="hps"]').select_option('2')
    page.wait_for_timeout(350)
    result_after = page.evaluate('({network:BOMStudio.getResult().networkType,optics:BOMStudio.getResult().stats.totalOptics,ciLeaf:BOMStudio.getResult().converged.ciLeaf})')
    check(result_after == result_before, 'CI/HPS/Control pair navigation does not mutate project or BOM data')
    page.locator('[data-pair-role="hps"]').select_option('0')
    page.locator('[data-pair-role="ci"]').select_option('0')
    page.locator('#x6MainCanvas').scroll_into_view_if_needed()
    page.locator('[data-action="fit"]').first.click()
    page.locator('#x6MainCanvas').screenshot(path=str(ROOT / 'assets/rd-north-south-clear.png'))

    thresholds = page.evaluate('''() => [224, 231].map((racks) => {
      const result = BOMEngine.calculate({racks, hpsServers:64, hpsPortForm:'400Gx2', appServerGroups:[]});
      const graph = TopologyEngine.fromResult(result);
      const host = document.createElement('div'); host.style.width = '1000px';
      const handle = X6Fabric.render(host, graph, {section:'eastwest'});
      const requiresShuffle = handle.getAuditPlan().nodes.some((n) => n.id.includes('frame/leaf-spine-shuffle'));
      handle.destroy();
      return {racks, spines:result.compute.spines, requiresShuffle,
        suSize:result.arch.racksPerSU,
        mpo:result.bom.items.filter((item) => item.category === 'N1' && item.model.includes('MPO-12 单模主干/跳线（计算网）')).length};
    })''')
    check(thresholds[0]['spines'] == 252 and not thresholds[0]['requiresShuffle'],
          '252 spines retains regular Leaf–Spine MPO, without another shuffle layer')
    check(thresholds[1]['spines'] == 504 and thresholds[1]['requiresShuffle'],
          'Beyond 252 (504 / 33–64 SU) explicitly shows the required Leaf–Spine Shuffle layer')
    check(all(row['suSize'] == 7 and row['mpo'] == 1 for row in thresholds),
          'Every Quad rack SU is seven racks; extra topology disclosure never creates a duplicate MPO row')

    tiers = page.evaluate('''() => [112, 224].map((racks) => {
      const result = BOMEngine.calculate({racks, hpsServers:64, hpsPortForm:'400Gx2', appServerGroups:[{form:'200Gx2',qty:64}]});
      const graph = TopologyEngine.fromResult(result);
      const host = document.createElement('div'); host.style.width = '1000px';
      const handle = X6Fabric.render(host, graph, {section:'converged'});
      const n = handle.getAuditPlan().nodes;
      const visible = (id) => n.some((node) => node.kind === 'device' && node.sourceId === id);
      const view = {racks, tier:result.arch.convergedTier, core:result.converged.ciCore,
        hpsSpine:visible('hps-spine'), controlSpine:visible('control-spine')};
      handle.destroy();
      return view;
    })''')
    check(tiers[0]['tier'] == 'two' and tiers[0]['core'] == 0 and not tiers[0]['hpsSpine'] and not tiers[0]['controlSpine'],
          'Two-tier converged network shows only one shared Spine pool, no HPS/Control Spine')
    check(tiers[1]['tier'] == 'three' and tiers[1]['core'] > 0 and tiers[1]['hpsSpine'] and tiers[1]['controlSpine'],
          'Three-layer/Common-Core topology shows dedicated HPS and Control Spine only at that layer')
    check(not errors, f'No JavaScript errors in converged and Spine-boundary views: {errors}')
    page.close()
    browser.close()
