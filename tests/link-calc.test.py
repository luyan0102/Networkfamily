"""Validate endpoint-level Link Calc rows and their source/count semantics."""
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
expected_sheets = ['Summary', 'Wiring Map', 'BOM', 'Link Calc', 'Calc', 'Inputs']
for stem in ('roce', 'ib', 'manual-ib'):
    for lang in ('zh', 'en'):
        path = ROOT / f'artifacts/review/{stem}-{lang}.xlsx'
        wb = load_workbook(path, data_only=False)
        assert wb.sheetnames == expected_sheets, (path, wb.sheetnames)
        assert wb['Calc']['B9'].value == '=Inputs!B22', (path, wb['Calc']['B9'].value)
        ws = wb['Link Calc']
        assert ws['A6'].value in ('域', 'Domain')
        rows = [[cell.value for cell in row] for row in ws.iter_rows(min_row=7)]
        assert rows, path
        for row in rows:
            if row[2] and ('端点模块' in str(row[2]) or 'Optic ·' in str(row[2])):
                assert row[9], (path, 'optic calculation missing', row)
                assert row[13], (path, 'source level missing', row)
        n1_leaf_spine = [row for row in rows if row[0] == 'N1' and row[1] == 'leaf-spine']
        assert len(n1_leaf_spine) == 3, (path, n1_leaf_spine)
        optic = [row for row in n1_leaf_spine if '模块' in str(row[2]) or 'Optic ·' in str(row[2])]
        cable = [row for row in n1_leaf_spine if row[2] in ('本段线缆', 'Cable segment')]
        assert len(optic) == 2 and len(cable) == 1, (path, n1_leaf_spine)
        if stem == 'roce':
            assert sorted(row[10] for row in optic) == [8192, 8192]
            assert cable[0][10] == 16384
            ci_down = next(row for row in rows if row[0] == 'N2' and row[1] == 'node-leaf' and 'leaf-downlink' in str(row[2]))
            assert ci_down[10] == 2016, (path, ci_down)
            assert '6×ceil(72/2)' in str(ci_down[9]) and '2×ceil(36/2)' in str(ci_down[9])
            ci_node = next(row for row in rows if row[0] == 'N2' and row[1] == 'node-leaf' and str(row[2]).split('·')[-1].strip() == 'node')
            assert 'QSFP112' in str(ci_node[7]) and '980-9I068-00NM00' in str(ci_node[8]), (path, ci_node)
        else:
            assert sorted(row[10] for row in optic) == ([4032, 4032] if stem == 'ib' else [4608, 4608])
            assert cable[0][10] == (8064 if stem == 'ib' else 9216)
        host = next(row for row in rows if row[0] == 'N1' and row[1] == 'node-leaf' and 'compute-node' in str(row[2]))
        assert host[10] == 8064
        if stem != 'roce':
            assert '980-9IAT0-00XM00' in str(host[8]), (path, host)
        print('PASS', path.name, 'Link Calc rows:', len(rows))
print('Link-level calculations validated')
