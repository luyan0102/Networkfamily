"""N8 pending/out-of-scope must stay out of the purchasing-facing BOM."""
from pathlib import Path
from openpyxl import load_workbook
import re

ROOT = Path(__file__).resolve().parents[1]
for profile, budget in [('roce', 84456575), ('ib', 13216555)]:
    for language in ('zh', 'en'):
        lang = '-en' if language == 'en' else ''
        priced = ROOT / 'assets' / f'BOM-GB300-{profile}-112racks-reference-price{lang}.xlsx'
        plain = ROOT / 'assets' / f'BOM-GB300-{profile}-112racks{lang}.xlsx'
        for path in (priced, plain):
            sheet = load_workbook(path, data_only=False)['BOM']
            for row in sheet.iter_rows():
                assert not re.match(r'^N8(?:$|[-\s·])', str(row[0].value or '')), (path, row[0].row)
                assert not re.fullmatch(r'N8-\d{3}', str(row[2].value or '')), (path, row[0].row)
            assert not any(cell.data_type == 'f' for row in sheet.iter_rows() for cell in row)
        sheet = load_workbook(priced, data_only=True)['BOM']
        amount = sum(cell.value for cell in sheet['P'][6:] if isinstance(cell.value, (int, float)))
        assert sheet['P4'].value == budget == amount, (profile, amount, budget)
print('PASS N8 pending/out-of-scope rows removed from every quoted and plain BOM; totals and static cells preserved')
