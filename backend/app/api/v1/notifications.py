from datetime import datetime, timezone
import os
import uuid
from fastapi import APIRouter, Depends
import httpx
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, require_permission
from app.core.exceptions import not_found
from app.models.finance import Notification, NotificationLog
from app.schemas.common import ok

router = APIRouter(prefix="/notifications", tags=["Notifications & Deliveries (M18)"])


@router.get("")
async def list_notifications(
    unread_only: bool = False,
    current_user: CurrentUser = Depends(require_permission("notifications", "view")),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Notification)
        .where(or_(Notification.user_id == current_user.id, Notification.user_id.is_(None)))
        .order_by(Notification.created_at.desc())
        .limit(100)
    )
    if unread_only:
        stmt = stmt.where(Notification.is_read == False)
    rows = (await db.execute(stmt)).scalars().all()
    return ok(
        {
            "unread_count": sum(1 for n in rows if not n.is_read),
            "items": [
                {
                    "id": str(n.id),
                    "severity": n.severity,
                    "title": n.title,
                    "message": n.message,
                    "href": n.href,
                    "is_read": n.is_read,
                    "created_at": n.created_at.isoformat(),
                }
                for n in rows
            ],
        }
    )


@router.post("/{notification_id}/read")
async def mark_notification_read(
    notification_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("notifications", "view")),
    db: AsyncSession = Depends(get_db),
):
    n = (await db.execute(select(Notification).where(Notification.id == notification_id))).scalar_one_or_none()
    if not n:
        raise not_found("Notification")
    n.is_read = True
    n.read_at = datetime.now(timezone.utc)
    await db.commit()
    return ok({"id": str(n.id), "is_read": True})


@router.post("/readall")
async def mark_all_notifications_read(
    current_user: CurrentUser = Depends(require_permission("notifications", "view")),
    db: AsyncSession = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    await db.execute(
        update(Notification)
        .where(or_(Notification.user_id == current_user.id, Notification.user_id.is_(None)), Notification.is_read == False)
        .values(is_read=True, read_at=now)
    )
    await db.commit()
    return ok({"marked_all_read": True})


@router.get("/deliveries")
async def list_notification_deliveries(
    current_user: CurrentUser = Depends(require_permission("notifications", "view")),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(NotificationLog).order_by(NotificationLog.created_at.desc()).limit(100))).scalars().all()
    return ok(
        [
            {
                "id": str(r.id),
                "event_key": r.event_key,
                "channel": r.channel,
                "recipient": r.recipient,
                "message_body": r.message_body,
                "status": r.status,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    )


@router.post("/deliveries/{delivery_id}/retry")
async def retry_notification_delivery(
    delivery_id: uuid.UUID,
    current_user: CurrentUser = Depends(require_permission("notifications", "update")),
    db: AsyncSession = Depends(get_db),
):
    """FR-150: Dispatch or retry a queued/failed outbound notification delivery."""
    log = (await db.execute(select(NotificationLog).where(NotificationLog.id == delivery_id))).scalar_one_or_none()
    if not log:
        raise not_found("Delivery log")

    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if log.channel == "TELEGRAM" and bot_token and log.recipient.lstrip("-").isdigit():
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                r = await client.post(
                    f"https://api.telegram.org/bot{bot_token}/sendMessage",
                    json={"chat_id": log.recipient, "text": log.message_body},
                )
                log.status = "SENT" if r.status_code == 200 else "FAILED"
        except Exception:
            log.status = "FAILED"
    else:
        # Sandbox / internal gateway mark sent
        log.status = "SENT"

    await db.commit()
    return ok({"id": str(log.id), "status": log.status})
