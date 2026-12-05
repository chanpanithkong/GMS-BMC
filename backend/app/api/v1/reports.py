from datetime import date, datetime
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission, resolve_branch_id
from app.core.exceptions import bad_request, not_found
from app.models.auth import User
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import CustomerDeposit, Expense, Invoice, InvoiceItem, Payment, Refund
from app.models.inventory import (
    InventoryLedger,
    InventoryStock,
    PurchaseOrder,
    SparePart,
    Supplier,
    SupplierInvoice,
    Warehouse,
)
from app.models.warranty import Warranty, WarrantyClaim
from app.models.workshop import WorkOrder, WorkOrderService
from app.schemas.common import ok
from app.services.common import get_system_settings
from app.services.export_service import render_document_pdf, render_excel_workbook

router = APIRouter(prefix="/reports", tags=["Reports & Analytics"])

REPORT_CATALOG = [
    {"slug": "work-order-summary", "id": "RPT-01", "title": "Daily Repair Orders", "domain": "Operational"},
    {"slug": "monthly-repair-orders", "id": "RPT-02", "title": "Monthly Repair Orders", "domain": "Operational"},
    {"slug": "repair-sla", "id": "RPT-03", "title": "Completed Repair Jobs & SLA", "domain": "Operational"},
    {"slug": "pending-repair-jobs", "id": "RPT-04", "title": "Pending Repair Jobs", "domain": "Operational"},
    {"slug": "mechanic-productivity", "id": "RPT-05", "title": "Mechanic Performance", "domain": "Operational"},
    {"slug": "vehicle-service-history", "id": "RPT-06", "title": "Vehicle Service History", "domain": "Operational"},
    {"slug": "revenue-summary", "id": "RPT-07", "title": "Daily Revenue Summary", "domain": "Financial"},
    {"slug": "monthly-revenue", "id": "RPT-08", "title": "Monthly Revenue Trajectory", "domain": "Financial"},
    {"slug": "annual-revenue", "id": "RPT-09", "title": "Annual Revenue Breakdown", "domain": "Financial"},
    {"slug": "payment-collection", "id": "RPT-10", "title": "Payment Collection Ledger", "domain": "Financial"},
    {"slug": "outstanding-receivables", "id": "RPT-11", "title": "Outstanding Invoices (Aging)", "domain": "Financial"},
    {"slug": "service-category-performance", "id": "RPT-12", "title": "Service Profitability", "domain": "Financial"},
    {"slug": "operational-expenses", "id": "RPT-13", "title": "Operational Expense Report", "domain": "Financial"},
    {"slug": "profit-and-loss", "id": "RPT-14", "title": "Profit & Loss (P&L) Management", "domain": "Financial"},
    {"slug": "stock-on-hand", "id": "RPT-15", "title": "Stock on Hand", "domain": "Inventory"},
    {"slug": "low-stock", "id": "RPT-16", "title": "Low Stock Reorder Report", "domain": "Inventory"},
    {"slug": "inventory-valuation", "id": "RPT-17", "title": "Spare Parts Stock Valuation", "domain": "Inventory"},
    {"slug": "stock-movement-ledger", "id": "RPT-18", "title": "Stock Movement Audit Ledger", "domain": "Inventory"},
    {"slug": "parts-consumption", "id": "RPT-19", "title": "Parts Consumption by Job", "domain": "Inventory"},
    {"slug": "purchase-order-history", "id": "RPT-20", "title": "Purchase Summary & GRN", "domain": "Procurement"},
    {"slug": "supplier-payables", "id": "RPT-21", "title": "Supplier Outstanding (Aging)", "domain": "Financial"},
    {"slug": "warranty-claims", "id": "RPT-22", "title": "Warranty & Claims Register", "domain": "Operational"},
    {"slug": "appointment-summary", "id": "RPT-23", "title": "Appointment Summary & Conversion", "domain": "Operational"},
    {"slug": "customer-retention", "id": "RPT-24", "title": "Customer Revenue Ranking", "domain": "Financial"},
]


def _in_range(val: Any, start_date: Optional[date], end_date: Optional[date]) -> bool:
    if val is None:
        return not (start_date or end_date)
    d = val.date() if isinstance(val, datetime) else val
    if start_date and d < start_date:
        return False
    if end_date and d > end_date:
        return False
    return True


def _validate_dates(start_date: Optional[date], end_date: Optional[date]) -> None:
    if start_date and end_date and end_date < start_date:
        raise bad_request("ERR_VALIDATION_FAILED", "Report end_date must be >= start_date (VAL-006)")


async def _build_report_dataset(
    slug: str,
    db: AsyncSession,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    branch_id: Optional[uuid.UUID] = None,
) -> tuple[str, List[str], List[List[Any]], List[int], List[int]]:
    _validate_dates(start_date, end_date)
    inv_cond = [Invoice.branch_id == branch_id] if branch_id else []
    wo_cond = [WorkOrder.branch_id == branch_id] if branch_id else []
    war_cond = [Warranty.branch_id == branch_id] if branch_id else []
    apt_cond = [Appointment.branch_id == branch_id] if branch_id else []
    wh_cond = [Warehouse.branch_id == branch_id] if branch_id else []

    if slug == "revenue-summary":
        invs = (await db.execute(select(Invoice).options(selectinload(Invoice.customer)).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all()
        rows = [
            [
                i.created_at.strftime("%Y-%m-%d"),
                i.invoice_number,
                i.customer.name_en if i.customer else "-",
                round(float(i.subtotal_usd), 2),
                round(float(i.discount_usd), 2),
                round(float(i.tax_amount_usd), 2),
                round(float(i.grand_total_usd), 2),
                round(float(i.grand_total_khr), 0),
                i.status,
            ]
            for i in invs
            if _in_range(i.created_at, start_date, end_date)
        ]
        return "Revenue Summary", ["Date", "Invoice #", "Customer", "Subtotal ($)", "Discount ($)", "VAT ($)", "Total ($)", "Total (KHR)", "Status"], rows, [3, 4, 5, 6], [7]

    if slug == "profit-and-loss":
        invs = (await db.execute(select(Invoice).options(selectinload(Invoice.items)).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all()
        items = [it for inv in invs if _in_range(inv.created_at, start_date, end_date) for it in inv.items]
        exps = [e for e in (await db.execute(select(Expense))).scalars().all() if _in_range(e.expense_date, start_date, end_date)]
        svc_rev = sum(float(it.line_total_usd) for it in items if it.item_type == "SERVICE")
        part_rev = sum(float(it.line_total_usd) for it in items if it.item_type == "PART")
        cogs = sum(float(it.unit_cost_usd) * float(it.quantity) for it in items if it.item_type == "PART")
        opex = sum(float(e.amount_usd) for e in exps)
        net = svc_rev + part_rev - cogs - opex
        rows = [
            ["Service Labor Revenue", round(svc_rev, 2)],
            ["Spare Parts Revenue", round(part_rev, 2)],
            ["Cost of Goods Sold (Parts COGS)", round(-cogs, 2)],
            ["Operating Expenses (OpEx)", round(-opex, 2)],
            ["Net Workshop Profit", round(net, 2)],
        ]
        return "Profit & Loss Summary", ["Account Line", "Amount (USD)"], rows, [1], []

    if slug == "outstanding-receivables":
        invs = (await db.execute(select(Invoice).options(selectinload(Invoice.customer)).where(Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"]), *inv_cond))).scalars().all()
        today = date.today()
        rows = [
            [
                i.customer.name_en if i.customer else "-",
                i.invoice_number,
                i.due_date.isoformat(),
                max(0, (today - i.due_date).days),
                round(float(i.grand_total_usd), 2),
                round(float(i.paid_amount_usd), 2),
                round(float(i.balance_due_usd), 2),
            ]
            for i in invs
            if _in_range(i.created_at, start_date, end_date)
        ]
        return "Outstanding Receivables", ["Customer", "Invoice #", "Due Date", "Days Overdue", "Total ($)", "Paid ($)", "Balance Due ($)"], rows, [4, 5, 6], []

    if slug == "supplier-payables":
        pos = (await db.execute(select(PurchaseOrder).options(selectinload(PurchaseOrder.supplier)).where(PurchaseOrder.status != "CANCELLED"))).scalars().all()
        rows = [
            [
                p.supplier.company_name if p.supplier else "-",
                p.po_number,
                p.order_date.isoformat(),
                p.status,
                round(float(p.total_amount_usd), 2),
                round(float(p.paid_amount_usd), 2),
                round(max(0.0, float(p.total_amount_usd) - float(p.paid_amount_usd)), 2),
            ]
            for p in pos
            if _in_range(p.order_date, start_date, end_date)
        ]
        return "Supplier Payables", ["Supplier", "PO #", "Order Date", "Status", "Total ($)", "Paid ($)", "Payable ($)"], rows, [4, 5, 6], []

    if slug == "operational-expenses":
        exps = (await db.execute(select(Expense).order_by(Expense.expense_date.desc()))).scalars().all()
        rows = [
            [e.expense_date.isoformat(), e.expense_no, e.category, e.payee_vendor, e.description, round(float(e.amount_usd), 2), round(float(e.amount_khr), 0), e.payment_method]
            for e in exps
            if _in_range(e.expense_date, start_date, end_date)
        ]
        return "Operational Expenses", ["Date", "Voucher #", "Category", "Payee", "Description", "USD", "KHR", "Method"], rows, [5], [6]

    if slug == "work-order-summary":
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.customer), selectinload(WorkOrder.vehicle), selectinload(WorkOrder.services), selectinload(WorkOrder.parts)).where(*wo_cond))).scalars().all()
        rows = []
        for w in wos:
            if not _in_range(w.created_at, start_date, end_date):
                continue
            tot = sum(float(s.line_total_usd) for s in w.services) + sum(float(p.line_total_usd) for p in w.parts)
            rows.append([w.wo_number, w.created_at.strftime("%Y-%m-%d"), w.vehicle.license_plate if w.vehicle else "-", w.customer.name_en if w.customer else "-", w.status, w.bay_number or "-", round(tot, 2)])
        return "Work Order Summary", ["WO #", "Date", "Plate", "Customer", "Status", "Bay", "Est. Total ($)"], rows, [6], []

    if slug == "repair-sla":
        wos = (await db.execute(select(WorkOrder).where(WorkOrder.completed_at.is_not(None), *wo_cond))).scalars().all()
        rows = []
        for w in wos:
            if not _in_range(w.completed_at, start_date, end_date):
                continue
            cycle_hrs = round((w.completed_at - w.created_at).total_seconds() / 3600, 1)
            on_time = "Yes" if (not w.estimated_completion or w.completed_at <= w.estimated_completion) else "No"
            rows.append([w.wo_number, w.bay_number or "-", w.status, cycle_hrs, on_time])
        return "Repair Completion & SLA", ["WO #", "Bay", "Status", "Cycle Time (Hrs)", "On-Time SLA"], rows, [], []

    if slug == "mechanic-productivity":
        users = (await db.execute(select(User).options(selectinload(User.role)))).scalars().all()
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.services)).where(*wo_cond))).scalars().all()
        tasks = [t for w in wos if _in_range(w.created_at, start_date, end_date) for t in w.services]
        rows = []
        for u in users:
            if u.role and u.role.code not in ("MECHANIC", "WORKSHOP_SUPERVISOR"):
                continue
            ut = [t for t in tasks if t.mechanic_id == u.id]
            billed = sum(float(t.estimated_hours) for t in ut if t.task_status == "COMPLETED")
            actual = sum(float(t.actual_hours) for t in ut if t.task_status == "COMPLETED")
            rev = sum(float(t.line_total_usd) for t in ut if t.task_status == "COMPLETED")
            eff = round((billed / actual * 100), 1) if actual > 0 else 100.0
            rows.append([u.employee_code or u.username, u.full_name_en, len(ut), round(billed, 2), round(actual, 2), f"{eff}%", round(rev, 2)])
        return "Mechanic Productivity", ["Emp Code", "Mechanic", "Jobs", "Billed Hrs", "Actual Hrs", "Efficiency", "Labor Rev ($)"], rows, [6], []

    if slug == "service-category-performance":
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.services)).where(*wo_cond))).scalars().all()
        tasks = [t for w in wos if _in_range(w.created_at, start_date, end_date) for t in w.services]
        total_rev = sum(float(t.line_total_usd) for t in tasks) or 1.0
        by_desc: Dict[str, Dict[str, float]] = {}
        for t in tasks:
            d = by_desc.setdefault(t.description_en, {"count": 0, "hrs": 0.0, "rev": 0.0})
            d["count"] += 1
            d["hrs"] += float(t.estimated_hours)
            d["rev"] += float(t.line_total_usd)
        rows = [[k, int(v["count"]), round(v["hrs"], 2), round(v["rev"], 2), f"{round(v['rev']/total_rev*100, 1)}%"] for k, v in by_desc.items()]
        return "Service Category Performance", ["Service", "Count", "Labor Hrs", "Revenue ($)", "Share %"], rows, [3], []

    if slug == "inventory-valuation":
        stmt = select(InventoryStock, SparePart, Warehouse).join(SparePart, SparePart.id == InventoryStock.spare_part_id).join(Warehouse, Warehouse.id == InventoryStock.warehouse_id).where(*wh_cond)
        items = (await db.execute(stmt)).all()
        rows = [
            [sp.sku, sp.barcode or "-", sp.name_en, wh.code, sp.uom, round(float(st.stock_on_hand), 2), round(float(sp.wac_cost_usd), 2), round(float(st.stock_on_hand * sp.wac_cost_usd), 2)]
            for st, sp, wh in items
        ]
        return "Spare Parts Inventory Valuation", ["SKU", "Barcode", "Part Name", "Warehouse", "UOM", "Qty", "WAC ($)", "Asset Value ($)"], rows, [6, 7], []

    if slug == "stock-movement-ledger":
        stmt = select(InventoryLedger, SparePart).join(SparePart, SparePart.id == InventoryLedger.spare_part_id).join(Warehouse, Warehouse.id == InventoryLedger.warehouse_id).where(*wh_cond).order_by(InventoryLedger.created_at.desc()).limit(250)
        items = (await db.execute(stmt)).all()
        rows = [
            [l.created_at.strftime("%Y-%m-%d %H:%M"), l.reference_no, sp.sku, l.txn_type, round(float(l.qty_delta), 2), round(float(l.balance_after), 2), round(float(l.unit_cost_usd), 2)]
            for l, sp in items
            if _in_range(l.created_at, start_date, end_date)
        ]
        return "Stock Movement Ledger", ["Timestamp", "Ref #", "SKU", "Txn Type", "Qty Delta", "Balance After", "Unit Cost ($)"], rows, [6], []

    if slug == "purchase-order-history":
        pos = (await db.execute(select(PurchaseOrder).options(selectinload(PurchaseOrder.supplier), selectinload(PurchaseOrder.items)))).scalars().all()
        rows = [
            [
                p.po_number,
                p.order_date.isoformat(),
                p.supplier.company_name if p.supplier else "-",
                sum(float(i.ordered_qty) for i in p.items),
                sum(float(i.received_qty) for i in p.items),
                p.status,
                round(float(p.total_amount_usd), 2),
            ]
            for p in pos
            if _in_range(p.order_date, start_date, end_date)
        ]
        return "Purchase Order & GRN Report", ["PO #", "Date", "Supplier", "Ordered Qty", "Received Qty", "Status", "Total ($)"], rows, [6], []

    if slug == "customer-retention":
        custs = (await db.execute(select(Customer).options(selectinload(Customer.vehicles)))).scalars().all()
        invs = [i for i in (await db.execute(select(Invoice).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all() if _in_range(i.created_at, start_date, end_date)]
        rows = []
        for c in custs:
            c_invs = [i for i in invs if i.customer_id == c.id]
            spend = sum(float(i.grand_total_usd) for i in c_invs)
            rows.append([c.customer_code, c.name_en, c.phone_primary, c.customer_type, len(c.vehicles), len(c_invs), round(spend, 2)])
        return "Customer Master & Retention", ["Code", "Name", "Phone", "Type", "Vehicles", "Visits", "Lifetime Spend ($)"], rows, [6], []

    if slug == "vehicle-service-history":
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.vehicle), selectinload(WorkOrder.customer)).where(*wo_cond).order_by(WorkOrder.created_at.desc()))).scalars().all()
        rows = [
            [w.created_at.strftime("%Y-%m-%d"), w.vehicle.license_plate if w.vehicle else "-", w.wo_number, w.odometer_in_km, w.customer_complaints[:50], w.status]
            for w in wos
            if _in_range(w.created_at, start_date, end_date)
        ]
        return "Vehicle Lifetime Service History", ["Date", "Plate", "WO #", "Odometer (km)", "Complaints", "Status"], rows, [], []

    if slug == "monthly-repair-orders":
        wos = (await db.execute(select(WorkOrder).where(*wo_cond).order_by(WorkOrder.created_at.desc()))).scalars().all()
        by_month: Dict[str, Dict[str, int]] = {}
        for w in wos:
            if not _in_range(w.created_at, start_date, end_date):
                continue
            mk = w.created_at.strftime("%Y-%m")
            b = by_month.setdefault(mk, {"total": 0, "delivered": 0, "cancelled": 0})
            b["total"] += 1
            if w.status == "DELIVERED":
                b["delivered"] += 1
            elif w.status == "CANCELLED":
                b["cancelled"] += 1
        rows = [[k, v["total"], v["delivered"], v["cancelled"]] for k, v in sorted(by_month.items(), reverse=True)]
        return "Monthly Repair Orders", ["Month", "Total Created", "Delivered", "Cancelled"], rows, [], []

    if slug == "pending-repair-jobs":
        wos = (
            await db.execute(
                select(WorkOrder)
                .options(selectinload(WorkOrder.vehicle), selectinload(WorkOrder.customer))
                .where(WorkOrder.status.notin_(["DELIVERED", "CANCELLED"]), *wo_cond)
                .order_by(WorkOrder.created_at.asc())
            )
        ).scalars().all()
        rows = [
            [w.wo_number, w.vehicle.license_plate if w.vehicle else "-", w.customer.name_en if w.customer else "-", w.status, w.bay_number or "-", w.created_at.strftime("%Y-%m-%d")]
            for w in wos
            if _in_range(w.created_at, start_date, end_date)
        ]
        return "Pending Repair Jobs", ["WO #", "Plate", "Customer", "Status", "Bay", "Opened Date"], rows, [], []

    if slug in ("monthly-revenue", "annual-revenue"):
        invs = (await db.execute(select(Invoice).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all()
        buckets: Dict[str, Dict[str, float]] = {}
        for inv in invs:
            if not _in_range(inv.created_at, start_date, end_date):
                continue
            key = inv.created_at.strftime("%Y-%m" if slug == "monthly-revenue" else "%Y")
            b = buckets.setdefault(key, {"count": 0, "net": 0.0, "tax": 0.0, "paid": 0.0})
            b["count"] += 1
            b["net"] += float(inv.subtotal_usd) - float(inv.discount_usd)
            b["tax"] += float(inv.tax_amount_usd)
            b["paid"] += float(inv.paid_amount_usd)
        rows = [[k, int(v["count"]), round(v["net"], 2), round(v["tax"], 2), round(v["paid"], 2)] for k, v in sorted(buckets.items(), reverse=True)]
        title = "Monthly Revenue Trajectory" if slug == "monthly-revenue" else "Annual Revenue Breakdown"
        return title, ["Period", "Invoices", "Net Revenue ($)", "VAT ($)", "Collected ($)"], rows, [2, 3, 4], []

    if slug == "payment-collection":
        pays = (await db.execute(select(Payment).join(Invoice, Invoice.id == Payment.invoice_id).where(Payment.is_voided == False, *inv_cond).order_by(Payment.paid_at.desc()))).scalars().all()
        rows = [
            [p.paid_at.strftime("%Y-%m-%d"), p.payment_no, p.method, p.currency, round(float(p.amount_native), 2), round(float(p.amount_usd_equiv), 2)]
            for p in pays
            if _in_range(p.paid_at, start_date, end_date)
        ]
        return "Payment Collection Ledger", ["Date", "Receipt #", "Method", "Currency", "Native Amount", "Applied (USD)"], rows, [5], []

    if slug == "stock-on-hand":
        items = (
            await db.execute(
                select(InventoryStock, SparePart, Warehouse)
                .join(SparePart, SparePart.id == InventoryStock.spare_part_id)
                .join(Warehouse, Warehouse.id == InventoryStock.warehouse_id)
                .where(*wh_cond)
            )
        ).all()
        rows = [
            [sp.sku, sp.name_en, sp.category, wh.code, float(st.stock_on_hand), float(st.reserved_qty), float(st.stock_on_hand - st.reserved_qty), round(float(sp.selling_price_usd), 2)]
            for st, sp, wh in items
        ]
        return "Stock on Hand", ["SKU", "Part", "Category", "Location", "On Hand", "Reserved", "Available", "Sell Price ($)"], rows, [7], []

    if slug == "low-stock":
        items = (
            await db.execute(
                select(InventoryStock, SparePart, Warehouse)
                .join(SparePart, SparePart.id == InventoryStock.spare_part_id)
                .join(Warehouse, Warehouse.id == InventoryStock.warehouse_id)
                .where(SparePart.min_stock_level > 0, *wh_cond)
            )
        ).all()
        rows = [
            [sp.sku, sp.name_en, wh.code, float(st.stock_on_hand), float(sp.min_stock_level), max(0.0, float(sp.min_stock_level * 2 - st.stock_on_hand))]
            for st, sp, wh in items
            if st.stock_on_hand <= sp.min_stock_level
        ]
        return "Low Stock Reorder Report", ["SKU", "Part", "Location", "Available", "Min Level", "Suggested Qty"], rows, [], []

    if slug == "parts-consumption":
        led = (
            await db.execute(
                select(InventoryLedger, SparePart)
                .join(SparePart, SparePart.id == InventoryLedger.spare_part_id)
                .join(Warehouse, Warehouse.id == InventoryLedger.warehouse_id)
                .where(InventoryLedger.txn_type.in_(["WO_ISSUE", "WO_RETURN", "SALE_OUT"]), *wh_cond)
                .order_by(InventoryLedger.created_at.desc())
                .limit(250)
            )
        ).all()
        rows = [
            [l.created_at.strftime("%Y-%m-%d"), l.reference_no, sp.sku, sp.name_en, l.txn_type, round(float(-l.qty_delta), 2), round(float(abs(l.qty_delta) * l.unit_cost_usd), 2)]
            for l, sp in led
            if _in_range(l.created_at, start_date, end_date)
        ]
        return "Parts Consumption by Job", ["Date", "Ref #", "SKU", "Part", "Type", "Net Qty Out", "Cost Value ($)"], rows, [6], []

    if slug == "warranty-claims":
        claims = (await db.execute(select(WarrantyClaim).join(Warranty, Warranty.id == WarrantyClaim.warranty_id).options(selectinload(WarrantyClaim.warranty), selectinload(WarrantyClaim.vehicle)).where(*war_cond).order_by(WarrantyClaim.claim_date.desc()))).scalars().all()
        rows = [
            [c.claim_no, c.warranty.warranty_no if c.warranty else "-", c.vehicle.license_plate if c.vehicle else "-", c.claim_date.isoformat(), c.mileage_at_claim, c.status, round(float(c.cost_usd), 2)]
            for c in claims
            if _in_range(c.claim_date, start_date, end_date)
        ]
        return "Warranty & Claims Register", ["Claim #", "Warranty #", "Plate", "Date", "Mileage", "Status", "Claim Cost ($)"], rows, [6], []

    if slug == "appointment-summary":
        apts = (await db.execute(select(Appointment).options(selectinload(Appointment.customer), selectinload(Appointment.vehicle)).where(*apt_cond).order_by(Appointment.scheduled_start.desc()))).scalars().all()
        rows = [
            [a.scheduled_start.strftime("%Y-%m-%d %H:%M"), a.appointment_no, a.vehicle.license_plate if a.vehicle else "-", a.customer.name_en if a.customer else "-", a.bay_number or "-", a.status]
            for a in apts
            if _in_range(a.scheduled_start, start_date, end_date)
        ]
        return "Appointment Summary & Conversion", ["Scheduled", "Apt #", "Plate", "Customer", "Bay", "Status"], rows, [], []

    raise not_found(f"Report '{slug}'")


@router.get("")
async def list_reports(current_user: CurrentUser = Depends(require_permission("reports", "view"))):
    return ok(REPORT_CATALOG)


@router.get("/accounting-journal")
async def export_accounting_journal(
    request: Request,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("reports", "view")),
    db: AsyncSession = Depends(get_db),
):
    """Appendix F (INT-05): Daily balanced accounting journal summary for ERP import."""
    _validate_dates(start_date, end_date)
    active_branch = resolve_branch_id(request, branch_id)
    inv_cond = [Invoice.branch_id == active_branch] if active_branch else []
    invs = (await db.execute(select(Invoice).options(selectinload(Invoice.items)).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all()
    pays = (await db.execute(select(Payment).join(Invoice, Invoice.id == Payment.invoice_id).where(Payment.is_voided == False, *inv_cond))).scalars().all()
    exps = (await db.execute(select(Expense))).scalars().all()

    journal: List[Dict[str, Any]] = []
    for inv in invs:
        d = inv.created_at.date()
        if start_date and d < start_date:
            continue
        if end_date and d > end_date:
            continue
        svc_rev = round(sum(float(it.line_total_usd) for it in inv.items if it.item_type == "SERVICE"), 2)
        part_rev = round(sum(float(it.line_total_usd) for it in inv.items if it.item_type != "SERVICE"), 2)
        vat_out = round(float(inv.tax_amount_usd), 2)
        gross = round(svc_rev + part_rev + vat_out, 2)
        if gross <= 0:
            continue
        journal.append({"date": d.isoformat(), "source": inv.invoice_number, "account": "1200 Accounts Receivable", "debit": gross, "credit": 0.0})
        if svc_rev > 0:
            journal.append({"date": d.isoformat(), "source": inv.invoice_number, "account": "4100 Labour Revenue", "debit": 0.0, "credit": svc_rev})
        if part_rev > 0:
            journal.append({"date": d.isoformat(), "source": inv.invoice_number, "account": "4200 Parts Revenue", "debit": 0.0, "credit": part_rev})
        if vat_out > 0:
            journal.append({"date": d.isoformat(), "source": inv.invoice_number, "account": "2200 VAT Output", "debit": 0.0, "credit": vat_out})

    deps = (await db.execute(select(CustomerDeposit))).scalars().all()
    acc_map = {"CASH_USD": "1110 Cash on Hand - USD", "CASH_KHR": "1111 Cash on Hand - KHR", "BANK": "1120 Bank - USD", "KHQR": "1130 KHQR Clearing", "CARD": "1130 KHQR / Card Clearing", "ADVANCE_DEPOSIT": "2150 Customer Advances"}
    for p in pays:
        d = p.paid_at.date()
        if start_date and d < start_date:
            continue
        if end_date and d > end_date:
            continue
        amt = round(float(p.amount_usd_equiv), 2)
        journal.append({"date": d.isoformat(), "source": p.payment_no, "account": acc_map.get(p.method, "1110 Cash"), "debit": amt, "credit": 0.0})
        journal.append({"date": d.isoformat(), "source": p.payment_no, "account": "1200 Accounts Receivable", "debit": 0.0, "credit": amt})
    for dep in deps:
        d = dep.created_at.date()
        if start_date and d < start_date:
            continue
        if end_date and d > end_date:
            continue
        amt = round(float(dep.amount_usd), 2)
        journal.append({"date": d.isoformat(), "source": dep.deposit_no, "account": acc_map.get(dep.method, "1110 Cash"), "debit": amt, "credit": 0.0})
        journal.append({"date": d.isoformat(), "source": dep.deposit_no, "account": "2150 Customer Advances", "debit": 0.0, "credit": amt})

    for ex in exps:
        if start_date and ex.expense_date < start_date:
            continue
        if end_date and ex.expense_date > end_date:
            continue
        amt = round(float(ex.amount_usd), 2)
        journal.append({"date": ex.expense_date.isoformat(), "source": ex.expense_no, "account": f"6100 Operating Expense ({ex.category})", "debit": amt, "credit": 0.0})
        journal.append({"date": ex.expense_date.isoformat(), "source": ex.expense_no, "account": acc_map.get(ex.payment_method, "1120 Bank - USD"), "debit": 0.0, "credit": amt})

    tot_dr = round(sum(r["debit"] for r in journal), 2)
    tot_cr = round(sum(r["credit"] for r in journal), 2)
    return ok({"lines": journal, "total_debit_usd": tot_dr, "total_credit_usd": tot_cr, "balanced": abs(tot_dr - tot_cr) < 0.05})


@router.get("/{report_slug}")
async def preview_report(
    report_slug: str,
    request: Request,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("reports", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    title, headers, rows, _, _ = await _build_report_dataset(report_slug, db, start_date, end_date, active_branch)
    return ok({"slug": report_slug, "title": title, "headers": headers, "rows": rows})


@router.get("/{report_slug}/export")
async def export_report(
    report_slug: str,
    request: Request,
    format: str = "pdf",
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    branch_id: Optional[uuid.UUID] = None,
    current_user: CurrentUser = Depends(require_permission("reports", "export")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    title, headers, rows, currency_cols, khr_cols = await _build_report_dataset(report_slug, db, start_date, end_date, active_branch)
    if format.lower() == "xlsx":
        xlsx_bytes = render_excel_workbook(
            sheet_title=title,
            headers=headers,
            rows=rows,
            currency_cols=currency_cols,
            khr_cols=khr_cols,
        )
        return Response(
            content=xlsx_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{report_slug}.xlsx"'},
        )

    settings = await get_system_settings(db)
    str_rows = [[str(c) for c in r] for r in rows]
    pdf_bytes = render_document_pdf(
        title=title.upper(),
        subtitle=f"Report Export ({report_slug})",
        garage_name=settings.garage_name_en,
        garage_info=f"{settings.address} | Tel: {settings.phone}",
        meta_lines=[("Total Rows", str(len(rows))), ("Generated By", current_user.username)],
        headers=headers,
        rows=str_rows,
        totals=[],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{report_slug}.pdf"'},
    )
