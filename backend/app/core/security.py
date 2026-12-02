from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, Optional
import uuid
import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from app.core.config import get_settings

settings = get_settings()

# SEC-001: Argon2id (memory_cost=65536 KiB, time_cost=3, parallelism=4)
_ph = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4)


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return _ph.verify(password_hash, plain_password)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def validate_password_strength(password: str) -> Optional[str]:
    """FR-008: Min 8 chars, >=1 upper, >=1 lower, >=1 digit, >=1 special."""
    if len(password) < 8:
        return "Password must be at least 8 characters long."
    if not any(c.isupper() for c in password):
        return "Password must contain at least one uppercase letter."
    if not any(c.islower() for c in password):
        return "Password must contain at least one lowercase letter."
    if not any(c.isdigit() for c in password):
        return "Password must contain at least one digit."
    if not any(not c.isalnum() for c in password):
        return "Password must contain at least one special character."
    return None


def create_access_token(
    subject: str,
    role_code: str,
    permissions: Dict[str, Any],
    branch_id: Optional[str] = None,
    expires_delta: Optional[timedelta] = None,
) -> str:
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    payload = {
        "sub": subject,
        "role": role_code,
        "permissions": permissions,
        "branch_id": branch_id,
        "type": "access",
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(subject: str, family_id: Optional[str] = None) -> tuple[str, str, datetime]:
    now = datetime.now(timezone.utc)
    expire = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    jti = str(uuid.uuid4())
    fam = family_id or str(uuid.uuid4())
    payload = {
        "sub": subject,
        "type": "refresh",
        "jti": jti,
        "family": fam,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    token = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return token, jti, expire


def decode_token(token: str) -> Dict[str, Any]:
    return jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])


def round_usd(val: Decimal | float | int) -> Decimal:
    return Decimal(str(val)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def round_usd_display(val: Decimal | float | int) -> Decimal:
    return Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def to_khr(usd_amount: Decimal | float | int, rate: Decimal | float | int, step: int = 100) -> Decimal:
    """NFR-021 & BR-014: Convert USD to KHR rounded to nearest 100 Riel."""
    raw = Decimal(str(usd_amount)) * Decimal(str(rate))
    if step <= 1:
        return raw.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    step_dec = Decimal(str(step))
    rounded = (raw / step_dec).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * step_dec
    return rounded.quantize(Decimal("0.01"))
