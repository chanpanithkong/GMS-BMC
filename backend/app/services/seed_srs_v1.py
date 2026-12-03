import asyncio
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import secrets
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.models.auth import User
from app.models.finance import Invoice, Notification, NotificationLog, Refund
from app.models.inventory import PurchaseOrder, Supplier, SupplierInvoice
from app.models.warranty import MaintenanceSchedule, Warranty, WarrantyClaim
from app.models.workshop import WorkOrder, WorkOrderEvent
from app.services.common import next_document_number


async def seed_srs_v1_records(db: AsyncSession) -> dict[str, int]:
    """Idempotently populate SRS v1.0 tables (Warranties, Claims, Maintenance, Refunds, Supplier Invoices, Events, Notifications)."""
    existing_war = (await db.execute(select(Warranty).limit(1))).scalar_one_or_none()
    if existing_war is not None:
        return {"status": 0, "already_seeded": 1}

    now = datetime.now(timezone.utc)
    today = date.today()
    users = {u.username: u for u in (await db.execute(select(User))).scalars().all()}
    advisor = users["advisor"]
    accountant = users["accountant"]
    cashier = users["cashier"]
    owner = users["owner"]

    wos = (await db.execute(select(WorkOrder).order_by(WorkOrder.created_at.desc()).limit(45))).scalars().all()
    for w in wos:
        if not w.progress_token:
            w.progress_token = secrets.token_urlsafe(16)

    # Seed 28 Warranties + 12 Maintenance Schedules from delivered WorkOrders
    created_warranties: list[Warranty] = []
    delivered = [w for w in wos if w.status == "DELIVERED"]
    for idx, wo in enumerate(delivered[:28]):
        days_old = max(5, (today - wo.created_at.date()).days)
        w_days = 180 if idx % 3 != 0 else 90
        start_d = wo.created_at.date()
        end_d = start_d + timedelta(days=w_days - 1)
        # Ensure a couple warranties are expiring within 30 days for FR-007 dashboard alerts
        if idx in (0, 1, 2):
            end_d = today + timedelta(days=8 + idx * 7)
            start_d = end_d - timedelta(days=w_days - 1)
        war_no = await next_document_number(db, "WAR")
        war = Warranty(
            warranty_no=war_no,
            work_order_id=wo.id,
            vehicle_id=wo.vehicle_id,
            customer_id=wo.customer_id,
            branch_id=wo.branch_id,
            coverage_type="COMPREHENSIVE" if idx % 2 == 0 else "WORKMANSHIP",
            coverage_notes=f"Full workmanship & OEM parts warranty ({wo.wo_number})",
            warranty_days=w_days,
            start_date=start_d,
            end_date=end_d,
            start_odometer_km=wo.odometer_in_km,
            mileage_limit_km=10000,
            status="ACTIVE" if end_d >= today else "EXPIRED",
            created_by=advisor.id,
        )
        db.add(war)
        created_warranties.append(war)

        if idx < 18:
            due_d = today + timedelta(days=(idx - 4) * 5)
            db.add(
                MaintenanceSchedule(
                    vehicle_id=wo.vehicle_id,
                    customer_id=wo.customer_id,
                    work_order_id=wo.id,
                    service_name="5,000 km Synthetic Oil & Filter Service" if idx % 2 == 0 else "10,000 km Brake & Fluid Inspection",
                    interval_km=5000 if idx % 2 == 0 else 10000,
                    interval_months=6,
                    due_date=due_d,
                    due_mileage_km=wo.odometer_in_km + (5000 if idx % 2 == 0 else 10000),
                    status="DUE" if due_d <= today + timedelta(days=10) else "UPCOMING",
                    created_by=advisor.id,
                )
            )
    await db.flush()

    # Seed 5 Warranty Claims across statuses
    active_wars = [w for w in created_warranties if w.status == "ACTIVE"]
    claim_statuses = ["OPEN", "APPROVED", "COMPLETED", "REJECTED", "OPEN"]
    claim_issues = [
        "Intermittent front brake squeal under light pedal pressure",
        "A/C compressor clutch noise after refrigerant recharge",
        "Check engine oxygen sensor code P0135",
        "Tire vibration above 90 km/h (wheel balancing comeback)",
        "Engine valve cover minor oil seepage",
    ]
    for idx, war in enumerate(active_wars[:5]):
        st = claim_statuses[idx]
        cno = await next_document_number(db, "WC", pad=4)
        db.add(
            WarrantyClaim(
                claim_no=cno,
                warranty_id=war.id,
                vehicle_id=war.vehicle_id,
                customer_id=war.customer_id,
                claim_date=today - timedelta(days=idx * 3),
                mileage_at_claim=war.start_odometer_km + 1200 + idx * 300,
                issue_description=claim_issues[idx],
                status=st,
                rejection_reason="External impact damage excluded from warranty" if st == "REJECTED" else None,
                cost_usd=Decimal("38.5000") if st == "COMPLETED" else Decimal("0.0000"),
                reviewed_by=owner.id if st != "OPEN" else None,
                reviewed_at=now - timedelta(days=idx) if st != "OPEN" else None,
                created_by=advisor.id,
            )
        )

    # Seed 4 Refunds (DRAFT, APPROVED, POSTED)
    paid_invs = (await db.execute(select(Invoice).where(Invoice.status == "PAID").order_by(Invoice.created_at.desc()).limit(6))).scalars().all()
    for idx, inv in enumerate(paid_invs[:3]):
        rfd_no = await next_document_number(db, "RFD", pad=4)
        r_st = ["POSTED", "APPROVED", "DRAFT"][idx]
        db.add(
            Refund(
                refund_no=rfd_no,
                invoice_id=inv.id,
                customer_id=inv.customer_id,
                amount_usd=Decimal("15.0000"),
                method="BANK",
                currency="USD",
                reason="Duplicate diagnostic fee goodwill adjustment",
                status=r_st,
                approved_by=accountant.id if r_st != "DRAFT" else None,
                approved_at=now - timedelta(days=idx + 1) if r_st != "DRAFT" else None,
                created_by=cashier.id,
            )
        )

    # Seed Supplier Invoices from POs
    pos = (await db.execute(select(PurchaseOrder).order_by(PurchaseOrder.order_date.desc()).limit(8))).scalars().all()
    for idx, po in enumerate(pos):
        si_no = await next_document_number(db, "SI")
        db.add(
            SupplierInvoice(
                invoice_no=si_no,
                supplier_inv_no=f"VINV-{po.order_date.strftime('%Y%m')}-{idx + 101}",
                purchase_order_id=po.id,
                supplier_id=po.supplier_id,
                invoice_date=po.order_date + timedelta(days=2),
                due_date=po.order_date + timedelta(days=32),
                amount_usd=po.total_amount_usd,
                paid_amount_usd=po.paid_amount_usd,
                status="POSTED",
                tolerance_ok=True,
                created_by=accountant.id,
            )
        )

    # Seed sample Customer-visible Timeline events on latest active WOs
    active_wos = [w for w in wos if w.status not in ("DELIVERED", "CANCELLED")][:5]
    for w in active_wos:
        db.add(
            WorkOrderEvent(
                work_order_id=w.id,
                actor_name=advisor.full_name_en,
                event_type="DIAGNOSIS",
                message=f"Initial inspection & estimate logged for {w.wo_number}",
                is_customer_visible=True,
            )
        )

    # Seed Persistent In-App Notifications & Delivery Logs (M18)
    db.add_all(
        [
            Notification(severity="WARNING", title="Warranties expiring within 30 days", message="3 customer warranties expire this month — review follow-up offers.", href="/warranty", is_read=False),
            Notification(severity="INFO", title="Maintenance reminders due", message="Multiple fleet vehicles reached 5,000 km interval threshold.", href="/warranty/maintenance", is_read=False),
            Notification(severity="CRITICAL", title="Open warranty claim review", message="New warranty claims await Service Manager approval.", href="/warranty", is_read=False),
        ]
    )
    db.add_all(
        [
            NotificationLog(event_key="MAINTENANCE_REMINDER", channel="TELEGRAM", recipient="@smartfleet", message_body="Fleet 5,000km preventive oil service reminder for PP 2OA-1001", status="SENT"),
            NotificationLog(event_key="INVOICE_ISSUED", channel="EMAIL", recipient="ops@angkorbev.kh", message_body="Tax Invoice & KHR summary attached", status="SENT"),
        ]
    )

    await db.commit()
    return {"status": 1, "warranties": len(created_warranties), "claims": min(5, len(active_wars))}


async def _run():
    async with AsyncSessionLocal() as db:
        res = await seed_srs_v1_records(db)
        print("SEED_SRS_V1_RESULT:", res)


if __name__ == "__main__":
    asyncio.run(_run())
