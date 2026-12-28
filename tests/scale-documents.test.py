"""Validate actual 140-rack exported engineering workbooks."""
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
cases = [
    ('BOM-GB300-roce-140racks.xlsx', 140, [10240, 10080], 20160),
    ('BOM-GB300-roce-140racks-en.xlsx', 140, [10240, 10080], 20160),
    ('BOM-GB300-ib-140-input-144racks.xlsx', 144, [5184, 5184], 10368),
    ('BOM-GB300-ib-140-input-144racks-en.xlsx', 144, [5184, 5184], 10368),
]
for filename, racks, optic_qty, cable_qty in cases:
    path = ROOT / 'assets' / filename
    wb = load_workbook(path, data_only=False)
    assert wb.sheetnames == ['Summary', 'BOM', 'Link Calc', 'Calc', 'Inputs']
    assert wb['Calc']['B9'].value == '=Inputs!B22'
    rows = [[cell.value for cell in row] for row in wb['Link Calc'].iter_rows(min_row=7)]
    leaf_spine = [row for row in rows if row[0] == 'N1' and row[1] == 'leaf-spine']
    assert len(leaf_spine) == 3, (filename, leaf_spine)
    modules = [row for row in leaf_spine if '模块' in str(row[2]) or 'Optic ·' in str(row[2])]
    cables = [row for row in leaf_spine if row[2] in ('本段线缆', 'Cable segment')]
    assert sorted(row[10] for row in modules) == sorted(optic_qty), (filename, modules)
    assert len(cables) == 1 and cables[0][10] == cable_qty, (filename, cables)
    warnings = '\n'.join(str(cell.value or '') for row in wb['Summary'].iter_rows() for cell in row)
    assert f'{racks}' in warnings
    if filename.startswith('BOM-GB300-roce'):
        assert '59/64' in warnings
        assert '扩容' in warnings or 'expansion' in warnings.lower()
    else:
        assert '输入 140 柜' in warnings and '144 柜' in warnings
    print('PASS', filename, 'sheets=5, leaf-spine modules/cable, scale disclosure')
