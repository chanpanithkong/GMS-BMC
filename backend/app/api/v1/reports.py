from datetime import date
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import not_found
from app.models.auth import User
from app.models.crm import Customer, Vehicle
from app.models.finance import Expense, Invoice, InvoiceItem, Payment
from app.models.inventory import InventoryLedger, InventoryStock, PurchaseOrder, SparePart, Supplier, Warehouse
from app.models.workshop import WorkOrder, WorkOrderService
from app.schemas.common import ok
from app.services.common import get_system_settings
from app.services.export_service import render_document_pdf, render_excel_workbook

router = APIRouter(prefix="/reports", tags=["Reports & Analytics"])

REPORT_CATALOG = [
    {"slug": "revenue-summary", "id": "RPT-001", "title": "Daily / Weekly / Monthly Revenue", "domain": "Financial"},
    {"slug": "profit-and-loss", "id": "RPT-002", "title": "Profit & Loss (P&L) Summary", "domain": "Financial"},
    {"slug": "outstanding-receivables", "id": "RPT-003", "title": "Outstanding Customer Receivables", "domain": "Financial"},
    {"slug": "supplier-payables", "id": "RPT-004", "title": "Supplier Accounts Payable", "domain": "Financial"},
    {"slug": "operational-expenses", "id": "RPT-005", "title": "Operational Expense Report", "domain": "Financial"},
    {"slug": "work-order-summary", "id": "RPT-006", "title": "Work Order Summary & Status", "domain": "Workshop"},
    {"slug": "repair-sla", "id": "RPT-007", "title": "Repair Completion & SLA Report", "domain": "Workshop"},
    {"slug": "mechanic-productivity", "id": "RPT-008", "title": "Mechanic Productivity & Efficiency", "domain": "HR / Workshop"},
    {"slug": "service-category-performance", "id": "RPT-009", "title": "Service Category Performance", "domain": "Analytics"},
    {"slug": "inventory-valuation", "id": "RPT-010", "title": "Spare Parts Inventory Valuation", "domain": "Inventory"},
    {"slug": "stock-movement-ledger", "id": "RPT-011", "title": "Stock Movement Audit Ledger", "domain": "Inventory"},
    {"slug": "purchase-order-history", "id": "RPT-012", "title": "Purchase Order & GRN Report", "domain": "Procurement"},
    {"slug": "customer-retention", "id": "RPT-013", "title": "Customer Master & Retention", "domain": "CRM"},
    {"slug": "vehicle-service-history", "id": "RPT-014", "title": "Vehicle Lifetime Service History", "domain": "CRM / Ops"},
]


async def _build_report_dataset(
    slug: str,
    db: AsyncSession,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> tuple[str, List[str], List[List[Any]], List[int], List[int]]:
    if slug == "revenue-summary":
        invs = (await db.execute(select(Invoice).options(selectinload(Invoice.customer)).where(Invoice.status != "CANCELLED"))).scalars().all()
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
        ]
        return "Revenue Summary", ["Date", "Invoice #", "Customer", "Subtotal ($)", "Discount ($)", "VAT ($)", "Total ($)", "Total (KHR)", "Status"], rows, [3, 4, 5, 6], [7]

    if slug == "profit-and-loss":
        items = (await db.execute(select(InvoiceItem))).scalars().all()
        exps = (await db.execute(select(Expense))).scalars().all()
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
        invs = (await db.execute(select(Invoice).options(selectinload(Invoice.customer)).where(Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"])))).scalars().all()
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
        ]
        return "Supplier Payables", ["Supplier", "PO #", "Order Date", "Status", "Total ($)", "Paid ($)", "Payable ($)"], rows, [4, 5, 6], []

    if slug == "operational-expenses":
        exps = (await db.execute(select(Expense).order_by(Expense.expense_date.desc()))).scalars().all()
        rows = [
            [e.expense_date.isoformat(), e.expense_no, e.category, e.payee_vendor, e.description, round(float(e.amount_usd), 2), round(float(e.amount_khr), 0), e.payment_method]
            for e in exps
        ]
        return "Operational Expenses", ["Date", "Voucher #", "Category", "Payee", "Description", "USD", "KHR", "Method"], rows, [5], [6]

    if slug == "work-order-summary":
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.customer), selectinload(WorkOrder.vehicle), selectinload(WorkOrder.services), selectinload(WorkOrder.parts)))).scalars().all()
        rows = []
        for w in wos:
            tot = sum(float(s.line_total_usd) for s in w.services) + sum(float(p.line_total_usd) for p in w.parts)
            rows.append([w.wo_number, w.created_at.strftime("%Y-%m-%d"), w.vehicle.license_plate if w.vehicle else "-", w.customer.name_en if w.customer else "-", w.status, w.bay_number or "-", round(tot, 2)])
        return "Work Order Summary", ["WO #", "Date", "Plate", "Customer", "Status", "Bay", "Est. Total ($)"], rows, [6], []

    if slug == "repair-sla":
        wos = (await db.execute(select(WorkOrder).where(WorkOrder.completed_at.is_not(None)))).scalars().all()
        rows = []
        for w in wos:
            cycle_hrs = round((w.completed_at - w.created_at).total_seconds() / 3600, 1)
            on_time = "Yes" if (not w.estimated_completion or w.completed_at <= w.estimated_completion) else "No"
            rows.append([w.wo_number, w.bay_number or "-", w.status, cycle_hrs, on_time])
        return "Repair Completion & SLA", ["WO #", "Bay", "Status", "Cycle Time (Hrs)", "On-Time SLA"], rows, [], []

    if slug == "mechanic-productivity":
        users = (await db.execute(select(User).options(selectinload(User.role)))).scalars().all()
        tasks = (await db.execute(select(WorkOrderService))).scalars().all()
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
        tasks = (await db.execute(select(WorkOrderService))).scalars().all()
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
        stmt = select(InventoryStock, SparePart, Warehouse).join(SparePart, SparePart.id == InventoryStock.spare_part_id).join(Warehouse, Warehouse.id == InventoryStock.warehouse_id)
        items = (await db.execute(stmt)).all()
        rows = [
            [sp.sku, sp.barcode or "-", sp.name_en, wh.code, sp.uom, round(float(st.stock_on_hand), 2), round(float(sp.wac_cost_usd), 2), round(float(st.stock_on_hand * sp.wac_cost_usd), 2)]
            for st, sp, wh in items
        ]
        return "Spare Parts Inventory Valuation", ["SKU", "Barcode", "Part Name", "Warehouse", "UOM", "Qty", "WAC ($)", "Asset Value ($)"], rows, [6, 7], []

    if slug == "stock-movement-ledger":
        stmt = select(InventoryLedger, SparePart).join(SparePart, SparePart.id == InventoryLedger.spare_part_id).order_by(InventoryLedger.created_at.desc()).limit(200)
        items = (await db.execute(stmt)).all()
        rows = [
            [l.created_at.strftime("%Y-%m-%d %H:%M"), l.reference_no, sp.sku, l.txn_type, round(float(l.qty_delta), 2), round(float(l.balance_after), 2), round(float(l.unit_cost_usd), 2)]
            for l, sp in items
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
        ]
        return "Purchase Order & GRN Report", ["PO #", "Date", "Supplier", "Ordered Qty", "Received Qty", "Status", "Total ($)"], rows, [6], []

    if slug == "customer-retention":
        custs = (await db.execute(select(Customer).options(selectinload(Customer.vehicles)))).scalars().all()
        invs = (await db.execute(select(Invoice).where(Invoice.status != "CANCELLED"))).scalars().all()
        rows = []
        for c in custs:
            c_invs = [i for i in invs if i.customer_id == c.id]
            spend = sum(float(i.grand_total_usd) for i in c_invs)
            rows.append([c.customer_code, c.name_en, c.phone_primary, c.customer_type, len(c.vehicles), len(c_invs), round(spend, 2)])
        return "Customer Master & Retention", ["Code", "Name", "Phone", "Type", "Vehicles", "Visits", "Lifetime Spend ($)"], rows, [6], []

    if slug == "vehicle-service-history":
        wos = (await db.execute(select(WorkOrder).options(selectinload(WorkOrder.vehicle), selectinload(WorkOrder.customer)).order_by(WorkOrder.created_at.desc()))).scalars().all()
        rows = [
            [w.created_at.strftime("%Y-%m-%d"), w.vehicle.license_plate if w.vehicle else "-", w.wo_number, w.odometer_in_km, w.customer_complaints[:50], w.status]
            for w in wos
        ]
        return "Vehicle Lifetime Service History", ["Date", "Plate", "WO #", "Odometer (km)", "Complaints", "Status"], rows, [], []

    raise not_found(f"Report '{slug}'")


@router.get("")
async def list_reports(current_user: CurrentUser = Depends(require_permission("reports", "view"))):
    return ok(REPORT_CATALOG)


@router.get("/{report_slug}")
async def preview_report(
    report_slug: str,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("reports", "view")),
    db: AsyncSession = Depends(get_db),
):
    title, headers, rows, _, _ = await _build_report_dataset(report_slug, db, start_date, end_date)
    return ok({"slug": report_slug, "title": title, "headers": headers, "rows": rows})


@router.get("/{report_slug}/export")
async def export_report(
    report_slug: str,
    format: str = "pdf",
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("reports", "export")),
    db: AsyncSession = Depends(get_db),
):
    title, headers, rows, currency_cols, khr_cols = await _build_report_dataset(report_slug, db, start_date, end_date)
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
