from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import bad_request, conflict, forbidden, not_found, unprocessable
from app.core.security import round_usd
from app.models.crm import Vehicle
from app.models.inventory import InventoryLedger, InventoryStock, SparePart, Warehouse
from app.models.workshop import WorkOrder, WorkOrderPart, WorkOrderService, WorkOrderSublet
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log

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
    status: Optional[str] = None,
    q: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("work_orders", "view")),
    db: AsyncSession = Depends(get_db),
):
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
            select(WorkOrder).where(
                WorkOrder.vehicle_id == payload.vehicle_id,
                WorkOrder.status.notin_(["DELIVERED", "CANCELLED"]),
            )
        )
    ).scalar_one_or_none()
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
        exchange_rate_khr=settings.exchange_rate_khr,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.flush()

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

    # BR-011: Cancellation role & reason check
    if new_status == "CANCELLED":
        if not current_user.has_permission("work_orders", "cancel"):
            raise forbidden("Missing permission to cancel Work Orders")
        if not payload.reason or len(payload.reason.strip()) < 10:
            raise unprocessable("ERR_VALIDATION_FAILED", "Cancellation requires a reason of at least 10 characters (BR-011)")
        wo.cancellation_reason = payload.reason.strip()

    # BR-007 & AC-009: Mandatory Quality Control sign-off before READY_FOR_PICKUP or DELIVERED
    if new_status in ("READY_FOR_PICKUP", "DELIVERED") and wo.qc_passed_by is None:
        raise unprocessable("ERR_QC_REQUIRED", "Quality Control sign-off by Workshop Supervisor is mandatory before pickup or delivery (BR-007)")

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
