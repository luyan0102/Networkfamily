"""Verify static numeric BOM outputs with optional adjacent N:S reference prices."""
from pathlib import Path
from openpyxl import load_workbook
import re

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'assets'

for profile, priced_rows, expected_total in [('roce', 54, 84456575), ('ib', 48, None)]:
    for language in ('zh', 'en'):
        suffix = '-en' if language == 'en' else ''
        plain_path = ASSETS / f'BOM-GB300-{profile}-112racks{suffix}.xlsx'
        priced_path = ASSETS / f'BOM-GB300-{profile}-112racks-reference-price{suffix}.xlsx'
        base = load_workbook(plain_path, data_only=True)['BOM']
        priced = load_workbook(priced_path, data_only=True)['BOM']
        raw = load_workbook(priced_path, data_only=False)['BOM']
        assert base.parent.sheetnames == ['BOM']
        assert priced.parent.sheetnames == ['BOM']
        # Row cursor always corresponds to the actual worksheet row: G quantity,
        # N unit price, O currency, P subtotal, Q status, R source, S notes.
        for number, (normal, quoted) in enumerate(zip(base.iter_rows(), priced.iter_rows()), 1):
            if re.fullmatch(r'[NS]\d-\d{3}', str(normal[2].value or '')):
                assert [c.value for c in normal[:13]] == [c.value for c in quoted[:13]], (profile, number, 'BOM changed')
                quantity = normal[6].value
                if quantity is None:
                    continue
                assert isinstance(quantity, (int, float)), (profile, number, quantity)
                assert raw.cell(number, 7).data_type == 'n', 'Quantity must be numeric, not a formula'
                subtotal = quoted[15].value
                if isinstance(subtotal, (int, float)):
                    if quoted[13].value in ('按OPN分项', 'Priced by OPN'):
                        components = re.findall(r'(\d+)×(\d+)=(\d+)', str(quoted[18].value))
                        assert len(components) == 2, (profile, number, components)
                        for component in components:
                            part_qty, unit_price, part_subtotal = map(int, component)
                            assert part_qty * unit_price == part_subtotal
                        assert subtotal == sum(int(component[2]) for component in components)
                    else:
                        assert subtotal == quantity * quoted[13].value, (profile, number, subtotal)
                    assert raw.cell(number, 16).data_type == 'n'
                    assert quoted[14].value == 'USD'
                    if quoted[13].value:
                        assert '物料单价表' in str(quoted[17].value), (profile, number, quoted[17].value)
                    else:
                        assert 'included hardware rule' in str(quoted[17].value)
        assert raw.cell(6, 14).value == ('参考单价' if language == 'zh' else 'Unit price')
        assert raw.cell(6, 15).value == ('币种' if language == 'zh' else 'Currency')
        assert raw.cell(6, 16).value == ('参考小计' if language == 'zh' else 'Line total')
        assert raw.cell(6, 17).value.startswith('报价类型') if language == 'zh' else raw.cell(6, 17).value.startswith('Price type')
        assert raw.cell(4, 16).value == sum(row[15].value for row in priced.iter_rows(min_row=7) if isinstance(row[15].value, (int, float)))
        if expected_total is not None:
            assert priced['P4'].value == expected_total, priced['P4'].value
        adapter = next(row for row in priced.iter_rows(min_row=7) if row[4].value and 'EOLO-8HG' in str(row[4].value))
        assert adapter[13].value == 170 and adapter[15].value == 680
        assert ('第三方' if language == 'zh' else 'Third-party') in adapter[16].value
        for row in priced.iter_rows(min_row=7):
            missing_label = '待询价' if language == 'zh' else 'RFQ / not priced'
            if row[16].value == missing_label:
                assert row[15].value in (None, '—'), row[0].row
        included = next(row for row in priced.iter_rows(min_row=7) if row[4].value and 'SN2201_M' in str(row[4].value))
        included_label = '随柜附带' if language == 'zh' else 'Included with rack'
        assert included[13].value == 0 and included[15].value == 0 and included_label in included[16].value
        formula_cells = [f'{c.coordinate}' for row in raw.iter_rows() for c in row if c.data_type == 'f']
        assert not formula_cells, formula_cells
        print('PASS', profile, language, 'one-sheet static numeric BOM, aligned N:S prices, preserved quantities/PN and traceable source prices')
