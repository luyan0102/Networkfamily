"""Focused integration checks for shared app profile and lazy Excel loading."""
from pathlib import Path
import json
import zipfile
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts" / "repair" / "integration"
OUT.mkdir(parents=True, exist_ok=True)
report = {}

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(accept_downloads=True)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""
      window.__excelScriptRequests = [];
      const nativeCreateElement = document.createElement.bind(document);
      document.createElement = function(...args) {
        const el = nativeCreateElement(...args);
        if (String(el.tagName).toLowerCase() === 'script' && /xlsx.full.min.js/.test(el.src)) {
          window.__excelScriptRequests.push(el.src);
        }
        return el;
      };
    """)
    page.goto('http://127.0.0.1:8765/', wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)
    page.evaluate("""async () => {
      const before = window.__excelScriptRequests.length;
      delete window.XLSX;
      const first = BOMStudio.ensureXLSX();
      const second = BOMStudio.ensureXLSX();
      await Promise.all([first, second]);
      window.__lazyFirstRequestCount = window.__excelScriptRequests.length - before;
    }""")
    report['lazyExcelFirstRequestCount'] = page.evaluate('window.__lazyFirstRequestCount')

    page.evaluate('BOMStudio.openPhysicalEditor()')
    page.locator('#ptTopologyImport').set_input_files(str(ROOT / 'assets/custom-topology-example.json'))
    page.locator('#physicalTopology [data-action="save"]').click()
    page.wait_for_function('() => BOMStudio.getResult().networkType === "custom"', timeout=15000)
    report['hero'] = page.locator('#heroTitle').inner_text()
    assert '用户自定义' in report['hero'], report['hero']
    assert 'Dual-Plane' not in report['hero'] and 'Three-Tier' not in report['hero'], report['hero']
    with page.expect_download() as download:
        page.locator('#exportJsonBtn').click()
    json_path = OUT / 'custom-profile.json'
    download.value.save_as(str(json_path))
    package = json.loads(json_path.read_text(encoding='utf-8'))
    report['profile'] = package['profile']
    report['profileId'] = package['profile']['id']
    assert package['profile']['id'] == 'aolani-user-defined-physical-topology-v1'
    assert package['profile']['vendor'] == 'User-defined'
    assert package['profile']['sourceDoc'] == 'User-supplied device, port, media and link definitions; not an NVIDIA RD derivation'

    with page.expect_download() as download:
        page.locator('#physicalTopology [data-action="export-json"]').click()
    topology_path = OUT / 'custom-topology.json'
    download.value.save_as(str(topology_path))
    with page.expect_download() as download:
        page.locator('#exportCsvBtn').click()
        page.locator('[data-excel-lang="zh"]').click()
    xlsx_path = OUT / 'custom-workbook.xlsx'
    download.value.save_as(str(xlsx_path))
    report['xlsxExists'] = xlsx_path.exists()
    assert report['xlsxExists']
    with zipfile.ZipFile(xlsx_path) as zf:
        assert zf.testzip() is None
        xml = ''.join(zf.read(name).decode('utf-8') for name in zf.namelist() if name.endswith('.xml'))
    report['suspiciousExcelFormulaTokens'] = [token for token in ['undefined', 'NaN'] if token in xml]
    report['javascriptErrors'] = errors
    report['lazyRequestNote'] = '0 表示本次重复调用前组件已完成并复用了缓存；1 表示仅新增一次动态下载。'
    report['passed'] = report['lazyExcelFirstRequestCount'] <= 1 and not report['suspiciousExcelFormulaTokens'] and not errors
    (OUT / 'shared-app-contract.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    assert report['lazyExcelFirstRequestCount'] <= 1, report
    assert not report['suspiciousExcelFormulaTokens'], report
    assert not errors, errors
    browser.close()

print(json.dumps(report, ensure_ascii=False, indent=2))
