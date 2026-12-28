"""Prove shared CSV/XLSX row content equality, not just item-ID parity."""
from pathlib import Path
import csv
import re
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts/export-parity'
for profile in ('roce', 'ib'):
    for lang in ('zh', 'en'):
        suffix = '-en' if lang == 'en' else ''
        csv_path = OUT / f'{profile}{suffix}.csv'
        xlsx_path = OUT / f'{profile}{suffix}.xlsx'
        # Excel quantity cells intentionally hold formulas; compare their cached
        # evaluated values against CSV numbers, not formula text versus digits.
        wb = load_workbook(xlsx_path, data_only=True)
        excel_items = {}
        for values in wb['BOM'].iter_rows(min_row=7, values_only=True):
            if values[2] and re.fullmatch(r'[NS]\d-\d{3}', str(values[2])):
                excel_items[str(values[2])] = ['' if value is None else str(value) for value in values[:10]]
        csv_items = {}
        with csv_path.open(encoding='utf-8-sig', newline='') as handle:
            for row in csv.reader(handle):
                if len(row) > 2 and re.fullmatch(r'[NS]\d-\d{3}', row[2]):
                    item = ['' if value is None else str(value) for value in row[:10]]
                    # CSV injection protection intentionally prefixes dangerous
                    # leading = with a quote; compare the semantic content.
                    item = [value[1:] if value.startswith("'=") else value for value in item]
                    csv_items[row[2]] = item
        assert excel_items.keys() == csv_items.keys(), (csv_path, excel_items.keys() ^ csv_items.keys())
        for item in excel_items.values():
            if item[6] == '' and item[7].lower() in ('待定', 'tbd'):
                item[6] = item[7]
        for item_id in excel_items:
            assert excel_items[item_id] == csv_items[item_id], (csv_path, item_id, excel_items[item_id], csv_items[item_id])
        print('PASS', csv_path.name, 'identical section/domain/ID/type/model/description/qty/unit/basis/tag for', len(excel_items), 'items')
