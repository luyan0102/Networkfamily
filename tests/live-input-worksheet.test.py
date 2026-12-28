"""Prepare a real edited-input workbook or verify Office-recalculated downstream rows."""
from pathlib import Path
import sys
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts/formula-preview'
OUT.mkdir(parents=True, exist_ok=True)
REC = OUT / 'hps128-recalculated.xlsx'

if len(sys.argv) > 1 and sys.argv[1] == '--verify':
    sheet = load_workbook(Path(sys.argv[2]) if len(sys.argv) > 2 else REC, data_only=True)['BOM']
    params = {str(row[13].value): row[14].value for row in sheet.iter_rows() if row[13].value}
    expected_params = {
        'HPS 服务器数量': 128, 'HPS Leaf 数量': 4, 'HPS Leaf 上联链路': 256,
        '服务器管理下联端口': 320, '服务器管理 SN2201 Leaf': 9, '服务器管理 Leaf 上联': 18,
    }
    for label, expected in expected_params.items():
        assert params[label] == expected, (label, params[label], expected)
    amounts = {row[2]: row[6] for row in sheet.iter_rows(values_only=True) if row[2]}
    expected_rows = {'N3-004': 128, 'N3-005': 128, 'N3-900': 256, 'N5-005': 9, 'N5-006': 320, 'N5-007': 18, 'N5-009': 18}
    for uid, expected in expected_rows.items():
        assert amounts[uid] == expected, (uid, amounts[uid], expected)
    print('PASS: one HPS input edit propagated to linked switches, optics and cables via recalculated Excel formulas')
else:
    SOURCE = ROOT / 'artifacts/review/roce-zh.xlsx'
    path = OUT / 'hps128-before-recalc.xlsx'
    workbook = load_workbook(SOURCE, data_only=False)
    sheet = workbook['BOM']
    for row in sheet.iter_rows():
        if row[13].value == 'HPS 服务器数量':
            assert row[14].value == 64
            row[14].value = 128
            print('Changed editable HPS input', row[14].coordinate, '64 -> 128')
            break
    else:
        raise AssertionError('Editable HPS input not found on the same BOM sheet')
    assert workbook.sheetnames == ['BOM']
    assert '$O$' in str(sheet['G9'].value)
    assert sheet['G9'].data_type == 'f'
    workbook.save(path)
    print('Prepared', path, 'for independent Office recalculation')
