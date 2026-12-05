from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, conflict, not_found, unprocessable
from app.core.security import round_usd, to_khr
from app.models.crm import Customer
from app.models.finance import CashClosing, CreditNote, CustomerDeposit, Invoice, InvoiceItem, NotificationLog, Payment, Refund
from app.models.inventory import InventoryLedger, InventoryStock, SparePart, Warehouse
from app.models.workshop import WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number, record_audit_log
from app.services.export_service import render_document_pdf

router = APIRouter(tags=["Billing, Invoicing & Cash Control"])


class CounterItemInput(BaseModel):
    item_type: str = Field(default="PART", pattern="^(SERVICE|PART|SUBLET)$")
    spare_part_id: Optional[uuid.UUID] = None
    description_en: str
    quantity: Decimal = Field(default=Decimal("1.000"), gt=0)
    unit_price_usd: Decimal = Field(..., ge=0)
    is_taxable: bool = True


class InvoiceCreateRequest(BaseModel):
    work_order_id: Optional[uuid.UUID] = None
    customer_id: Optional[uuid.UUID] = None
    items: List[CounterItemInput] = Field(default_factory=list)
    discount_usd: Decimal = Field(default=Decimal("0.00"), ge=0)
    payment_terms_days: Optional[int] = Field(default=None, ge=0)
    credit_override_approved: bool = False
    notes: Optional[str] = None


class PaymentCreateRequest(BaseModel):
    method: str = Field(..., pattern="^(CASH_USD|CASH_KHR|KHQR|BANK|CARD)$")
    amount_native: Decimal = Field(..., gt=0)
    currency: str = Field(..., pattern="^(USD|KHR)$")
    tendered_amount: Optional[Decimal] = Field(default=None, ge=0)
    notes: Optional[str] = None


class RefundCreateRequest(BaseModel):
    invoice_id: uuid.UUID
    payment_id: Optional[uuid.UUID] = None
    amount_usd: Decimal = Field(..., gt=0)
    method: str = Field(default="BANK", pattern="^(CASH_USD|CASH_KHR|KHQR|BANK|CARD)$")
    currency: str = Field(default="USD", pattern="^(USD|KHR)$")
    reason: str = Field(..., min_length=5)


class CancelInvoiceRequest(BaseModel):
    reason: str = Field(..., min_length=10)


class CreditNoteRequest(BaseModel):
    amount_usd: Decimal = Field(..., gt=0)
    reason: str = Field(..., min_length=5)


class CashClosingCreateRequest(BaseModel):
    shift_date: date
    counted_usd: Decimal = Field(..., ge=0)
    counted_khr: Decimal = Field(..., ge=0)
    notes: Optional[str] = None


class VoidPaymentRequest(BaseModel):
    reason: str = Field(..., min_length=5)


@router.get("/invoices")
async def list_invoices(
    request: Request,
    status: Optional[str] = None,
    q: Optional[str] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("invoices", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    stmt = (
        select(Invoice)
        .options(selectinload(Invoice.customer), selectinload(Invoice.items), selectinload(Invoice.payments))
        .order_by(Invoice.created_at.desc())
    )
    if active_branch:
        stmt = stmt.where(Invoice.branch_id == active_branch)
    if status:
        stmt = stmt.where(Invoice.status == status.upper())
    invs = (await db.execute(stmt)).scalars().all()
    data = []
    for inv in invs:
        cname = inv.customer.name_en if inv.customer else ""
        if q and q.strip().lower() not in (inv.invoice_number.lower() + " " + cname.lower()):
            continue
        data.append(
            {
                "id": str(inv.id),
                "invoice_number": inv.invoice_number,
                "work_order_id": str(inv.work_order_id) if inv.work_order_id else None,
                "customer_id": str(inv.customer_id),
                "customer_name": cname,
                "exchange_rate_khr": float(inv.exchange_rate_khr),
                "subtotal_usd": float(inv.subtotal_usd),
                "discount_usd": float(inv.discount_usd),
                "tax_rate_pct": float(inv.tax_rate_pct),
                "tax_amount_usd": float(inv.tax_amount_usd),
                "grand_total_usd": float(inv.grand_total_usd),
                "grand_total_khr": float(inv.grand_total_khr),
                "paid_amount_usd": float(inv.paid_amount_usd),
                "balance_due_usd": float(inv.balance_due_usd),
                "due_date": inv.due_date.isoformat(),
                "status": inv.status,
                "items": [
                    {
                        "id": str(it.id),
                        "item_type": it.item_type,
                        "description_en": it.description_en,
                        "quantity": float(it.quantity),
                        "unit_price_usd": float(it.unit_price_usd),
                        "line_total_usd": float(it.line_total_usd),
                    }
                    for it in inv.items
                ],
                "payments": [
                    {
                        "id": str(p.id),
                        "payment_no": p.payment_no,
                        "method": p.method,
                        "currency": p.currency,
                        "amount_native": float(p.amount_native),
                        "amount_usd_equiv": float(p.amount_usd_equiv),
                        "paid_at": p.paid_at.isoformat(),
                    }
                    for p in inv.payments
                    if not p.is_voided
                ],
                "created_at": inv.created_at.isoformat(),
            }
        )
    return ok(data)


@router.post("/invoices", status_code=201)
async def create_invoice(
    payload: InvoiceCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("invoices", "create")),
    db: AsyncSession = Depends(get_db),
):
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    tax_pct = settings.vat_rate_pct

    line_items = []
    wo: Optional[WorkOrder] = None
    cust_id = payload.customer_id

    if payload.work_order_id:
        wo = (
            await db.execute(
                select(WorkOrder)
                .options(selectinload(WorkOrder.services), selectinload(WorkOrder.parts), selectinload(WorkOrder.sublets))
                .where(WorkOrder.id == payload.work_order_id)
            )
        ).scalar_one_or_none()
        if not wo:
            raise not_found("Work Order")
        if wo.is_financially_locked:
            raise conflict("ERR_ALREADY_INVOICED", f"Work Order {wo.wo_number} already has a locked invoice")
        cust_id = wo.customer_id
        rate = wo.exchange_rate_khr

        for s in wo.services:
            if s.is_supplemental and not s.supplemental_approved:
                continue
            line_items.append(("SERVICE", None, s.description_en, s.description_km, Decimal("1.000"), Decimal("0.0000"), s.line_total_usd, True))
        for p in wo.parts:
            if p.is_supplemental and not p.supplemental_approved:
                continue
            qty = p.issued_qty - p.returned_qty
            if qty <= 0:
                qty = p.requested_qty
            line_items.append(("PART", p.spare_part_id, p.description_en, None, qty, p.unit_cost_usd, p.unit_price_usd, True))
        for sb in wo.sublets:
            line_items.append(("SUBLET", None, sb.description, None, Decimal("1.000"), sb.cost_usd, sb.charge_usd, True))
    else:
        if not cust_id or not payload.items:
            raise unprocessable("ERR_VALIDATION_FAILED", "Provide either work_order_id or customer_id with counter items")
        inv_no = await next_document_number(db, "INV")
        wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
        for it in payload.items:
            unit_cost = Decimal("0.0000")
            if it.item_type == "PART" and it.spare_part_id and wh:
                sp = (await db.execute(select(SparePart).where(SparePart.id == it.spare_part_id))).scalar_one_or_none()
                if sp:
                    unit_cost = sp.wac_cost_usd
                    stock = (await db.execute(select(InventoryStock).where(InventoryStock.warehouse_id == wh.id, InventoryStock.spare_part_id == sp.id))).scalar_one_or_none()
                    if not stock or stock.stock_on_hand < it.quantity:
                        raise conflict("ERR_INSUFFICIENT_STOCK", f"Insufficient stock for counter sale of {sp.name_en}")
                    stock.stock_on_hand -= it.quantity
                    db.add(InventoryLedger(warehouse_id=wh.id, spare_part_id=sp.id, txn_type="SALE_OUT", reference_no=inv_no, qty_delta=-it.quantity, balance_after=stock.stock_on_hand, unit_cost_usd=sp.wac_cost_usd, created_by=current_user.id))
            line_items.append((it.item_type, it.spare_part_id, it.description_en, None, it.quantity, unit_cost, it.unit_price_usd, it.is_taxable))

    cust = (await db.execute(select(Customer).where(Customer.id == cust_id))).scalar_one_or_none()
    if not cust:
        raise not_found("Customer")

    subtotal = Decimal("0.0000")
    taxable_base = Decimal("0.0000")
    for _, _, _, _, qty, _, up, is_tax in line_items:
        lt = round_usd(qty * up)
        subtotal += lt
        if is_tax:
            taxable_base += lt

    discount = payload.discount_usd or (wo.discount_usd if wo else Decimal("0.0000"))
    net_taxable = max(Decimal("0.0000"), taxable_base - discount)
    tax_amt = round_usd(net_taxable * (tax_pct / Decimal("100")))
    grand_usd = round_usd(max(Decimal("0.0000"), subtotal - discount) + tax_amt)
    grand_khr = to_khr(grand_usd, rate, settings.khr_rounding_step)

    terms = payload.payment_terms_days if payload.payment_terms_days is not None else cust.payment_terms_days
    # BR-017: Corporate credit limit enforcement when billing on credit terms (> 0 days)
    if cust.customer_type == "CORPORATE" and terms > 0 and cust.credit_limit_usd > 0:
        cur_bal = Decimal(
            str(
                (
                    await db.execute(
                        select(func.coalesce(func.sum(Invoice.balance_due_usd), 0)).where(
                            Invoice.customer_id == cust.id,
                            Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"]),
                        )
                    )
                ).scalar()
                or 0
            )
        )
        if (cur_bal + grand_usd) > cust.credit_limit_usd:
            if not (payload.credit_override_approved and current_user.role_code in ("SUPER_ADMIN", "GARAGE_OWNER", "GENERAL_MANAGER")):
                raise conflict("ERR_CREDIT_LIMIT_EXCEEDED", f"Corporate credit limit (${float(cust.credit_limit_usd):,.2f}) exceeded (BR-017)")

    if wo:
        inv_no = await next_document_number(db, "INV")
    inv = Invoice(
        invoice_number=inv_no,
        work_order_id=wo.id if wo else None,
        customer_id=cust.id,
        branch_id=current_user.branch_id,
        exchange_rate_khr=rate,
        subtotal_usd=subtotal,
        discount_usd=discount,
        tax_rate_pct=tax_pct,
        tax_amount_usd=tax_amt,
        grand_total_usd=grand_usd,
        grand_total_khr=grand_khr,
        paid_amount_usd=Decimal("0.0000"),
        balance_due_usd=grand_usd,
        payment_terms_days=terms,
        due_date=date.today() + timedelta(days=terms),
        status="UNPAID",
        credit_override_approved=payload.credit_override_approved,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(inv)
    await db.flush()

    for item_type, sp_id, desc_en, desc_km, qty, ucost, uprice, is_tax in line_items:
        db.add(
            InvoiceItem(
                invoice_id=inv.id,
                item_type=item_type,
                spare_part_id=sp_id,
                description_en=desc_en,
                description_km=desc_km,
                quantity=qty,
                unit_cost_usd=ucost,
                unit_price_usd=uprice,
                is_taxable=is_tax,
                line_total_usd=round_usd(qty * uprice),
            )
        )

    # BR-013: Lock linked Work Order against further edits
    if wo:
        wo.is_financially_locked = True
        wo.version += 1

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="Invoice",
        entity_id=str(inv.id),
        new_values={"invoice_number": inv_no, "grand_total_usd": str(grand_usd), "grand_total_khr": str(grand_khr)},
    )
    await db.commit()
    return ok(
        {
            "id": str(inv.id),
            "invoice_number": inv.invoice_number,
            "grand_total_usd": float(inv.grand_total_usd),
            "grand_total_khr": float(inv.grand_total_khr),
            "balance_due_usd": float(inv.balance_due_usd),
            "status": inv.status,
        }
    )


@router.post("/invoices/{invoice_id}/payments", status_code=201)
async def record_invoice_payment(
    invoice_id: uuid.UUID,
    payload: PaymentCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("payments", "create")),
    db: AsyncSession = Depends(get_db),
):
    inv = (await db.execute(select(Invoice).where(Invoice.id == invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    if inv.status == "CANCELLED":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Cannot record payment on a cancelled invoice")
    if inv.status == "PAID":
        raise bad_request("ERR_ALREADY_PAID", "Invoice is already fully paid")

    if payload.currency == "KHR":
        usd_equiv = round_usd(payload.amount_native / inv.exchange_rate_khr)
    else:
        usd_equiv = round_usd(payload.amount_native)

    # BR-008: Block overpayment beyond +/- $0.05 tolerance
    if usd_equiv > (inv.balance_due_usd + Decimal("0.05")):
        raise bad_request("ERR_OVERPAYMENT", f"Payment (${float(usd_equiv):.2f}) exceeds remaining balance (${float(inv.balance_due_usd):.2f})")

    pay_no = await next_document_number(db, "PAY")
    change_amt = (
        max(Decimal("0.00"), (payload.tendered_amount - payload.amount_native).quantize(Decimal("0.01")))
        if payload.tendered_amount is not None
        else None
    )
    khr_expected = to_khr(usd_equiv, inv.exchange_rate_khr, 1) if payload.currency == "KHR" else Decimal("0.00")
    rounding_diff = (payload.amount_native - khr_expected).quantize(Decimal("0.01")) if payload.currency == "KHR" else Decimal("0.00")

    pay = Payment(
        payment_no=pay_no,
        invoice_id=inv.id,
        customer_id=inv.customer_id,
        cashier_id=current_user.id,
        method=payload.method,
        currency=payload.currency,
        amount_native=payload.amount_native,
        exchange_rate_khr=inv.exchange_rate_khr,
        amount_usd_equiv=usd_equiv,
        tendered_amount=payload.tendered_amount,
        change_amount=change_amt,
        rounding_diff_khr=rounding_diff,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(pay)

    inv.paid_amount_usd = round_usd(inv.paid_amount_usd + usd_equiv)
    rem = round_usd(inv.grand_total_usd - inv.paid_amount_usd)
    # BR-008: +/- $0.01 rounding tolerance marks PAID
    if rem <= Decimal("0.01"):
        inv.balance_due_usd = Decimal("0.0000")
        inv.status = "PAID"
    else:
        inv.balance_due_usd = rem
        inv.status = "PARTIAL"
    inv.version += 1

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="PAYMENT",
        entity_type="Invoice",
        entity_id=str(inv.id),
        new_values={"payment_no": pay_no, "amount_usd_equiv": str(usd_equiv), "invoice_status": inv.status},
    )
    await db.commit()
    return ok(
        {
            "payment_no": pay_no,
            "amount_usd_equiv": float(usd_equiv),
            "paid_amount_usd": float(inv.paid_amount_usd),
            "balance_due_usd": float(inv.balance_due_usd),
            "status": inv.status,
        }
    )


@router.post("/invoices/{invoice_id}/cancel")
async def cancel_invoice(
    invoice_id: uuid.UUID,
    payload: CancelInvoiceRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("invoices", "cancel")),
    db: AsyncSession = Depends(get_db),
):
    inv = (await db.execute(select(Invoice).where(Invoice.id == invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    old_status = inv.status
    inv.status = "CANCELLED"
    inv.cancellation_reason = payload.reason
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CANCEL",
        entity_type="Invoice",
        entity_id=str(inv.id),
        old_values={"status": old_status},
        new_values={"status": "CANCELLED"},
        reason=payload.reason,
    )
    await db.commit()
    return ok({"id": str(inv.id), "invoice_number": inv.invoice_number, "status": inv.status})


@router.post("/invoices/{invoice_id}/credit-notes", status_code=201)
async def create_credit_note(
    invoice_id: uuid.UUID,
    payload: CreditNoteRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("invoices", "approve")),
    db: AsyncSession = Depends(get_db),
):
    inv = (await db.execute(select(Invoice).where(Invoice.id == invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    crn_no = await next_document_number(db, "CRN")
    cn = CreditNote(
        credit_note_no=crn_no,
        invoice_id=inv.id,
        customer_id=inv.customer_id,
        amount_usd=payload.amount_usd,
        reason=payload.reason,
        created_by=current_user.id,
    )
    db.add(cn)
    inv.balance_due_usd = max(Decimal("0.0000"), inv.balance_due_usd - payload.amount_usd)
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREDIT_NOTE",
        entity_type="Invoice",
        entity_id=str(inv.id),
        new_values={"credit_note_no": crn_no, "amount_usd": str(payload.amount_usd)},
        reason=payload.reason,
    )
    await db.commit()
    return ok({"credit_note_no": crn_no, "amount_usd": float(payload.amount_usd)})


@router.get("/invoices/{invoice_id}/pdf")
async def download_invoice_pdf(
    invoice_id: uuid.UUID,
    paper_size: str = "A4",
    current_user: CurrentUser = Depends(require_permission("invoices", "view")),
    db: AsyncSession = Depends(get_db),
):
    inv = (
        await db.execute(
            select(Invoice).options(selectinload(Invoice.customer), selectinload(Invoice.items)).where(Invoice.id == invoice_id)
        )
    ).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    settings = await get_system_settings(db)
    rows = [
        [it.description_en, f"{float(it.quantity):g}", f"${float(it.unit_price_usd):,.2f}", f"${float(it.line_total_usd):,.2f}"]
        for it in inv.items
    ]
    pdf_bytes = render_document_pdf(
        title="TAX INVOICE / RECEIPT",
        subtitle=inv.invoice_number,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | VAT TIN: {settings.vat_tin} | Tel: {settings.phone}",
        meta_lines=[
            ("Customer", inv.customer.name_en if inv.customer else "-"),
            ("Status", inv.status),
            ("Rate", f"1 USD = {int(inv.exchange_rate_khr):,} KHR"),
        ],
        headers=["Item", "Qty", "Price", "Total"],
        rows=rows,
        totals=[
            ("Subtotal", f"${float(inv.subtotal_usd):,.2f}"),
            ("Discount", f"-${float(inv.discount_usd):,.2f}"),
            (f"VAT ({float(inv.tax_rate_pct):.0f}%)", f"${float(inv.tax_amount_usd):,.2f}"),
            ("Grand Total (USD)", f"${float(inv.grand_total_usd):,.2f}"),
            ("Grand Total (KHR)", f"{int(inv.grand_total_khr):,} KHR"),
            ("Paid / Balance", f"${float(inv.paid_amount_usd):,.2f} / ${float(inv.balance_due_usd):,.2f}"),
        ],
        paper_size=paper_size,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{inv.invoice_number}-{paper_size}.pdf"'},
    )


@router.post("/invoices/{invoice_id}/send")
async def send_invoice_to_customer(
    invoice_id: uuid.UUID,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("invoices", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-108: Queue outbound invoice dispatch to customer via Telegram/SMS."""
    inv = (await db.execute(select(Invoice).options(selectinload(Invoice.customer)).where(Invoice.id == invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    cust = inv.customer
    ch = "TELEGRAM" if (cust and cust.telegram_chat_id) else "SMS"
    rcpt = (cust.telegram_chat_id or cust.phone_primary) if cust else "-"
    log = NotificationLog(
        event_key="INVOICE_SENT",
        channel=ch,
        recipient=rcpt,
        message_body=f"Invoice {inv.invoice_number} for ${float(inv.grand_total_usd):,.2f} (Balance due: ${float(inv.balance_due_usd):,.2f}).",
        status="QUEUED",
    )
    db.add(log)
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="SEND",
        entity_type="Invoice",
        entity_id=str(inv.id),
        new_values={"channel": ch, "recipient": rcpt},
    )
    await db.commit()
    return ok({"invoice_number": inv.invoice_number, "channel": ch, "delivery_status": "QUEUED"})


@router.get("/payments")
async def list_payments(
    method: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("payments", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Payment).order_by(Payment.paid_at.desc())
    if method:
        stmt = stmt.where(Payment.method == method.upper())
    pays = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(p.id),
                "payment_no": p.payment_no,
                "invoice_id": str(p.invoice_id),
                "customer_id": str(p.customer_id),
                "cashier_id": str(p.cashier_id),
                "method": p.method,
                "currency": p.currency,
                "amount_native": float(p.amount_native),
                "exchange_rate_khr": float(p.exchange_rate_khr),
                "amount_usd_equiv": float(p.amount_usd_equiv),
                "is_voided": p.is_voided,
                "paid_at": p.paid_at.isoformat(),
            }
            for p in pays
        ]
    )


@router.get("/cash-closings")
async def list_cash_closings(
    current_user: CurrentUser = Depends(require_permission("payments", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(CashClosing).order_by(CashClosing.shift_date.desc()))).scalars().all()
    return ok(
        [
            {
                "id": str(c.id),
                "closing_no": c.closing_no,
                "shift_date": c.shift_date.isoformat(),
                "expected_usd": float(c.expected_usd),
                "expected_khr": float(c.expected_khr),
                "counted_usd": float(c.counted_usd),
                "counted_khr": float(c.counted_khr),
                "variance_usd": float(c.variance_usd),
                "status": c.status,
                "notes": c.notes,
            }
            for c in rows
        ]
    )


@router.post("/cash-closings", status_code=201)
async def submit_cash_closing(
    payload: CashClosingCreateRequest,
    current_user: CurrentUser = Depends(require_permission("payments", "create")),
    db: AsyncSession = Depends(get_db),
):
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    day_start = datetime.combine(payload.shift_date, datetime.min.time(), tzinfo=timezone.utc)
    day_end = day_start + timedelta(days=1)

    pays = (
        await db.execute(
            select(Payment).where(
                Payment.paid_at >= day_start,
                Payment.paid_at < day_end,
                Payment.is_voided == False,
                Payment.cash_closing_id.is_(None),
            )
        )
    ).scalars().all()

    exp_usd = sum((p.amount_native for p in pays if p.method == "CASH_USD"), Decimal("0.00"))
    exp_khr = sum((p.amount_native for p in pays if p.method == "CASH_KHR"), Decimal("0.00"))

    counted_total_usd = payload.counted_usd + (payload.counted_khr / rate)
    expected_total_usd = exp_usd + (exp_khr / rate)
    variance = round_usd(counted_total_usd - expected_total_usd)

    # BR-018 & AC-012: Variance beyond +/- $2.00 USD requires Supervisor/Accountant approval
    status_val = "POSTED" if abs(variance) <= Decimal("2.00") else "PENDING_SUPERVISOR_APPROVAL"
    closing_no = await next_document_number(db, "CLO")
    closing = CashClosing(
        closing_no=closing_no,
        shift_date=payload.shift_date,
        cashier_id=current_user.id,
        exchange_rate_khr=rate,
        expected_usd=exp_usd,
        expected_khr=exp_khr,
        counted_usd=payload.counted_usd,
        counted_khr=payload.counted_khr,
        variance_usd=variance,
        status=status_val,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(closing)
    await db.flush()
    for p in pays:
        p.cash_closing_id = closing.id
    await db.commit()
    return ok(
        {
            "id": str(closing.id),
            "closing_no": closing_no,
            "expected_usd": float(exp_usd),
            "expected_khr": float(exp_khr),
            "variance_usd": float(variance),
            "status": status_val,
        }
    )


@router.post("/cash-closings/{closing_id}/approve")
async def approve_cash_closing(
    closing_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("payments", "approve")),
    db: AsyncSession = Depends(get_db),
):
    c = (await db.execute(select(CashClosing).where(CashClosing.id == closing_id))).scalar_one_or_none()
    if not c:
        raise not_found("Cash Closing")
    c.status = "APPROVED"
    c.approved_by = current_user.id
    c.approved_at = datetime.now(timezone.utc)
    await db.commit()
    return ok({"id": str(c.id), "status": c.status})


@router.get("/cash-closings/{closing_id}/pdf")
async def download_cash_closing_pdf(
    closing_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("payments", "view")),
    db: AsyncSession = Depends(get_db),
):
    """Workflow 11: Generate printable Daily Cash Closing reconciliation report PDF."""
    c = (await db.execute(select(CashClosing).where(CashClosing.id == closing_id))).scalar_one_or_none()
    if not c:
        raise not_found("Cash Closing")
    settings = await get_system_settings(db)
    rows = [
        ["Cash USD Drawer", f"${float(c.expected_usd):,.2f}", f"${float(c.counted_usd):,.2f}"],
        ["Cash KHR Drawer", f"KHR {int(c.expected_khr):,}", f"KHR {int(c.counted_khr):,}"],
    ]
    pdf_bytes = render_document_pdf(
        title="DAILY CASH CLOSING REPORT",
        subtitle=f"{c.closing_no} · Shift {c.shift_date.isoformat()}",
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Closing #", c.closing_no),
            ("Shift Date", c.shift_date.isoformat()),
            ("Locked FX Rate", f"$1 = {int(c.exchange_rate_khr):,} KHR"),
            ("Status", c.status),
            ("Notes", c.notes or "-"),
        ],
        headers=["Drawer Currency", "Expected System Total", "Physical Counted Total"],
        rows=rows,
        totals=[
            ("Net Variance (USD)", f"${float(c.variance_usd):,.2f}"),
            ("Tolerance Policy (BR-018)", "+/- $2.00 USD"),
        ],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{c.closing_no}.pdf"'},
    )


@router.get("/payments/refunds")
async def list_refunds(
    current_user: CurrentUser = Depends(require_permission("payments", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(Refund).options(selectinload(Refund.customer), selectinload(Refund.invoice)).order_by(Refund.created_at.desc()))
    ).scalars().all()
    return ok(
        [
            {
                "id": str(r.id),
                "refund_no": r.refund_no,
                "invoice_id": str(r.invoice_id),
                "invoice_number": r.invoice.invoice_number if r.invoice else "",
                "customer_name": r.customer.name_en if r.customer else "",
                "amount_usd": float(r.amount_usd),
                "method": r.method,
                "currency": r.currency,
                "reason": r.reason,
                "status": r.status,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    )


@router.post("/payments/refunds", status_code=201)
async def create_refund(
    payload: RefundCreateRequest,
    current_user: CurrentUser = Depends(require_permission("payments", "create")),
    db: AsyncSession = Depends(get_db),
):
    inv = (await db.execute(select(Invoice).where(Invoice.id == payload.invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    prior_refunds = Decimal(
        str(
            (
                await db.execute(
                    select(func.coalesce(func.sum(Refund.amount_usd), 0)).where(
                        Refund.invoice_id == inv.id,
                        Refund.status.in_(["APPROVED", "POSTED"]),
                    )
                )
            ).scalar()
            or 0
        )
    )
    max_refundable = inv.paid_amount_usd - prior_refunds
    if payload.amount_usd > max_refundable:
        raise bad_request("ERR_REFUND_EXCEEDS_PAID", f"Refund (${float(payload.amount_usd):.2f}) exceeds paid amount (${float(max_refundable):.2f})")

    rfd_no = await next_document_number(db, "RFD", pad=4)
    rfd = Refund(
        refund_no=rfd_no,
        payment_id=payload.payment_id,
        invoice_id=inv.id,
        customer_id=inv.customer_id,
        amount_usd=payload.amount_usd,
        method=payload.method,
        currency=payload.currency,
        reason=payload.reason,
        status="DRAFT",
        created_by=current_user.id,
    )
    db.add(rfd)
    await db.commit()
    return ok({"id": str(rfd.id), "refund_no": rfd_no, "status": rfd.status})


@router.post("/payments/refunds/{refund_id}/approve")
async def approve_refund(
    refund_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("payments", "approve")),
    db: AsyncSession = Depends(get_db),
):
    rfd = (await db.execute(select(Refund).where(Refund.id == refund_id))).scalar_one_or_none()
    if not rfd:
        raise not_found("Refund")
    if rfd.status != "DRAFT":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Refund is {rfd.status}")
    if rfd.created_by == current_user.id and current_user.role_code not in ("SUPER_ADMIN", "GARAGE_OWNER"):
        raise conflict("ERR_SOD_VIOLATION", "Segregation of duties: refund creator cannot self-approve (Section 16.5)")
    rfd.status = "APPROVED"
    rfd.approved_by = current_user.id
    rfd.approved_at = datetime.now(timezone.utc)
    await db.commit()
    return ok({"id": str(rfd.id), "status": rfd.status})


@router.post("/payments/refunds/{refund_id}/post")
async def post_refund(
    refund_id: uuid.UUID,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("payments", "approve")),
    db: AsyncSession = Depends(get_db),
):
    rfd = (await db.execute(select(Refund).where(Refund.id == refund_id))).scalar_one_or_none()
    if not rfd:
        raise not_found("Refund")
    if rfd.status != "APPROVED":
        raise bad_request("ERR_INVALID_STATE_TRANSITION", "Refund must be APPROVED before posting")
    inv = (await db.execute(select(Invoice).where(Invoice.id == rfd.invoice_id))).scalar_one_or_none()
    if inv:
        inv.paid_amount_usd = max(Decimal("0.0000"), round_usd(inv.paid_amount_usd - rfd.amount_usd))
        inv.balance_due_usd = round_usd(inv.grand_total_usd - inv.paid_amount_usd)
        inv.status = "UNPAID" if inv.paid_amount_usd == 0 else ("PAID" if inv.balance_due_usd <= Decimal("0.01") else "PARTIAL")
    rfd.status = "POSTED"
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="POST_REFUND",
        entity_type="Refund",
        entity_id=str(rfd.id),
        new_values={"refund_no": rfd.refund_no, "amount_usd": str(rfd.amount_usd)},
    )
    await db.commit()
    return ok({"id": str(rfd.id), "refund_no": rfd.refund_no, "status": rfd.status})


@router.post("/payments/{payment_id}/void")
async def void_payment(
    payment_id: uuid.UUID,
    payload: VoidPaymentRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("payments", "approve")),
    db: AsyncSession = Depends(get_db),
):
    """FR-105 / BR-BIL-03: Void an erroneous payment and reverse its effect on the invoice."""
    pay = (await db.execute(select(Payment).where(Payment.id == payment_id))).scalar_one_or_none()
    if not pay:
        raise not_found("Payment")
    if pay.is_voided:
        raise bad_request("ERR_ALREADY_VOIDED", f"Payment {pay.payment_no} is already voided")

    inv = (await db.execute(select(Invoice).where(Invoice.id == pay.invoice_id))).scalar_one_or_none()
    if inv:
        inv.paid_amount_usd = max(Decimal("0.0000"), round_usd(inv.paid_amount_usd - pay.amount_usd_equiv))
        inv.balance_due_usd = round_usd(inv.grand_total_usd - inv.paid_amount_usd)
        inv.status = "UNPAID" if inv.paid_amount_usd == 0 else ("PAID" if inv.balance_due_usd <= Decimal("0.01") else "PARTIAL")
        inv.version += 1

    pay.is_voided = True
    pay.void_reason = payload.reason.strip()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="VOID_PAYMENT",
        entity_type="Payment",
        entity_id=str(pay.id),
        new_values={"payment_no": pay.payment_no, "amount_usd_equiv": str(pay.amount_usd_equiv)},
        reason=pay.void_reason,
    )
    await db.commit()
    return ok({"id": str(pay.id), "payment_no": pay.payment_no, "is_voided": True, "invoice_status": inv.status if inv else None})


class DepositCreateRequest(BaseModel):
    customer_id: uuid.UUID
    amount_usd: Decimal = Field(..., gt=0)
    method: str = Field(default="CASH_USD", pattern="^(CASH_USD|CASH_KHR|KHQR|BANK|CARD)$")
    currency: str = Field(default="USD", pattern="^(USD|KHR)$")
    notes: Optional[str] = None


class DepositApplyRequest(BaseModel):
    invoice_id: uuid.UUID
    amount_usd: Optional[Decimal] = Field(default=None, gt=0)


@router.get("/deposits")
async def list_customer_deposits(
    customer_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("payments", "view")),
    db: AsyncSession = Depends(get_db),
):
    """Appendix F EX-06 / EX-07: List customer advance deposits."""
    stmt = select(CustomerDeposit).options(selectinload(CustomerDeposit.customer)).order_by(CustomerDeposit.created_at.desc())
    if customer_id:
        stmt = stmt.where(CustomerDeposit.customer_id == customer_id)
    rows = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(d.id),
                "deposit_no": d.deposit_no,
                "customer_id": str(d.customer_id),
                "customer_name": d.customer.name_en if d.customer else "",
                "amount_usd": float(d.amount_usd),
                "applied_amount_usd": float(d.applied_amount_usd),
                "remaining_usd": round(max(0.0, float(d.amount_usd - d.applied_amount_usd)), 2),
                "method": d.method,
                "currency": d.currency,
                "status": d.status,
                "notes": d.notes,
                "created_at": d.created_at.isoformat(),
            }
            for d in rows
        ]
    )


@router.post("/deposits", status_code=201)
async def create_customer_deposit(
    payload: DepositCreateRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("payments", "create")),
    db: AsyncSession = Depends(get_db),
):
    """Appendix F EX-06: Record customer advance deposit before invoicing."""
    cust = (await db.execute(select(Customer).where(Customer.id == payload.customer_id))).scalar_one_or_none()
    if not cust:
        raise not_found("Customer")
    dep_no = await next_document_number(db, "DEP")
    dep = CustomerDeposit(
        deposit_no=dep_no,
        customer_id=cust.id,
        amount_usd=round_usd(payload.amount_usd),
        method=payload.method,
        currency=payload.currency,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(dep)
    await db.flush()
    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="CREATE",
        entity_type="CustomerDeposit",
        entity_id=str(dep.id),
        new_values={"deposit_no": dep_no, "amount_usd": str(dep.amount_usd)},
    )
    await db.commit()
    return ok({"id": str(dep.id), "deposit_no": dep_no, "amount_usd": float(dep.amount_usd), "status": dep.status})


@router.post("/deposits/{deposit_id}/apply")
async def apply_deposit_to_invoice(
    deposit_id: uuid.UUID,
    payload: DepositApplyRequest,
    request: Request,
    current_user: CurrentUser = Depends(require_permission("payments", "create")),
    db: AsyncSession = Depends(get_db),
):
    """Appendix F EX-07: Apply customer advance balance toward an open invoice."""
    dep = (await db.execute(select(CustomerDeposit).where(CustomerDeposit.id == deposit_id))).scalar_one_or_none()
    if not dep:
        raise not_found("Customer Deposit")
    available = dep.amount_usd - dep.applied_amount_usd
    if available <= Decimal("0.00"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Deposit {dep.deposit_no} is already fully applied")

    inv = (await db.execute(select(Invoice).where(Invoice.id == payload.invoice_id))).scalar_one_or_none()
    if not inv:
        raise not_found("Invoice")
    if inv.status in ("CANCELLED", "PAID") or inv.balance_due_usd <= Decimal("0.00"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot apply deposit to invoice in status {inv.status}")

    apply_amt = min(available, inv.balance_due_usd, payload.amount_usd or available)
    apply_amt = round_usd(apply_amt)
    pay_no = await next_document_number(db, "PAY")
    db.add(
        Payment(
            payment_no=pay_no,
            invoice_id=inv.id,
            customer_id=inv.customer_id,
            cashier_id=current_user.id,
            method="ADVANCE_DEPOSIT",
            currency="USD",
            amount_native=apply_amt,
            exchange_rate_khr=inv.exchange_rate_khr,
            amount_usd_equiv=apply_amt,
            notes=f"Applied from deposit {dep.deposit_no}",
            created_by=current_user.id,
        )
    )
    dep.applied_amount_usd = round_usd(dep.applied_amount_usd + apply_amt)
    dep.applied_invoice_id = inv.id
    dep.status = "APPLIED" if (dep.amount_usd - dep.applied_amount_usd) <= Decimal("0.01") else "PARTIAL"

    inv.paid_amount_usd = round_usd(inv.paid_amount_usd + apply_amt)
    rem = round_usd(inv.grand_total_usd - inv.paid_amount_usd)
    if rem <= Decimal("0.01"):
        inv.balance_due_usd = Decimal("0.0000")
        inv.status = "PAID"
    else:
        inv.balance_due_usd = rem
        inv.status = "PARTIAL"
    inv.version += 1

    await record_audit_log(
        db,
        user_id=current_user.id,
        role_code=current_user.role_code,
        client_ip=get_client_ip(request),
        endpoint=str(request.url.path),
        action="APPLY_DEPOSIT",
        entity_type="CustomerDeposit",
        entity_id=str(dep.id),
        new_values={"deposit_no": dep.deposit_no, "invoice_number": inv.invoice_number, "applied_usd": str(apply_amt)},
    )
    await db.commit()
    return ok({"deposit_no": dep.deposit_no, "applied_usd": float(apply_amt), "deposit_status": dep.status, "invoice_status": inv.status})
