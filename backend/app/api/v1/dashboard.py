from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission, resolve_branch_id
from app.core.security import to_khr
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import Expense, Invoice, InvoiceItem, Payment
from app.models.inventory import InventoryStock, SparePart, Warehouse
from app.models.warranty import Warranty
from app.models.workshop import WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@router.get("/summary")
async def get_dashboard_summary(
    request: Request,
    branch_id: Optional[uuid.UUID] = None,
    period: str = "mtd",
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: CurrentUser = Depends(require_permission("dashboard", "view")),
    db: AsyncSession = Depends(get_db),
):
    active_branch = resolve_branch_id(request, branch_id)
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    now = datetime.now(timezone.utc)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timedelta(days=1)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)

    if period == "custom" and start_date and end_date:
        period_start = datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
        period_end = datetime.combine(end_date + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc)
    elif period == "today":
        period_start, period_end = today_start, today_end
    elif period in ("7d", "week"):
        period_start, period_end = today_start - timedelta(days=6), today_end
    elif period == "ytd":
        period_start, period_end = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0), today_end
    else:
        period_start, period_end = month_start, today_end

    total_customers = (await db.execute(select(func.count(Customer.id)).where(Customer.is_active == True))).scalar() or 0
    total_vehicles = (await db.execute(select(func.count(Vehicle.id)))).scalar() or 0
    wo_cond = [WorkOrder.branch_id == active_branch] if active_branch else []
    apt_cond = [Appointment.branch_id == active_branch] if active_branch else []
    inv_cond = [Invoice.branch_id == active_branch] if active_branch else []
    war_cond = [Warranty.branch_id == active_branch] if active_branch else []

    total_work_orders = (await db.execute(select(func.count(WorkOrder.id)).where(*wo_cond))).scalar() or 0
    todays_appointments = (
        await db.execute(
            select(func.count(Appointment.id)).where(
                Appointment.scheduled_start >= today_start,
                Appointment.scheduled_start < today_end,
                Appointment.status.notin_(["CANCELLED"]),
                *apt_cond,
            )
        )
    ).scalar() or 0

    under_repair_count = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(
                WorkOrder.status.in_(["APPROVED", "IN_PROGRESS", "WAITING_FOR_PARTS", "QUALITY_INSPECTION"]),
                *wo_cond,
            )
        )
    ).scalar() or 0

    completed_wo_mtd = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(
                WorkOrder.status.in_(["COMPLETED", "QUALITY_INSPECTION", "READY_FOR_PICKUP", "DELIVERED"]),
                WorkOrder.created_at >= period_start,
                WorkOrder.created_at < period_end,
                *wo_cond,
            )
        )
    ).scalar() or 0

    pending_wo_count = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(WorkOrder.status.in_(["DRAFT", "PENDING_APPROVAL", "APPROVED"]), *wo_cond)
        )
    ).scalar() or 0

    # Financial KPIs (role-scoped per FR-005 / FR-003)
    hide_financials = current_user.role_code in {"RECEPTIONIST", "MECHANIC"}
    mtd_revenue_usd = Decimal("0.00")
    outstanding_receivables_usd = Decimal("0.00")
    period_expenses_usd = Decimal("0.00")
    period_collections_usd = Decimal("0.00")
    net_profit_usd = Decimal("0.00")

    if not hide_financials:
        rev_res = await db.execute(
            select(func.coalesce(func.sum(Invoice.grand_total_usd), 0)).where(
                Invoice.status != "CANCELLED",
                Invoice.created_at >= period_start,
                Invoice.created_at < period_end,
                *inv_cond,
            )
        )
        mtd_revenue_usd = Decimal(str(rev_res.scalar() or 0))
        rec_res = await db.execute(
            select(func.coalesce(func.sum(Invoice.balance_due_usd), 0)).where(
                Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"]),
                *inv_cond,
            )
        )
        outstanding_receivables_usd = Decimal(str(rec_res.scalar() or 0))
        exp_res = await db.execute(
            select(func.coalesce(func.sum(Expense.amount_usd), 0)).where(
                Expense.expense_date >= period_start.date(),
                Expense.expense_date < period_end.date(),
            )
        )
        period_expenses_usd = Decimal(str(exp_res.scalar() or 0))
        col_stmt = (
            select(func.coalesce(func.sum(Payment.amount_usd_equiv), 0))
            .join(Invoice, Invoice.id == Payment.invoice_id)
            .where(
                Payment.is_voided == False,
                Payment.paid_at >= period_start,
                Payment.paid_at < period_end,
                *inv_cond,
            )
        )
        col_res = await db.execute(col_stmt)
        period_collections_usd = Decimal(str(col_res.scalar() or 0))
        cogs_res = await db.execute(
            select(func.coalesce(func.sum(InvoiceItem.unit_cost_usd * InvoiceItem.quantity), 0))
            .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
            .where(
                InvoiceItem.item_type == "PART",
                Invoice.status != "CANCELLED",
                Invoice.created_at >= period_start,
                Invoice.created_at < period_end,
                *inv_cond,
            )
        )
        parts_cogs = Decimal(str(cogs_res.scalar() or 0))
        net_profit_usd = mtd_revenue_usd - parts_cogs - period_expenses_usd

    # Low stock items (FR-004)
    if active_branch:
        stock_stmt = (
            select(SparePart, func.coalesce(func.sum(InventoryStock.stock_on_hand), 0).label("qty"))
            .join(InventoryStock, InventoryStock.spare_part_id == SparePart.id)
            .join(Warehouse, Warehouse.id == InventoryStock.warehouse_id)
            .where(SparePart.is_active == True, Warehouse.branch_id == active_branch)
            .group_by(SparePart.id)
        )
    else:
        stock_stmt = (
            select(SparePart, func.coalesce(func.sum(InventoryStock.stock_on_hand), 0).label("qty"))
            .outerjoin(InventoryStock, InventoryStock.spare_part_id == SparePart.id)
            .where(SparePart.is_active == True)
            .group_by(SparePart.id)
        )
    stock_rows = (await db.execute(stock_stmt)).all()
    low_stock_items = []
    for sp, qty in stock_rows:
        q = Decimal(str(qty or 0))
        if sp.min_stock_level > 0 and q <= sp.min_stock_level:
            low_stock_items.append(
                {
                    "spare_part_id": str(sp.id),
                    "sku": sp.sku,
                    "name_en": sp.name_en,
                    "name_km": sp.name_km,
                    "category": sp.category,
                    "uom": sp.uom,
                    "stock_on_hand": float(q),
                    "min_stock_level": float(sp.min_stock_level),
                }
            )

    # Expiring warranties in 30 days (FR-007)
    today_d = date.today()
    exp_war_rows = (
        await db.execute(
            select(Warranty)
            .options(selectinload(Warranty.vehicle))
            .where(Warranty.status == "ACTIVE", Warranty.end_date >= today_d, Warranty.end_date <= today_d + timedelta(days=30), *war_cond)
            .order_by(Warranty.end_date.asc())
            .limit(8)
        )
    ).scalars().all()
    expiring_warranties = [
        {
            "id": str(w.id),
            "warranty_no": w.warranty_no,
            "license_plate": w.vehicle.license_plate if w.vehicle else "",
            "end_date": w.end_date.isoformat(),
        }
        for w in exp_war_rows
    ]

    # Top vehicles (FR-005) & Status Distribution (FR-004) & Recent WOs (FR-006)
    all_wos = (
        await db.execute(
            select(WorkOrder)
            .options(selectinload(WorkOrder.vehicle), selectinload(WorkOrder.customer))
            .where(*wo_cond)
            .order_by(WorkOrder.updated_at.desc())
        )
    ).scalars().all()
    status_counts: dict[str, int] = {}
    veh_counts: dict[str, dict] = {}
    for w in all_wos:
        status_counts[w.status] = status_counts.get(w.status, 0) + 1
        if w.vehicle:
            k = str(w.vehicle_id)
            if k not in veh_counts:
                veh_counts[k] = {
                    "vehicle_id": k,
                    "license_plate": w.vehicle.license_plate,
                    "vehicle_label": f"{w.vehicle.make} {w.vehicle.model}",
                    "customer_name": w.customer.name_en if w.customer else "",
                    "visits": 0,
                }
            veh_counts[k]["visits"] += 1
    top_vehicles = sorted(veh_counts.values(), key=lambda x: x["visits"], reverse=True)[:5]
    status_distribution = [{"status": k, "count": v} for k, v in status_counts.items()]
    recent_work_orders = [
        {
            "id": str(w.id),
            "wo_number": w.wo_number,
            "license_plate": w.vehicle.license_plate if w.vehicle else "",
            "customer_name": w.customer.name_en if w.customer else "",
            "status": w.status,
            "bay_number": w.bay_number,
        }
        for w in all_wos[:8]
    ]

    # Recent transactions (10 latest payments)
    recent_transactions = []
    if not hide_financials:
        pay_stmt = select(Payment).join(Invoice, Invoice.id == Payment.invoice_id).where(*inv_cond).order_by(Payment.paid_at.desc()).limit(10)
        pay_res = await db.execute(pay_stmt)
        for p in pay_res.scalars().all():
            recent_transactions.append(
                {
                    "id": str(p.id),
                    "ref_no": p.payment_no,
                    "method": p.method,
                    "currency": p.currency,
                    "amount_native": float(p.amount_native),
                    "amount_usd": float(p.amount_usd_equiv),
                    "paid_at": p.paid_at.isoformat(),
                    "is_voided": p.is_voided,
                }
            )

    # Revenue vs expense chart: daily when range <= 31 days (FR-004), 12 monthly buckets otherwise
    revenue_chart = []
    category_mix = []
    if not hide_financials:
        invs = (await db.execute(select(Invoice).where(Invoice.status != "CANCELLED", *inv_cond))).scalars().all()
        exps = (await db.execute(select(Expense))).scalars().all()
        range_days = (period_end.date() - period_start.date()).days
        if range_days <= 31 and period in ("today", "7d", "week", "custom"):
            day_buckets: dict[str, dict[str, float]] = {}
            span = max(1, min(31, range_days))
            for i in range(span):
                dk = (period_start.date() + timedelta(days=i)).isoformat()
                day_buckets[dk] = {"month": dk[5:], "revenue": 0.0, "expense": 0.0}
            for inv in invs:
                dk = inv.created_at.strftime("%Y-%m-%d")
                if dk in day_buckets:
                    day_buckets[dk]["revenue"] += float(inv.grand_total_usd)
            for ex in exps:
                dk = ex.expense_date.isoformat()
                if dk in day_buckets:
                    day_buckets[dk]["expense"] += float(ex.amount_usd)
            revenue_chart = list(day_buckets.values())
        else:
            month_buckets: dict[str, dict[str, float]] = {}
            cur_ym = now.year * 12 + (now.month - 1)
            for i in range(11, -1, -1):
                ym = cur_ym - i
                yr, mo = divmod(ym, 12)
                m_dt = f"{yr:04d}-{mo + 1:02d}"
                month_buckets[m_dt] = {"month": m_dt, "revenue": 0.0, "expense": 0.0}
            for inv in invs:
                mk = inv.created_at.strftime("%Y-%m")
                if mk in month_buckets:
                    month_buckets[mk]["revenue"] += float(inv.grand_total_usd)
            for ex in exps:
                mk = ex.expense_date.strftime("%Y-%m")
                if mk in month_buckets:
                    month_buckets[mk]["expense"] += float(ex.amount_usd)
            revenue_chart = list(month_buckets.values())

        item_stmt = select(InvoiceItem).join(Invoice, Invoice.id == InvoiceItem.invoice_id).where(Invoice.status != "CANCELLED", *inv_cond)
        item_rows = (await db.execute(item_stmt)).scalars().all()
        svc_total = sum(float(it.line_total_usd) for it in item_rows if it.item_type == "SERVICE")
        part_total = sum(float(it.line_total_usd) for it in item_rows if it.item_type == "PART")
        sub_total = sum(float(it.line_total_usd) for it in item_rows if it.item_type == "SUBLET")
        category_mix = [
            {"name": "Service Labor", "value": round(svc_total, 2)},
            {"name": "Spare Parts", "value": round(part_total, 2)},
            {"name": "Sublet / Other", "value": round(sub_total, 2)},
        ]

    return ok(
        {
            "kpis": {
                "total_active_customers": total_customers,
                "total_registered_vehicles": total_vehicles,
                "total_work_orders": total_work_orders,
                "todays_appointments": todays_appointments,
                "vehicles_under_repair": under_repair_count,
                "completed_work_orders_mtd": completed_wo_mtd,
                "pending_work_orders": pending_wo_count,
                "mtd_revenue_usd": None if hide_financials else float(round(mtd_revenue_usd, 2)),
                "mtd_revenue_khr": None if hide_financials else float(to_khr(mtd_revenue_usd, rate)),
                "outstanding_receivables_usd": None if hide_financials else float(round(outstanding_receivables_usd, 2)),
                "period_expenses_usd": None if hide_financials else float(round(period_expenses_usd, 2)),
                "period_collections_usd": None if hide_financials else float(round(period_collections_usd, 2)),
                "net_profit_usd": None if hide_financials else float(round(net_profit_usd, 2)),
                "low_stock_alert_count": len(low_stock_items),
                "expiring_warranties_count": len(expiring_warranties),
                "exchange_rate_khr": float(rate),
            },
            "revenue_chart": revenue_chart,
            "category_mix": category_mix,
            "status_distribution": status_distribution,
            "top_vehicles": top_vehicles,
            "recent_work_orders": recent_work_orders,
            "low_stock_alerts": low_stock_items,
            "expiring_warranties": expiring_warranties,
            "recent_transactions": recent_transactions,
            "role_scoped_restricted": hide_financials,
        }
    )
