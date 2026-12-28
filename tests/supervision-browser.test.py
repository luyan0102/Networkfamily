"""Verification for independently repaired topology transactions."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json

ROOT = Path(__file__).resolve().parents[1]
OUT = {'cases': []}
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1700, 'height': 1200})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto((ROOT / 'index.html').as_uri(), wait_until='load')
    page.wait_for_timeout(600)
    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#x6MainCanvas [data-cell-id*="device/compute-leaf"]').first.wait_for(state='visible', timeout=6000)

    def click_link():
        page.locator('#x6MainCanvas').scroll_into_view_if_needed()
        point = page.evaluate('''() => {
          const group = [...document.querySelectorAll('#x6MainCanvas .x6-edge')].find(el => (el.getAttribute('data-cell-id') || '').includes('leaf-spine'));
          if (!group) return null;
          const path = group.querySelector('path');
          if (!path) return null;
          const raw = path.getPointAtLength(path.getTotalLength() * 0.25);
          const point = raw.matrixTransform(path.getScreenCTM());
          return {x: point.x, y: point.y};
        }''')
        assert point, 'Leaf–Spine exists in the executable view'
        page.mouse.click(point['x'], point['y'])

    def summary():
        return page.evaluate('''() => ({
          revision: BOMStudio.getResult().revision,
          sourceRevision: PhysicalTopology._state.graph.sourceRevision,
          optics: BOMStudio.getResult().stats.totalOptics,
          hpsServers: BOMStudio.getResult().input.hpsServers,
          hpsLeaf: BOMStudio.getResult().converged.hpsLeaf,
          controlLeaf: BOMStudio.getResult().converged.cpLeaf,
          dirty: PhysicalTopology._state.dirty
        })''')

    click_link()
    page.locator('#ptLinkCount').fill('50')
    page.locator('#ptLinkCable').select_option('MPO-8/APC SMF')
    page.locator('[data-action="apply-link"]').click()
    page.locator('#x6MainCanvas [data-cell-id*="device/compute-leaf"]').first.click()
    page.locator('#ptNodeModel').select_option('SN5600')
    page.locator('#ptNodeQty').fill('272')
    page.locator('[data-action="apply-node"]').click()
    page.locator('[data-action="save"]').click()
    page.locator('.pt-saved').wait_for(state='visible', timeout=5000)
    first = summary()
    assert first['optics'] == 38244 and first['revision'] == first['sourceRevision'] > 1, first

    page.locator('[data-action="save"]').click()
    page.locator('.pt-saved').wait_for(state='visible', timeout=5000)
    second = summary()
    assert second['optics'] == first['optics'], second
    assert second['revision'] == second['sourceRevision'], second
    before_storage = page.evaluate('localStorage.getItem("aolani.physical-topology.v1:roce")')
    OUT['cases'].append({'name':'repeated save', 'first': first, 'second': second, 'storagePresent': before_storage is not None})

    page.on('dialog', lambda dialog: dialog.dismiss())
    page.locator('#x6MainCanvas [data-cell-id*="device/compute-leaf"]').first.click()
    page.locator('#ptNodeQty').fill('273')
    page.locator('[data-action="apply-node"]').click()
    page.evaluate("BOMStudio.applySource({hpsServers:1000,appServerGroups:[{form:'100Gx4',qty:2000}]})")
    page.wait_for_timeout(150)
    old_state = summary()
    page.locator('[data-action="save"]').click()
    conflict = summary()
    assert conflict['hpsServers'] == 1000 and conflict['dirty'], conflict
    assert conflict['hpsLeaf'] == 32 and conflict['controlLeaf'] == 17, conflict
    assert conflict['revision'] == old_state['revision'], (old_state, conflict)
    assert page.evaluate('localStorage.getItem("aolani.physical-topology.v1:roce")') == before_storage, 'Incomplete commit changed local storage'
    assert '源版本冲突' in page.locator('#ptPreview').inner_text(), 'conflict must be visible'
    OUT['cases'].append({'name':'revision conflict retained', 'before':old_state, 'after':conflict})

    # 上文把输入扩大到笼位超限，getResult() 已经是 invalid，会先走“无效结果直接返回”分支。
    # 用独立、合法的 BOM 验证 expectedRevision 不匹配时仍拒绝提交；不得复用该 invalid 结果。
    guarded = page.evaluate('''() => {
      const safe = BOMEngine.calculate({ racks: 112, hpsServers: 64, hpsPortForm: '400Gx2',
        appServerGroups: [{ form: '200Gx2', qty: 64 }], includeOptics: true, includeCabling: true });
      return BOMStudio.applyTopologyResult(safe, 999999);
    }''')
    assert guarded['valid'] is False and guarded['code'] == 'STALE_SOURCE_REVISION'
    assert summary()['revision'] == old_state['revision']
    OUT['cases'].append({'name':'application guard rejects incompatible expectation', 'code': guarded['code'], 'revision': summary()['revision'], 'message': guarded.get('errors', [])})
    assert not errors, errors
    browser.close()

path = ROOT / 'artifacts/supervision-browser-results.json'
path.write_text(json.dumps(OUT, ensure_ascii=False, indent=2))
print(json.dumps(OUT, ensure_ascii=False, indent=2))
print('PASS browser revision / repeat-save / application guard')
