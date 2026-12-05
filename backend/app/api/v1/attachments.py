from typing import Optional
import uuid
from fastapi import APIRouter, Depends, File, Form, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.deps import CurrentUser, get_current_user
from app.core.exceptions import bad_request, not_found
from app.models.auth import Attachment
from app.schemas.common import ok
from app.services.storage_service import generate_presigned_url, load_object, store_object

router = APIRouter(prefix="/attachments", tags=["Attachments & File Storage (FR-151)"])

ALLOWED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".pdf"}
MAX_SIZE_BYTES = 10 * 1024 * 1024


def _matches_magic_bytes(ext: str, data: bytes) -> bool:
    """SEC-004: Verify binary file signature matches declared extension."""
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext == ".webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if ext == ".pdf":
        return data.lstrip()[:5] == b"%PDF-"
    return False


@router.get("")
async def list_attachments(
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    current_user: CurrentUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Attachment).order_by(Attachment.created_at.desc()).limit(100)
    if entity_type:
        stmt = stmt.where(Attachment.entity_type == entity_type.upper())
    if entity_id:
        stmt = stmt.where(Attachment.entity_id == entity_id)
    rows = (await db.execute(stmt)).scalars().all()
    return ok(
        [
            {
                "id": str(a.id),
                "entity_type": a.entity_type,
                "entity_id": a.entity_id,
                "file_name": a.file_name,
                "content_type": a.content_type,
                "size_bytes": a.size_bytes,
                "storage_backend": a.storage_backend,
                "url": f"/api/v1/attachments/{a.id}/file",
                "created_at": a.created_at.isoformat(),
            }
            for a in rows
        ]
    )


@router.post("", status_code=201)
async def upload_attachment(
    file: UploadFile = File(...),
    entity_type: str = Form(default="GENERAL"),
    entity_id: Optional[str] = Form(default=None),
    current_user: CurrentUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    fname = file.filename or "upload.bin"
    ext = "." + fname.rsplit(".", 1)[-1].lower() if "." in fname else ""
    if ext not in ALLOWED_EXTS:
        raise bad_request("ERR_UNSUPPORTED_FILE", f"Allowed extensions: {', '.join(sorted(ALLOWED_EXTS))}")

    data = await file.read()
    if len(data) == 0 or len(data) > MAX_SIZE_BYTES:
        raise bad_request("ERR_FILE_SIZE", "File must be between 1 byte and 10 MB")
    if not _matches_magic_bytes(ext, data):
        raise bad_request("ERR_INVALID_FILE_SIGNATURE", f"File contents do not match {ext} signature (SEC-004)")

    obj_key = f"{entity_type.lower()}/{uuid.uuid4().hex}{ext}"
    backend = await store_object(obj_key, data, file.content_type or "application/octet-stream")
    att = Attachment(
        entity_type=entity_type.upper(),
        entity_id=entity_id,
        file_name=fname[:200],
        content_type=file.content_type or "application/octet-stream",
        size_bytes=len(data),
        storage_backend=backend,
        object_key=obj_key,
        created_by=current_user.id,
    )
    db.add(att)
    await db.commit()
    presigned = generate_presigned_url(obj_key, 900) if backend == "MINIO" else None
    return ok(
        {
            "id": str(att.id),
            "file_name": att.file_name,
            "size_bytes": att.size_bytes,
            "storage_backend": backend,
            "url": f"/api/v1/attachments/{att.id}/file",
            "presigned_url": presigned or f"/api/v1/attachments/{att.id}/file",
            "expires_in_seconds": 900,
        }
    )


@router.get("/{attachment_id}/presigned")
async def get_presigned_attachment_url(
    attachment_id: uuid.UUID,
    expires_seconds: int = 900,
    current_user: CurrentUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """SEC-005: Issue a time-limited (default 15-min) presigned object URL."""
    att = (await db.execute(select(Attachment).where(Attachment.id == attachment_id))).scalar_one_or_none()
    if not att:
        raise not_found("Attachment")
    ttl = max(60, min(3600, expires_seconds))
    presigned = generate_presigned_url(att.object_key, ttl) if att.storage_backend == "MINIO" else None
    return ok(
        {
            "id": str(att.id),
            "storage_backend": att.storage_backend,
            "presigned_url": presigned or f"/api/v1/attachments/{att.id}/file",
            "expires_in_seconds": ttl,
        }
    )


@router.get("/{attachment_id}/file")
async def download_attachment_file(
    attachment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
):
    att = (await db.execute(select(Attachment).where(Attachment.id == attachment_id))).scalar_one_or_none()
    if not att:
        raise not_found("Attachment")
    data = await load_object(att.object_key, att.storage_backend)
    if data is None:
        raise not_found("Attachment blob")
    return Response(
        content=data,
        media_type=att.content_type,
        headers={"Content-Disposition": f'inline; filename="{att.file_name}"'},
    )
