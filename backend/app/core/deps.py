from typing import Any, Callable, Dict, Optional
import uuid
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_db
from app.core.exceptions import forbidden, unauthorized
from app.core.security import decode_token
from app.models.auth import Role, User

bearer_scheme = HTTPBearer(auto_error=False)


class CurrentUser:
    def __init__(self, user: User, role_code: str, permissions: Dict[str, Dict[str, bool]]):
        self.user = user
        self.id: uuid.UUID = user.id
        self.username: str = user.username
        self.role_code: str = role_code
        self.branch_id = user.branch_id
        self.permissions = permissions

    def has_permission(self, module: str, action: str) -> bool:
        if self.role_code == "SUPER_ADMIN":
            return True
        mod_perms = self.permissions.get(module, {})
        if mod_perms.get("can_manage"):
            return True
        flag_map = {
            "view": "can_view",
            "create": "can_create",
            "update": "can_update",
            "delete": "can_delete",
            "approve": "can_approve",
            "cancel": "can_cancel",
            "export": "can_export",
            "manage": "can_manage",
        }
        key = flag_map.get(action.lower(), action)
        return bool(mod_perms.get(key, False))


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> CurrentUser:
    if credentials is None or not credentials.credentials:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Missing Bearer access token")

    try:
        payload = decode_token(credentials.credentials)
    except Exception:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Invalid or expired access token")

    if payload.get("type") != "access" or not payload.get("sub"):
        raise unauthorized("ERR_TOKEN_EXPIRED", "Invalid token type")

    try:
        user_id = uuid.UUID(payload["sub"])
    except ValueError:
        raise unauthorized("ERR_TOKEN_EXPIRED", "Malformed subject claim")

    stmt = (
        select(User)
        .options(selectinload(User.role).selectinload(Role.permissions))
        .where(User.id == user_id)
    )
    res = await db.execute(stmt)
    user = res.scalar_one_or_none()
    if not user or not user.is_active:
        raise unauthorized("ERR_TOKEN_EXPIRED", "User account inactive or missing")

    perms: Dict[str, Dict[str, bool]] = {}
    for p in user.role.permissions:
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

    return CurrentUser(user=user, role_code=user.role.code, permissions=perms)


def require_permission(module: str, action: str) -> Callable[..., CurrentUser]:
    async def _checker(current_user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if not current_user.has_permission(module, action):
            raise forbidden(f"Missing permission '{module}.{action}' for role {current_user.role_code}")
        return current_user

    return _checker


def resolve_branch_id(request: Request, explicit_branch_id: Optional[uuid.UUID] = None) -> Optional[uuid.UUID]:
    """Resolve optional branch scope from query parameter or X-Branch-Id header."""
    if explicit_branch_id is not None:
        return explicit_branch_id
    raw = (request.headers.get("X-Branch-Id") or "").strip()
    if not raw:
        return None
    try:
        return uuid.UUID(raw)
    except ValueError:
        return None


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"
