from datetime import date
from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import bad_request, conflict, not_found
from app.core.security import round_usd
from app.models.inventory import (
    GoodsReceivedNote,
    GrnItem,
    InventoryLedger,
    InventoryStock,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseRequisition,
    PurchaseReturn,
    SparePart,
    Supplier,
    SupplierInvoice,
    SupplierPayment,
    Warehouse,
)
from app.schemas.common import ok
from app.services.common import get_system_settings, next_document_number
from app.services.export_service import render_document_pdf

router = APIRouter(tags=["Suppliers & Purchasing"])


class SupplierCreateRequest(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=150)
    contact_person: Optional[str] = None
    phone: str = Field(..., pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    telegram_handle: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    tax_id: Optional[str] = None
    payment_terms_days: int = Field(default=30, ge=0)


class PRCreateRequest(BaseModel):
    spare_part_id: uuid.UUID
    requested_qty: Decimal = Field(..., gt=0)
    notes: Optional[str] = None


class PRConvertRequest(BaseModel):
    supplier_id: uuid.UUID
    warehouse_id: Optional[uuid.UUID] = None
    unit_cost_usd: Optional[Decimal] = Field(default=None, ge=0)
    expected_date: Optional[date] = None


class POItemInput(BaseModel):
    part_id: uuid.UUID
    qty: Decimal = Field(..., gt=0)
    unit_cost_usd: Decimal = Field(..., ge=0)


class POCreateRequest(BaseModel):
    supplier_id: uuid.UUID
    warehouse_id: Optional[uuid.UUID] = None
    expected_date: Optional[date] = None
    items: List[POItemInput] = Field(..., min_length=1)
    notes: Optional[str] = None


class GRNItemInput(BaseModel):
    part_id: uuid.UUID
    received_qty: Decimal = Field(..., gt=0)
    unit_cost_usd: Decimal = Field(..., ge=0)


class GRNCreateRequest(BaseModel):
    po_id: uuid.UUID
    supplier_inv_no: Optional[str] = None
    items: List[GRNItemInput] = Field(..., min_length=1)
    notes: Optional[str] = None


class PurchaseReturnRequest(BaseModel):
    po_id: uuid.UUID
    part_id: uuid.UUID
    quantity: Decimal = Field(..., gt=0)
    reason: str = Field(..., min_length=4)


class SupplierPaymentRequest(BaseModel):
    po_id: uuid.UUID
    amount_usd: Decimal = Field(..., gt=0)
    payment_method: str = "BANK_TRANSFER"
    notes: Optional[str] = None


class SupplierInvoiceCreateRequest(BaseModel):
    supplier_id: uuid.UUID
    purchase_order_id: Optional[uuid.UUID] = None
    supplier_inv_no: str = Field(..., min_length=2, max_length=60)
    invoice_date: Optional[date] = None
    due_date: Optional[date] = None
    amount_usd: Decimal = Field(..., gt=0)
    notes: Optional[str] = None


class SupplierUpdateRequest(BaseModel):
    company_name: Optional[str] = Field(default=None, min_length=2, max_length=150)
    contact_person: Optional[str] = None
    phone: Optional[str] = Field(default=None, pattern=r"^(\+855|0)[1-9][0-9]{7,8}$")
    telegram_handle: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    tax_id: Optional[str] = None
    payment_terms_days: Optional[int] = Field(default=None, ge=0)
    is_active: Optional[bool] = None


@router.get("/suppliers")
async def list_suppliers(
    include_inactive: bool = False,
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Supplier).order_by(Supplier.company_name)
    if not include_inactive:
        stmt = stmt.where(Supplier.is_active == True)
    sups = (await db.execute(stmt)).scalars().all()
    pos = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.status != "CANCELLED"))).scalars().all()
    data = []
    for s in sups:
        sup_pos = [p for p in pos if p.supplier_id == s.id]
        open_count = sum(1 for p in sup_pos if p.status in ("DRAFT", "APPROVED", "PARTIAL_RECEIVED"))
        received_total = sum(float(p.total_amount_usd) for p in sup_pos if p.status in ("PARTIAL_RECEIVED", "RECEIVED"))
        paid_total = sum(float(p.paid_amount_usd) for p in sup_pos)
        data.append(
            {
                "id": str(s.id),
                "supplier_code": s.supplier_code,
                "company_name": s.company_name,
                "contact_person": s.contact_person,
                "phone": s.phone,
                "email": s.email,
                "address": s.address,
                "tax_id": s.tax_id,
                "payment_terms_days": s.payment_terms_days,
                "is_active": s.is_active,
                "open_pos": open_count,
                "payable_balance_usd": round(max(0.0, received_total - paid_total), 2),
            }
        )
    return ok(data)


@router.post("/suppliers", status_code=201)
async def create_supplier(
    payload: SupplierCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    code = await next_document_number(db, "SUP", with_year=False, pad=4)
    while (await db.execute(select(Supplier.id).where(Supplier.supplier_code == code))).first():
        code = await next_document_number(db, "SUP", with_year=False, pad=4)
    sup = Supplier(supplier_code=code, **payload.model_dump(), created_by=current_user.id)
    db.add(sup)
    await db.commit()
    return ok({"id": str(sup.id), "supplier_code": code})


@router.get("/suppliers/{supplier_id}")
async def get_supplier_detail(
    supplier_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    """FR-082 / FR-083: Supplier transaction history & AP aging breakdown."""
    s = (await db.execute(select(Supplier).where(Supplier.id == supplier_id))).scalar_one_or_none()
    if not s:
        raise not_found("Supplier")
    pos = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.supplier_id == s.id).order_by(PurchaseOrder.order_date.desc()))).scalars().all()
    sinvs = (await db.execute(select(SupplierInvoice).where(SupplierInvoice.supplier_id == s.id).order_by(SupplierInvoice.due_date.asc()))).scalars().all()
    pays = (await db.execute(select(SupplierPayment).where(SupplierPayment.supplier_id == s.id).order_by(SupplierPayment.payment_date.desc()))).scalars().all()
    today = date.today()
    aging = {"current": 0.0, "d1_30": 0.0, "d31_60": 0.0, "d61_90": 0.0, "over_90": 0.0}
    for si in sinvs:
        if si.status == "CANCELLED":
            continue
        bal = max(0.0, float(si.amount_usd) - float(si.paid_amount_usd))
        if bal <= 0:
            continue
        days = (today - si.due_date).days
        if days <= 0:
            aging["current"] += bal
        elif days <= 30:
            aging["d1_30"] += bal
        elif days <= 60:
            aging["d31_60"] += bal
        elif days <= 90:
            aging["d61_90"] += bal
        else:
            aging["over_90"] += bal
    return ok(
        {
            "id": str(s.id),
            "supplier_code": s.supplier_code,
            "company_name": s.company_name,
            "contact_person": s.contact_person,
            "phone": s.phone,
            "email": s.email,
            "address": s.address,
            "tax_id": s.tax_id,
            "payment_terms_days": s.payment_terms_days,
            "is_active": s.is_active,
            "aging": {k: round(v, 2) for k, v in aging.items()},
            "purchase_orders": [{"id": str(p.id), "po_number": p.po_number, "order_date": p.order_date.isoformat(), "status": p.status, "total_amount_usd": float(p.total_amount_usd), "paid_amount_usd": float(p.paid_amount_usd)} for p in pos],
            "supplier_invoices": [{"id": str(si.id), "invoice_no": si.invoice_no, "supplier_inv_no": si.supplier_inv_no, "due_date": si.due_date.isoformat(), "amount_usd": float(si.amount_usd), "status": si.status} for si in sinvs],
            "payments": [{"id": str(p.id), "payment_ref": p.payment_ref, "amount_usd": float(p.amount_usd), "payment_method": p.payment_method, "payment_date": p.payment_date.isoformat()} for p in pays],
        }
    )


@router.patch("/suppliers/{supplier_id}")
async def update_supplier(
    supplier_id: uuid.UUID,
    payload: SupplierUpdateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-081: Edit supplier profile & credit terms."""
    s = (await db.execute(select(Supplier).where(Supplier.id == supplier_id))).scalar_one_or_none()
    if not s:
        raise not_found("Supplier")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(s, k, v)
    await db.commit()
    return ok({"id": str(s.id), "updated": True})


@router.delete("/suppliers/{supplier_id}")
async def deactivate_or_delete_supplier(
    supplier_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("purchasing", "delete")),
    db: AsyncSession = Depends(get_db),
):
    """FR-085: Deactivate supplier when linked to transactions; otherwise delete."""
    s = (await db.execute(select(Supplier).where(Supplier.id == supplier_id))).scalar_one_or_none()
    if not s:
        raise not_found("Supplier")
    has_tx = bool((await db.execute(select(PurchaseOrder.id).where(PurchaseOrder.supplier_id == s.id).limit(1))).first())
    if has_tx:
        s.is_active = False
        mode = "soft_deactivated"
    else:
        await db.delete(s)
        mode = "hard_deleted"
    await db.commit()
    return ok({"id": str(supplier_id), "mode": mode})


@router.get("/purchase-requisitions")
async def list_prs(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(PurchaseRequisition, SparePart)
        .join(SparePart, SparePart.id == PurchaseRequisition.spare_part_id)
        .order_by(PurchaseRequisition.created_at.desc())
    )
    rows = (await db.execute(stmt)).all()
    return ok(
        [
            {
                "id": str(p.id),
                "pr_number": p.pr_number,
                "spare_part_id": str(p.spare_part_id),
                "spare_part_sku": sp.sku,
                "spare_part_name": sp.name_en,
                "uom": sp.uom,
                "wac_cost_usd": float(sp.wac_cost_usd),
                "requested_qty": float(p.requested_qty),
                "status": p.status,
                "notes": p.notes,
                "created_at": p.created_at.isoformat(),
            }
            for p, sp in rows
        ]
    )


@router.post("/purchase-requisitions", status_code=201)
async def create_pr(
    payload: PRCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.spare_part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")
    pr_no = await next_document_number(db, "PR")
    pr = PurchaseRequisition(pr_number=pr_no, spare_part_id=payload.spare_part_id, requested_qty=payload.requested_qty, notes=payload.notes, created_by=current_user.id)
    db.add(pr)
    await db.commit()
    return ok({"id": str(pr.id), "pr_number": pr_no})


@router.post("/purchase-requisitions/{pr_id}/convert-to-po", status_code=201)
async def convert_pr_to_po(
    pr_id: uuid.UUID,
    payload: PRConvertRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-039: Convert an open Purchase Requisition into a Draft Purchase Order."""
    pr = (await db.execute(select(PurchaseRequisition).where(PurchaseRequisition.id == pr_id))).scalar_one_or_none()
    if not pr:
        raise not_found("Purchase Requisition")
    if pr.status == "CONVERTED":
        raise bad_request("ERR_ALREADY_CONVERTED", "Purchase Requisition already converted to a Purchase Order")
    sp = (await db.execute(select(SparePart).where(SparePart.id == pr.spare_part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")

    wh_id = payload.warehouse_id
    if not wh_id:
        wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
        if not wh:
            wh = (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
        if not wh:
            raise not_found("Warehouse")
        wh_id = wh.id

    unit_cost = payload.unit_cost_usd if payload.unit_cost_usd is not None else sp.wac_cost_usd
    line_tot = round_usd(pr.requested_qty * unit_cost)
    po_no = await next_document_number(db, "PO")
    po = PurchaseOrder(
        po_number=po_no,
        supplier_id=payload.supplier_id,
        warehouse_id=wh_id,
        expected_date=payload.expected_date,
        status="DRAFT",
        total_amount_usd=line_tot,
        notes=f"Converted from {pr.pr_number}" + (f": {pr.notes}" if pr.notes else ""),
        created_by=current_user.id,
    )
    db.add(po)
    await db.flush()
    db.add(
        PurchaseOrderItem(
            purchase_order_id=po.id,
            spare_part_id=sp.id,
            ordered_qty=pr.requested_qty,
            unit_cost_usd=unit_cost,
            line_total_usd=line_tot,
        )
    )
    pr.status = "CONVERTED"
    await db.commit()
    return ok({"id": str(po.id), "po_number": po_no, "pr_number": pr.pr_number})


@router.get("/purchase-orders")
async def list_purchase_orders(
    status: Optional[str] = None,
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(PurchaseOrder)
        .options(selectinload(PurchaseOrder.supplier), selectinload(PurchaseOrder.items))
        .order_by(PurchaseOrder.created_at.desc())
    )
    if status:
        stmt = stmt.where(PurchaseOrder.status == status.upper())
    pos = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(p.id),
                "po_number": p.po_number,
                "supplier_id": str(p.supplier_id),
                "supplier_name": p.supplier.company_name if p.supplier else "",
                "warehouse_id": str(p.warehouse_id),
                "order_date": p.order_date.isoformat(),
                "expected_date": p.expected_date.isoformat() if p.expected_date else None,
                "status": p.status,
                "total_amount_usd": float(p.total_amount_usd),
                "paid_amount_usd": float(p.paid_amount_usd),
                "items": [
                    {
                        "spare_part_id": str(it.spare_part_id),
                        "ordered_qty": float(it.ordered_qty),
                        "received_qty": float(it.received_qty),
                        "unit_cost_usd": float(it.unit_cost_usd),
                        "line_total_usd": float(it.line_total_usd),
                    }
                    for it in p.items
                ],
            }
            for p in pos
        ]
    )


@router.post("/purchase-orders", status_code=201)
async def create_purchase_order(
    payload: POCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    wh_id = payload.warehouse_id
    if not wh_id:
        wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
        if not wh:
            wh = (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
        wh_id = wh.id

    po_no = await next_document_number(db, "PO")
    total = Decimal("0.0000")
    po = PurchaseOrder(
        po_number=po_no,
        supplier_id=payload.supplier_id,
        warehouse_id=wh_id,
        expected_date=payload.expected_date,
        status="APPROVED",
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(po)
    await db.flush()

    for it in payload.items:
        line = round_usd(it.qty * it.unit_cost_usd)
        total += line
        db.add(
            PurchaseOrderItem(
                purchase_order_id=po.id,
                spare_part_id=it.part_id,
                ordered_qty=it.qty,
                unit_cost_usd=it.unit_cost_usd,
                line_total_usd=line,
            )
        )
    po.total_amount_usd = total
    await db.commit()
    return ok({"id": str(po.id), "po_number": po.po_number, "total_amount_usd": float(total), "status": po.status})


@router.post("/purchase-orders/{po_id}/approve")
async def approve_po(
    po_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("purchasing", "approve")),
    db: AsyncSession = Depends(get_db),
):
    po = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.id == po_id))).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    po.status = "APPROVED"
    await db.commit()
    return ok({"id": str(po.id), "status": po.status})


class POCancelRequest(BaseModel):
    reason: str = Field(..., min_length=5)


@router.post("/purchase-orders/{po_id}/cancel")
async def cancel_po(
    po_id: uuid.UUID,
    payload: POCancelRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "cancel")),
    db: AsyncSession = Depends(get_db),
):
    """FR-088 / BR-PUR-01: Cancel Purchase Order when no goods have been received yet."""
    po = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.id == po_id))).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    if po.status in ("PARTIAL_RECEIVED", "RECEIVED", "CANCELLED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot cancel PO in status {po.status}")
    po.status = "CANCELLED"
    po.cancellation_reason = payload.reason.strip()
    await db.commit()
    return ok({"id": str(po.id), "status": po.status})


@router.get("/grn")
async def list_grns(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    grns = (await db.execute(select(GoodsReceivedNote).options(selectinload(GoodsReceivedNote.items)).order_by(GoodsReceivedNote.received_date.desc()))).scalars().all()
    return ok(
        [
            {
                "id": str(g.id),
                "grn_number": g.grn_number,
                "purchase_order_id": str(g.purchase_order_id),
                "supplier_inv_no": g.supplier_inv_no,
                "received_date": g.received_date.isoformat(),
                "total_received_usd": float(g.total_received_usd),
                "items_count": len(g.items),
            }
            for g in grns
        ]
    )


@router.post("/grn", status_code=201)
async def post_grn(
    payload: GRNCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    po = (
        await db.execute(select(PurchaseOrder).options(selectinload(PurchaseOrder.items)).where(PurchaseOrder.id == payload.po_id))
    ).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    if po.status in ("CANCELLED", "RECEIVED"):
        raise bad_request("ERR_INVALID_STATE_TRANSITION", f"Cannot post GRN for PO in status {po.status}")

    grn_no = await next_document_number(db, "GRN")
    grn = GoodsReceivedNote(
        grn_number=grn_no,
        purchase_order_id=po.id,
        warehouse_id=po.warehouse_id,
        supplier_inv_no=payload.supplier_inv_no,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(grn)
    await db.flush()

    total_rec = Decimal("0.0000")
    for item in payload.items:
        sp = (await db.execute(select(SparePart).where(SparePart.id == item.part_id))).scalar_one_or_none()
        if not sp:
            raise not_found("Spare Part")

        # Existing total stock across warehouses for WAC calculation (BR-016 & AC-011)
        existing_qty_val = (
            await db.execute(select(func.coalesce(func.sum(InventoryStock.stock_on_hand), 0)).where(InventoryStock.spare_part_id == sp.id))
        ).scalar() or Decimal("0.000")
        existing_qty = Decimal(str(existing_qty_val))
        old_wac = sp.wac_cost_usd

        # BR-016: ((Existing_Qty * Old_WAC) + (Received_Qty * GRN_Unit_Cost)) / (Existing_Qty + Received_Qty)
        denom = existing_qty + item.received_qty
        if denom > 0:
            new_wac = round_usd(((existing_qty * old_wac) + (item.received_qty * item.unit_cost_usd)) / denom)
            sp.wac_cost_usd = new_wac

        # Increment warehouse stock atomically
        stock = (
            await db.execute(
                select(InventoryStock).where(InventoryStock.warehouse_id == po.warehouse_id, InventoryStock.spare_part_id == sp.id)
            )
        ).scalar_one_or_none()
        if not stock:
            stock = InventoryStock(warehouse_id=po.warehouse_id, spare_part_id=sp.id, stock_on_hand=Decimal("0.000"))
            db.add(stock)
            await db.flush()

        stock.stock_on_hand += item.received_qty
        stock.version += 1

        # Update PO item received qty
        for po_it in po.items:
            if po_it.spare_part_id == sp.id:
                po_it.received_qty += item.received_qty

        line_tot = round_usd(item.received_qty * item.unit_cost_usd)
        total_rec += line_tot
        db.add(GrnItem(grn_id=grn.id, spare_part_id=sp.id, received_qty=item.received_qty, unit_cost_usd=item.unit_cost_usd, line_total_usd=line_tot))
        db.add(
            InventoryLedger(
                warehouse_id=po.warehouse_id,
                spare_part_id=sp.id,
                txn_type="GRN_IN",
                reference_no=grn_no,
                reference_id=grn.id,
                qty_delta=item.received_qty,
                balance_after=stock.stock_on_hand,
                unit_cost_usd=item.unit_cost_usd,
                notes=f"GRN intake against {po.po_number}",
                created_by=current_user.id,
            )
        )

    grn.total_received_usd = total_rec
    if all(it.received_qty >= it.ordered_qty for it in po.items):
        po.status = "RECEIVED"
    else:
        po.status = "PARTIAL_RECEIVED"

    await db.commit()
    return ok({"id": str(grn.id), "grn_number": grn_no, "total_received_usd": float(total_rec), "po_status": po.status})


@router.post("/purchase-returns", status_code=201)
async def create_purchase_return(
    payload: PurchaseReturnRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    po = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.id == payload.po_id))).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    sp = (await db.execute(select(SparePart).where(SparePart.id == payload.part_id))).scalar_one_or_none()
    if not sp:
        raise not_found("Spare Part")

    stock = (
        await db.execute(select(InventoryStock).where(InventoryStock.warehouse_id == po.warehouse_id, InventoryStock.spare_part_id == sp.id))
    ).scalar_one_or_none()
    if not stock or stock.stock_on_hand < payload.quantity:
        raise conflict("ERR_INSUFFICIENT_STOCK", "Insufficient stock to return to vendor")

    stock.stock_on_hand -= payload.quantity
    ret_no = await next_document_number(db, "PRET")
    db.add(
        PurchaseReturn(
            return_number=ret_no,
            purchase_order_id=po.id,
            warehouse_id=po.warehouse_id,
            spare_part_id=sp.id,
            quantity=payload.quantity,
            unit_cost_usd=sp.wac_cost_usd,
            reason=payload.reason,
            created_by=current_user.id,
        )
    )
    db.add(
        InventoryLedger(
            warehouse_id=po.warehouse_id,
            spare_part_id=sp.id,
            txn_type="PO_RETURN",
            reference_no=ret_no,
            qty_delta=-payload.quantity,
            balance_after=stock.stock_on_hand,
            unit_cost_usd=sp.wac_cost_usd,
            notes=payload.reason,
            created_by=current_user.id,
        )
    )
    await db.commit()
    return ok({"return_number": ret_no, "remaining_stock": float(stock.stock_on_hand)})


@router.post("/supplier-payments", status_code=201)
async def record_supplier_payment(
    payload: SupplierPaymentRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "approve")),
    db: AsyncSession = Depends(get_db),
):
    po = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.id == payload.po_id))).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    ref = await next_document_number(db, "SPAY")
    po.paid_amount_usd += payload.amount_usd
    db.add(
        SupplierPayment(
            payment_ref=ref,
            supplier_id=po.supplier_id,
            purchase_order_id=po.id,
            amount_usd=payload.amount_usd,
            payment_method=payload.payment_method,
            notes=payload.notes,
            created_by=current_user.id,
        )
    )
    await db.commit()
    return ok({"payment_ref": ref, "po_paid_usd": float(po.paid_amount_usd)})


@router.post("/purchase-orders/generate-low-stock", status_code=201)
async def generate_pos_from_low_stock(
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    """FR-093: Generate draft POs from low-stock parts."""
    wh = (await db.execute(select(Warehouse).where(Warehouse.is_default == True))).scalar_one_or_none()
    if not wh:
        wh = (await db.execute(select(Warehouse).limit(1))).scalar_one_or_none()
    sup = (await db.execute(select(Supplier).where(Supplier.is_active == True).limit(1))).scalar_one_or_none()
    if not wh or not sup:
        raise bad_request("ERR_SETUP_INCOMPLETE", "Warehouse and active Supplier required")

    rows = (
        await db.execute(
            select(SparePart, func.coalesce(func.sum(InventoryStock.stock_on_hand), 0).label("qty"))
            .outerjoin(InventoryStock, InventoryStock.spare_part_id == SparePart.id)
            .where(SparePart.is_active == True)
            .group_by(SparePart.id)
        )
    ).all()
    low_items = []
    for sp, qty in rows:
        q = Decimal(str(qty or 0))
        if sp.min_stock_level > 0 and q <= sp.min_stock_level:
            reorder_qty = max(Decimal("5.000"), (sp.min_stock_level * 2) - q)
            low_items.append((sp, reorder_qty))
    if not low_items:
        return ok({"created": False, "message": "No parts below minimum stock threshold"})

    po_no = await next_document_number(db, "PO")
    total_amt = sum((round_usd(qty * sp.wac_cost_usd) for sp, qty in low_items), Decimal("0.0000"))
    po = PurchaseOrder(
        po_number=po_no,
        supplier_id=sup.id,
        warehouse_id=wh.id,
        status="DRAFT",
        total_amount_usd=total_amt,
        notes="Auto-generated replenishment PO from low-stock alert queue (FR-093)",
        created_by=current_user.id,
    )
    db.add(po)
    await db.flush()
    for sp, qty in low_items:
        db.add(
            PurchaseOrderItem(
                purchase_order_id=po.id,
                spare_part_id=sp.id,
                ordered_qty=qty,
                unit_cost_usd=sp.wac_cost_usd,
                line_total_usd=round_usd(qty * sp.wac_cost_usd),
            )
        )
    await db.commit()
    return ok({"created": True, "po_id": str(po.id), "po_number": po_no, "items_count": len(low_items), "total_amount_usd": float(total_amt)})


@router.get("/supplier-invoices")
async def list_supplier_invoices(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(SupplierInvoice).options(selectinload(SupplierInvoice.supplier)).order_by(SupplierInvoice.invoice_date.desc()))
    ).scalars().all()
    return ok(
        [
            {
                "id": str(r.id),
                "invoice_no": r.invoice_no,
                "supplier_inv_no": r.supplier_inv_no,
                "purchase_order_id": str(r.purchase_order_id) if r.purchase_order_id else None,
                "supplier_id": str(r.supplier_id),
                "supplier_name": r.supplier.company_name if r.supplier else "",
                "invoice_date": r.invoice_date.isoformat(),
                "due_date": r.due_date.isoformat(),
                "amount_usd": float(r.amount_usd),
                "paid_amount_usd": float(r.paid_amount_usd),
                "status": r.status,
                "tolerance_ok": r.tolerance_ok,
            }
            for r in rows
        ]
    )


@router.post("/supplier-invoices", status_code=201)
async def create_supplier_invoice(
    payload: SupplierInvoiceCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    # BR-PUR-03: Unique supplier_inv_no per supplier
    dup = (
        await db.execute(
            select(SupplierInvoice).where(
                SupplierInvoice.supplier_id == payload.supplier_id,
                SupplierInvoice.supplier_inv_no == payload.supplier_inv_no.strip(),
                SupplierInvoice.status != "CANCELLED",
            )
        )
    ).scalar_one_or_none()
    if dup:
        raise conflict("DUPLICATE_SUPPLIER_INVOICE", f"Supplier invoice {payload.supplier_inv_no} already recorded")

    tolerance_ok = True
    if payload.purchase_order_id:
        po = (await db.execute(select(PurchaseOrder).where(PurchaseOrder.id == payload.purchase_order_id))).scalar_one_or_none()
        if not po:
            raise not_found("Purchase Order")
        diff = abs(payload.amount_usd - po.total_amount_usd)
        tolerance_ok = diff <= max(Decimal("5.00"), po.total_amount_usd * Decimal("0.01"))

    inv_no = await next_document_number(db, "SI")
    si = SupplierInvoice(
        invoice_no=inv_no,
        supplier_inv_no=payload.supplier_inv_no.strip(),
        purchase_order_id=payload.purchase_order_id,
        supplier_id=payload.supplier_id,
        invoice_date=payload.invoice_date or date.today(),
        due_date=payload.due_date or date.today(),
        amount_usd=payload.amount_usd,
        status="POSTED" if tolerance_ok else "ON_HOLD",
        tolerance_ok=tolerance_ok,
        notes=payload.notes,
        created_by=current_user.id,
    )
    db.add(si)
    await db.commit()
    return ok({"id": str(si.id), "invoice_no": inv_no, "status": si.status, "tolerance_ok": tolerance_ok})


@router.post("/supplier-invoices/{si_id}/post")
async def post_supplier_invoice(
    si_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("purchasing", "approve")),
    db: AsyncSession = Depends(get_db),
):
    si = (await db.execute(select(SupplierInvoice).where(SupplierInvoice.id == si_id))).scalar_one_or_none()
    if not si:
        raise not_found("Supplier Invoice")
    si.status = "POSTED"
    si.tolerance_ok = True
    await db.commit()
    return ok({"id": str(si.id), "status": si.status})


@router.get("/purchase-orders/{po_id}/pdf")
async def download_po_pdf(
    po_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    po = (
        await db.execute(
            select(PurchaseOrder).options(selectinload(PurchaseOrder.supplier), selectinload(PurchaseOrder.items)).where(PurchaseOrder.id == po_id)
        )
    ).scalar_one_or_none()
    if not po:
        raise not_found("Purchase Order")
    parts_map = {sp.id: sp for sp in (await db.execute(select(SparePart))).scalars().all()}
    settings = await get_system_settings(db)
    rows = []
    for it in po.items:
        sp = parts_map.get(it.spare_part_id)
        label = f"{sp.sku} - {sp.name_en}" if sp else str(it.spare_part_id)
        rows.append([label, f"{float(it.ordered_qty):g}", f"${float(it.unit_cost_usd):,.2f}", f"${float(it.line_total_usd):,.2f}"])
    pdf_bytes = render_document_pdf(
        title="PURCHASE ORDER",
        subtitle=po.po_number,
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[
            ("Supplier", po.supplier.company_name if po.supplier else "-"),
            ("Order Date", po.order_date.isoformat()),
            ("Status", po.status),
        ],
        headers=["Part (SKU - Name)", "Ordered Qty", "Unit Cost", "Line Total"],
        rows=rows,
        totals=[
            ("PO Total (USD)", f"${float(po.total_amount_usd):,.2f}"),
            ("Paid (USD)", f"${float(po.paid_amount_usd):,.2f}"),
        ],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{po.po_number}.pdf"'},
    )


@router.get("/purchase-returns")
async def list_purchase_returns(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(PurchaseReturn, PurchaseOrder.po_number, SparePart.sku, SparePart.name_en)
            .join(PurchaseOrder, PurchaseOrder.id == PurchaseReturn.purchase_order_id)
            .join(SparePart, SparePart.id == PurchaseReturn.spare_part_id)
            .order_by(PurchaseReturn.created_at.desc())
        )
    ).all()
    return ok(
        [
            {
                "id": str(r.id),
                "return_number": r.return_number,
                "po_number": po_no,
                "sku": sku,
                "part_name": name_en,
                "quantity": float(r.quantity),
                "unit_cost_usd": float(r.unit_cost_usd),
                "total_usd": float(r.quantity * r.unit_cost_usd),
                "reason": r.reason,
                "created_at": r.created_at.isoformat(),
            }
            for r, po_no, sku, name_en in rows
        ]
    )


@router.get("/supplier-payments")
async def list_supplier_payments(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(SupplierPayment, Supplier.company_name, PurchaseOrder.po_number)
            .join(Supplier, Supplier.id == SupplierPayment.supplier_id)
            .join(PurchaseOrder, PurchaseOrder.id == SupplierPayment.purchase_order_id)
            .order_by(SupplierPayment.payment_date.desc(), SupplierPayment.created_at.desc())
        )
    ).all()
    return ok(
        [
            {
                "id": str(sp.id),
                "payment_ref": sp.payment_ref,
                "supplier_name": sup_name,
                "po_number": po_no,
                "amount_usd": float(sp.amount_usd),
                "payment_method": sp.payment_method,
                "payment_date": sp.payment_date.isoformat(),
                "notes": sp.notes,
            }
            for sp, sup_name, po_no in rows
        ]
    )
