from __future__ import annotations

from datetime import datetime, timedelta, timezone
from io import BytesIO
from typing import Any, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from openpyxl import Workbook
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.audit import write_audit
from app.config import settings
from app.database import get_db
from app.models import OpsAlert, Project, ProjectVersion, utc_now
from app.routers.ops import require_ingest_token
from app.security import CurrentSession, require_permission
from app.services.nightingale_sync import fetch_nightingale_alerts, normalize_nightingale_alert
from app.services.ops_alerts import SEVERITIES, SOURCES, STATUSES, alert_out, normalize_severity, normalize_source, upsert_alert

router = APIRouter(prefix="/ops", tags=["ops-alerts"])
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class AlertIn(BaseModel):
    project_id: Optional[str] = None
    source: str = "switch"
    external_id: Optional[str] = None
    severity: str = "warning"
    title: str = Field(min_length=1, max_length=300)
    message: str = ""
    device_ip: str = ""
    device_id: str = ""
    rack_code: str = ""
    asset_no: str = ""
    link_id: str = ""
    occurred_at: Any = None
    raw: dict[str, Any] = Field(default_factory=dict)


class AlertIngestIn(BaseModel):
    alerts: List[AlertIn] = Field(min_length=1, max_length=1000)


class AlertPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Optional[Literal["open", "acknowledged", "in_progress", "closed"]] = None
    assignee: Optional[str] = Field(default=None, max_length=200)
    notes: Optional[str] = Field(default=None, max_length=4000)


def _room_rack_codes(db: Session, project_id: Optional[str], room: Optional[str]) -> list[str]:
    if not project_id or not room:
        return []
    version = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by((ProjectVersion.stage == "operations").desc(), ProjectVersion.version_no.desc())
        .first()
    )
    snapshot = (version.asset_rack_json if version else {}) or {}
    codes: list[str] = []
    for rack in snapshot.get("racks", []) or []:
        if not isinstance(rack, dict):
            continue
        room_name = str(rack.get("roomName") or "").strip()
        room_label = str(rack.get("roomLabel") or "").strip()
        if str(room).strip() not in {room_name, room_label}:
            continue
        for key in ("rackLabel", "rackName"):
            value = str(rack.get(key) or "").strip()
            if value and value not in codes:
                codes.append(value)
    return codes


def _filtered_query(db: Session, project_id, source, severity, status, q, room=None):
    query = db.query(OpsAlert)
    if project_id:
        query = query.filter(OpsAlert.project_id == project_id)
    if room:
        rack_codes = _room_rack_codes(db, project_id, room)
        query = query.filter(OpsAlert.rack_code.in_(rack_codes) if rack_codes else OpsAlert.rack_code == "__no_room_match__")
    if source:
        query = query.filter(OpsAlert.source == normalize_source(source))
    if severity:
        query = query.filter(OpsAlert.severity == normalize_severity(severity))
    if status:
        query = query.filter(OpsAlert.status == status)
    if q:
        pattern = f"%{q}%"
        query = query.filter(or_(
            OpsAlert.title.ilike(pattern), OpsAlert.message.ilike(pattern),
            OpsAlert.device_ip.ilike(pattern), OpsAlert.rack_code.ilike(pattern),
            OpsAlert.asset_no.ilike(pattern), OpsAlert.assignee.ilike(pattern),
        ))
    return query


@router.post("/alerts/ingest")
def ingest_alerts(
    payload: AlertIngestIn,
    request: Request,
    _: None = Depends(require_ingest_token),
    db: Session = Depends(get_db),
):
    inserted = updated = 0
    for item in payload.alerts:
        if item.project_id and db.get(Project, item.project_id) is None:
            raise HTTPException(status_code=404, detail="Project not found")
        alert, created = upsert_alert(
            db, source=item.source, title=item.title, severity=item.severity,
            message=item.message, device_ip=item.device_ip, device_id=item.device_id,
            rack_code=item.rack_code, asset_no=item.asset_no, link_id=item.link_id,
            project_id=item.project_id, external_id=item.external_id,
            occurred_at=item.occurred_at, raw=item.raw,
        )
        if created: inserted += 1
        else: updated += 1
    write_audit(db, action="ops.alerts.ingest", entity_type="ops_alert", detail={"inserted": inserted, "updated": updated}, request=request)
    db.commit()
    return {"inserted": inserted, "updated": updated}


@router.get("/alerts")
def list_alerts(
    project_id: Optional[str] = None,
    source: Optional[str] = None,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    q: Optional[str] = None,
    room: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current: CurrentSession = Depends(require_permission("ops:access")),
    db: Session = Depends(get_db),
):
    query = _filtered_query(db, project_id, source, severity, status, q, room)
    total = query.count()
    rows = query.order_by(OpsAlert.last_seen_at.desc(), OpsAlert.id).offset(offset).limit(limit).all()
    return {"items": [alert_out(row) for row in rows], "total": total, "limit": limit, "offset": offset}


@router.get("/alerts/summary")
def alert_summary(
    project_id: Optional[str] = None,
    room: Optional[str] = None,
    hours: int = Query(default=24, ge=1, le=720),
    current: CurrentSession = Depends(require_permission("ops:access")),
    db: Session = Depends(get_db),
):
    base = _filtered_query(db, project_id, None, None, None, None, room)
    by_severity = {key: 0 for key in SEVERITIES}
    for severity, count in base.with_entities(OpsAlert.severity, func.count(OpsAlert.id)).group_by(OpsAlert.severity).all():
        by_severity[severity] = count
    by_status = {key: 0 for key in STATUSES}
    for status, count in base.with_entities(OpsAlert.status, func.count(OpsAlert.id)).group_by(OpsAlert.status).all():
        by_status[status] = count
    by_source = {key: 0 for key in SOURCES}
    for source, count in base.with_entities(OpsAlert.source, func.count(OpsAlert.id)).group_by(OpsAlert.source).all():
        by_source[source] = count
    cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
    buckets: dict[str, dict[str, int]] = {}
    for seen, severity in base.filter(OpsAlert.last_seen_at >= cutoff).with_entities(OpsAlert.last_seen_at, OpsAlert.severity).all():
        if seen is None:
            continue
        aware = seen if seen.tzinfo is not None else seen.replace(tzinfo=timezone.utc)
        day = aware.astimezone(timezone.utc).strftime("%Y-%m-%d")
        buckets.setdefault(day, {key: 0 for key in SEVERITIES})
        if severity in buckets[day]:
            buckets[day][severity] += 1
    total = sum(by_severity.values())
    return {
        "project_id": project_id, "room": room or "", "total": total, "open": total - by_status.get("closed", 0),
        "by_severity": by_severity, "by_status": by_status, "by_source": by_source,
        "trend": [{"date": day, **counts} for day, counts in sorted(buckets.items())],
        "top_risk": {"critical": by_severity.get("critical", 0), "high": by_severity.get("high", 0)},
    }


@router.patch("/alerts/{alert_id}")
def patch_alert(
    alert_id: str,
    payload: AlertPatch,
    request: Request,
    current: CurrentSession = Depends(require_permission("alerts:operate")),
    db: Session = Depends(get_db),
):
    alert = db.get(OpsAlert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    values = payload.model_dump(exclude_unset=True)
    if "status" in values and values["status"] is not None:
        status = values["status"]
        alert.status = status
        if status == "acknowledged":
            alert.acknowledged_by_id = current.user.id
            alert.acknowledged_at = utc_now()
        elif status == "closed":
            alert.closed_by_id = current.user.id
            alert.closed_at = utc_now()
        elif status in {"open", "in_progress"}:
            alert.closed_by_id = None
            alert.closed_at = None
    if "assignee" in values and values["assignee"] is not None:
        alert.assignee = values["assignee"]
    if "notes" in values and values["notes"] is not None:
        alert.notes = values["notes"]
    alert.updated_at = utc_now()
    write_audit(db, actor_id=current.user.id, action="ops.alert.update", entity_type="ops_alert", entity_id=alert.id, detail={"fields": sorted(values)}, request=request)
    db.commit()
    db.refresh(alert)
    return alert_out(alert)


@router.get("/alerts/export.xlsx")
def export_alerts(
    request: Request,
    project_id: Optional[str] = None,
    source: Optional[str] = None,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    q: Optional[str] = None,
    room: Optional[str] = None,
    current: CurrentSession = Depends(require_permission("ops:access")),
    db: Session = Depends(get_db),
):
    rows = _filtered_query(db, project_id, source, severity, status, q, room).order_by(OpsAlert.last_seen_at.desc(), OpsAlert.id).limit(20000).all()
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "OpsAlerts"
    headers = ["ID", "项目", "来源", "级别", "状态", "标题", "设备 IP", "机柜", "资产编号", "linkId", "处理人", "备注", "首次出现", "最近出现", "创建时间", "更新时间"]
    sheet.append(headers)
    for item in rows:
        sheet.append([
            item.id, item.project_id or "", item.source, item.severity, item.status, item.title,
            item.device_ip, item.rack_code, item.asset_no, item.link_id, item.assignee, item.notes,
            item.first_seen_at, item.last_seen_at, item.created_at, item.updated_at,
        ])
    output = BytesIO(); workbook.save(output)
    write_audit(db, actor_id=current.user.id, action="ops.alerts.export", entity_type="ops_alert", detail={"count": len(rows)}, request=request)
    db.commit()
    return Response(content=output.getvalue(), media_type=XLSX_MIME, headers={"Content-Disposition": 'attachment; filename="ops-alerts.xlsx"'})


@router.post("/nightingale/sync")
def sync_nightingale(
    request: Request,
    project_id: Optional[str] = Query(default=None),
    current: CurrentSession = Depends(require_permission("ops:config")),
    db: Session = Depends(get_db),
):
    if project_id and db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        raw_alerts = fetch_nightingale_alerts()
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail=f"Nightingale API 拉取失败：{error}") from error
    inserted = updated = 0
    for raw in raw_alerts:
        normalized = normalize_nightingale_alert(raw)
        alert, created = upsert_alert(
            db, source="nightingale", title=normalized["title"], severity=normalized["severity"],
            message=normalized["message"], device_ip=normalized["device_ip"], device_id=normalized["device_id"],
            rack_code=normalized["rack_code"], asset_no=normalized["asset_no"], link_id=normalized["link_id"],
            project_id=project_id, external_id=normalized["external_id"],
            occurred_at=normalized["occurred_at"], raw=normalized["raw_json"],
        )
        if created: inserted += 1
        else: updated += 1
    write_audit(db, actor_id=current.user.id, action="ops.nightingale.sync", entity_type="ops_alert", detail={"inserted": inserted, "updated": updated, "project_id": project_id}, request=request)
    db.commit()
    return {"inserted": inserted, "updated": updated, "total": len(raw_alerts)}


@router.get("/projects")
def ops_projects(
    current: CurrentSession = Depends(require_permission("ops:access")),
    db: Session = Depends(get_db),
):
    rows = db.query(Project).order_by(Project.updated_at.desc(), Project.id).limit(500).all()
    return {"items": [
        {"id": p.id, "name": p.name, "code": p.code, "site": p.site, "status": p.status, "stage": p.stage}
        for p in rows
    ], "total": len(rows)}


def _covers_rack(node_rack: str, alert_rack: str) -> bool:
    a = str(node_rack or "").strip().upper()
    b = str(alert_rack or "").strip().upper()
    return bool(a and b and (a == b or a.endswith("_" + b) or a.endswith("-" + b) or a.endswith(b)))


@router.get("/topology-guide")
def topology_guide(
    project_id: str = Query(...),
    version_id: Optional[str] = None,
    current: CurrentSession = Depends(require_permission("ops:access")),
    db: Session = Depends(get_db),
):
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    version = None
    if version_id:
        version = db.get(ProjectVersion, version_id)
        if version is None or version.project_id != project_id:
            raise HTTPException(status_code=404, detail="Project version not found")
    else:
        version = db.query(ProjectVersion).filter(ProjectVersion.project_id == project_id).order_by(
            (ProjectVersion.stage == "operations").desc(), ProjectVersion.version_no.desc()
        ).first()
    snapshot = (version.asset_rack_json if version else {}) or {}
    nodes: list[dict] = []
    edges: list[dict] = []
    seen_racks = set()
    for rack in snapshot.get("racks", [])[:10000]:
        rid = str(rack.get("rackLabel") or rack.get("rackName") or "")
        if not rid or rid in seen_racks: continue
        seen_racks.add(rid)
        nodes.append({"id": "rack:" + rid, "type": "rack", "label": rack.get("rackName") or rid, "rack_code": rid, "room": rack.get("roomName") or rack.get("roomLabel") or "", "role_code": "", "source": "rack_position", "device_ip": ""})
    for index, space in enumerate((snapshot.get("rackSpaces") or [])[:20000]):
        rack_label = str(space.get("rackLabel") or "")
        node_id = f"asset:{index}"
        nodes.append({
            "id": node_id, "type": "device", "label": f"{space.get('roleCode') or ''} {space.get('deviceType') or '设备'} · {space.get('spaceLabel') or ''}".strip(),
            "rack_code": rack_label, "unit": space.get("unit"), "role_code": space.get("roleCode") or "",
            "device_type": space.get("deviceType") or "", "source": "asset_rack", "device_ip": "",
        })
        if rack_label:
            edges.append({"from": node_id, "to": "rack:" + rack_label, "kind": "located_in", "label": f"U{space.get('unit', '')}"})
    # Latest confirmed/published connection revision for project.
    from app.connection_models import ConnectionPlan, ConnectionRevision
    plans = db.query(ConnectionPlan).filter(ConnectionPlan.project_id == project_id).all()
    plan_ids = [plan.id for plan in plans]
    revision = None
    if plan_ids:
        revision = db.query(ConnectionRevision).filter(
            ConnectionRevision.plan_id.in_(plan_ids), ConnectionRevision.status == "published"
        ).order_by(ConnectionRevision.published_at.desc(), ConnectionRevision.id).first()
    if revision is not None:
        from app.services.connection_workflow import document_of
        document = document_of(revision)
        for device in document.devices:
            node_id = "dev:" + device.id
            nodes.append({
                "id": node_id, "type": "device", "label": device.name or device.id,
                "rack_code": device.rack_code or "", "unit": "", "role_code": "",
                "device_type": device.model or device.kind, "source": "connection", "device_ip": "", "device_id": device.id,
            })
            if device.rack_code:
                edges.append({"from": node_id, "to": "rack:" + device.rack_code, "kind": "located_in", "label": "rack_code"})
        ports = {port.id: port for port in document.ports}
        for link in document.links:
            edges.append({
                "from": "dev:" + link.a.device_id, "to": "dev:" + link.b.device_id, "kind": "link",
                "label": f"{link.name or link.id} · {ports.get(link.a.port_id).name if ports.get(link.a.port_id) else ''} ↔ {ports.get(link.b.port_id).name if ports.get(link.b.port_id) else ''}",
                "link_id": link.id, "media": link.media or "",
            })
    open_alerts = db.query(OpsAlert).filter(
        OpsAlert.project_id == project_id, OpsAlert.status != "closed"
    ).order_by(OpsAlert.last_seen_at.desc()).limit(200).all()
    alert_refs = []
    for alert in open_alerts:
        alert_refs.append({
            "id": alert.id, "severity": alert.severity, "title": alert.title,
            "device_ip": alert.device_ip, "rack_code": alert.rack_code,
            "match_nodes": [
                node["id"] for node in nodes
                if (alert.device_ip and node.get("device_ip") and str(node["device_ip"]) == str(alert.device_ip))
                or (alert.rack_code and node.get("rack_code") and _covers_rack(node["rack_code"], alert.rack_code))
            ][:50],
        })
    return {
        "project": {"id": project.id, "name": project.name, "stage": project.stage},
        "version": ({"id": version.id, "version_no": version.version_no, "stage": version.stage} if version else None),
        "revision": ({"id": revision.id, "plan_id": revision.plan_id, "revision_no": revision.revision_no} if revision else None),
        "nodes": nodes, "edges": edges, "alerts": alert_refs,
    }
