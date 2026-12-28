from __future__ import annotations

import pytest

from app.services.connection_contract import ConnectionDocument
from app.services.connection_excel import build_workbook, parse_workbook


@pytest.mark.parametrize("prefix", ["=", "+", "-", "@", "\t", "\r"])
def test_safe_text_round_trip_preserves_user_literals(prefix: str) -> None:
    original = ConnectionDocument.model_validate({
        "devices": [{"id": "-dev-1", "kind": "switch", "name": "Leaf", "notes": prefix + "literal", "site_added": False}],
        "ports": [],
        "links": [],
    })
    parsed = parse_workbook(build_workbook(original))
    assert parsed.document.devices[0].id == "-dev-1"
    # NotesText deliberately normalizes leading control-whitespace before export.
    assert parsed.document.devices[0].notes == original.devices[0].notes


@pytest.mark.parametrize("literal", ["'note", "'=literal", "''=literal"])
def test_literal_apostrophes_are_not_lost_during_round_trip(literal: str) -> None:
    original = ConnectionDocument.model_validate({
        "devices": [{"id": "-dev-2", "kind": "switch", "name": "Leaf", "notes": literal, "site_added": False}],
        "ports": [],
        "links": [],
    })
    assert parse_workbook(build_workbook(original)).document.devices[0].notes == literal
