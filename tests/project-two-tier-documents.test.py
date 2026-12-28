"""Validate the generated 140-rack project two-tier workbooks."""
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
for lang, suffix in [('zh', ''), ('en', '-en')]:
    name = f'BOM-GB300-roce-140racks-two-tier-converged{suffix}.xlsx'
    wb = load_workbook(ROOT / 'assets' / name, data_only=False)
    assert wb.sheetnames == ['Summary', 'BOM', 'Link Calc', 'Calc', 'Inputs']
    summary = '\n'.join(str(cell.value or '') for row in wb['Summary'].iter_rows() for cell in row)
    assert '80 / 16 / 0' in summary
    assert '64 (2×400G) / 2' in summary
    control_row = next(row for row in wb['Summary'].iter_rows() if row[0].value in ('其他服务器 / OBJ&CP Leaf', 'Other servers / OBJ&CP Leaf'))
    assert str(control_row[1].value).startswith('64 (1') and str(control_row[1].value).endswith(' / 2'), (name, control_row[1].value)
    assert not any(str(row[4].value).endswith('融合网 Core') for row in wb['BOM'].iter_rows(min_row=7))
    rows = [[cell.value for cell in row] for row in wb['Link Calc'].iter_rows(min_row=7)]
    leaf_spine = [row for row in rows if row[0] == 'N2' and row[1] == 'leaf-spine']
    assert sorted(row[10] for row in leaf_spine) == [640, 640, 1280], (name, leaf_spine)
    objcp_fabric = [row for row in rows if row[0] == 'N4' and row[1] == 'leaf-fabric']
    assert sorted(row[10] for row in objcp_fabric) == [16, 16, 32], (name, objcp_fabric)
    print('PASS', name, '80/16/0 CI, two HPS Leaf, two OBJ&CP Leaf ×16×400G, 640+640 optics and 1280 MPO')
