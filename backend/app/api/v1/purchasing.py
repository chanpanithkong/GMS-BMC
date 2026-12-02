from datetime import date
from decimal import Decimal
from typing import List, Optional
import uuid
from fastapi import APIRouter, Depends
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
    SupplierPayment,
    Warehouse,
)
from app.schemas.common import ok
from app.services.common import next_document_number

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


@router.get("/suppliers")
async def list_suppliers(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    sups = (await db.execute(select(Supplier).order_by(Supplier.company_name))).scalars().all()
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
                "tax_id": s.tax_id,
                "payment_terms_days": s.payment_terms_days,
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
    sup = Supplier(supplier_code=code, **payload.model_dump(), created_by=current_user.id)
    db.add(sup)
    await db.commit()
    return ok({"id": str(sup.id), "supplier_code": code})


@router.get("/purchase-requisitions")
async def list_prs(
    current_user: CurrentUser = Depends(require_permission("purchasing", "view")),
    db: AsyncSession = Depends(get_db),
):
    prs = (await db.execute(select(PurchaseRequisition).order_by(PurchaseRequisition.created_at.desc()))).scalars().all()
    return ok([{"id": str(p.id), "pr_number": p.pr_number, "spare_part_id": str(p.spare_part_id), "requested_qty": float(p.requested_qty), "status": p.status, "notes": p.notes} for p in prs])


@router.post("/purchase-requisitions", status_code=201)
async def create_pr(
    payload: PRCreateRequest,
    current_user: CurrentUser = Depends(require_permission("purchasing", "create")),
    db: AsyncSession = Depends(get_db),
):
    pr_no = await next_document_number(db, "PR")
    pr = PurchaseRequisition(pr_number=pr_no, spare_part_id=payload.spare_part_id, requested_qty=payload.requested_qty, notes=payload.notes, created_by=current_user.id)
    db.add(pr)
    await db.commit()
    return ok({"id": str(pr.id), "pr_number": pr_no})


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
