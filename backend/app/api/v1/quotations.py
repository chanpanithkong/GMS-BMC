from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, not_found
from app.core.security import round_usd, to_khr
from app.models.inventory import SparePart
from app.models.workshop import Quotation, QuotationItem, WorkOrder, WorkOrderPart, WorkOrderService, WorkOrderSublet
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.export_service import render_document_pdf

router = APIRouter(prefix="/quotations", tags=["Quotations"])


class QuotationItemInput(BaseModel):
    item_type: str = Field(..., pattern="^(SERVICE|PART|SUBLET)$")
    service_id: Optional[uuid.UUID] = None
    spare_part_id: Optional[uuid.UUID] = None
    description_en: str = Field(..., min_length=1, max_length=200)
    description_km: Optional[str] = None
    quantity: Decimal = Field(default=Decimal("1.000"), gt=0)
    unit_price_usd: Decimal = Field(..., ge=0)
    discount_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    is_taxable: bool = True


class QuotationCreateRequest(BaseModel):
    customer_id: uuid.UUID
    vehicle_id: uuid.UUID
    inspection_id: Optional[uuid.UUID] = None
    items: List[QuotationItemInput] = Field(..., min_length=1)
    discount_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    tax_rate_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)
    valid_until: Optional[date] = None
    notes: Optional[str] = None


class QuotationReviseRequest(BaseModel):
    items: List[QuotationItemInput] = Field(..., min_length=1)
    discount_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    notes: Optional[str] = None


class QuotationDecisionRequest(BaseModel):
    approved_by_name: str = Field(..., min_length=2)
    notes: Optional[str] = None


def _calc_totals(items: List[QuotationItemInput], doc_discount: Decimal, tax_pct: Decimal, rate: Decimal, step: int):
    subtotal = Decimal("0.0000")
    taxable_base = Decimal("0.0000")
    built_items = []
    for it in items:
        line = round_usd(max(Decimal("0"), (it.quantity * it.unit_price_usd) - it.discount_usd))
        subtotal += line
        if it.is_taxable:
            taxable_base += line
        built_items.append((it, line))

    net_taxable = max(Decimal("0"), taxable_base - doc_discount)
    tax_amt = round_usd(net_taxable * (tax_pct / Decimal("100")))
    grand_usd = round_usd(max(Decimal("0"), subtotal - doc_discount) + tax_amt)
    grand_khr = to_khr(grand_usd, rate, step)
    return subtotal, tax_amt, grand_usd, grand_khr, built_items


@router.get("")
async def list_quotations(
    request: Request,
    status: Optional[str] = None,
    q: Optional[str] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("quotations", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    stmt = (
        select(Quotation)
        .options(selectinload(Quotation.customer), selectinload(Quotation.vehicle), selectinload(Quotation.items))
        .order_by(Quotation.created_at.desc())
    )
    if active_branch:
        stmt = stmt.where(Quotation.branch_id == active_branch)
    if status:
        stmt = stmt.where(Quotation.status == status.upper())
    quotes = (await db.execute(stmt)).scalars().all()
    data = []
    for qt in quotes:
        plate = qt.vehicle.license_plate if qt.vehicle else ""
        cname = qt.customer.name_en if qt.customer else ""
        if q and q.strip().lower() not in (qt.quotation_no.lower() + " " + plate.lower() + " " + cname.lower()):
            continue
        data.append(
            {
                "id": str(qt.id),
                "quotation_no": qt.quotation_no,
                "revision_no": qt.revision_no,
                "customer_id": str(qt.customer_id),
                "customer_name": cname,
                "vehicle_id": str(qt.vehicle_id),
                "license_plate": plate,
                "vehicle_label": f"{qt.vehicle.make} {qt.vehicle.model}" if qt.vehicle else "",
                "exchange_rate_khr": float(qt.exchange_rate_khr),
                "subtotal_usd": float(qt.subtotal_usd),
                "discount_usd": float(qt.discount_usd),
                "tax_rate_pct": float(qt.tax_rate_pct),
                "tax_amount_usd": float(qt.tax_amount_usd),
                "grand_total_usd": float(qt.grand_total_usd),
                "grand_total_khr": float(qt.grand_total_khr),
                "valid_until": qt.valid_until.isoformat() if qt.valid_until else None,
                "status": qt.status,
                "approved_by_name": qt.approved_by_name,
                "notes": qt.notes,
                "items": [
                    {
                        "id": str(it.id),
                        "item_type": it.item_type,
                        "service_id": str(it.service_id) if it.service_id else None,
                        "spare_part_id": str(it.spare_part_id) if it.spare_part_id else None,
                        "description_en": it.description_en,
                        "description_km": it.description_km,
                        "quantity": float(it.quantity),
                        "unit_price_usd": float(it.unit_price_usd),
                        "discount_usd": float(it.discount_usd),
                        "line_total_usd": float(it.line_total_usd),
                    }
                    for it in qt.items
                ],
                "created_at": qt.created_at.isoformat(),
            }
        )
    return ok(data)


@router.post("", status_code=201)
async def create_quotation(
    payload: QuotationCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("quotations", "create")),
    db: AsyncSession = Depends(get_db),
):
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    tax_pct = payload.tax_rate_pct if payload.tax_rate_pct is not None else settings.vat_rate_pct
    subtotal, tax_amt, grand_usd, grand_khr, built_items = _calc_totals(
        payload.items, payload.discount_usd, tax_pct, rate, settings.khr_rounding_step
    )

    qt_no = await next_document_number(db, "QT")
    qt = Quotation(
        quotation_no=qt_no,
        revision_no=1,
        customer_id=payload.customer_id,
        vehicle_id=payload.vehicle_id,
        inspection_id=payload.inspection_id,
        branch_id=current_user.branch_id,
        exchange_rate_khr=rate,
        subtotal_usd=subtotal,
        discount_usd=payload.discount_usd,
        tax_rate_pct=tax_pct,
        tax_amount_usd=tax_amt,
        grand_total_usd=grand_usd,
        grand_total_khr=grand_khr,
        valid_until=payload.valid_until or (date.today() + timedelta(days=14)),
        status="SENT",
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(qt)
    await db.flush()

    for it, line_total in built_items:
        db.add(
            QuotationItem(
                quotation_id=qt.id,
                item_type=it.item_type,
                service_id=it.service_id,
                spare_part_id=it.spare_part_id,
                description_en=it.description_en,
                description_km=it.description_km,
                quantity=it.quantity,
                unit_price_usd=it.unit_price_usd,
                discount_usd=it.discount_usd,
                is_taxable=it.is_taxable,
                line_total_usd=line_total,
            )
        )

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Quotation",
        entity_id=str(qt.id),
        new_values={"quotation_no": qt_no, "grand_total_usd": str(grand_usd)},
    )
    await db.commit()
    return ok({"id": str(qt.id), "quotation_no": qt.quotation_no, "revision_no": qt.revision_no, "grand_total_usd": float(grand_usd), "grand_total_khr": float(grand_khr)})


@router.post("/{quotation_id}/revise", status_code=201)
async def revise_quotation(
    quotation_id: uuid.UUID,
    payload: QuotationReviseRequest,
    current_user: CurrentUser = Depends(require_permission("quotations", "update")),
    db: AsyncSession = Depends(get_db),
):
    old_qt = (await db.execute(select(Quotation).where(Quotation.id == quotation_id))).scalar_one_or_none()
    if not old_qt:
        raise not_found("Quotation")
    if old_qt.status == "CONVERTED":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Cannot revise a quotation already converted to a Work Order")

    settings = await get_system_settings(db)
    old_qt.status = "EXPIRED"  # Archive prior revision read-only (AC-005)
    base_no = old_qt.quotation_no.split("-R")[0]
    new_rev = old_qt.revision_no + 1
    new_no = f"{base_no}-R{new_rev}"

    subtotal, tax_amt, grand_usd, grand_khr, built_items = _calc_totals(
        payload.items, payload.discount_usd, old_qt.tax_rate_pct, old_qt.exchange_rate_khr, settings.khr_rounding_step
    )
    new_qt = Quotation(
        quotation_no=new_no,
        revision_no=new_rev,
        parent_quotation_id=old_qt.id,
        customer_id=old_qt.customer_id,
        vehicle_id=old_qt.vehicle_id,
        inspection_id=old_qt.inspection_id,
        branch_id=old_qt.branch_id,
        exchange_rate_khr=old_qt.exchange_rate_khr,
        subtotal_usd=subtotal,
        discount_usd=payload.discount_usd,
        tax_rate_pct=old_qt.tax_rate_pct,
        tax_amount_usd=tax_amt,
        grand_total_usd=grand_usd,
        grand_total_khr=grand_khr,
        valid_until=old_qt.valid_until,
        status="SENT",
        notes=payload.notes or old_qt.notes,
        created_by=current_user.id,
    )
    db.add(new_qt)
    await db.flush()
    for it, line_total in built_items:
        db.add(
            QuotationItem(
                quotation_id=new_qt.id,
                item_type=it.item_type,
                service_id=it.service_id,
                spare_part_id=it.spare_part_id,
                description_en=it.description_en,
                description_km=it.description_km,
                quantity=it.quantity,
                unit_price_usd=it.unit_price_usd,
                discount_usd=it.discount_usd,
                is_taxable=it.is_taxable,
                line_total_usd=line_total,
            )
        )
    await db.commit()
    return ok({"id": str(new_qt.id), "quotation_no": new_qt.quotation_no, "revision_no": new_qt.revision_no, "grand_total_usd": float(grand_usd)})


@router.get("/{quotation_id}/revisions")
async def get_quotation_revisions(
    quotation_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("quotations", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-043: Retrieve full revision history chain for side-by-side comparison."""
    qt = (await db.execute(select(Quotation).where(Quotation.id == quotation_id))).scalar_one_or_none()
    if not qt:
        raise not_found("Quotation")
    base_no = qt.quotation_no.split("-R")[0]
    revs = (
        await db.execute(
            select(Quotation)
            .options(selectinload(Quotation.items))
            .where((Quotation.quotation_no == base_no) | Quotation.quotation_no.like(f"{base_no}-R%"))
            .order_by(Quotation.revision_no.asc())
        )
    ).scalars().all()
    return ok(
        [
            {
                "id": str(r.id),
                "quotation_no": r.quotation_no,
                "revision_no": r.revision_no,
                "status": r.status,
                "subtotal_usd": float(r.subtotal_usd),
                "discount_usd": float(r.discount_usd),
                "tax_amount_usd": float(r.tax_amount_usd),
                "grand_total_usd": float(r.grand_total_usd),
                "grand_total_khr": float(r.grand_total_khr),
                "notes": r.notes,
                "approved_by_name": r.approved_by_name,
                "created_at": r.created_at.isoformat(),
                "items": [
                    {
                        "id": str(it.id),
                        "item_type": it.item_type,
                        "description_en": it.description_en,
                        "quantity": float(it.quantity),
                        "unit_price_usd": float(it.unit_price_usd),
                        "discount_usd": float(it.discount_usd),
                        "line_total_usd": float(it.line_total_usd),
                    }
                    for it in r.items
                ],
            }
            for r in revs
        ]
    )


@router.post("/{quotation_id}/approve")
async def approve_quotation(
    quotation_id: uuid.UUID,
    payload: QuotationDecisionRequest,
    current_user: CurrentUser = Depends(require_permission("quotations", "update")),
    db: AsyncSession = Depends(get_db),
):
    qt = (await db.execute(select(Quotation).where(Quotation.id == quotation_id))).scalar_one_or_none()
    if not qt:
        raise not_found("Quotation")
    qt.status = "APPROVED"
    qt.approved_by_name = payload.approved_by_name
    qt.approved_at = datetime.now(timezone.utc)
    if payload.notes:
        qt.notes = payload.notes
    await db.commit()
    return ok({"id": str(qt.id), "status": qt.status})


@router.post("/{quotation_id}/reject")
async def reject_quotation(
    quotation_id: uuid.UUID,
    payload: QuotationDecisionRequest,
    current_user: CurrentUser = Depends(require_permission("quotations", "update")),
    db: AsyncSession = Depends(get_db),
):
    qt = (await db.execute(select(Quotation).where(Quotation.id == quotation_id))).scalar_one_or_none()
    if not qt:
        raise not_found("Quotation")
    qt.status = "REJECTED"
    qt.cancellation_reason = payload.notes or "Rejected by customer"
    await db.commit()
    return ok({"id": str(qt.id), "status": qt.status})


@router.post("/{quotation_id}/convert-to-wo", status_code=201)
async def convert_quotation_to_wo(
    quotation_id: uuid.UUID,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("work_orders", "create")),
    db: AsyncSession = Depends(get_db),
):
    qt = (
        await db.execute(
            select(Quotation)
            .options(selectinload(Quotation.items), selectinload(Quotation.vehicle))
            .where(Quotation.id == quotation_id)
        )
    ).scalar_one_or_none()
    if not qt:
        raise not_found("Quotation")
    if qt.status != "APPROVED":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Only APPROVED quotations can be converted to a Work Order")

    wo_no = await next_document_number(db, "WO")
    wo = WorkOrder(
        wo_number=wo_no,
        customer_id=qt.customer_id,
        vehicle_id=qt.vehicle_id,
        inspection_id=qt.inspection_id,
        quotation_id=qt.id,
        branch_id=qt.branch_id,
        service_advisor_id=current_user.id,
        odometer_in_km=qt.vehicle.current_odometer_km if qt.vehicle else 0,
        customer_complaints=qt.notes or f"Converted from approved quotation {qt.quotation_no}",
        status="APPROVED",
        exchange_rate_khr=qt.exchange_rate_khr,
        discount_usd=qt.discount_usd,
        created_by=current_user.id,
    )
    db.add(wo)
    await db.flush()

    for it in qt.items:
        if it.item_type == "SERVICE":
            db.add(
                WorkOrderService(
                    work_order_id=wo.id,
                    service_id=it.service_id,
                    description_en=it.description_en,
                    description_km=it.description_km,
                    estimated_hours=it.quantity,
                    unit_price_usd=it.unit_price_usd,
                    line_total_usd=it.line_total_usd,
                    created_by=current_user.id,
                )
            )
        elif it.item_type == "PART" and it.spare_part_id:
            sp = (await db.execute(select(SparePart).where(SparePart.id == it.spare_part_id))).scalar_one_or_none()
            db.add(
                WorkOrderPart(
                    work_order_id=wo.id,
                    spare_part_id=it.spare_part_id,
                    description_en=it.description_en,
                    requested_qty=it.quantity,
                    unit_cost_usd=sp.wac_cost_usd if sp else Decimal("0.0000"),
                    unit_price_usd=it.unit_price_usd,
                    line_total_usd=it.line_total_usd,
                    created_by=current_user.id,
                )
            )
        elif it.item_type == "SUBLET":
            db.add(
                WorkOrderSublet(
                    work_order_id=wo.id,
                    vendor_name="External Sublet",
                    description=it.description_en,
                    cost_usd=Decimal("0.0000"),
                    charge_usd=it.line_total_usd,
                    created_by=current_user.id,
                )
            )

    qt.status = "CONVERTED"
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CONVERT_TO_WO",
        entity_type="Quotation",
        entity_id=str(qt.id),
        new_values={"wo_number": wo_no, "work_order_id": str(wo.id)},
    )
    await db.commit()
    return ok({"id": str(wo.id), "wo_number": wo.wo_number, "status": wo.status})


@router.get("/{quotation_id}/pdf")
async def download_quotation_pdf(
    quotation_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("quotations", "view")),
    db: AsyncSession = Depends(get_db),
):
    qt = (
        await db.execute(
            select(Quotation)
            .options(selectinload(Quotation.customer), selectinload(Quotation.vehicle), selectinload(Quotation.items))
            .where(Quotation.id == quotation_id)
        )
    ).scalar_one_or_none()
    if not qt:
        raise not_found("Quotation")
    settings = await get_system_settings(db)
    rows = [
        [it.item_type, it.description_en, f"{float(it.quantity):g}", f"${float(it.unit_price_usd):,.2f}", f"${float(it.line_total_usd):,.2f}"]
        for it in qt.items
    ]
    pdf_bytes = render_document_pdf(
        title="REPAIR QUOTATION",
        subtitle=f"{qt.quotation_no} (Rev {qt.revision_no})",
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", qt.customer.name_en if qt.customer else "-"),
            ("Vehicle", f"{qt.vehicle.make} {qt.vehicle.model} ({qt.vehicle.license_plate})" if qt.vehicle else "-"),
            ("Status", qt.status),
            ("Exchange Rate", f"1 USD = {int(qt.exchange_rate_khr):,} KHR"),
        ],
        headers=["Type", "Description", "Qty", "Unit ($)", "Total ($)"],
        rows=rows,
        totals=[
            ("Subtotal", f"${float(qt.subtotal_usd):,.2f}"),
            ("Discount", f"-${float(qt.discount_usd):,.2f}"),
            (f"VAT ({float(qt.tax_rate_pct):.0f}%)", f"${float(qt.tax_amount_usd):,.2f}"),
            ("Grand Total (USD)", f"${float(qt.grand_total_usd):,.2f}"),
            ("Grand Total (KHR)", f"{int(qt.grand_total_khr):,} KHR"),
        ],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{qt.quotation_no}.pdf"'},
    )
