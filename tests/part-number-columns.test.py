"""Reference PN1 and manufacturer PN2 must be separate cells."""
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
cases = [
    ('BOM-GB300-roce-140racks.xlsx', '920-9N42F-00RI-3C1', 'MSN5610', '980-9I301-00NM00', 'MMS4X00-NM-FLT'),
    ('BOM-GB300-roce-140racks-en.xlsx', '920-9N42F-00RI-3C1', 'MSN5610', '980-9I301-00NM00', 'MMS4X00-NM-FLT'),
    ('BOM-GB300-ib-140-input-144racks.xlsx', 'Q3400-RA', '144×800G XDR', '980-9IAT0-00XM00', 'MMS4A20-XM800'),
    ('BOM-GB300-ib-140-input-144racks-en.xlsx', 'Q3400-RA', '144×800G XDR', '980-9IAT0-00XM00', 'MMS4A20-XM800'),
]
for filename, expected_switch_pn1, expected_switch_pn2, expected_host_pn1, expected_host_pn2 in cases:
    wb = load_workbook(ROOT / 'assets' / filename, data_only=False)
    ws = wb['BOM']
    assert 'PN1' in str(ws['K6'].value)
    assert 'PN2' in str(ws['L6'].value)
    assert 'RA' in str(ws['M6'].value)
    rows = {row[2].value: row for row in ws.iter_rows(min_row=7) if row[2].value}
    switch = rows['N1-001']
    assert switch[10].value == expected_switch_pn1
    assert switch[11].value == expected_switch_pn2
    host = rows['N1-003']
    assert host[10].value == expected_host_pn1, (filename, host[10].value)
    assert host[11].value == expected_host_pn2, (filename, host[11].value)
    for row in (switch, host):
        assert '/' not in str(row[10].value)
        assert not str(row[11].value).startswith('·')
    cable = next(row for row in rows.values() if str(row[4].value).startswith('MPO-12'))
    assert cable[10].value.startswith('AVL') and cable[11].value == '—'
    print('PASS', filename, 'PN1/PN2 separated and AVL left undivided')
