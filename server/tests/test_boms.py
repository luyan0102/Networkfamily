from __future__ import annotations

from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.main import app
from tests.conftest import create_project, csrf_headers

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _sample_workbook(first_qty=2):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Network BOM"
    sheet.append(["Customer", "Example"])
    sheet.append(["Reference Architecture", "Spectrum-X"])
    sheet.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "Qty", "Description", "Type", "Comment"])
    sheet.append(["Compute", "Spine", "980-9I30", "MSN5610", first_qty, "Core switch", "Switch", "paired"])
    sheet.append([None, None, "930-9X00", "MMS4X00-NM-T", None, "Optical module", "Module", "check qty"])
    sheet.append([None, None, "930-9Y00", "MMS4X00-NM-T", 3, "Optical module", "Module", "merged-like"])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def _upload(client, login_data, project_id, first_qty=2):
    return client.post(
        f"/api/v1/projects/{project_id}/boms/upload",
        files={"file": ("sample.xlsx", _sample_workbook(first_qty), XLSX_MIME)},
        data={"name": "测试 BOM", "use_llm": "false"},
        headers=csrf_headers(login_data),
    )


@pytest.fixture()
def uploaded_bom(client, admin_login):
    project = create_project(client, admin_login)
    response = _upload(client, admin_login, project["id"])
    assert response.status_code == 201, response.text
    return project, response.json()


def test_rule_upload_creates_version_rows_job_and_question(uploaded_bom):
    project, payload = uploaded_bom
    bom = payload["bom"]
    assert bom["project_id"] == project["id"]
    assert bom["version_no"] == 1
    assert bom["source_type"] == "upload"
    assert bom["status"] == "draft"
    assert bom["name"] == "测试 BOM"
    assert bom["summary_json"]["row_count"] == 3
    assert bom["summary_json"]["total_qty"] == 5
    assert bom["meta_json"]["questions_open"] == 1
    assert payload["job"]["status"] == "needs_answers"
    assert payload["job"]["engine"] == "rule"
    assert payload["job"]["llm_used"] is False
    assert len(payload["rows"]) == 3
    assert [row["section"] for row in payload["rows"]] == ["Compute"] * 3
    assert [row["subsection"] for row in payload["rows"]] == ["Spine"] * 3
    assert payload["rows"][0]["model"] == "MSN5610"
    assert payload["rows"][0]["opn"] == "980-9I30"
    assert payload["rows"][0]["role"] == "switch"
    assert payload["rows"][1]["qty"] == 0
    assert payload["rows"][1]["source_row"] == 5
    assert payload["rows"][1]["confidence"] == 0.4
    assert payload["rows"][2]["role"] == "module"
    assert len(payload["questions"]) == 1
    assert payload["questions"][0]["field_key"] == "row:Network BOM:5:qty"
    assert payload["questions"][0]["status"] == "open"


def test_detail_list_rows_and_questions(client, uploaded_bom):
    project, payload = uploaded_bom
    bom_id = payload["bom"]["id"]
    listed = client.get(f"/api/v1/projects/{project['id']}/boms")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == bom_id
    detail = client.get(f"/api/v1/boms/{bom_id}")
    assert detail.status_code == 200
    assert detail.json()["rows"][2]["model"] == "MMS4X00-NM-T"
    assert len(detail.json()["questions"]) == 1
    rows = client.get(f"/api/v1/boms/{bom_id}/rows")
    assert rows.status_code == 200
    assert rows.json()["total"] == 3
    questions = client.get(f"/api/v1/boms/{bom_id}/questions")
    assert questions.status_code == 200
    assert questions.json()["items"][0]["options_json"] == []


def test_answer_then_confirm(client, admin_login, uploaded_bom):
    _, payload = uploaded_bom
    bom_id = payload["bom"]["id"]
    question_id = payload["questions"][0]["id"]
    blocked = client.post(f"/api/v1/boms/{bom_id}/confirm", headers=csrf_headers(admin_login))
    assert blocked.status_code == 409
    assert blocked.json()["detail"] == "存在未回答的解析问题"
    invalid = client.post(
        f"/api/v1/boms/{bom_id}/questions/{question_id}/answer",
        json={"answer": "not-a-number"},
        headers=csrf_headers(admin_login),
    )
    assert invalid.status_code == 400
    assert client.get(f"/api/v1/boms/{bom_id}").json()["questions"][0]["status"] == "open"
    answered = client.post(
        f"/api/v1/boms/{bom_id}/questions/{question_id}/answer",
        json={"answer": "2"},
        headers=csrf_headers(admin_login),
    )
    assert answered.status_code == 200, answered.text
    assert answered.json()["question"]["status"] == "answered"
    assert answered.json()["question"]["answer"] == "2"
    assert answered.json()["bom"]["meta_json"]["questions_open"] == 0
    assert answered.json()["bom"]["summary_json"]["total_qty"] == 7
    detail = client.get(f"/api/v1/boms/{bom_id}").json()
    answered_row = next(row for row in detail["rows"] if row["source_row"] == 5)
    assert answered_row["qty"] == 2
    confirmed = client.post(f"/api/v1/boms/{bom_id}/confirm", headers=csrf_headers(admin_login))
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"
    assert confirmed.json()["confirmed_by_id"]
    assert confirmed.json()["confirmed_at"]
    repeated = client.post(
        f"/api/v1/boms/{bom_id}/confirm", json={"force": True}, headers=csrf_headers(admin_login)
    )
    assert repeated.status_code == 409


def test_versions_normalized_download_and_diff(client, admin_login, uploaded_bom):
    project, first = uploaded_bom
    second_response = _upload(client, admin_login, project["id"], first_qty=4)
    assert second_response.status_code == 201, second_response.text
    second = second_response.json()
    assert second["bom"]["version_no"] == 2
    listed = client.get(f"/api/v1/projects/{project['id']}/boms")
    assert [item["version_no"] for item in listed.json()["items"]] == [2, 1]
    downloaded = client.get(f"/api/v1/boms/{second['bom']['id']}/normalized.xlsx")
    assert downloaded.status_code == 200
    assert downloaded.content.startswith(b"PK")
    assert downloaded.headers["content-type"] == XLSX_MIME
    assert downloaded.headers["content-disposition"] == 'attachment; filename="BOM-v2-normalized.xlsx"'
    workbook = load_workbook(BytesIO(downloaded.content), read_only=True)
    assert workbook.sheetnames == ["标准化BOM", "解析报告", "待补充项", "BOM Studio 输入"]
    assert workbook["标准化BOM"].max_row == 4
    studio_values = [row[0] for row in workbook["BOM Studio 输入"].iter_rows(min_row=2, values_only=True) if row and row[0]]
    assert "计算平台" in studio_values and "GPU 机柜数量" in studio_values and "网络技术" in studio_values
    pending_values = list(workbook["待补充项"].iter_rows(min_row=2, values_only=True))
    assert any("row:Network BOM:5:qty" in str(row[0]) for row in pending_values)
    workbook.close()
    difference = client.get(f"/api/v1/boms/{second['bom']['id']}/diff?against={first['bom']['id']}")
    assert difference.status_code == 200, difference.text
    assert difference.json()["against"] == first["bom"]["id"]
    assert difference.json()["summary"] == {
        "added": 0,
        "removed": 0,
        "changed": 1,
        "old_total": 5,
        "new_total": 7,
    }
    assert difference.json()["changed"][0]["old_qty"] == 2
    assert difference.json()["changed"][0]["new_qty"] == 4


def test_manual_and_engine_creation_validation(client, admin_login):
    project = create_project(client, admin_login)
    payload = {
        "name": "Generated BOM",
        "engine_profile": "custom-v1",
        "input_json": {"racks": 2},
        "rows": [
            {"section": "Network", "model": "SN5610", "qty": 4, "type": "Switch"},
            {"section": "Optics", "model": "MMS4X00-NM-T", "qty": 8, "type": "Module"},
        ],
    }
    created = client.post(
        f"/api/v1/projects/{project['id']}/boms", json=payload, headers=csrf_headers(admin_login)
    )
    assert created.status_code == 201, created.text
    assert created.json()["bom"]["source_type"] == "engine"
    assert len(created.json()["rows"]) == 2
    assert created.json()["bom"]["summary_json"] == {"row_count": 2, "total_qty": 12}
    manual = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        json={"name": "Manual", "rows": [{"model": "Cable", "qty": 1}]},
        headers=csrf_headers(admin_login),
    )
    assert manual.status_code == 201
    assert manual.json()["bom"]["version_no"] == 2
    assert manual.json()["bom"]["source_type"] == "manual"
    empty = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        json={"name": "Invalid", "rows": []},
        headers=csrf_headers(admin_login),
    )
    assert empty.status_code == 400
    missing_model = client.post(
        f"/api/v1/projects/{project['id']}/boms",
        json={"name": "Invalid", "rows": [{"qty": 1}]},
        headers=csrf_headers(admin_login),
    )
    assert missing_model.status_code == 400


def test_viewer_cannot_access_bom_endpoints(client, admin_login, uploaded_bom):
    project, payload = uploaded_bom
    created = client.post(
        "/api/v1/users",
        json={"username": "viewer", "password": "viewer-password", "roles": ["viewer"]},
        headers=csrf_headers(admin_login),
    )
    assert created.status_code == 201
    with TestClient(app) as viewer_client:
        login = viewer_client.post(
            "/api/v1/auth/login", json={"username": "viewer", "password": "viewer-password"}
        )
        assert login.status_code == 200
        headers = csrf_headers(login.json())
        assert viewer_client.get(f"/api/v1/boms/{payload['bom']['id']}").status_code == 403
        denied_upload = _upload(viewer_client, login.json(), project["id"])
        assert denied_upload.status_code == 403
        denied_list = viewer_client.get(f"/api/v1/projects/{project['id']}/boms")
        assert denied_list.status_code == 403
        denied_confirm = viewer_client.post(
            f"/api/v1/boms/{payload['bom']['id']}/confirm", headers=headers
        )
        assert denied_confirm.status_code == 403


def test_upload_rejects_invalid_extension_and_corrupt_workbook(client, admin_login):
    project = create_project(client, admin_login)
    invalid_extension = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("sample.csv", b"model,qty\nSN5610,1\n", "text/csv")},
        headers=csrf_headers(admin_login),
    )
    assert invalid_extension.status_code == 400
    corrupt = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("broken.xlsx", b"not a workbook", XLSX_MIME)},
        headers=csrf_headers(admin_login),
    )
    assert corrupt.status_code == 400


def _common_bomlist_workbook(racks=144):
    workbook = Workbook()
    main = workbook.active
    main.title = "144 Racks GB300 BOM - IB XDR"
    main.append(["Customer", "Aolani", "Reference Architecture", "NCP"])
    main.append(["Compute Node", "HGX GB300 CX8"])
    main.append(["COMPUTE POD", "", "", "Enter desired Pods Qty.>>>"])
    main.append(["", "", "", "", "IB XDR"])
    main.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "", "Description", "Type", "Comment1"])
    main.append(["Compute", "Node", "OEM-SUPPLIED", "GB300NVL72", racks, "MGX GB300 NVL72 Integrated Rack", "Server", "integrated rack"])
    main.append(["Compute", "Node", "980-9I068-00NM00", "MMS1X00-NS400", racks * 36, "400GbE transceiver", "Transceiver", "DPU ports"])
    main.append(["HPS", "Leaf", "CUSTOMER-SUPPLIED", "STORAGE APPLIANCE", 200, "Storage Appliance (2x 400GbE OSFP)", "Server", "HPS"])
    main.append(["Control Plane & Obj Strg", "Leaf", "CUSTOMER-SUPPLIED", "", 150, "100G Control Plane / Management Servers (CPU-Only)", "Server", ""])
    main.append(["Compute Fabric", "Spine", "920-9B36F-00RX-8S0", "Q3400", 8, "Quantum-3 IB Switch", "Switch", "IB spine"])
    server = workbook.create_sheet("Servers")
    server.append(["Server Name", "", "Configuration", "Quantity", "Remark"])
    server.append(["Rafay", "Rafay Server", "CPU: 6530P\nMemory: 192GiB", 4, "Controller 3 / Agent 1"])
    server.append(["Weka", "HPS", "CPU: AMD EPYC\nMemory: 768GiB", 8, "HPS nodes"])
    firewall = workbook.create_sheet("Firewall")
    firewall.append(["序号", "型号", "描述", "数量"])
    firewall.append([1, "FG-401G", "4 x 25G SFP28", 2])
    sw = workbook.create_sheet("SW-TO-Firewall")
    sw.append(["类别", "型号", "使用数量", "", "数量小计"])
    sw.append(["交换机", "RG-S6510-48VS8CQ", 2, 1, 3])
    sw.append(["光模块", "100G-QSFP28-SR4", 4, 2, 6])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def test_common_nvidia_bomlist_sheets_formats_and_derives_bom_studio_inputs(client, admin_login):
    project = create_project(client, admin_login)
    response = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("common-gb300.xlsx", _common_bomlist_workbook(144), XLSX_MIME)},
        data={"name": "NCP common", "use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    payload = response.json()
    by_sheet = {}
    for row in payload["rows"]:
        by_sheet[row["extra_json"].get("sheet")] = by_sheet.get(row["extra_json"].get("sheet"), 0) + 1
    assert by_sheet["144 Racks GB300 BOM - IB XDR"] == 5
    assert by_sheet["Servers"] == 2
    assert by_sheet["Firewall"] == 1
    assert by_sheet["SW-TO-Firewall"] == 2
    assert payload["questions"] == []
    assert payload["issues"] == []
    gpu = next(row for row in payload["rows"] if row["model"] == "GB300NVL72")
    assert gpu["qty"] == 144
    hps_row = next(row for row in payload["rows"] if row["model"] == "STORAGE APPLIANCE")
    assert hps_row["qty"] == 200 and "400GbE" in hps_row["description"]
    server_hps = next(row for row in payload["rows"] if row["extra_json"].get("sheet") == "Servers" and row["model"] == "HPS")
    assert server_hps["qty"] == 8 and server_hps["type"] == "Server"
    swe = next(row for row in payload["rows"] if row["extra_json"].get("sheet") == "SW-TO-Firewall" and row["model"] == "RG-S6510-48VS8CQ")
    assert swe["qty"] == 2 and swe["extra_json"].get("subtotal_qty") == 3
    fmt = payload["format"]
    assert fmt["platform"] == "gb300" and fmt["platform_supported"] is True
    assert fmt["network_type"] == "ib"
    assert fmt["racks"] == 144
    assert fmt["hps_servers"] == 208  # 200 main + 8 Servers(Weka/HPS)
    assert fmt["app_servers"] == 154  # 150 main + 4 Servers(Rafay)
    assert fmt["inputs"]["platform"] == "gb300"
    assert fmt["inputs"]["networkType"] == "ib"
    assert fmt["inputs"]["racks"] == 144
    assert fmt["missing"] == []


def test_multi_scenario_sheets_are_not_merged_and_sheet_answer_reparses(client, admin_login):
    workbook = Workbook()
    big = workbook.active
    big.title = "144 Racks GB300 BOM - IB XDR"
    big.append(["", "", "", "", "IB XDR"])
    big.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "Qty", "Description", "Type", "Comment"])
    big.append(["Compute", "Node", "OEM-SUPPLIED", "GB300NVL72", 144, "MGX GB300 NVL72 Integrated Rack", "Server", ""])
    small = workbook.create_sheet("16 Rack GB300")
    small.append(["", "", "", "", "IB XDR"])
    small.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "Qty", "Description", "Type", "Comment"])
    small.append(["Compute", "Node", "OEM-SUPPLIED", "GB300NVL72", 16, "MGX GB300 NVL72 Integrated Rack", "Server", ""])
    output = BytesIO()
    workbook.save(output)
    project = create_project(client, admin_login)
    uploaded = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("multi-scenario.xlsx", output.getvalue(), XLSX_MIME)},
        data={"use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    assert uploaded.status_code == 201, uploaded.text
    payload = uploaded.json()
    assert len(payload["rows"]) == 1
    assert payload["rows"][0]["qty"] == 144
    assert payload["bom"]["meta_json"]["selected_sheet"] == "144 Racks GB300 BOM - IB XDR"
    assert payload["bom"]["meta_json"]["ignored_sheets"] == ["16 Rack GB300"]
    assert payload["format"]["racks"] == 144
    assert len(payload["questions"]) == 1
    question = payload["questions"][0]
    assert question["field_key"] == "file:sheet"
    assert question["options_json"] == ["144 Racks GB300 BOM - IB XDR", "16 Rack GB300"]
    blocked = client.post(f"/api/v1/boms/{payload['bom']['id']}/confirm", headers=csrf_headers(admin_login))
    assert blocked.status_code == 409
    answered = client.post(
        f"/api/v1/boms/{payload['bom']['id']}/questions/{question['id']}/answer",
        json={"answer": "16 Rack GB300"},
        headers=csrf_headers(admin_login),
    )
    assert answered.status_code == 200, answered.text
    detail = client.get(f"/api/v1/boms/{payload['bom']['id']}").json()
    assert len(detail["rows"]) == 1 and detail["rows"][0]["qty"] == 16
    assert detail["meta_json"]["selected_sheet"] == "16 Rack GB300"
    assert detail["format"]["racks"] == 16
    assert detail["questions"] == [] or all(q["status"] != "open" for q in detail["questions"])
    confirmed = client.post(f"/api/v1/boms/{payload['bom']['id']}/confirm", headers=csrf_headers(admin_login))
    assert confirmed.status_code == 200, confirmed.text


def test_format_preview_reports_missing_values_and_prompts_for_unrecognized_sheet(client, admin_login):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "MyBom"
    sheet.append(["This is a custom BOM export"])
    sheet.append(["Item", "Spec"])
    sheet.append(["Widget A", "Model X"])
    sheet.append(["Widget B", "Model Y"])
    output = BytesIO()
    workbook.save(output)
    project = create_project(client, admin_login)
    preview = client.post(
        "/api/v1/boms/format/preview",
        files={"file": ("custom-format.xlsx", output.getvalue(), XLSX_MIME)},
        data={"use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    # Sheet lacks qty/model? Item/Spec aren't standard headers -> unrecognized sheet prompt; no rows.
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert data["rows"] == []
    assert any(q["field_key"].startswith("sheet:MyBom:format") for q in data["questions"])
    assert data["format"]["platform"] == ""
    assert {item["field"] for item in data["format"]["missing"]} >= {"platform", "racks", "networkType", "hpsServers", "appServers"}
    assert client.get(f"/api/v1/projects/{project['id']}/boms").json()["total"] == 0


def test_spectrum_x_bomlist_ignores_stale_ib_marker_and_exposes_actual_switch_overrides(client, admin_login):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Sheet1"
    sheet.append(["COMPUTE POD", "", "", "Enter desired Pods Qty.>>>"])
    sheet.append(["", "", "", "", "IB XDR"])
    sheet.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "", "Description", "Type", "Comment1"])
    sheet.append(["Compute", "Node", "OEM-SUPPLIED", "GB300NVL72", 32, "MGX GB300 NVL72 Integrated Rack", "Server", ""])
    sheet.append(["Compute Fabric", "Spine", "920-9N42F-00RI-3C1", "MSN5610", 36, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "SPX Spine switches"])
    sheet.append(["Compute Fabric", "Leaf", "920-9N42F-00RI-3C1", "MSN5610", 128, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "SPX Leaf switches"])
    sheet.append(["Converged Eth Network", "Spine", "920-9N42F-00RI-3C1", "MSN5610", 4, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "CONVERGED SPINE SWITCHES"])
    sheet.append(["Converged Eth Network", "Leaf", "920-9N42F-00RI-3C1", "MSN5610", 24, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "TAN LEAF SWITCHES"])
    sheet.append(["Converged Eth Network", "Border Leaf", "920-9N301-00RB-0C0", "MSN4700-WS2RC", 2, "NVIDIA Spectrum-3 based 400GbE 1U Open Ethernet switch", "Switch", "BORDER LEAF"])
    sheet.append(["HPS", "Leaf", "920-9N42F-00RI-3C1", "MSN5610", 4, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "HPS LEAF SWITCHES"])
    sheet.append(["HPS", "Leaf", "CUSTOMER-SUPPLIED", "STORAGE APPLIANCE", 76, "Storage Appliance (2x 400GbE OSFP)", "Server", ""])
    sheet.append(["Control Plane & Obj Strg", "Leaf", "920-9N42F-00RI-3C1", "MSN5610", 2, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "CONTROL PLANE LEAF"])
    sheet.append(["Control Plane & Obj Strg", "Leaf", "CUSTOMER-SUPPLIED", "", 100, "200G Control Plane / Management Servers (CPU-Only)", "Server", ""])
    sheet.append(["OOB (Core POD)", "Core", "920-9N42F-00RI-3C1", "MSN5610", 2, "NVIDIA Spectrum-4 based 800GbE 2U Open Ethernet switch", "Switch", "OOB Core"])
    sheet.append(["OOB (Core POD)", "Spine", "920-9N301-00RB-0C0", "MSN4700-WS2RC", 2, "NVIDIA Spectrum-3 based 400GbE 1U Open Ethernet switch", "Switch", "OOB Spine Core"])
    sheet.append(["OOB (Core POD)", "Leaf", "920-9N110-00R1-0C0", "MSN2201-CB2RC", 14, "Nvidia Spectrum based 1GBase-T/100GbE 1U Open Ethernet switch", "Switch", "OOB Leaf Core"])
    sheet.append(["OOB (Compute POD)", "Spine", "920-9N301-00RB-0C0", "MSN4700-WS2RC", 7, "NVIDIA Spectrum-3 based 400GbE 1U Open Ethernet switch", "Switch", "OOB Spine Compute"])
    sheet.append(["OOB (Compute POD)", "Leaf", "920-9N110-00R1-0C0", "MSN2201-CB2RC", 50, "Nvidia Spectrum based 1GBase-T/100GbE 1U Open Ethernet switch", "Switch", "OOB Leaf Compute"])
    output = BytesIO()
    workbook.save(output)
    project = create_project(client, admin_login)
    response = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("32Gb300.xlsx", output.getvalue(), XLSX_MIME)},
        data={"use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    payload = response.json()
    fmt = payload["format"]
    assert fmt["network_type"] == "roce"  # Compute Fabric switch description wins over stale IB XDR marker
    assert fmt["racks"] == 32
    overrides = fmt["overrides"]
    assert overrides["compute"] == {"leaves": 128, "spines": 36, "superspines": 0}
    assert overrides["converged"]["ciLeaf"] == 24
    assert overrides["converged"]["ciSpine"] == 4
    assert overrides["converged"]["hpsLeaf"] == 4
    assert overrides["converged"]["cpLeaf"] == 2
    assert overrides["converged"]["border"] == {"lease": 0, "internet": 2, "firewall": 0}
    assert overrides["oob"] == {"suMgmtLeaf": 64, "oobSpine": 9, "oobCore": 2, "oobForOob": 0}


def test_gb200_bomlist_formats_but_warns_that_rack_recommendation_is_gb300_only(client, admin_login):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Sheet1"
    sheet.append(["", "", "", "", "IB XDR"])
    sheet.append(["Cat1", "Cat2", "OPN", "MLNX OPN", "", "Description", "Type", "Comment1"])
    sheet.append(["Compute", "Node", "OEM-SUPPLIED", "GB200NVL72", 56, "MGX GB200 NVL72 Integrated Rack", "Server", ""])
    output = BytesIO()
    workbook.save(output)
    project = create_project(client, admin_login)
    response = client.post(
        f"/api/v1/projects/{project['id']}/boms/upload",
        files={"file": ("gb200.xlsx", output.getvalue(), XLSX_MIME)},
        data={"use_llm": "false"},
        headers=csrf_headers(admin_login),
    )
    assert response.status_code == 201, response.text
    fmt = response.json()["format"]
    assert fmt["platform"] == "gb200"
    assert fmt["platform_supported"] is False
    assert fmt["racks"] == 56 and fmt["network_type"] == "ib"
    assert any(item["field"] == "platform" and "GB200" in item["message"] for item in fmt["missing"])
