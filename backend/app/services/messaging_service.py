import asyncio
from email.message import EmailMessage
import os
import smtplib
from typing import Dict, List, Tuple
import httpx

from app.models.finance import NotificationLog


def _send_smtp_sync(recipient: str, subject: str, body: str) -> None:
    """Send an email over SMTP using standard-library smtplib (runs in worker thread)."""
    host = os.getenv("SMTP_HOST", "").strip()
    port = int(os.getenv("SMTP_PORT", "587").strip() or "587")
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASSWORD", "").strip()
    sender = os.getenv("SMTP_FROM", user or "noreply@ictbmc-gms.com").strip()
    use_tls = os.getenv("SMTP_USE_TLS", "true").strip().lower() in ("1", "true", "yes")

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = recipient
    msg.set_content(body)

    with smtplib.SMTP(host, port, timeout=8) as smtp:
        if use_tls:
            smtp.starttls()
        if user and password:
            smtp.login(user, password)
        smtp.send_message(msg)


async def dispatch_notification_log(log: NotificationLog) -> Tuple[str, str, str]:
    """FR-145 / FR-150: Dispatch a NotificationLog via Telegram, SMTP Email, or SMS Webhook.

    Returns (status, gateway_mode, detail) where gateway_mode is 'LIVE' or 'SANDBOX'.
    """
    ch = (log.channel or "").upper()

    if ch == "TELEGRAM":
        bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        if bot_token and (log.recipient or "").lstrip("-").isdigit():
            try:
                async with httpx.AsyncClient(timeout=6.0) as client:
                    r = await client.post(
                        f"https://api.telegram.org/bot{bot_token}/sendMessage",
                        json={"chat_id": log.recipient, "text": log.message_body},
                    )
                if r.status_code == 200:
                    log.status = "SENT"
                    return ("SENT", "LIVE", "Dispatched via Telegram Bot API")
                log.status = "FAILED"
                return ("FAILED", "LIVE", f"Telegram API returned HTTP {r.status_code}")
            except Exception as ex:
                log.status = "FAILED"
                return ("FAILED", "LIVE", f"Telegram dispatch error: {ex}")
        log.status = "SENT"
        return ("SENT", "SANDBOX", "TELEGRAM_BOT_TOKEN or numeric chat_id not set; marked SENT in local sandbox")

    if ch in ("EMAIL", "SMTP"):
        smtp_host = os.getenv("SMTP_HOST", "").strip()
        if smtp_host and "@" in (log.recipient or ""):
            try:
                subject = f"[GMS] {log.event_key.replace('_', ' ').title()}"
                await asyncio.to_thread(_send_smtp_sync, log.recipient, subject, log.message_body)
                log.status = "SENT"
                return ("SENT", "LIVE", f"Dispatched via SMTP ({smtp_host})")
            except Exception as ex:
                log.status = "FAILED"
                return ("FAILED", "LIVE", f"SMTP dispatch error: {ex}")
        log.status = "SENT"
        return ("SENT", "SANDBOX", "SMTP_HOST or recipient email not configured; marked SENT in local sandbox")

    if ch == "SMS":
        sms_url = os.getenv("SMS_WEBHOOK_URL", "").strip()
        if sms_url:
            headers = {"Content-Type": "application/json"}
            token = os.getenv("SMS_WEBHOOK_TOKEN", "").strip()
            if token:
                headers["Authorization"] = f"Bearer {token}"
            try:
                async with httpx.AsyncClient(timeout=6.0) as client:
                    r = await client.post(
                        sms_url,
                        headers=headers,
                        json={"to": log.recipient, "message": log.message_body, "event_key": log.event_key},
                    )
                if 200 <= r.status_code < 300:
                    log.status = "SENT"
                    return ("SENT", "LIVE", "Dispatched via SMS HTTP Webhook")
                log.status = "FAILED"
                return ("FAILED", "LIVE", f"SMS webhook returned HTTP {r.status_code}")
            except Exception as ex:
                log.status = "FAILED"
                return ("FAILED", "LIVE", f"SMS dispatch error: {ex}")
        log.status = "SENT"
        return ("SENT", "SANDBOX", "SMS_WEBHOOK_URL not configured; marked SENT in local sandbox")

    log.status = "SENT"
    return ("SENT", "SANDBOX", f"Channel {ch or 'INTERNAL'} marked SENT in local sandbox")


def gateway_health_summary() -> List[Dict[str, str]]:
    """Return dynamic live-vs-sandbox status for external messaging gateways."""
    return [
        {
            "key": "TELEGRAM",
            "name": "Telegram Bot Gateway",
            "status": "CONFIGURED" if os.getenv("TELEGRAM_BOT_TOKEN", "").strip() else "SANDBOX_QUEUE",
            "endpoint": "api.telegram.org",
        },
        {
            "key": "SMTP_EMAIL",
            "name": "SMTP Email Relay",
            "status": "CONFIGURED" if os.getenv("SMTP_HOST", "").strip() else "SANDBOX_QUEUE",
            "endpoint": os.getenv("SMTP_HOST", "").strip() or "smtp://not-configured",
        },
        {
            "key": "SMS_WEBHOOK",
            "name": "SMS HTTP Webhook",
            "status": "CONFIGURED" if os.getenv("SMS_WEBHOOK_URL", "").strip() else "SANDBOX_QUEUE",
            "endpoint": os.getenv("SMS_WEBHOOK_URL", "").strip() or "https://not-configured",
        },
    ]
