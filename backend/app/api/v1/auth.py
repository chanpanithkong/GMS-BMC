from datetime import datetime, timezone
import re
from typing import Any, Dict, Optional
import uuid
from fastapi import APIRouter, Cookie, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.deps import CurrentUser, get_client_ip, get_current_user
from app.core.exceptions import unauthorized
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    verify_password,
)
from app.models.auth import LoginHistory, RefreshToken, Role, User
from app.schemas.common import ok

router = APIRouter(prefix="/auth", tags=["Authentication"])

# Simple in-memory sliding window rate limiter for /auth/login (SEC-003: max 10 attempts/min per IP)
_login_attempts: Dict[str, list[float]] = {}


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=150)
    password: str = Field(..., min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None


class LanguagePrefRequest(BaseModel):
    preferred_lang: str = Field(..., pattern="^(en|km)$")


def _serialize_user(user: User, perms: Dict[str, Dict[str, bool]]) -> Dict[str, Any]:
    return {
        "id": str(user.id),
        "username": user.username,
        "email": user.email,
        "full_name_en": user.full_name_en,
        "full_name_km": user.full_name_km,
        "phone": user.phone,
        "role_code": user.role.code,
        "role_name_en": user.role.name_en,
        "role_name_km": user.role.name_km,
        "branch_id": str(user.branch_id) if user.branch_id else None,
        "preferred_lang": user.preferred_lang,
        "permissions": perms,
    }


def _extract_perms(role: Role) -> Dict[str, Dict[str, bool]]:
    perms: Dict[str, Dict[str, bool]] = {}
    for p in role.permissions:
        perms[p.module] = {
            "can_view": p.can_view,
            "can_create": p.can_create,
            "can_update": p.can_update,
            "can_delete": p.can_delete,
            "can_approve": p.can_approve,
            "can_cancel": p.can_cancel,
            "can_export": p.can_export,
            "can_manage": p.can_manage,
        }
    return perms


@router.post("/login")
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    ip = get_client_ip(request)
    now_ts = datetime.now(timezone.utc).timestamp()
    recent = [t for t in _login_attempts.get(ip, []) if now_ts - t < 60]
    if len(recent) >= 30:
        raise unauthorized("ERR_RATE_LIMITED", "Too many login attempts. Please retry in 1 minute.")
    recent.append(now_ts)
    _login_attempts[ip] = recent

    stmt = (
        select(User)
        .options(selectinload(User.role).selectinload(Role.permissions))
        .where((User.username == payload.username) | (User.email == payload.username))
    )
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    ua = request.headers.get("User-Agent", "")

    if not user or not verify_password(payload.password, user.password_hash):
        db.add(
            LoginHistory(
                user_id=user.id if user else None,
                username_attempted=payload.username,
                ip_address=ip,
                user_agent=ua,
                success=False,
                failure_reason="Invalid username or password",
            )
        )
        await db.commit()
        raise unauthorized("INVALID_CREDS", "Invalid username or password")

    if not user.is_active:
        db.add(
            LoginHistory(
                user_id=user.id,
                username_attempted=payload.username,
                ip_address=ip,
                user_agent=ua,
                success=False,
                failure_reason="Account deactivated",
            )
        )
        await db.commit()
        raise unauthorized("INVALID_CREDS", "Account is deactivated")

    perms = _extract_perms(user.role)
    access_token = create_access_token(
        subject=str(user.id),
        role_code=user.role.code,
        permissions=perms,
        branch_id=str(user.branch_id) if user.branch_id else None,
    )
    refresh_token, jti, expires_at = create_refresh_token(str(user.id))
    family_id = decode_token(refresh_token)["family"]

    db.add(RefreshToken(user_id=user.id, jti=jti, family_id=family_id, expires_at=expires_at))
    user.last_login_at = datetime.now(timezone.utc)
    db.add(
        LoginHistory(
            user_id=user.id,
            username_attempted=payload.username,
            ip_address=ip,
            user_agent=ua,
            success=True,
        )
    )
    await db.commit()

    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        httponly=True,
        samesite="strict",
        max_age=7 * 24 * 3600,
    )
    return ok(
        {
            "access_token": access_token,
            "refresh_token": refresh_token,
            "token_type": "bearer",
            "user": _serialize_user(user, perms),
            "permissions": perms,
        }
    )


@router.post("/refresh")
async def refresh_access_token(
    response: Response,
    body: Optional[RefreshRequest] = None,
    refresh_token_cookie: Optional[str] = Cookie(default=None, alias="refresh_token"),
    db: AsyncSession = Depends(get_db),
):
    raw_token = refresh_token_cookie or (body.refresh_token if body else None)
    if not raw_token:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Missing refresh token")
    try:
        payload = decode_token(raw_token)
    except Exception:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Invalid or expired refresh token")

    if payload.get("type") != "refresh":
        raise unauthorized("ERR_TOKEN_EXPIRED", "Invalid token type")

    jti = payload.get("jti")
    res = await db.execute(select(RefreshToken).where(RefreshToken.jti == jti))
    stored = res.scalar_one_or_none()
    if not stored or stored.revoked:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Refresh token revoked or unknown")

    stored.revoked = True
    user_stmt = (
        select(User)
        .options(selectinload(User.role).selectinload(Role.permissions))
        .where(User.id == stored.user_id)
    )
    ures = await db.execute(user_stmt)
    user = ures.scalar_one_or_none()
    if not user or not user.is_active:
        await db.commit()
        raise unauthorized("ERR_TOKEN_EXPIRED", "User inactive")

    perms = _extract_perms(user.role)
    new_access = create_access_token(
        subject=str(user.id),
        role_code=user.role.code,
        permissions=perms,
        branch_id=str(user.branch_id) if user.branch_id else None,
    )
    new_refresh, new_jti, new_exp = create_refresh_token(str(user.id), family_id=stored.family_id)
    db.add(RefreshToken(user_id=user.id, jti=new_jti, family_id=stored.family_id, expires_at=new_exp))
    await db.commit()

    response.set_cookie(
        key="refresh_token",
        value=new_refresh,
        httponly=True,
        samesite="strict",
        max_age=7 * 24 * 3600,
    )
    return ok({"access_token": new_access, "refresh_token": new_refresh, "token_type": "bearer"})


@router.post("/logout")
async def logout(
    response: Response,
    refresh_token_cookie: Optional[str] = Cookie(default=None, alias="refresh_token"),
    current_user: CurrentUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if refresh_token_cookie:
        try:
            payload = decode_token(refresh_token_cookie)
            jti = payload.get("jti")
            res = await db.execute(select(RefreshToken).where(RefreshToken.jti == jti))
            rt = res.scalar_one_or_none()
            if rt:
                rt.revoked = True
                await db.commit()
        except Exception:
            pass
    response.delete_cookie("refresh_token")
    return ok({"logged_out": True})


@router.get("/me")
async def get_me(current_user: CurrentUser = Depends(get_current_user)):
    return ok(_serialize_user(current_user.user, current_user.permissions))


@router.patch("/me/language")
async def update_my_language(
    payload: LanguagePrefRequest,
    current_user: CurrentUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    current_user.user.preferred_lang = payload.preferred_lang
    await db.commit()
    return ok({"preferred_lang": current_user.user.preferred_lang})
