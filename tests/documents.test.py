"""Validate native workbook structure, formulas, IDs and actual language fields."""
from pathlib import Path
from openpyxl import load_workbook
from openpyxl.formula import Tokenizer
import re
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else 'artifacts/review')).resolve()
expected_sheets = ['BOM']
passed = 0
for path in sorted(OUT.glob('*.xlsx')):
    if '-recalculated' in path.name:
        continue
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
    wb = load_workbook(path, data_only=False)
    cached = load_workbook(path, data_only=True)
    assert wb.sheetnames == expected_sheets, wb.sheetnames
    is_manual = path.name.startswith('manual-ib')
    is_en = path.stem.endswith('-en')
    is_roce = path.name.startswith('roce')
    expected_leaf = 128 if is_manual else (256 if is_roce else 112)
    expected_spine = 128 if is_roce else 72
    detail = cached['BOM']
    quantity_by_id = {row[2]: row[6] for row in detail.iter_rows(min_row=7, values_only=True) if row[2]}
    assert quantity_by_id['N1-001'] == expected_leaf, (path, quantity_by_id['N1-001'])
    assert quantity_by_id['N1-002'] == expected_spine, (path, quantity_by_id['N1-002'])
    if is_manual:
        text = ' '.join(str(cell.value or '') for row in detail.iter_rows() for cell in row)
        assert ('manual' in text.lower() if is_en else '人工架构覆盖' in text), path
    detail = wb['BOM']
    sections = [str(row[0].value or '') for row in detail.iter_rows()]
    for prefix in ['N2', 'N3', 'N4']:
        assert any(label.startswith(f'{prefix} | ') for label in sections), (path, f'missing {prefix} business section')
    assert detail['D7'].value == ('Network Switches' if is_en else '交换机'), (path, detail['D7'].value)
    leaf_optic = next(row for row in detail.iter_rows(min_row=7) if row[2].value == 'N1-005')
    assert isinstance(leaf_optic[6].value, (int, float)), (path, 'Optics must be stored as literal numeric values')
    # Static BOM, without input side panels or formulas.
    ids = [row[2] for row in detail.iter_rows(min_row=7, values_only=True) if row[2]]
    assert ids and len(ids) == len(set(ids))
    assert all(re.fullmatch(r'[NS]\d-\d{3}', item) for item in ids)
    server_row = next(row for row in detail.iter_rows(min_row=7) if row[1].value == ('Server' if is_en else '服务器'))
    assert ('NVIDIA GB300 NVL72 Compute Rack' if is_en else 'NVIDIA GB300 NVL72 计算整机柜') in str(server_row[4].value)
    assert ('Liquid-cooled MGX rack' if is_en else '液冷 MGX 整机柜') in str(server_row[5].value)
    for sheet in wb.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if cell.data_type != 'f':
                    continue
                formula = cell.value
                Tokenizer(formula)
                if 'CONTROL LEAF' in str(sheet[f'A{cell.row}'].value).upper() and cell.column == 2:
                    assert 'B15' not in formula, f'Invalid combined-text HPS/Control link: {path}:{sheet.title}!{cell.coordinate}'
                for col, line in re.findall(r'(?<![A-Z0-9_])\$?([A-Z]{1,3})\$?([0-9]+)', formula.upper()):
                    linked = cached['Inputs'] if 'INPUTS!' in formula.upper() else detail
                    target = linked[f'{col}{line}']
                    assert not (isinstance(target.value, str) and not target.value.startswith('=')), (path, sheet.title, cell.coordinate, target.coordinate, target.value)
    for row in wb['BOM'].iter_rows(min_row=7):
        if isinstance(row[6].value, (int, float)):
            assert row[6].data_type == 'n', (path, f'Quantity at row {row[0].row} must be numeric')
    assert not [cell.coordinate for sheet in wb.worksheets for row in sheet.iter_rows() for cell in row if cell.data_type == 'f'], path
    print('PASS', path.name, f'{len(ids)} lines; language={"en" if is_en else "zh"}; numeric/no-formulas/IDs valid')
    passed += 1
print(f'\n{passed} workbooks validated')
