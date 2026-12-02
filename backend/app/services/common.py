from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, Optional
import uuid
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import AuditLog, DocumentSequence, SystemSetting


async def get_system_settings(db: AsyncSession) -> SystemSetting:
    res = await db.execute(select(SystemSetting).limit(1))
    setting = res.scalar_one_or_none()
    if setting is None:
        setting = SystemSetting()
        db.add(setting)
        await db.flush()
    return setting


async def next_document_number(
    db: AsyncSession,
    doc_type: str,
    prefix: Optional[str] = None,
    with_year: bool = True,
    pad: int = 5,
) -> str:
    """Generate sequential, gapless business document numbers e.g. WO-2026-00001 or CUST-00001."""
    year = datetime.now(timezone.utc).year
    seq_year = year if with_year else 0

    stmt = select(DocumentSequence).where(
        DocumentSequence.doc_type == doc_type,
        DocumentSequence.year == seq_year,
    )
    try:
        stmt_locked = stmt.with_for_update()
        res = await db.execute(stmt_locked)
    except Exception:
        res = await db.execute(stmt)

    seq = res.scalar_one_or_none()
    if seq is None:
        seq = DocumentSequence(doc_type=doc_type, year=seq_year, last_number=1)
        db.add(seq)
        await db.flush()
        num = 1
    else:
        seq.last_number += 1
        num = seq.last_number
        await db.flush()

    pfx = prefix or doc_type
    if with_year:
        return f"{pfx}-{year}-{num:0{pad}d}"
    return f"{pfx}-{num:0{pad}d}"


async def record_audit_log(
    db: AsyncSession,
    *,
    user_id: Optional[uuid.UUID],
    role_code: Optional[str],
    client_ip: Optional[str],
    endpoint: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str],
    old_values: Optional[Dict[str, Any]] = None,
    new_values: Optional[Dict[str, Any]] = None,
    reason: Optional[str] = None,
) -> AuditLog:
    """FR-010, BR-010, SEC-006: Append-only immutable audit trail."""
    entry = AuditLog(
        user_id=user_id,
        role_code=role_code,
        client_ip=client_ip,
        endpoint=endpoint,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        old_values=_json_safe(old_values),
        new_values=_json_safe(new_values),
        reason=reason,
    )
    db.add(entry)
    await db.flush()
    return entry


def _json_safe(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, dict):
        return {str(k): _json_safe(v) for k, v in val.items()}
    if isinstance(val, list):
        return [_json_safe(v) for v in val]
    if isinstance(val, Decimal):
        return str(val)
    if isinstance(val, (uuid.UUID, datetime)):
        return str(val)
    return val
