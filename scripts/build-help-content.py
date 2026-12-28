#!/usr/bin/env python3
import json
import re
from pathlib import Path

import markdown

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "platform-guide.md"
TARGET = ROOT / "js" / "help-content.js"

text = SOURCE.read_text(encoding="utf-8")
html = markdown.markdown(text, extensions=["tables", "fenced_code", "sane_lists"])
counter = 0


def add_section_id(match):
    global counter
    counter += 1
    level, body = match.group(1), match.group(2)
    return f'<h{level} id="help-sec-{counter}">{body}</h{level}>'


html = re.sub(r"<h([23])>(.*?)</h\1>", add_section_id, html, flags=re.S)
TARGET.write_text(
    "window.NF_HELP_HTML = " + json.dumps(html, ensure_ascii=False) + ";\n",
    encoding="utf-8",
)
print(f"generated {TARGET.relative_to(ROOT)}: {len(html)} chars, {counter} sections")
