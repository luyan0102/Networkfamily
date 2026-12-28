from __future__ import annotations

from typing import Any


FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def safe_excel_text(value: Any) -> Any:
    if not isinstance(value, str) or not value:
        return value
    if value[0] in FORMULA_PREFIXES + ("'",):
        return "'" + value
    return value


def excel_text_from_cell(value: Any) -> Any:
    """Undo only the escaping added by safe_excel_text after formula checks."""
    if not isinstance(value, str) or len(value) < 2:
        return value
    if value[:2] == "''" or (value[0] == "'" and value[1] in FORMULA_PREFIXES):
        return value[1:]
    return value
