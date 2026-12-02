from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional
import uuid
from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.security import to_khr
from app.models.crm import Appointment, Customer, Vehicle
from app.models.finance import Expense, Invoice, InvoiceItem, Payment
from app.models.inventory import InventoryStock, SparePart
from app.models.workshop import WorkOrder
from app.schemas.common import ok
from app.services.common import get_system_settings

router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@router.get("/summary")
async def get_dashboard_summary(
    branch_id: Optional[uuid.UUID] = None,
    period: str = "mtd",
    current_user: CurrentUser = Depends(require_permission("dashboard", "view")),
    db: AsyncSession = Depends(get_db),
):
    settings = await get_system_settings(db)
    rate = settings.exchange_rate_khr
    now = datetime.now(timezone.utc)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_end = today_start + timedelta(days=1)

    total_customers = (await db.execute(select(func.count(Customer.id)).where(Customer.is_active == True))).scalar() or 0
    total_vehicles = (await db.execute(select(func.count(Vehicle.id)))).scalar() or 0
    todays_appointments = (
        await db.execute(
            select(func.count(Appointment.id)).where(
                Appointment.scheduled_start >= today_start,
                Appointment.scheduled_start < today_end,
                Appointment.status.notin_(["CANCELLED"]),
            )
        )
    ).scalar() or 0

    under_repair_count = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(WorkOrder.status.in_(["IN_PROGRESS", "WAITING_FOR_PARTS"]))
        )
    ).scalar() or 0

    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if period == "today":
        period_start = today_start
    elif period == "7d":
        period_start = today_start - timedelta(days=6)
    elif period == "ytd":
        period_start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        period_start = month_start

    completed_wo_mtd = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(
                WorkOrder.status.in_(["COMPLETED", "QUALITY_INSPECTION", "READY_FOR_PICKUP", "DELIVERED"]),
                WorkOrder.created_at >= period_start,
            )
        )
    ).scalar() or 0

    pending_wo_count = (
        await db.execute(
            select(func.count(WorkOrder.id)).where(WorkOrder.status.in_(["DRAFT", "PENDING_APPROVAL", "APPROVED"]))
        )
    ).scalar() or 0

    # Financial KPIs (role-scoped per FR-005)
    hide_financials = current_user.role_code in {"RECEPTIONIST", "MECHANIC"}
    mtd_revenue_usd = Decimal("0.00")
    outstanding_receivables_usd = Decimal("0.00")
    if not hide_financials:
        rev_res = await db.execute(
            select(func.coalesce(func.sum(Invoice.grand_total_usd), 0)).where(
                Invoice.status != "CANCELLED",
                Invoice.created_at >= period_start,
            )
        )
        mtd_revenue_usd = Decimal(str(rev_res.scalar() or 0))
        rec_res = await db.execute(
            select(func.coalesce(func.sum(Invoice.balance_due_usd), 0)).where(
                Invoice.status.in_(["UNPAID", "PARTIAL", "OVERDUE"])
            )
        )
        outstanding_receivables_usd = Decimal(str(rec_res.scalar() or 0))

    # Low stock items (FR-004)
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
        if q <= sp.min_stock_level:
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

    # Recent transactions (10 latest invoices/payments)
    recent_transactions = []
    if not hide_financials:
        pay_res = await db.execute(select(Payment).order_by(Payment.paid_at.desc()).limit(10))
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

    # Monthly revenue vs expense chart (last 6-12 months)
    revenue_chart = []
    category_mix = []
    if not hide_financials:
        invs = (await db.execute(select(Invoice).where(Invoice.status != "CANCELLED"))).scalars().all()
        exps = (await db.execute(select(Expense))).scalars().all()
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

        item_rows = (await db.execute(select(InvoiceItem))).scalars().all()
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
                "todays_appointments": todays_appointments,
                "vehicles_under_repair": under_repair_count,
                "completed_work_orders_mtd": completed_wo_mtd,
                "pending_work_orders": pending_wo_count,
                "mtd_revenue_usd": None if hide_financials else float(round(mtd_revenue_usd, 2)),
                "mtd_revenue_khr": None if hide_financials else float(to_khr(mtd_revenue_usd, rate)),
                "outstanding_receivables_usd": None if hide_financials else float(round(outstanding_receivables_usd, 2)),
                "low_stock_alert_count": len(low_stock_items),
                "exchange_rate_khr": float(rate),
            },
            "revenue_chart": revenue_chart,
            "category_mix": category_mix,
            "low_stock_alerts": low_stock_items,
            "recent_transactions": recent_transactions,
            "role_scoped_restricted": hide_financials,
        }
    )
