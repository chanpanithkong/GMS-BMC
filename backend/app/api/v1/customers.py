from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission
from app.core.exceptions import conflict, not_found
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import Invoice, Payment
from app.models.workshop import Quotation, WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.export_service import render_document_pdf

router = APIRouter(prefix="/customers", tags=["Customers (CRM)"])


class CustomerCreateRequest(BaseModel):
    customer_type: str = Field(default="INDIVIDUAL", pattern="^(INDIVIDUAL|CORPORATE)$")
    name_en: str = Field(..., min_length=2, max_length=150)
    name_km: Optional[str] = None
    phone_primary: str = Field(..., pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    phone_secondary: Optional[str] = None
    telegram_chat_id: Optional[str] = None
    email: Optional[str] = None
    vat_tin: Optional[str] = None
    address: Optional[str] = None
    credit_limit_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    payment_terms_days: int = Field(default=0, ge=0)
    notes: Optional[str] = None
    allow_duplicate_override: bool = False
    override_reason: Optional[str] = None


class CustomerUpdateRequest(BaseModel):
    customer_type: Optional[str] = Field(default=None, pattern="^(INDIVIDUAL|CORPORATE)$")
    name_en: Optional[str] = Field(default=None, min_length=2, max_length=150)
    name_km: Optional[str] = None
    phone_primary: Optional[str] = Field(default=None, pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    phone_secondary: Optional[str] = None
    telegram_chat_id: Optional[str] = None
    email: Optional[str] = None
    vat_tin: Optional[str] = None
    address: Optional[str] = None
    credit_limit_usd: Optional[Decimal] = Field(default=None, ge=0)
    payment_terms_days: Optional[int] = Field(default=None, ge=0)
    notes: Optional[str] = None
    is_active: Optional[bool] = None


@router.get("")
async def list_customers(
    q: Optional[str] = None,
    type: Optional[str] = None,
    has_balance: Optional[bool] = None,
    include_inactive: bool = False,
    current_user: CurrentUser = Depends(require_permission("customers", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Customer).order_by(Customer.created_at.desc())
    if not include_inactive:
        stmt = stmt.where(Customer.is_active == True)
    if type:
        stmt = stmt.where(Customer.customer_type == type.upper())
    if q:
        like = f"%{q.strip()}%"
        plate_subq = select(Vehicle.customer_id).where(Vehicle.license_plate.ilike(like))
        stmt = stmt.where(
            or_(
                Customer.customer_code.ilike(like),
                Customer.name_en.ilike(like),
                Customer.name_km.ilike(like),
                Customer.phone_primary.ilike(like),
                Customer.vat_tin.ilike(like),
                Customer.id.in_(plate_subq),
            )
        )

    customers = (await db.execute(stmt)).scalars().all()

    # Aggregate vehicle count, spend, and receivable balance
    v_counts = dict((await db.execute(select(Vehicle.customer_id, func.count(Vehicle.id)).group_by(Vehicle.customer_id))).all())
    spend_rows = dict(
        (
            await db.execute(
                select(Invoice.customer_id, func.coalesce(func.sum(Invoice.grand_total_usd), 0))
                .where(Invoice.status != "CANCELLED")
                .group_by(Invoice.customer_id)
            )
        ).all()
    )
    bal_rows = dict(
        (
            await db.execute(
                select(Invoice.customer_id, func.coalesce(func.sum(Invoice.balance_due_usd), 0))
                .where(Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"]))
                .group_by(Invoice.customer_id)
            )
        ).all()
    )

    result = []
    for c in customers:
        bal = float(bal_rows.get(c.id, 0) or 0)
        if has_balance is True and bal <= 0:
            continue
        if has_balance is False and bal > 0:
            continue
        result.append(
            {
                "id": str(c.id),
                "customer_code": c.customer_code,
                "customer_type": c.customer_type,
                "name_en": c.name_en,
                "name_km": c.name_km,
                "phone_primary": c.phone_primary,
                "phone_secondary": c.phone_secondary,
                "telegram_chat_id": c.telegram_chat_id,
                "email": c.email,
                "vat_tin": c.vat_tin,
                "address": c.address,
                "credit_limit_usd": float(c.credit_limit_usd),
                "payment_terms_days": c.payment_terms_days,
                "notes": c.notes,
                "is_active": c.is_active,
                "vehicles_count": int(v_counts.get(c.id, 0) or 0),
                "total_spend_usd": round(float(spend_rows.get(c.id, 0) or 0), 2),
                "balance_due_usd": round(bal, 2),
            }
        )
    return ok(result, total=len(result))


@router.post("", status_code=201)
async def create_customer(
    payload: CustomerCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("customers", "create")),
    db: AsyncSession = Depends(get_db),
):
    # FR-010: Duplicate customer phone / TIN prevention unless authorized override
    dup = (
        await db.execute(
            select(Customer)
            .where(
                Customer.is_active == True,
                or_(
                    Customer.phone_primary == payload.phone_primary,
                    Customer.vat_tin == payload.vat_tin if payload.vat_tin else False,
                ),
            )
            .limit(1)
        )
    ).scalars().first()
    if dup:
        can_override = payload.allow_duplicate_override and bool(payload.override_reason) and current_user.role_code in ("SUPER_ADMIN", "GARAGE_OWNER", "GENERAL_MANAGER")
        if not can_override:
            raise conflict(
                "DUPLICATE_PHONE",
                f"Active customer {dup.customer_code} ({dup.name_en}) already uses this phone/TIN",
            )

    code = await next_document_number(db, "CUST", with_year=False)
    cust_data = payload.model_dump(exclude={"allow_duplicate_override", "override_reason"})
    cust = Customer(
        customer_code=code,
        **cust_data,
        created_by=current_user.id,
    )
    db.add(cust)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Customer",
        entity_id=str(cust.id),
        new_values={"customer_code": code, "name_en": cust.name_en},
    )
    await db.commit()
    return ok({"id": str(cust.id), "customer_code": cust.customer_code, "name_en": cust.name_en})


@router.get("/{customer_id}")
async def get_customer_detail(
    customer_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("customers", "view")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(Customer).where(Customer.id == customer_id))).scalar_one_or_none()
    if not c:
        raise not_found("Customer")

    vehicles = (await db.execute(select(Vehicle).where(Vehicle.customer_id == c.id))).scalars().all()
    wos = (await db.execute(select(WorkOrder).where(WorkOrder.customer_id == c.id).order_by(WorkOrder.created_at.desc()))).scalars().all()
    quotes = (await db.execute(select(Quotation).where(Quotation.customer_id == c.id).order_by(Quotation.created_at.desc()))).scalars().all()
    invs = (await db.execute(select(Invoice).where(Invoice.customer_id == c.id).order_by(Invoice.created_at.desc()))).scalars().all()
    pays = (await db.execute(select(Payment).where(Payment.customer_id == c.id).order_by(Payment.paid_at.desc()))).scalars().all()

    bal = sum(float(i.balance_due_usd) for i in invs if i.status in ("UNPAID", "PARTIAL", "OVERDUE"))
    return ok(
        {
            "id": str(c.id),
            "customer_code": c.customer_code,
            "customer_type": c.customer_type,
            "name_en": c.name_en,
            "name_km": c.name_km,
            "phone_primary": c.phone_primary,
            "phone_secondary": c.phone_secondary,
            "telegram_chat_id": c.telegram_chat_id,
            "email": c.email,
            "vat_tin": c.vat_tin,
            "address": c.address,
            "credit_limit_usd": float(c.credit_limit_usd),
            "payment_terms_days": c.payment_terms_days,
            "notes": c.notes,
            "balance_due_usd": round(bal, 2),
            "vehicles": [
                {
                    "id": str(v.id),
                    "license_plate": v.license_plate,
                    "make": v.make,
                    "model": v.model,
                    "manufacture_year": v.manufacture_year,
                    "current_odometer_km": v.current_odometer_km,
                }
                for v in vehicles
            ],
            "work_orders": [
                {"id": str(w.id), "wo_number": w.wo_number, "status": w.status, "created_at": w.created_at.isoformat()}
                for w in wos
            ],
            "quotations": [
                {"id": str(q.id), "quotation_no": q.quotation_no, "revision_no": q.revision_no, "status": q.status, "grand_total_usd": float(q.grand_total_usd)}
                for q in quotes
            ],
            "invoices": [
                {"id": str(i.id), "invoice_number": i.invoice_number, "status": i.status, "grand_total_usd": float(i.grand_total_usd), "balance_due_usd": float(i.balance_due_usd)}
                for i in invs
            ],
            "payments": [
                {"id": str(p.id), "payment_no": p.payment_no, "method": p.method, "amount_usd_equiv": float(p.amount_usd_equiv), "paid_at": p.paid_at.isoformat()}
                for p in pays
            ],
        }
    )


@router.patch("/{customer_id}")
async def update_customer(
    customer_id: uuid.UUID,
    payload: CustomerUpdateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("customers", "update")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(Customer).where(Customer.id == customer_id))).scalar_one_or_none()
    if not c:
        raise not_found("Customer")
    old_snap = {"name_en": c.name_en, "phone_primary": c.phone_primary, "credit_limit_usd": str(c.credit_limit_usd)}
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(c, k, v)
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="UPDATE",
        entity_type="Customer",
        entity_id=str(c.id),
        old_values=old_snap,
        new_values={"name_en": c.name_en, "phone_primary": c.phone_primary, "credit_limit_usd": str(c.credit_limit_usd)},
    )
    await db.commit()
    return ok({"id": str(c.id), "updated": True})


@router.delete("/{customer_id}")
async def delete_or_deactivate_customer(
    customer_id: uuid.UUID,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("customers", "delete")),
    db: AsyncSession = Depends(get_db),
):
    """FR-012: Hard-delete only when unlinked; otherwise soft-deactivate (is_active=False)."""
    c = (await db.execute(select(Customer).where(Customer.id == customer_id))).scalar_one_or_none()
    if not c:
        raise not_found("Customer")
    has_links = bool(
        (await db.execute(select(Vehicle.id).where(Vehicle.customer_id == c.id).limit(1))).first()
        or (await db.execute(select(WorkOrder.id).where(WorkOrder.customer_id == c.id).limit(1))).first()
        or (await db.execute(select(Invoice.id).where(Invoice.customer_id == c.id).limit(1))).first()
        or (await db.execute(select(Appointment.id).where(Appointment.customer_id == c.id).limit(1))).first()
    )
    if has_links:
        c.is_active = False
        action = "DEACTIVATE"
        mode = "soft_deactivated"
    else:
        await db.delete(c)
        action = "DELETE"
        mode = "hard_deleted"
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action=action,
        entity_type="Customer",
        entity_id=str(customer_id),
        new_values={"mode": mode},
    )
    await db.commit()
    return ok({"id": str(customer_id), "mode": mode})


@router.get("/{customer_id}/statement")
async def download_customer_statement(
    customer_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("customers", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-016: Generate bilingual customer statement PDF (USD & KHR)."""
    c = (await db.execute(select(Customer).where(Customer.id == customer_id))).scalar_one_or_none()
    if not c:
        raise not_found("Customer")
    invs = (await db.execute(select(Invoice).where(Invoice.customer_id == c.id, Invoice.status != "CANCELLED").order_by(Invoice.created_at.asc()))).scalars().all()
    settings = await get_system_settings(db)
    total_billed = sum(float(i.grand_total_usd) for i in invs)
    total_paid = sum(float(i.paid_amount_usd) for i in invs)
    closing_bal = sum(float(i.balance_due_usd) for i in invs)
    rows = [
        [i.created_at.strftime("%Y-%m-%d"), i.invoice_number, i.status, f"${float(i.grand_total_usd):,.2f}", f"${float(i.paid_amount_usd):,.2f}", f"${float(i.balance_due_usd):,.2f}"]
        for i in invs
    ] or [["-", "No invoices", "-", "$0.00", "$0.00", "$0.00"]]
    pdf_bytes = render_document_pdf(
        title="CUSTOMER ACCOUNT STATEMENT",
        subtitle=c.customer_code,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", f"{c.name_en} ({c.phone_primary})"),
            ("Account Type", f"{c.customer_type} | Credit Limit: ${float(c.credit_limit_usd):,.2f}"),
            ("Exchange Rate", f"1 USD = {int(settings.exchange_rate_khr):,} KHR"),
        ],
        headers=["Date", "Invoice #", "Status", "Billed", "Paid", "Balance"],
        rows=rows,
        totals=[
            ("Total Billed", f"${total_billed:,.2f}"),
            ("Total Paid", f"${total_paid:,.2f}"),
            ("Closing Balance (USD)", f"${closing_bal:,.2f}"),
            ("Closing Balance (KHR)", f"{int(closing_bal * float(settings.exchange_rate_khr)):,} KHR"),
        ],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{c.customer_code}-statement.pdf"'},
    )
