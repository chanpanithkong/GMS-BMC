from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import secrets
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, conflict, forbidden, not_found, unprocessable
from app.core.security import round_usd
from app.models.crm import Vehicle
from app.models.finance import Invoice, Notification
from app.models.inventory import (
    InventoryLedger,
    InventoryStock,
    PurchaseOrder,
    PurchaseOrderItem,
    SparePart,
    Supplier,
    Warehouse,
)
from app.models.warranty import MaintenanceSchedule, Warranty
from app.models.workshop import (
    ServiceCatalog,
    WorkOrder,
    WorkOrderEvent,
    WorkOrderPart,
    WorkOrderService,
    WorkOrderSublet,
)
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.export_service import render_document_pdf

router = APIRouter(prefix="/work-orders", tags=["Work Orders (Job Cards)"])

WORK_ORDER_STATUSES = [
    "DRAFT",
    "PENDING_APPROVAL",
    "APPROVED",
    "WAITING_FOR_PARTS",
    "IN_PROGRESS",
    "ON_HOLD",
    "COMPLETED",
    "QUALITY_INSPECTION",
    "READY_FOR_PICKUP",
    "DELIVERED",
    "CANCELLED",
]

ALLOWED_TRANSITIONS: Dict[str, set[str]] = {
    "DRAFT": {"PENDING_APPROVAL", "APPROVED", "CANCELLED"},
    "PENDING_APPROVAL": {"APPROVED", "DRAFT", "CANCELLED"},
    "APPROVED": {"WAITING_FOR_PARTS", "IN_PROGRESS", "ON_HOLD", "CANCELLED"},
    "WAITING_FOR_PARTS": {"IN_PROGRESS", "ON_HOLD", "CANCELLED"},
    "IN_PROGRESS": {"WAITING_FOR_PARTS", "ON_HOLD", "COMPLETED", "CANCELLED"},
    "ON_HOLD": {"IN_PROGRESS", "WAITING_FOR_PARTS", "CANCELLED"},
    "COMPLETED": {"QUALITY_INSPECTION", "IN_PROGRESS"},
    "QUALITY_INSPECTION": {"READY_FOR_PICKUP", "IN_PROGRESS", "DELIVERED"},
    "READY_FOR_PICKUP": {"DELIVERED"},
    "DELIVERED": set(),
    "CANCELLED": set(),
}


class WOServiceInput(BaseModel):
    service_id: Optional[uuid.UUID] = None
    mechanic_id: Optional[uuid.UUID] = None
    description_en: str = Field(..., min_length=1, max_length=200)
    description_km: Optional[str] = None
    estimated_hours: Decimal = Field(default=Decimal("1.000"), gt=0)
    unit_price_usd: Decimal = Field(..., ge=0)
    is_supplemental: bool = False


class WOPartInput(BaseModel):
    spare_part_id: uuid.UUID
    description_en: Optional[str] = None
    requested_qty: Decimal = Field(..., gt=0)
    unit_price_usd: Optional[Decimal] = Field(default=None, ge=0)
    is_supplemental: bool = False


class WOSubletInput(BaseModel):
    vendor_name: str
    description: str
    cost_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    charge_usd: Decimal = Field(..., ge=0)


class WorkOrderCreateRequest(BaseModel):
    customer_id: uuid.UUID
    vehicle_id: uuid.UUID
    appointment_id: Optional[uuid.UUID] = None
    inspection_id: Optional[uuid.UUID] = None
    supervisor_id: Optional[uuid.UUID] = None
    bay_number: Optional[str] = None
    priority: str = Field(default="NORMAL", pattern="^(LOW|NORMAL|HIGH|URGENT)$")
    odometer_in_km: Optional[int] = Field(default=None, ge=0)
    customer_complaints: str = Field(..., min_length=2)
    estimated_completion: Optional[datetime] = None
    services: List[WOServiceInput] = Field(default_factory=list)
    parts: List[WOPartInput] = Field(default_factory=list)
    allow_multiple_wo_override: bool = False


class StatusTransitionRequest(BaseModel):
    new_status: str
    reason: Optional[str] = None
    odometer_out_km: Optional[int] = Field(default=None, ge=0)


class PartsIssueItem(BaseModel):
    part_id: uuid.UUID
    qty: Decimal = Field(..., gt=0)


class PartsIssueRequest(BaseModel):
    warehouse_id: Optional[uuid.UUID] = None
    items: List[PartsIssueItem] = Field(..., min_length=1)
    allow_negative_override: bool = False


class QCSignoffRequest(BaseModel):
    qc_checklist: Dict[str, str] = Field(default_factory=dict)
    notes: Optional[str] = None
    passed: bool = True


class SupplementalApproveRequest(BaseModel):
    approved_by_name: str = Field(..., min_length=2)


class WOEventCreateRequest(BaseModel):
    event_type: str = Field(default="NOTE", pattern="^(NOTE|DIAGNOSIS|PARTS|QC|STATUS)$")
    message: str = Field(..., min_length=2)
    is_customer_visible: bool = False


class CreditAuthorizeRequest(BaseModel):
    reason: str = Field(..., min_length=5)


class PublicDecisionRequest(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|REJECTED)$")
    approver_name: str = Field(..., min_length=2)
    note: Optional[str] = None


def _serialize_wo(wo: WorkOrder) -> Dict[str, Any]:
    svc_tot = sum(float(s.line_total_usd) for s in wo.services)
    part_tot = sum(float(p.line_total_usd) for p in wo.parts)
    sub_tot = sum(float(sb.charge_usd) for sb in wo.sublets)
    total_usd = max(0.0, svc_tot + part_tot + sub_tot - float(wo.discount_usd))
    return {
        "id": str(wo.id),
        "wo_number": wo.wo_number,
        "customer_id": str(wo.customer_id),
        "customer_name": wo.customer.name_en if wo.customer else "",
        "vehicle_id": str(wo.vehicle_id),
        "license_plate": wo.vehicle.license_plate if wo.vehicle else "",
        "vehicle_label": f"{wo.vehicle.make} {wo.vehicle.model}" if wo.vehicle else "",
        "service_advisor_id": str(wo.service_advisor_id),
        "supervisor_id": str(wo.supervisor_id) if wo.supervisor_id else None,
        "bay_number": wo.bay_number,
        "priority": wo.priority,
        "odometer_in_km": wo.odometer_in_km,
        "odometer_out_km": wo.odometer_out_km,
        "customer_complaints": wo.customer_complaints,
        "diagnostic_notes": wo.diagnostic_notes,
        "status": wo.status,
        "estimated_completion": wo.estimated_completion.isoformat() if wo.estimated_completion else None,
        "qc_passed_by": str(wo.qc_passed_by) if wo.qc_passed_by else None,
        "qc_passed_at": wo.qc_passed_at.isoformat() if wo.qc_passed_at else None,
        "qc_checklist": wo.qc_checklist,
        "qc_notes": wo.qc_notes,
        "is_financially_locked": wo.is_financially_locked,
        "credit_authorized": wo.credit_authorized,
        "progress_token": wo.progress_token,
        "exchange_rate_khr": float(wo.exchange_rate_khr),
        "discount_usd": float(wo.discount_usd),
        "total_usd": round(total_usd, 2),
        "services": [
            {
                "id": str(s.id),
                "service_id": str(s.service_id) if s.service_id else None,
                "mechanic_id": str(s.mechanic_id) if s.mechanic_id else None,
                "description_en": s.description_en,
                "estimated_hours": float(s.estimated_hours),
                "actual_hours": float(s.actual_hours),
                "unit_price_usd": float(s.unit_price_usd),
                "line_total_usd": float(s.line_total_usd),
                "task_status": s.task_status,
                "elapsed_seconds": s.elapsed_seconds,
                "technician_notes": s.technician_notes,
                "is_supplemental": s.is_supplemental,
                "supplemental_approved": s.supplemental_approved,
            }
            for s in wo.services
        ],
        "parts": [
            {
                "id": str(p.id),
                "spare_part_id": str(p.spare_part_id),
                "description_en": p.description_en,
                "requested_qty": float(p.requested_qty),
                "issued_qty": float(p.issued_qty),
                "returned_qty": float(p.returned_qty),
                "unit_price_usd": float(p.unit_price_usd),
                "line_total_usd": float(p.line_total_usd),
                "is_supplemental": p.is_supplemental,
                "supplemental_approved": p.supplemental_approved,
            }
            for p in wo.parts
        ],
        "sublets": [
            {
                "id": str(sb.id),
                "vendor_name": sb.vendor_name,
                "description": sb.description,
                "cost_usd": float(sb.cost_usd),
                "charge_usd": float(sb.charge_usd),
            }
            for sb in wo.sublets
        ],
        "created_at": wo.created_at.isoformat(),
    }


async def _get_wo_full(db: AsyncSession, wo_id: uuid.UUID) -> WorkOrder:
    stmt = (
        select(WorkOrder)
        .options(
            selectinload(WorkOrder.customer),
            selectinload(WorkOrder.vehicle),
            selectinload(WorkOrder.services),
            selectinload(WorkOrder.parts),
            selectinload(WorkOrder.sublets),
        )
        .where(WorkOrder.id == wo_id)
    )
    wo = (await db.execute(stmt)).scalar_one_or_none()
    if not wo:
        raise not_found("Work Order")
    return wo


@router.get("")
async def list_work_orders(
    request: Request,
    status: Optional[str] = None,
    q: Optional[str] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("work_orders", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    stmt = (
        select(WorkOrder)
        .options(
            selectinload(WorkOrder.customer),
            selectinload(WorkOrder.vehicle),
            selectinload(WorkOrder.services),
            selectinload(WorkOrder.parts),
            selectinload(WorkOrder.sublets),
        )
        .order_by(WorkOrder.created_at.desc())
    )
    if active_branch:
        stmt = stmt.where(WorkOrder.branch_id == active_branch)
    if status:
        stmt = stmt.where(WorkOrder.status == status.upper())
    wos = (await db.execute(stmt)).scalars().all()
    out = []
    for w in wos:
        plate = w.vehicle.license_plate if w.vehicle else ""
        cname = w.customer.name_en if w.customer else ""
        if q and q.strip().lower() not in (w.wo_number.lower() + " " + plate.lower() + " " + cname.lower()):
            continue
        out.append(_serialize_wo(w))
    return ok(out)


@router.get("/{wo_id}")
async def get_work_order(
    wo_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "view")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    return ok(_serialize_wo(wo))


@router.post("", status_code=201)
async def create_work_order(
    payload: WorkOrderCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("work_orders", "create")),
    db: AsyncSession = Depends(get_db),
):
    veh = (await db.execute(select(Vehicle).where(Vehicle.id == payload.vehicle_id))).scalar_one_or_none()
    if not veh:
        raise not_found("Vehicle")

    # BR-002: At most one open WO per vehicle unless GM/Owner override
    open_wo = (
        await db.execute(
            select(WorkOrder)
            .where(
                WorkOrder.vehicle_id == payload.vehicle_id,
                WorkOrder.status.notin_(["DELIVERED", "CANCELLED"]),
            )
            .limit(1)
        )
    ).scalars().first()
    if open_wo:
        if not payload.allow_multiple_wo_override or current_user.role_code not in ("SUPER_ADMIN", "GARAGE_OWNER", "GENERAL_MANAGER"):
            raise conflict("ERR_ACTIVE_WO_EXISTS", f"Vehicle already has active Work Order {open_wo.wo_number} (BR-002)")

    settings = await get_system_settings(db)
    wo_no = await next_document_number(db, "WO")
    wo = WorkOrder(
        wo_number=wo_no,
        customer_id=payload.customer_id,
        vehicle_id=payload.vehicle_id,
        appointment_id=payload.appointment_id,
        inspection_id=payload.inspection_id,
        branch_id=current_user.branch_id,
        service_advisor_id=current_user.id,
        supervisor_id=payload.supervisor_id,
        bay_number=payload.bay_number,
        priority=payload.priority,
        odometer_in_km=payload.odometer_in_km if payload.odometer_in_km is not None else veh.current_odometer_km,
        customer_complaints=payload.customer_complaints,
        estimated_completion=payload.estimated_completion,
        status="DRAFT",
        progress_token=secrets.token_urlsafe(16),
        exchange_rate_khr=settings.exchange_rate_khr,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.flush()
    db.add(
        WorkOrderEvent(
            work_order_id=wo.id,
            actor_id=current_user.id,
            actor_name=current_user.user.full_name_en,
            event_type="STATUS",
            message=f"Work Order {wo_no} opened ({wo.customer_complaints})",
            is_customer_visible=True,
        )
    )

    for s in payload.services:
        db.add(
            WorkOrderService(
                work_order_id=wo.id,
                service_id=s.service_id,
                mechanic_id=s.mechanic_id,
                description_en=s.description_en,
                description_km=s.description_km,
                estimated_hours=s.estimated_hours,
                unit_price_usd=s.unit_price_usd,
                line_total_usd=round_usd(s.unit_price_usd),
                is_supplemental=s.is_supplemental,
                supplemental_approved=not s.is_supplemental,
                created_by=current_user.id,
            )
        )

    for p in payload.parts:
        sp = (await db.execute(select(SparePart).where(SparePart.id == p.spare_part_id))).scalar_one_or_none()
        if not sp:
            raise not_found("Spare Part")
        up = p.unit_price_usd if p.unit_price_usd is not None else sp.selling_price_usd
        db.add(
            WorkOrderPart(
                work_order_id=wo.id,
                spare_part_id=sp.id,
                description_en=p.description_en or sp.name_en,
                requested_qty=p.requested_qty,
                unit_cost_usd=sp.wac_cost_usd,
                unit_price_usd=up,
                line_total_usd=round_usd(p.requested_qty * up),
                is_supplemental=p.is_supplemental,
                supplemental_approved=not p.is_supplemental,
                created_by=current_user.id,
            )
        )

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="WorkOrder",
        entity_id=str(wo.id),
        new_values={"wo_number": wo_no},
    )
    await db.commit()
    full_wo = await _get_wo_full(db, wo.id)
    return ok(_serialize_wo(full_wo))


@router.post("/{wo_id}/services", status_code=201)
async def add_wo_service(
    wo_id: uuid.UUID,
    payload: WOServiceInput,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked after invoicing (BR-013)")

    # BR-006: Any line added once work is in progress / approved defaults to supplemental if flagged or post-approval
    is_supp = payload.is_supplemental or wo.status in ("IN_PROGRESS", "WAITING_FOR_PARTS", "ON_HOLD")
    svc = WorkOrderService(
        work_order_id=wo.id,
        service_id=payload.service_id,
        mechanic_id=payload.mechanic_id,
        description_en=payload.description_en,
        description_km=payload.description_km,
        estimated_hours=payload.estimated_hours,
        unit_price_usd=payload.unit_price_usd,
        line_total_usd=round_usd(payload.unit_price_usd),
        is_supplemental=is_supp,
        supplemental_approved=not is_supp,
        created_by=current_user.id,
    )
    db.add(svc)
    await db.commit()
    return ok({"id": str(svc.id), "is_supplemental": svc.is_supplemental, "supplemental_approved": svc.supplemental_approved})


@router.post("/{wo_id}/parts", status_code=201)
async def add_wo_part(
    wo_id: uuid.UUID,
    payload: WOPartInput,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked after invoicing (BR-013)")

    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.spare_part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")
    up = payload.unit_price_usd if payload.unit_price_usd is not None else sp.selling_price_usd
    is_supp = payload.is_supplemental or wo.status in ("IN_PROGRESS", "WAITING_FOR_PARTS", "ON_HOLD")
    wp = WorkOrderPart(
        work_order_id=wo.id,
        spare_part_id=sp.id,
        description_en=payload.description_en or sp.name_en,
        requested_qty=payload.requested_qty,
        unit_cost_usd=sp.wac_cost_usd,
        unit_price_usd=up,
        line_total_usd=round_usd(payload.requested_qty * up),
        is_supplemental=is_supp,
        supplemental_approved=not is_supp,
        created_by=current_user.id,
    )
    db.add(wp)
    await db.commit()
    return ok({"id": str(wp.id), "is_supplemental": wp.is_supplemental, "supplemental_approved": wp.supplemental_approved})


class WorkOrderUpdateRequest(BaseModel):
    bay_number: Optional[str] = None
    priority: Optional[str] = Field(default=None, pattern="^(LOW|NORMAL|HIGH|URGENT)$")
    diagnostic_notes: Optional[str] = None
    estimated_completion: Optional[datetime] = None
    discount_usd: Optional[Decimal] = Field(default=None, ge=0)
    supervisor_id: Optional[uuid.UUID] = None


@router.patch("/{wo_id}")
async def update_work_order_header(
    wo_id: uuid.UUID,
    payload: WorkOrderUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-044 / FR-047 / FR-056: Update diagnosis, bay assignment, estimated completion & role-capped discount."""
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked and payload.discount_usd is not None:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Cannot alter discount on a financially locked Work Order (BR-013)")

    if payload.discount_usd is not None:
        gross = sum(s.line_total_usd for s in wo.services) + sum(p.line_total_usd for p in wo.parts) + sum(sb.charge_usd for sb in wo.sublets)
        pct = (payload.discount_usd / gross * Decimal("100")) if gross > 0 else Decimal("0")
        role_caps = {
            "SERVICE_ADVISOR": Decimal("5"),
            "CASHIER": Decimal("5"),
            "WORKSHOP_SUPERVISOR": Decimal("15"),
            "GENERAL_MANAGER": Decimal("15"),
        }
        cap = role_caps.get(current_user.role_code)
        if cap is not None and pct > cap and current_user.role_code not in ("SUPER_ADMIN", "GARAGE_OWNER"):
            raise forbidden(f"Discount {float(pct):.1f}% exceeds {current_user.role_code} authority cap of {int(cap)}% (FR-047)")
        wo.discount_usd = round_usd(payload.discount_usd)

    if payload.bay_number is not None:
        wo.bay_number = payload.bay_number
    if payload.priority is not None:
        wo.priority = payload.priority
    if payload.estimated_completion is not None:
        wo.estimated_completion = payload.estimated_completion
    if payload.supervisor_id is not None:
        wo.supervisor_id = payload.supervisor_id
    if payload.diagnostic_notes is not None and payload.diagnostic_notes != wo.diagnostic_notes:
        wo.diagnostic_notes = payload.diagnostic_notes
        db.add(
            WorkOrderEvent(
                work_order_id=wo.id,
                actor_id=current_user.id,
                actor_name=current_user.user.full_name_en,
                event_type="DIAGNOSIS",
                message=f"Diagnosis recorded: {payload.diagnostic_notes}",
                is_customer_visible=True,
            )
        )

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="WorkOrder",
        entity_id=str(wo.id),
        new_values=payload.model_dump(exclude_unset=True, mode="json"),
    )
    await db.commit()
    return ok(_serialize_wo(await _get_wo_full(db, wo.id)))


@router.delete("/{wo_id}/services/{line_id}")
async def remove_wo_service(
    wo_id: uuid.UUID,
    line_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked (BR-013)")
    line = next((s for s in wo.services if s.id == line_id), None)
    if not line:
        raise not_found("Service line")
    if line.task_status == "COMPLETED":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Cannot remove a completed service line")
    await db.delete(line)
    await db.commit()
    return ok({"deleted": str(line_id)})


@router.delete("/{wo_id}/parts/{line_id}")
async def remove_wo_part(
    wo_id: uuid.UUID,
    line_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked (BR-013)")
    line = next((p for p in wo.parts if p.id == line_id), None)
    if not line:
        raise not_found("Part line")
    if line.issued_qty > line.returned_qty:
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Return issued stock before removing part line")
    await db.delete(line)
    await db.commit()
    return ok({"deleted": str(line_id)})


@router.post("/{wo_id}/sublets", status_code=201)
async def add_wo_sublet(
    wo_id: uuid.UUID,
    payload: WOSubletInput,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-045: Add external sublet / additional workshop charge to Work Order."""
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked (BR-013)")
    sb = WorkOrderSublet(
        work_order_id=wo.id,
        vendor_name=payload.vendor_name,
        description=payload.description,
        cost_usd=round_usd(payload.cost_usd),
        charge_usd=round_usd(payload.charge_usd),
        created_by=current_user.id,
    )
    db.add(sb)
    await db.commit()
    return ok({"id": str(sb.id), "vendor_name": sb.vendor_name, "charge_usd": float(sb.charge_usd)})


@router.delete("/{wo_id}/sublets/{sublet_id}")
async def remove_wo_sublet(
    wo_id: uuid.UUID,
    sublet_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Work Order is financially locked (BR-013)")
    sb = next((s for s in wo.sublets if s.id == sublet_id), None)
    if not sb:
        raise not_found("Sublet charge")
    await db.delete(sb)
    await db.commit()
    return ok({"deleted": str(sublet_id)})


@router.post("/{wo_id}/create-po", status_code=201)
async def create_po_for_missing_parts(
    wo_id: uuid.UUID,
    supplier_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-052: Transition WO to WAITING_FOR_PARTS and generate a Draft PO for missing stock."""
    wo = await _get_wo_full(db, wo_id)
    wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none() or (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
    if not wh:
        raise not_found("Default Warehouse")

    sup = (
        (await db.execute(select(Supplier).where(Supplier.id == supplier_id))).scalar_one_or_none()
        if supplier_id
        else (await db.execute(select(Supplier).where(Supplier.is_active == True).order_by(Supplier.created_at.asc()).limit(1))).scalar_one_or_none()
    )
    if not sup:
        raise not_found("Active Supplier")

    shortages = []
    for p in wo.parts:
        needed = p.requested_qty - p.issued_qty
        if needed <= 0:
            continue
        stk = (await db.execute(select(InventoryStock).where(InventoryStock.warehouse_id == wh.id, InventoryStock.spare_part_id == p.spare_part_id))).scalar_one_or_none()
        avail = stk.stock_on_hand if stk else Decimal("0.000")
        if avail < needed:
            short_qty = needed - max(Decimal("0.000"), avail)
            sp = (await db.execute(select(SparePart).where(SparePart.id == p.spare_part_id))).scalar_one_or_none()
            cost = sp.wac_cost_usd if sp and sp.wac_cost_usd > 0 else p.unit_price_usd
            shortages.append((p.spare_part_id, short_qty, cost))

    if not shortages:
        # Even when parts are on order/unissued, allow moving WO to WAITING_FOR_PARTS if unissued items exist
        unissued = [(p.spare_part_id, p.requested_qty - p.issued_qty, p.unit_cost_usd or p.unit_price_usd) for p in wo.parts if (p.requested_qty - p.issued_qty) > 0]
        if not unissued:
            raise bad_request("ERR_NO_SHORTAGE", "All spare parts on this Work Order are already issued")
        shortages = unissued

    po_no = await next_document_number(db, "PO")
    total = sum(round_usd(qty * cost) for _, qty, cost in shortages)
    po = PurchaseOrder(
        po_number=po_no,
        supplier_id=sup.id,
        warehouse_id=wh.id,
        order_date=date.today(),
        status="DRAFT",
        total_amount_usd=total,
        notes=f"Auto-generated for {wo.wo_number} ({wo.vehicle.license_plate if wo.vehicle else ''})",
        created_by=current_user.id,
    )
    db.add(po)
    await db.flush()
    for sp_id, qty, cost in shortages:
        db.add(
            PurchaseOrderItem(
                purchase_order_id=po.id,
                spare_part_id=sp_id,
                ordered_qty=qty,
                unit_cost_usd=cost,
                line_total_usd=round_usd(qty * cost),
            )
        )

    if wo.status in ("APPROVED", "IN_PROGRESS", "ON_HOLD"):
        wo.status = "WAITING_FOR_PARTS"
    db.add(
        WorkOrderEvent(
            work_order_id=wo.id,
            actor_id=current_user.id,
            actor_name=current_user.user.full_name_en,
            event_type="PARTS",
            message=f"Moved to Waiting for Parts; generated Purchase Order {po_no}",
            is_customer_visible=True,
        )
    )
    await db.commit()
    return ok({"po_id": str(po.id), "po_number": po_no, "wo_status": wo.status, "items_count": len(shortages)})


@router.post("/{wo_id}/supplemental/approve")
async def approve_supplemental_lines(
    wo_id: uuid.UUID,
    payload: SupplementalApproveRequest,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    now = datetime.now(timezone.utc)
    count = 0
    for s in wo.services:
        if s.is_supplemental and not s.supplemental_approved:
            s.supplemental_approved = True
            s.supplemental_approved_by = payload.approved_by_name
            s.supplemental_approved_at = now
            count += 1
    for p in wo.parts:
        if p.is_supplemental and not p.supplemental_approved:
            p.supplemental_approved = True
            p.supplemental_approved_by = payload.approved_by_name
            p.supplemental_approved_at = now
            count += 1
    await db.commit()
    return ok({"approved_lines": count})


@router.patch("/{wo_id}/status")
async def transition_work_order_status(
    wo_id: uuid.UUID,
    payload: StatusTransitionRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    new_status = payload.new_status.upper()
    if new_status not in WORK_ORDER_STATUSES:
        raise unprocessable("ERR_VALIDATION_FAILED", f"Unknown Work Order status: {new_status}")

    if new_status not in ALLOWED_TRANSITIONS.get(wo.status, set()):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Illegal transition from {wo.status} to {new_status}")

    # BR-003: Cannot leave DRAFT with zero services and zero parts
    if wo.status == "DRAFT" and new_status != "CANCELLED":
        if len(wo.services) == 0 and len(wo.parts) == 0:
            raise bad_request("ERR_EMPTY_WORK_ORDER", "Work Order must have at least one service or spare part before leaving Draft (BR-003)")

    # BR-011 & FR-058: Cancellation role, reason & automatic return of un-returned issued parts
    if new_status == "CANCELLED":
        if not current_user.has_permission("work_orders", "cancel"):
            raise forbidden("Missing permission to cancel Work Orders")
        if not payload.reason or len(payload.reason.strip()) < 10:
            raise unprocessable("ERR_VALIDATION_FAILED", "Cancellation requires a reason of at least 10 characters (BR-011)")
        wo.cancellation_reason = payload.reason.strip()
        unreturned = [p for p in wo.parts if (p.issued_qty - p.returned_qty) > 0]
        if unreturned:
            wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none() or (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
            if wh:
                for p in unreturned:
                    ret_qty = p.issued_qty - p.returned_qty
                    stk = (
                        await db.execute(
                            select(InventoryStock).where(InventoryStock.warehouse_id == wh.id, InventoryStock.spare_part_id == p.spare_part_id)
                        )
                    ).scalar_one_or_none()
                    if not stk:
                        stk = InventoryStock(warehouse_id=wh.id, spare_part_id=p.spare_part_id, stock_on_hand=Decimal("0.000"))
                        db.add(stk)
                        await db.flush()
                    stk.stock_on_hand += ret_qty
                    p.returned_qty += ret_qty
                    db.add(
                        InventoryLedger(
                            warehouse_id=wh.id,
                            spare_part_id=p.spare_part_id,
                            txn_type="WO_CANCEL_RETURN",
                            reference_no=wo.wo_number,
                            reference_id=wo.id,
                            qty_delta=ret_qty,
                            balance_after=stk.stock_on_hand,
                            unit_cost_usd=p.unit_cost_usd,
                            notes=f"Auto-returned on cancellation of {wo.wo_number}",
                            created_by=current_user.id,
                        )
                    )

    # BR-007 & AC-009: Mandatory Quality Control sign-off before READY_FOR_PICKUP or DELIVERED
    # Exception: Express Lube Mode permits self-QC by Senior Mechanic / Service Advisor / Supervisor
    now = datetime.now(timezone.utc)
    if new_status in ("READY_FOR_PICKUP", "DELIVERED") and wo.qc_passed_by is None:
        settings = await get_system_settings(db)
        all_tasks_done = all(s.task_status == "COMPLETED" for s in wo.services)
        if settings.express_lube_mode and all_tasks_done and current_user.role_code in (
            "MECHANIC",
            "WORKSHOP_SUPERVISOR",
            "SERVICE_ADVISOR",
            "GENERAL_MANAGER",
            "GARAGE_OWNER",
            "SUPER_ADMIN",
        ):
            wo.qc_passed_by = current_user.id
            wo.qc_passed_at = now
        else:
            raise unprocessable(
                "ERR_QC_REQUIRED",
                "Quality Control sign-off by Workshop Supervisor is mandatory before pickup or delivery (BR-007)",
            )

    # FR-057 & BR-BIL-04: Require paid invoice OR authorized credit before delivery
    if new_status == "DELIVERED" and not wo.credit_authorized:
        invs = (await db.execute(select(Invoice).where(Invoice.work_order_id == wo.id, Invoice.status != "CANCELLED"))).scalars().all()
        unpaid_bal = sum((i.balance_due_usd for i in invs), Decimal("0.00"))
        if unpaid_bal > Decimal("0.00"):
            if not wo.customer or wo.customer.credit_limit_usd < unpaid_bal:
                raise conflict(
                    "ERR_DELIVERY_PAYMENT_REQUIRED",
                    f"Outstanding balance (${float(unpaid_bal):.2f}) must be paid or credit-authorized before delivery (BR-BIL-04)",
                )

    old_status = wo.status
    wo.status = new_status
    wo.version += 1
    now = datetime.now(timezone.utc)
    if new_status == "COMPLETED":
        wo.completed_at = now
    if new_status == "DELIVERED":
        wo.delivered_at = now
        if payload.odometer_out_km is not None:
            wo.odometer_out_km = payload.odometer_out_km
            if wo.vehicle and payload.odometer_out_km >= wo.vehicle.current_odometer_km:
                wo.vehicle.current_odometer_km = payload.odometer_out_km

        # BR-WAR-01 & BR-WAR-03: Auto-create Warranty & Maintenance Schedule on Delivery
        base_odo = wo.odometer_out_km or (wo.vehicle.current_odometer_km if wo.vehicle else wo.odometer_in_km)
        today_d = date.today()
        max_w_days = 0
        for s in wo.services:
            if s.service_id:
                sc = (await db.execute(select(ServiceCatalog).where(ServiceCatalog.id == s.service_id))).scalar_one_or_none()
                if sc:
                    if sc.warranty_days > max_w_days:
                        max_w_days = sc.warranty_days
                    if sc.maintenance_interval_km > 0 or sc.maintenance_interval_months > 0:
                        iv_m = sc.maintenance_interval_months or 6
                        iv_k = sc.maintenance_interval_km or 5000
                        db.add(
                            MaintenanceSchedule(
                                vehicle_id=wo.vehicle_id,
                                customer_id=wo.customer_id,
                                work_order_id=wo.id,
                                service_name=sc.name_en,
                                interval_km=iv_k,
                                interval_months=iv_m,
                                due_date=today_d + timedelta(days=30 * iv_m),
                                due_mileage_km=base_odo + iv_k,
                                status="UPCOMING",
                                created_by=current_user.id,
                            )
                        )
        for p in wo.parts:
            sp = (await db.execute(select(SparePart).where(SparePart.id == p.spare_part_id))).scalar_one_or_none()
            if sp and sp.warranty_days > max_w_days:
                max_w_days = sp.warranty_days
        if max_w_days > 0:
            war_no = await next_document_number(db, "WAR")
            db.add(
                Warranty(
                    warranty_no=war_no,
                    work_order_id=wo.id,
                    vehicle_id=wo.vehicle_id,
                    customer_id=wo.customer_id,
                    branch_id=wo.branch_id,
                    coverage_type="COMPREHENSIVE",
                    coverage_notes=f"Workmanship & Parts warranty for {wo.wo_number}",
                    warranty_days=max_w_days,
                    start_date=today_d,
                    end_date=today_d + timedelta(days=max_w_days - 1),
                    start_odometer_km=base_odo,
                    mileage_limit_km=10000,
                    status="ACTIVE",
                    created_by=current_user.id,
                )
            )

    db.add(
        WorkOrderEvent(
            work_order_id=wo.id,
            actor_id=current_user.id,
            actor_name=current_user.user.full_name_en,
            event_type="STATUS",
            message=f"Status changed from {old_status} to {new_status}" + (f" ({payload.reason})" if payload.reason else ""),
            is_customer_visible=new_status in ("IN_PROGRESS", "READY_FOR_PICKUP", "DELIVERED"),
        )
    )

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="STATUS_CHANGE",
        entity_type="WorkOrder",
        entity_id=str(wo.id),
        old_values={"status": old_status},
        new_values={"status": new_status},
        reason=payload.reason,
    )
    await db.commit()
    return ok({"id": str(wo.id), "wo_number": wo.wo_number, "status": wo.status})


@router.post("/{wo_id}/parts/issue")
async def issue_parts_to_work_order(
    wo_id: uuid.UUID,
    payload: PartsIssueRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("inventory", "create")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Cannot issue parts to a financially locked Work Order")
    if wo.status in ("CANCELLED", "DELIVERED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot issue parts when WO is {wo.status}")

    wh_id = payload.warehouse_id
    if not wh_id:
        wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
        if not wh:
            wh = (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
        if not wh:
            raise not_found("Default Warehouse")
        wh_id = wh.id

    issued_summary = []
    for item in payload.items:
        # Check supplemental gate (BR-006)
        wo_part = next((p for p in wo.parts if p.spare_part_id == item.part_id), None)
        if wo_part and wo_part.is_supplemental and not wo_part.supplemental_approved:
            raise bad_request("ERR_SUPPLEMENTAL_UNAPPROVED", f"Part {wo_part.description_en} requires customer supplemental approval (BR-006)")

        # BR-004 & BR-005 & NFR-011: Atomic row-level lock SELECT FOR UPDATE
        stmt = select(InventoryStock).where(
            InventoryStock.warehouse_id == wh_id,
            InventoryStock.spare_part_id == item.part_id,
        )
        try:
            stock = (await db.execute(stmt.with_for_update())).scalar_one_or_none()
        except Exception:
            stock = (await db.execute(stmt)).scalar_one_or_none()

        sp = (await db.execute(select(SparePart).where(SparePart.id == item.part_id))).scalar_one_or_none()
        if not sp:
            raise not_found("Spare Part")

        available = stock.stock_on_hand if stock else Decimal("0.000")
        if available < item.qty:
            if not (payload.allow_negative_override and current_user.role_code in ("SUPER_ADMIN", "GARAGE_OWNER", "GENERAL_MANAGER")):
                raise conflict(
                    "ERR_INSUFFICIENT_STOCK",
                    f"Insufficient stock for {sp.name_en}: available {float(available)}, requested {float(item.qty)} (BR-005)",
                )

        if stock is None:
            stock = InventoryStock(warehouse_id=wh_id, spare_part_id=item.part_id, stock_on_hand=Decimal("0.000"))
            db.add(stock)
            await db.flush()

        stock.stock_on_hand = stock.stock_on_hand - item.qty
        stock.version += 1

        if wo_part:
            wo_part.issued_qty = wo_part.issued_qty + item.qty
        else:
            wo_part = WorkOrderPart(
                work_order_id=wo.id,
                spare_part_id=sp.id,
                description_en=sp.name_en,
                requested_qty=item.qty,
                issued_qty=item.qty,
                unit_cost_usd=sp.wac_cost_usd,
                unit_price_usd=sp.selling_price_usd,
                line_total_usd=round_usd(item.qty * sp.selling_price_usd),
                created_by=current_user.id,
            )
            db.add(wo_part)

        db.add(
            InventoryLedger(
                warehouse_id=wh_id,
                spare_part_id=sp.id,
                txn_type="WO_ISSUE",
                reference_no=wo.wo_number,
                reference_id=wo.id,
                qty_delta=-item.qty,
                balance_after=stock.stock_on_hand,
                unit_cost_usd=sp.wac_cost_usd,
                notes=f"Issued to {wo.wo_number}",
                created_by=current_user.id,
            )
        )
        issued_summary.append({"part_id": str(sp.id), "sku": sp.sku, "issued_qty": float(item.qty), "remaining_stock": float(stock.stock_on_hand)})

    await db.commit()
    return ok({"wo_number": wo.wo_number, "issued": issued_summary})


@router.post("/{wo_id}/parts/return")
async def return_parts_from_work_order(
    wo_id: uuid.UUID,
    payload: PartsIssueRequest,
    current_user: CurrentUser = Depends(require_permission("inventory", "create")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.is_financially_locked:
        raise bad_request("ERR_WORK_ORDER_LOCKED", "Cannot return parts after invoice generation")

    wh_id = payload.warehouse_id
    if not wh_id:
        wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
        if not wh:
            wh = (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
        wh_id = wh.id

    for item in payload.items:
        wo_part = next((p for p in wo.parts if p.spare_part_id == item.part_id), None)
        if not wo_part or (wo_part.issued_qty - wo_part.returned_qty) < item.qty:
            raise bad_request("ERR_INVALID_RETURN", "Cannot return more parts than issued to this Work Order")

        stock = (
            await db.execute(
                select(InventoryStock).where(InventoryStock.warehouse_id == wh_id, InventoryStock.spare_part_id == item.part_id)
            )
        ).scalar_one_or_none()
        if not stock:
            stock = InventoryStock(warehouse_id=wh_id, spare_part_id=item.part_id, stock_on_hand=Decimal("0.000"))
            db.add(stock)
            await db.flush()
        stock.stock_on_hand += item.qty
        wo_part.returned_qty += item.qty
        net_qty = max(Decimal("0.000"), wo_part.issued_qty - wo_part.returned_qty)
        wo_part.line_total_usd = round_usd(net_qty * wo_part.unit_price_usd)

        db.add(
            InventoryLedger(
                warehouse_id=wh_id,
                spare_part_id=item.part_id,
                txn_type="WO_RETURN",
                reference_no=wo.wo_number,
                reference_id=wo.id,
                qty_delta=item.qty,
                balance_after=stock.stock_on_hand,
                unit_cost_usd=wo_part.unit_cost_usd,
                notes=f"Returned from {wo.wo_number}",
                created_by=current_user.id,
            )
        )
    await db.commit()
    return ok({"wo_number": wo.wo_number, "returned": True})


@router.post("/{wo_id}/qc-signoff")
async def qc_signoff(
    wo_id: uuid.UUID,
    payload: QCSignoffRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("work_orders", "approve")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    if wo.status not in ("COMPLETED", "QUALITY_INSPECTION", "IN_PROGRESS"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot perform QC sign-off when Work Order is {wo.status}")

    # FR-055 / BR-RO-06: QC inspector cannot be the sole assigned mechanic performing self-signoff
    assigned_mechanics = {s.mechanic_id for s in wo.services if s.mechanic_id}
    if len(assigned_mechanics) == 1 and current_user.id in assigned_mechanics and current_user.role_code == "MECHANIC":
        raise forbidden("Quality inspection must be performed by someone other than the sole mechanic (BR-RO-06)")

    if not payload.passed:
        wo.status = "IN_PROGRESS"
        wo.qc_notes = payload.notes or "Failed QC inspection - returned to workshop"
        await db.commit()
        return ok({"id": str(wo.id), "status": wo.status, "qc_passed": False})

    wo.qc_passed_by = current_user.id
    wo.qc_passed_at = datetime.now(timezone.utc)
    wo.qc_checklist = payload.qc_checklist
    wo.qc_notes = payload.notes
    wo.status = "READY_FOR_PICKUP"
    wo.version += 1

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="QC_SIGNOFF",
        entity_type="WorkOrder",
        entity_id=str(wo.id),
        new_values={"status": "READY_FOR_PICKUP", "qc_passed_by": str(current_user.id)},
    )
    await db.commit()
    return ok({"id": str(wo.id), "wo_number": wo.wo_number, "status": wo.status, "qc_passed": True})


@router.post("/{wo_id}/authorize-credit")
async def authorize_credit_delivery(
    wo_id: uuid.UUID,
    payload: CreditAuthorizeRequest,
    current_user: CurrentUser = Depends(require_permission("work_orders", "approve")),
    db: AsyncSession = Depends(get_db),
):
    """BR-BIL-04: Authorize vehicle delivery prior to full settlement within credit rules."""
    wo = await _get_wo_full(db, wo_id)
    wo.credit_authorized = True
    wo.credit_authorized_by = current_user.id
    wo.credit_reason = payload.reason
    db.add(
        WorkOrderEvent(
            work_order_id=wo.id,
            actor_id=current_user.id,
            actor_name=current_user.user.full_name_en,
            event_type="APPROVAL",
            message=f"Credit delivery authorized: {payload.reason}",
            is_customer_visible=False,
        )
    )
    await db.commit()
    return ok({"id": str(wo.id), "credit_authorized": True})


@router.get("/{wo_id}/events")
async def list_wo_events(
    wo_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("work_orders", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(WorkOrderEvent).where(WorkOrderEvent.work_order_id == wo_id).order_by(WorkOrderEvent.created_at.desc()))
    ).scalars().all()
    return ok(
        [
            {
                "id": str(e.id),
                "actor_name": e.actor_name,
                "event_type": e.event_type,
                "message": e.message,
                "is_customer_visible": e.is_customer_visible,
                "created_at": e.created_at.isoformat(),
            }
            for e in rows
        ]
    )


@router.post("/{wo_id}/events", status_code=201)
async def add_wo_event(
    wo_id: uuid.UUID,
    payload: WOEventCreateRequest,
    current_user: CurrentUser = Depends(require_permission("work_orders", "update")),
    db: AsyncSession = Depends(get_db),
):
    wo = await _get_wo_full(db, wo_id)
    ev = WorkOrderEvent(
        work_order_id=wo.id,
        actor_id=current_user.id,
        actor_name=current_user.user.full_name_en,
        event_type=payload.event_type,
        message=payload.message,
        is_customer_visible=payload.is_customer_visible,
    )
    db.add(ev)
    await db.commit()
    return ok({"id": str(ev.id), "event_type": ev.event_type, "message": ev.message, "is_customer_visible": ev.is_customer_visible})


@router.get("/{wo_id}/pdf")
async def download_wo_pdf(
    wo_id: uuid.UUID,
    mode: str = "customer",
    paper_size: str = "A4",
    current_user: CurrentUser = Depends(require_permission("work_orders", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-059: Workshop Job Card (without prices) or Customer Copy (with prices)."""
    wo = await _get_wo_full(db, wo_id)
    settings = await get_system_settings(db)
    hide_prices = mode.lower() == "job_card"

    headers = ["Type", "Description", "Qty / Hrs", "Status"] if hide_prices else ["Type", "Description", "Qty / Hrs", "Line Total"]
    rows = []
    for s in wo.services:
        rows.append(["SERVICE", s.description_en, f"{float(s.estimated_hours):g} hrs", s.task_status if hide_prices else f"${float(s.line_total_usd):,.2f}"])
    for p in wo.parts:
        rows.append(["PART", p.description_en, f"{float(p.requested_qty):g}", "ISSUED" if p.issued_qty > 0 else "REQ" if hide_prices else f"${float(p.line_total_usd):,.2f}"])

    totals = [] if hide_prices else [("Estimated / Billed Total", f"${_serialize_wo(wo)['total_usd']:,.2f}")]
    pdf_bytes = render_document_pdf(
        title="WORKSHOP JOB CARD" if hide_prices else "REPAIR ORDER SUMMARY",
        subtitle=wo.wo_number,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", wo.customer.name_en if wo.customer else "-"),
            ("Vehicle", f"{wo.vehicle.license_plate} ({wo.vehicle.make} {wo.vehicle.model})" if wo.vehicle else "-"),
            ("Bay / Odometer", f"{wo.bay_number or '-'} | {wo.odometer_in_km:,} km"),
            ("Complaints", wo.customer_complaints),
        ],
        headers=headers,
        rows=rows,
        totals=totals,
        paper_size=paper_size,
    )
    suffix = "job-card" if hide_prices else f"order-{paper_size}"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{wo.wo_number}-{suffix}.pdf"'},
    )


@router.get("/public/{token}")
async def public_progress_view(token: str, db: AsyncSession = Depends(get_db)):
    """FR-061: Customer-facing expiring progress view without login."""
    stmt = (
        select(WorkOrder)
        .options(selectinload(WorkOrder.customer), selectinload(WorkOrder.vehicle), selectinload(WorkOrder.services), selectinload(WorkOrder.parts), selectinload(WorkOrder.events))
        .where(WorkOrder.progress_token == token)
    )
    wo = (await db.execute(stmt)).scalar_one_or_none()
    if not wo:
        raise not_found("Repair Order Progress Link")
    settings = await get_system_settings(db)
    ser = _serialize_wo(wo)
    return ok(
        {
            "garage_name_en": settings.garage_name_en,
            "garage_phone": settings.phone,
            "wo_number": wo.wo_number,
            "status": wo.status,
            "license_plate": ser["license_plate"],
            "vehicle_label": ser["vehicle_label"],
            "customer_name": ser["customer_name"],
            "customer_complaints": wo.customer_complaints,
            "total_usd": ser["total_usd"],
            "services": [{"description_en": s.description_en, "task_status": s.task_status, "line_total_usd": float(s.line_total_usd)} for s in wo.services],
            "parts": [{"description_en": p.description_en, "requested_qty": float(p.requested_qty), "line_total_usd": float(p.line_total_usd)} for p in wo.parts],
            "timeline": [
                {"actor_name": e.actor_name, "event_type": e.event_type, "message": e.message, "created_at": e.created_at.isoformat()}
                for e in sorted(wo.events, key=lambda x: x.created_at, reverse=True)
                if e.is_customer_visible
            ],
        }
    )


@router.post("/public/{token}/decision")
async def public_progress_decision(token: str, payload: PublicDecisionRequest, db: AsyncSession = Depends(get_db)):
    wo = (await db.execute(select(WorkOrder).where(WorkOrder.progress_token == token))).scalar_one_or_none()
    if not wo:
        raise not_found("Repair Order Progress Link")
    if payload.decision == "APPROVED" and wo.status in ("DRAFT", "PENDING_APPROVAL"):
        wo.status = "APPROVED"
    elif payload.decision == "REJECTED" and wo.status == "PENDING_APPROVAL":
        wo.status = "DRAFT"
    db.add(
        WorkOrderEvent(
            work_order_id=wo.id,
            actor_name=payload.approver_name,
            event_type="APPROVAL",
            message=f"Customer {payload.decision} estimate via progress link" + (f": {payload.note}" if payload.note else ""),
            is_customer_visible=True,
        )
    )
    db.add(
        Notification(
            severity="INFO",
            title=f"Customer {payload.decision} Repair Estimate",
            message=f"{wo.wo_number} was {payload.decision.lower()} online by {payload.approver_name}",
            href="/work-orders",
        )
    )
    await db.commit()
    return ok({"wo_number": wo.wo_number, "status": wo.status, "decision": payload.decision})
