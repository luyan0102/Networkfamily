from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Dict, Final, List, Optional, Tuple
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

import httpx
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException

from app.config import settings

_HEADER_ALIASES: Final = {
    "cat1": ("cat1", "section", "类别", "分类", "分区"),
    "cat2": ("cat2", "subsection", "子类", "子项"),
    "opn": ("opn",),
    "mlnx_opn": ("mlnx opn", "model", "型号", "设备型号"),
    "qty": ("qty", "quantity", "数量", "台数", "使用数量", "数量小计"),
    "description": ("description", "描述", "说明", "configuration", "配置", "规格"),
    "type": ("type", "类型", "物料类型"),
    "comment": ("comment", "comment1", "comment2", "备注", "remark", "remarks"),
    "spare_qty": ("spare", "备件", "备品"),
    "subtotal_qty": ("subtotal qty", "subtotal quantity", "数量小计", "小计数量"),
}
_ALIASES: Final = {
    alias: field for field, aliases in _HEADER_ALIASES.items() for alias in aliases
}
_METADATA_LABELS: Final = {
    "customer": "Customer",
    "reference architecture": "Reference Architecture",
    "compute node": "Compute Node",
    "list pricing": "List Pricing",
    "discount": "Discount",
    "bom type": "BoM Type",
    "install country": "Install Country",
}
_FORMAT_QUESTION: Final = "未识别到标准 BOM 表头，请确认文件格式或补充表头字段（Cat1/Cat2/OPN/Model/Qty/Description/Type）"
_LLM_SYSTEM_PROMPT: Final = (
    "Return strict JSON only with shape "
    '{"rows":[{"section","subsection","model","opn","mlnx_opn","description",'
    '"qty","unit","type","comment","source_row","confidence"}],'
    '"questions":[{"field_key","question"}],"issues":[]}. '
    "Extract BOM material rows, preserving OPN and human model separately; use EA when unit is missing."
)


class BomWorkbookError(Exception):
    pass


class _LlmResponseError(Exception):
    pass


def _text(value) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _header_text(value) -> str:
    normalized = re.sub(r"\s+", " ", _text(value)).lower()
    return re.sub(r"\s*\(\d+\)$", "", normalized).strip()


def _header_map(row) -> Dict[str, int]:
    mapping: Dict[str, int] = {}
    for index, value in enumerate(row):
        field = _ALIASES.get(_header_text(value))
        if field is not None and field not in mapping:
            mapping[field] = index
    if "qty" not in mapping and "description" in mapping:
        model_indexes = [mapping[key] for key in ("mlnx_opn", "opn") if key in mapping]
        if model_indexes:
            for index in range(max(model_indexes) + 1, mapping["description"]):
                if index < len(row) and not _header_text(row[index]):
                    mapping["qty"] = index
                    break
    return mapping


def _quantity(value) -> Tuple[float, bool]:
    if isinstance(value, bool):
        return 0.0, False
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = _text(value).replace(",", "")
        text = re.sub(r"\s+", "", text)
        if not text:
            return 0.0, False
        try:
            number = float(text)
        except ValueError:
            return 0.0, False
    if not math.isfinite(number) or number <= 0 or number > 1_000_000_000:
        return 0.0, False
    return number, True


def _role(type_value: str, section: str, description: str) -> str:
    haystack = " ".join((type_value, section, description)).lower()
    rules = (
        (("switch", "交换机"), "switch"),
        (("transceiver", "module", "模块"), "module"),
        (("cable", "fiber", "utp", "mpo", "lc", "线缆"), "cable"),
        (("server", "rack", "gb300", "gb200", "nvl72", "服务器"), "server"),
        (("software", "license", "服务", "软件"), "software"),
    )
    for keywords, role in rules:
        if any(keyword in haystack for keyword in keywords):
            return role
    return "other"


def _optional_number(value) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        text = _text(value).replace(",", "")
        text = re.sub(r"\s+", "", text)
        if not text:
            return None
        try:
            number = float(text)
        except ValueError:
            return None
    if not math.isfinite(number) or number < 0 or number > 1_000_000_000:
        return None
    return number


def _is_header_like(row) -> bool:
    hits = 0
    for value in row:
        normalized = _header_text(value)
        if normalized in _ALIASES or normalized in {
            "cat1", "cat2", "opn", "mlnx opn", "qty", "quantity", "description", "type", "comment",
            "spare", "subtotal qty", "configuration", "remark", "server name", "server",
        }:
            hits += 1
    return hits >= 3


def _server_header_map(row) -> Optional[Dict[str, Optional[int]]]:
    """Recognize auxiliary Servers sheets: Server Name | (type) | Configuration | Quantity | Remark."""
    headers = [_header_text(value) for value in row]

    def index_of(*names: str) -> Optional[int]:
        for index, value in enumerate(headers):
            if value in names:
                return index
        return None

    config_idx = index_of("configuration", "configuration details", "配置")
    qty_idx = index_of("quantity", "qty", "数量", "台数")
    if config_idx is None or qty_idx is None:
        return None
    brand_idx = index_of("server name", "服务器名称", "server", "服务器", "名称")
    if brand_idx is None:
        nonempty = [index for index, value in enumerate(headers) if value]
        if not nonempty:
            return None
        brand_idx = nonempty[0]
    if brand_idx == config_idx:
        return None
    remark_idx = index_of("remark", "remarks", "备注", "comment", "说明")
    name_idx = None
    if brand_idx + 1 < config_idx and not headers[brand_idx + 1]:
        name_idx = brand_idx + 1
    return {"brand": brand_idx, "name": name_idx, "configuration": config_idx, "qty": qty_idx, "remark": remark_idx}


def _add_question(questions: List[dict], field_key: str, question: str, options=None) -> None:
    questions.append(
        {
            "field_key": field_key,
            "question": question,
            "options": options if isinstance(options, list) else [],
        }
    )


def _append_row(values: dict, source: tuple, collector: tuple) -> None:
    sheet_name, source_row = source
    rows, questions, issues = collector
    row_key = lambda field: f"row:{sheet_name}:{source_row}:{field}" if sheet_name else f"row:{source_row}:{field}"
    section = _text(values.get("section"))
    subsection = _text(values.get("subsection"))
    opn = _text(values.get("opn"))
    mlnx_opn = _text(values.get("mlnx_opn"))
    description = _text(values.get("description"))
    direct_model = mlnx_opn or opn or _text(values.get("model"))
    qty_supplied = bool(_text(values.get("qty")))
    if not direct_model and not qty_supplied:
        return
    model_from_description = not direct_model
    model = direct_model or description[:100]
    qty, qty_valid = _quantity(values.get("qty"))
    if not qty_valid:
        _add_question(
            questions,
            row_key("qty"),
            f"第 {source_row} 行（{model or section}）数量无法识别或缺失，请确认正确数量",
        )
        issues.append(f"{sheet_name} 第 {source_row} 行数量无法识别或缺失")
    if not model:
        _add_question(
            questions,
            row_key("model"),
            f"第 {source_row} 行（{section}）型号无法识别或缺失，请确认正确型号",
        )
        issues.append(f"{sheet_name} 第 {source_row} 行型号无法识别或缺失")
    type_value = _text(values.get("type"))
    if qty_valid and model and not model_from_description:
        confidence = 0.95 if type_value else 0.7
    else:
        confidence = 0.4
    extra = {"sheet": sheet_name}
    spare_qty = _optional_number(values.get("spare_qty"))
    if spare_qty is not None:
        extra["spare_qty"] = spare_qty
    subtotal_qty = _optional_number(values.get("subtotal_qty"))
    if subtotal_qty is not None:
        extra["subtotal_qty"] = subtotal_qty
    rows.append(
        {
            "section": section,
            "subsection": subsection,
            "role": _role(type_value, section, description),
            "model": model,
            "opn": opn,
            "mlnx_opn": mlnx_opn,
            "description": description,
            "qty": qty,
            "unit": _text(values.get("unit")) or "EA",
            "type": type_value,
            "u_height": None,
            "power_w": None,
            "comment": _text(values.get("comment")),
            "source_row": source_row,
            "confidence": confidence,
            "extra_json": extra,
        }
    )


def _collect_metadata(row, metadata: Dict[str, str]) -> None:
    for index, value in enumerate(row[:-1]):
        label = _header_text(value).rstrip(":")
        canonical = _METADATA_LABELS.get(label)
        if canonical is not None:
            metadata_value = _text(row[index + 1])
            if metadata_value and canonical not in metadata:
                metadata[canonical] = metadata_value


def _compact_workbook(path: str) -> str:
    workbook = _open_workbook(path)
    chunks = []
    try:
        for sheet in workbook.worksheets:
            chunks.append(f"Sheet: {sheet.title}")
            for row_no, row in enumerate(sheet.iter_rows(max_row=120, max_col=12, values_only=True), 1):
                cells = [_text(value)[:80] for value in row]
                chunks.append(f"{row_no}: " + " | ".join(cells))
    finally:
        workbook.close()
    return "\n".join(chunks)


def _open_workbook(path: str):
    try:
        return load_workbook(path, data_only=True, read_only=True)
    except (OSError, BadZipFile, InvalidFileException, KeyError, ValueError, ParseError, EOFError) as exc:
        raise BomWorkbookError("Unable to read workbook") from exc


def _llm_extract(path: str) -> dict:
    base_url = settings.LLM_BASE_URL or ""
    body = {
        "model": settings.LLM_MODEL,
        "temperature": 0,
        "messages": [
            {"role": "system", "content": _LLM_SYSTEM_PROMPT},
            {"role": "user", "content": _compact_workbook(path)},
        ],
    }
    with httpx.Client(timeout=60) as client:
        response = client.post(
            base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": "Bearer " + (settings.LLM_API_KEY or "")},
            json=body,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
    match = re.search(r"\{.*\}", _text(content), re.DOTALL)
    if match is None:
        raise _LlmResponseError("LLM response contained no JSON object")
    payload = json.loads(match.group(0))
    if not isinstance(payload, dict) or not isinstance(payload.get("rows"), list):
        raise _LlmResponseError("LLM response did not contain a rows list")
    if not isinstance(payload.get("questions", []), list) or not isinstance(payload.get("issues", []), list):
        raise _LlmResponseError("LLM response questions or issues had an invalid shape")
    return payload


def _merge_llm_result(payload: dict, collector: tuple) -> None:
    _, questions, issues = collector
    for index, raw in enumerate(payload["rows"], 1):
        if isinstance(raw, dict):
            source_row = raw.get("source_row") if isinstance(raw.get("source_row"), int) else index
            _append_row(raw, ("LLM", source_row), collector)
    for raw in payload.get("questions", []):
        if isinstance(raw, dict) and _text(raw.get("question")):
            _add_question(
                questions,
                _text(raw.get("field_key")) or "file:llm",
                _text(raw.get("question")),
                raw.get("options"),
            )
    issues.extend(_text(issue) for issue in payload.get("issues", []) if _text(issue))


def _add_format_problem(questions: List[dict], issues: List[str]) -> None:
    if not any(item["field_key"] == "file:format" for item in questions):
        _add_question(questions, "file:format", _FORMAT_QUESTION)
    issues.append("规则解析与 LLM 回退均未提取到有效 BOM 行")


def _nvl72_kind(row: dict) -> str:
    text = " ".join(_text(row.get(key)) for key in ("model", "mlnx_opn", "opn", "description")).upper()
    if re.search(r"GB300\s*NVL72|GB300NVL72", text):
        return "gb300"
    if re.search(r"GB200\s*NVL72|GB200NVL72", text):
        return "gb200"
    return ""


def _port_form_from_text(text: str, kind: str) -> tuple[str, bool]:
    blob = _text(text).lower()
    if kind == "hps":
        if re.search(r"4\s*[x×]\s*400|400\s*g\s*[x×]\s*4|4\s*[x×]\s*400\s*g", blob):
            return "400Gx4", True
        if re.search(r"4\s*[x×]\s*200|200\s*g\s*[x×]\s*4", blob):
            return "200Gx4", True
        if re.search(r"2\s*[x×]\s*400|400\s*g\s*[x×]\s*2", blob):
            return "400Gx2", True
        return "400Gx2", False
    if re.search(r"4\s*[x×]\s*200|200\s*g\s*[x×]\s*4", blob):
        return "200Gx4", True
    if re.search(r"2\s*[x×]\s*200|200\s*g\s*[x×]\s*2", blob):
        return "200Gx2", True
    if re.search(r"4\s*[x×]\s*100|100\s*g\s*[x×]\s*4", blob):
        return "100Gx4", True
    if re.search(r"2\s*[x×]\s*100|100\s*g\s*[x×]\s*2", blob):
        return "100Gx2", True
    return "200Gx2", False


def derive_bom_overrides(rows: List[dict]) -> dict:
    """Map uploaded BOMList switch rows to engine aggregate fields so the rack layout uses the real quantities."""
    sums: Dict[str, Dict[str, float]] = {"compute": {}, "converged": {}, "border": {}, "oob": {}}
    flags = {"compute": False, "converged": False, "hps": False, "control": False, "oob": False}
    firewall_qty = 0.0

    def add(bucket: str, key: str, qty: float) -> None:
        sums[bucket][key] = sums[bucket].get(key, 0.0) + qty

    def active(row: dict) -> bool:
        section = _text(row.get("section")).lower()
        subsection = _text(row.get("subsection")).lower()
        return not re.search(r"spare|备件|备品", section) and not re.match(r"^spare\b", subsection)

    for row in rows:
        if not active(row):
            continue
        qty = float(row.get("qty") or 0)
        if qty <= 0:
            continue
        section = _text(row.get("section")).lower()
        subsection = _text(row.get("subsection")).lower()
        model = " ".join(_text(row.get(key)) for key in ("model", "opn", "mlnx_opn")).upper()
        desc = (_text(row.get("description")) + " " + _text(row.get("comment"))).lower()
        row_type = _text(row.get("type")).lower()
        is_switch = row_type in {"switch", "交换机"}

        # Hardware firewall rows only (avoid support contracts/optics/freight and comment text mentions).
        model_desc = (model + " " + desc).lower()
        firewall_model = bool(re.match(r"^(fg-|fortigate|pa-|srx)", model.strip().lower()))
        firewall_section = ("firewall" in section or "防火墙" in section) and "firewall" in (model + " " + desc).lower()
        if (firewall_model or firewall_section) and not re.search(r"support|forticare|service|光模块|运费|license", model_desc):
            firewall_qty += qty
            continue
        if not is_switch:
            continue
        if "compute fabric" in section:
            flags["compute"] = True
            if re.search(r"superspine|super[- ]?spine", subsection + " " + desc):
                add("compute", "superspines", qty)
            elif "spine" in subsection:
                add("compute", "spines", qty)
            elif "leaf" in subsection:
                add("compute", "leaves", qty)
            continue
        if ("converged eth" in section or "converged ethernet" in section or "ethernet network" in section) and "hps" not in section and "control plane" not in section:
            flags["converged"] = True
            if "border" in subsection:
                if "4700" in model:
                    add("border", "internet", qty)
                elif "5610" in model or "5600" in model:
                    add("border", "lease", qty)
                else:
                    add("border", "internet", qty)
            elif "spine" in subsection:
                add("converged", "ciSpine", qty)
            elif "leaf" in subsection:
                add("converged", "ciLeaf", qty)
            continue
        if "hps" in section:
            if "leaf" in subsection:
                flags["hps"] = True
                add("converged", "hpsLeaf", qty)
            elif "spine" in subsection:
                flags["hps"] = True
                add("converged", "hpsSpine", qty)
            continue
        if "control plane" in section:
            if "leaf" in subsection:
                flags["control"] = True
                add("converged", "cpLeaf", qty)
            elif "spine" in subsection:
                flags["control"] = True
                add("converged", "cpSpine", qty)
            continue
        if "oob" in section:
            flags["oob"] = True
            if "leaf" in subsection:
                add("oob", "suMgmtLeaf", qty)
            elif "spine" in subsection:
                add("oob", "oobSpine", qty)
            elif "core" in subsection:
                add("oob", "oobCore", qty)
    overrides: Dict[str, object] = {}
    if flags["compute"]:
        overrides["compute"] = {
            "leaves": int(round(sums["compute"].get("leaves", 0))),
            "spines": int(round(sums["compute"].get("spines", 0))),
            "superspines": int(round(sums["compute"].get("superspines", 0))),
        }
    if flags["converged"] or flags["hps"] or flags["control"]:
        overrides["converged"] = {
            "ciLeaf": int(round(sums["converged"].get("ciLeaf", 0))),
            "ciSpine": int(round(sums["converged"].get("ciSpine", 0))),
            "hpsLeaf": int(round(sums["converged"].get("hpsLeaf", 0))),
            "hpsSpine": int(round(sums["converged"].get("hpsSpine", 0))),
            "cpLeaf": int(round(sums["converged"].get("cpLeaf", 0))),
            "cpSpine": int(round(sums["converged"].get("cpSpine", 0))),
            "border": {
                "lease": int(round(sums["border"].get("lease", 0))),
                "internet": int(round(sums["border"].get("internet", 0))),
                "firewall": int(round(firewall_qty)),
            },
        }
    if flags["oob"]:
        overrides["oob"] = {
            "suMgmtLeaf": int(round(sums["oob"].get("suMgmtLeaf", 0))),
            "oobSpine": int(round(sums["oob"].get("oobSpine", 0))),
            "oobCore": int(round(sums["oob"].get("oobCore", 0))),
            "oobForOob": 0,
        }
    return overrides


def derive_platform_format(rows: List[dict], network_hints: set, extra_meta: Optional[dict] = None) -> dict:
    """Derive editable BOM Studio / Rack recommendation inputs from parsed rows."""
    meta = extra_meta or {}
    gpu_rows = []
    platform = ""
    for row in rows:
        kind = _nvl72_kind(row)
        if not kind:
            continue
        gpu_rows.append(row)
        if kind == "gb300":
            platform = "gb300"
        elif platform != "gb300":
            platform = "gb200"
    gpu_qty = None
    if gpu_rows:
        gpu_qty = int(round(sum(max(0.0, float(row.get("qty") or 0)) for row in gpu_rows)))
        if gpu_qty <= 0:
            gpu_qty = None

    def row_blob(row: dict) -> str:
        return " ".join(
            _text(row.get(key)) for key in ("section", "subsection", "model", "opn", "mlnx_opn", "description", "type", "comment")
        ).lower()

    all_blob = " ".join(row_blob(row) for row in rows)
    hints = set(network_hints or ())
    ib_signal = "ib" in hints or "ib xdr" in all_blob or "infiniband" in all_blob or bool(re.search(r"\bq3400\b|\bmms4a20\b|\bmms4a00\b|quantum[- ]?3", all_blob))
    roce_signal = "roce" in hints or "spectrum-x" in all_blob or bool(re.search(r"\broce\b", all_blob))
    network_type = ""
    # Prefer the actual Compute Fabric switch model/description over stale template markers
    # (e.g. a leftover "IB XDR" cell in a Spectrum-X BOM).
    compute_switch_blob = " ".join(
        " ".join(_text(row.get(key)) for key in ("model", "opn", "mlnx_opn", "description", "comment", "subsection"))
        for row in rows
        if "compute fabric" in _text(row.get("section")).lower() and _text(row.get("type")).lower() in {"switch", "交换机"}
    ).lower()
    if re.search(r"q3400|quantum|infiniband", compute_switch_blob):
        network_type = "ib"
    elif re.search(r"sn5610|sn5600|spectrum", compute_switch_blob):
        network_type = "roce"
    elif ib_signal:
        network_type = "ib"
    elif roce_signal:
        network_type = "roce"

    hps_rows: List[dict] = []
    app_rows: List[dict] = []
    for row in rows:
        if _nvl72_kind(row):
            continue
        blob = row_blob(row)
        typ = _text(row.get("type")).lower()
        if "ufm" in blob or "mua9702" in blob:
            continue
        if "server" not in typ and not (not typ and ("server" in blob or "服务器" in blob)):
            continue
        if re.search(r"\bhps\b|weka|storage appliance|high performance storage|高性能存储", blob):
            hps_rows.append(row)
        else:
            app_rows.append(row)
    hps_qty = int(round(sum(max(0.0, float(row.get("qty") or 0)) for row in hps_rows))) if hps_rows else None
    app_qty = int(round(sum(max(0.0, float(row.get("qty") or 0)) for row in app_rows))) if app_rows else None
    hps_port_form, hps_port_explicit = _port_form_from_text(" ".join(row_blob(row) for row in hps_rows), "hps")
    app_port_form, app_port_explicit = _port_form_from_text(" ".join(row_blob(row) for row in app_rows), "app")
    switch_blob = " ".join(
        f"{_text(row.get('model'))} {_text(row.get('opn'))}".upper() for row in rows if "switch" in _text(row.get("type")).lower()
    )
    switch_model = "SN5600" if ("SN5600" in switch_blob or "MSN5600" in switch_blob) else "SN5610"

    missing: List[dict] = []
    warnings: List[str] = []
    if platform == "gb200":
        missing.append({
            "field": "platform",
            "label": "计算平台",
            "message": f"检测到 GB200 NVL72（{gpu_qty or 0} 柜）；当前平台仅开放 GB300 NVL72 推荐落位，可继续规范化存档并下载格式化 Excel，但暂不能生成 GB300 推荐落位。",
            "blocking": True,
        })
    elif not platform:
        missing.append({
            "field": "platform",
            "label": "计算平台",
            "message": "未识别到 GB300 NVL72 / GB200 NVL72 GPU 整柜行，请确认计算平台并补充 GPU 整柜数量。",
            "options": [{"value": "gb300", "label": "GB300 NVL72"}],
            "blocking": True,
        })
    if gpu_qty is None:
        missing.append({
            "field": "racks",
            "label": "GPU 机柜数量",
            "message": "未识别到 NVL72 GPU 整柜数量，请补充 GPU 机柜数量（台/柜）。",
            "blocking": True,
        })
    if not network_type:
        missing.append({
            "field": "networkType",
            "label": "网络技术",
            "message": "无法判断计算网络技术（IB XDR / RoCE），请选择。",
            "options": [{"value": "ib", "label": "InfiniBand · Quantum-3"}, {"value": "roce", "label": "RoCE · Spectrum-X"}],
            "blocking": True,
        })
    if hps_qty is None:
        missing.append({
            "field": "hpsServers",
            "label": "HPS 服务器数量",
            "message": "未识别到 HPS 服务器（Weka / HPS / Storage Appliance）数量；如无 HPS 请填写 0。",
            "allow_zero": True,
            "blocking": True,
        })
    if app_qty is None:
        missing.append({
            "field": "appServers",
            "label": "普通服务器数量",
            "message": "未识别到普通/管理/对象存储服务器数量；如无普通服务器请填写 0。",
            "allow_zero": True,
            "blocking": True,
        })
    if hps_rows and not hps_port_explicit:
        warnings.append("HPS 端口形态未在 BOM 中明确，默认按 2×400G（400Gx2），可在格式化面板修改。")
    if app_rows and not app_port_explicit:
        warnings.append("普通服务器端口形态默认按 200G×2（200Gx2），可在格式化面板修改。")
    if not hps_rows and hps_qty is None:
        warnings.append("当前 BOM 中未识别到 HPS 服务器行；如项目无 HPS，请在格式化面板确认填 0。")

    inputs = {
        "platform": platform,
        "networkType": network_type,
        "racks": gpu_qty,
        "hpsServers": hps_qty,
        "hpsPortForm": hps_port_form,
        "appServers": app_qty,
        "appPortForm": app_port_form,
        "switchModel": switch_model,
        "appServerGroups": ([{"form": app_port_form, "qty": app_qty}] if app_qty is not None else []),
    }
    return {
        "schema": "nf.bom-format/v1",
        "platform": platform,
        "platform_supported": platform == "gb300",
        "network_type": network_type,
        "racks": gpu_qty,
        "hps_servers": hps_qty,
        "hps_port_form": hps_port_form,
        "app_servers": app_qty,
        "app_port_form": app_port_form,
        "switch_model": switch_model,
        "inputs": inputs,
        "overrides": derive_bom_overrides(rows),
        "missing": missing,
        "warnings": warnings,
        "detected": {
            "gpu_rows": len(gpu_rows),
            "hps_rows": len(hps_rows),
            "app_rows": len(app_rows),
            "gpu_qty": gpu_qty,
        },
        "source": {
            "selected_sheet": meta.get("selected_sheet"),
            "scenario_sheets": meta.get("scenario_sheets") or [],
            "ignored_sheets": meta.get("ignored_sheets") or [],
        },
    }


def parse_bom_workbook(path, filename: str, use_llm: bool = False, preferred_sheet: Optional[str] = None) -> dict:  # noqa: DICT_OK
    workbook = _open_workbook(str(Path(path)))
    metadata: Dict[str, str] = {}
    sheet_reports: List[dict] = []
    sheets_with_bom = 0
    try:
        sheet_names = [sheet.title for sheet in workbook.worksheets]
        for sheet in workbook.worksheets:
            local_rows: List[dict] = []
            local_questions: List[dict] = []
            local_issues: List[str] = []
            collector = (local_rows, local_questions, local_issues)
            header = None
            header_mode = None
            section = ""
            subsection = ""
            header_found = False
            nonempty_rows = 0
            max_cols = 0
            keyword_seen = False
            sheet_hints = set()
            for row_no, row in enumerate(sheet.iter_rows(values_only=True), 1):
                texts = [_text(value) for value in row]
                if any(texts):
                    nonempty_rows += 1
                    max_cols = max(max_cols, len([value for value in texts if value]))
                    if row_no <= 20:
                        raw_text = " ".join(texts).lower()
                        if "ib xdr" in raw_text or "infiniband" in raw_text:
                            sheet_hints.add("ib")
                        if "spectrum-x" in raw_text or "spectrum x" in raw_text or "roce" in raw_text:
                            sheet_hints.add("roce")
                        if re.search(r"型号|model|描述|description|数量|qty|quantity|物料|opn|bom", raw_text):
                            keyword_seen = True
                if row_no <= 10:
                    _collect_metadata(row, metadata)
                if header is None:
                    if row_no <= 30:
                        server_header = _server_header_map(row)
                        if server_header:
                            header = server_header
                            header_mode = "server"
                            header_found = True
                            sheets_with_bom += 1
                            continue
                        candidate = _header_map(row)
                        if len(candidate) >= 3:
                            header = candidate
                            header_mode = "generic"
                            header_found = True
                            sheets_with_bom += 1
                            continue
                    continue
                if not any(texts):
                    continue
                if header_mode == "server":
                    if _server_header_map(row) == header:
                        continue
                    def cell(key):
                        idx = header.get(key)
                        return row[idx] if idx is not None and idx < len(row) else None
                    brand = _text(cell("brand"))
                    name = _text(cell("name"))
                    config = _text(cell("configuration"))
                    remark = _text(cell("remark"))
                    if not (brand or name or config or cell("qty")):
                        continue
                    model = name or brand or config[:100]
                    comment_parts = []
                    if brand and brand != model:
                        comment_parts.append(brand)
                    if remark:
                        comment_parts.append(remark)
                    values = {
                        "section": "Servers",
                        "subsection": name or brand or "Server",
                        "mlnx_opn": model,
                        "model": model,
                        "description": config or model,
                        "qty": cell("qty"),
                        "type": "Server",
                        "comment": " · ".join(comment_parts),
                        "unit": "EA",
                    }
                    _append_row(values, (sheet.title, row_no), collector)
                    continue
                if _header_map(row) == header or _is_header_like(row):
                    continue
                values = {field: row[index] if index < len(row) else None for field, index in header.items()}
                cat1_text = _text(values.get("cat1"))
                if re.search(r"(总数|合计|小计|可复用总数|\btotal\b|grand total)", cat1_text, re.I):
                    qty_check = _optional_number(values.get("qty"))
                    if qty_check in (None, 0):
                        continue
                section = cat1_text or section
                subsection = _text(values.get("cat2")) or subsection
                values["section"] = section
                values["subsection"] = subsection
                _append_row(values, (sheet.title, row_no), collector)
            nvl_rows = [row for row in local_rows if _nvl72_kind(row)]
            sheet_reports.append({
                "name": sheet.title,
                "rows": local_rows,
                "questions": local_questions,
                "issues": local_issues,
                "header_found": header_found,
                "looks_like_bom": (not header_found and nonempty_rows >= 2 and max_cols >= 2 and keyword_seen),
                "nvl72_rows": nvl_rows,
                "network_hints": sheet_hints,
                "nonempty_rows": nonempty_rows,
            })
    finally:
        workbook.close()

    scenario_reports = [item for item in sheet_reports if item["nvl72_rows"]]
    scenario_names = [item["name"] for item in scenario_reports]
    selected_report = None
    extra_questions: List[dict] = []
    extra_issues: List[str] = []
    meta_extra: Dict[str, object] = {}
    chosen_reports: List[dict] = []

    if scenario_reports:
        if preferred_sheet:
            selected_report = next((item for item in scenario_reports if item["name"] == preferred_sheet), None)
        if selected_report is None:
            selected_report = max(
                scenario_reports,
                key=lambda item: (
                    sum(max(0.0, float(row.get("qty") or 0)) for row in item["nvl72_rows"]),
                    len(item["rows"]),
                ),
            )
        selected_name = selected_report["name"]
        ignored = [item["name"] for item in scenario_reports if item is not selected_report]
        if len(scenario_reports) > 1 and not preferred_sheet:
            summary_text = "；".join(
                f"{item['name']}（{int(round(sum(max(0.0, float(row.get('qty') or 0)) for row in item['nvl72_rows'])))} 柜 / {len(item['rows'])} 行）"
                for item in scenario_reports
            )
            extra_questions.append({
                "field_key": "file:sheet",
                "question": f"检测到多个 BOM 场景工作表：{summary_text}。当前已默认按主表「{selected_name}」解析；请选择要继续解析的场景工作表并提交，系统会按所选工作表重新解析。",
                "options": scenario_names,
            })
        if ignored:
            extra_issues.append(f"检测到多个 BOM 场景工作表；当前采用「{selected_name}」，未纳入：{'、'.join(ignored)}。")
        meta_extra = {
            "selected_sheet": selected_name,
            "scenario_sheets": scenario_names,
            "ignored_sheets": ignored,
            "sheet_candidates": scenario_names,
        }
        chosen_reports = [selected_report] + [
            item for item in sheet_reports if item not in scenario_reports and item["header_found"]
        ]
    else:
        if preferred_sheet:
            chosen_reports = [item for item in sheet_reports if item["name"] == preferred_sheet and item["header_found"]]
        if not chosen_reports:
            chosen_reports = [item for item in sheet_reports if item["header_found"]]
        meta_extra = {
            "selected_sheet": chosen_reports[0]["name"] if len(chosen_reports) == 1 else None,
            "scenario_sheets": [],
            "ignored_sheets": [],
            "sheet_candidates": [],
        }

    rows: List[dict] = []
    questions: List[dict] = []
    issues: List[str] = []
    for item in chosen_reports:
        rows.extend(item["rows"])
        questions.extend(item["questions"])
        issues.extend(item["issues"])
    questions.extend(extra_questions)
    issues.extend(extra_issues)

    chosen_names = {item["name"] for item in chosen_reports}
    for item in sheet_reports:
        if item["name"] in chosen_names:
            continue
        if item["header_found"]:
            continue
        if item["looks_like_bom"]:
            extra_question = {
                "field_key": f"sheet:{item['name']}:format",
                "question": (
                    f"工作表「{item['name']}」包含表格/物料数据，但未识别到完整 BOM 表头（至少需要 型号/OPN、数量/Qty，建议包含描述、类型、备注）。"
                    "请补充列头后重新上传，或按标准 BOMList 格式整理该表；若该表不属于 BOM，可忽略此问题。"
                ),
                "options": [],
            }
            questions.append(extra_question)
            issues.append(f"工作表「{item['name']}」未识别到完整 BOM 表头（请补充必要列：型号/OPN、数量/Qty，建议描述、类型、备注）")

    network_hints = set()
    for item in chosen_reports:
        network_hints.update(item["network_hints"])
    meta_extra["network_hints"] = sorted(network_hints)
    meta_extra["sheet_reports"] = [
        {
            "name": item["name"],
            "header_found": item["header_found"],
            "row_count": len(item["rows"]),
            "selected": item["name"] in chosen_names,
        }
        for item in sheet_reports
    ]

    raw_output: dict = {}
    llm_used = False
    llm_model = None
    if not rows:
        llm_configured = bool(settings.LLM_BASE_URL and settings.LLM_API_KEY)
        if use_llm and llm_configured:
            try:
                payload = _llm_extract(str(Path(path)))
                collector = (rows, questions, issues)
                _merge_llm_result(payload, collector)
            except (httpx.HTTPError, OSError, ValueError, KeyError, TypeError, IndexError, _LlmResponseError) as exc:
                raw_output = {"error": _text(exc)[:4000]}
                issues.append("LLM 回退解析失败：" + _text(exc)[:500])
                _add_format_problem(questions, issues)
            else:
                llm_used = True
                llm_model = settings.LLM_MODEL
                raw_output = payload
                if not rows:
                    _add_format_problem(questions, issues)
        else:
            _add_format_problem(questions, issues)

    format_summary = derive_platform_format(rows, network_hints, meta_extra)
    type_counts: Dict[str, int] = {}
    section_counts: Dict[str, int] = {}
    for row in rows:
        if row["type"]:
            type_counts[row["type"]] = type_counts.get(row["type"], 0) + 1
        if row["section"]:
            section_counts[row["section"]] = section_counts.get(row["section"], 0) + 1
    summary = {
        "row_count": len(rows),
        "total_qty": round(sum(row["qty"] for row in rows), 4),
        "type_counts": type_counts,
        "section_counts": section_counts,
        "question_count": len(questions),
        "issue_count": len(issues),
        "sheets_scanned": len(sheet_names),
        "sheets_with_bom": sheets_with_bom,
        "metadata": metadata,
        "format": format_summary,
    }
    meta = {
        "source_filename": filename,
        "sheets": sheet_names,
        "metadata": metadata,
        "format": format_summary,
        **meta_extra,
    }
    return {
        "rows": rows,
        "questions": questions,
        "issues": issues,
        "summary": summary,
        "format": format_summary,
        "meta": meta,
        "llm_used": llm_used,
        "llm_model": llm_model,
        "raw_output": raw_output,
    }
