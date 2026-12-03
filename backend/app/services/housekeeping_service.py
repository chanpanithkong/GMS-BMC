from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.auth import BackgroundJobRun
from app.models.crm import Appointment
from app.models.finance import Invoice, Notification, NotificationLog
from app.models.warranty import MaintenanceSchedule, Warranty
from app.services.messaging_service import dispatch_notification_log


async def run_housekeeping_cycle(db: AsyncSession) -> Dict[str, Any]:
    """FR-146 / FR-102 / FR-124 / FR-035: Mark overdue invoices, queue 24h appointment reminders,
    dispatch queued outbound messages, and refresh warranty/maintenance alert counts.
    """
    today = date.today()
    now = datetime.now(timezone.utc)

    # 1. Mark overdue invoices (FR-102)
    overdue_invs = (
        await db.execute(
            select(Invoice).where(Invoice.status.in_(["UNPAID", "PARTIAL"]), Invoice.due_date.is_not(None), Invoice.due_date < today)
        )
    ).scalars().all()
    for inv in overdue_invs:
        inv.status = "OVERDUE"

    # 2. Queue 24h auto-reminders for upcoming active appointments (FR-035)
    window_end = now + timedelta(hours=24)
    upcoming_apts = (
        await db.execute(
            select(Appointment)
            .options(selectinload(Appointment.customer))
            .where(
                Appointment.status.in_(["SCHEDULED", "CONFIRMED"]),
                Appointment.scheduled_start >= now,
                Appointment.scheduled_start <= window_end,
            )
        )
    ).scalars().all()

    recent_reminders = (
        await db.execute(select(NotificationLog.message_body).where(NotificationLog.event_key == "APPOINTMENT_REMINDER"))
    ).scalars().all()
    reminded_bodies = " ".join(recent_reminders)
    reminders_queued = 0
    for apt in upcoming_apts:
        if apt.appointment_no in reminded_bodies:
            continue
        cust = apt.customer
        ch = "TELEGRAM" if (cust and cust.telegram_chat_id) else "SMS"
        rcpt = (cust.telegram_chat_id or cust.phone_primary) if cust else "-"
        db.add(
            NotificationLog(
                event_key="APPOINTMENT_REMINDER",
                channel=ch,
                recipient=rcpt,
                message_body=f"Reminder: Your vehicle service appointment {apt.appointment_no} is scheduled within 24h ({apt.scheduled_start.strftime('%Y-%m-%d %H:%M')}).",
                status="QUEUED",
            )
        )
        reminders_queued += 1

    await db.flush()

    # 3. Sweep queued outbound deliveries through live/sandbox gateway dispatcher (FR-150)
    queued_logs = (
        await db.execute(select(NotificationLog).where(NotificationLog.status == "QUEUED").order_by(NotificationLog.created_at.asc()).limit(50))
    ).scalars().all()
    deliveries_dispatched = 0
    for qlog in queued_logs:
        await dispatch_notification_log(qlog)
        deliveries_dispatched += 1

    # 4. Refresh warranty (30d) & maintenance (30d) due counts
    soon = today + timedelta(days=30)
    exp_wars = int((await db.execute(select(func.count(Warranty.id)).where(Warranty.status == "ACTIVE", Warranty.end_date <= soon))).scalar() or 0)
    due_maint = int((await db.execute(select(func.count(MaintenanceSchedule.id)).where(MaintenanceSchedule.due_date <= soon))).scalar() or 0)

    summary = (
        f"Marked {len(overdue_invs)} overdue invoices; queued {reminders_queued} 24h reminders; "
        f"dispatched {deliveries_dispatched} deliveries; {exp_wars} expiring warranties; {due_maint} maintenance due"
    )
    job = BackgroundJobRun(job_name="daily_housekeeping", status="SUCCESS", summary=summary)
    db.add(job)
    if overdue_invs or reminders_queued or deliveries_dispatched or exp_wars or due_maint:
        db.add(
            Notification(
                severity="INFO",
                title="Background Housekeeping Complete",
                message=summary,
                href="/settings",
            )
        )
    await db.commit()
    return {
        "job_name": job.job_name,
        "status": job.status,
        "overdue_marked": len(overdue_invs),
        "reminders_queued": reminders_queued,
        "deliveries_dispatched": deliveries_dispatched,
        "expiring_warranties": exp_wars,
        "due_maintenance": due_maint,
        "summary": summary,
    }
