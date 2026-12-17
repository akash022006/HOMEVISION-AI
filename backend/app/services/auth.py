"""Authentication, password scrypt hashing, JWT access/refresh handling, CSRF, and rate limiting."""

from __future__ import annotations

import base64
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets
from threading import Lock
import time
import uuid

from fastapi import HTTPException, Request, Response
import jwt

from app.config import Settings

ACCESS_COOKIE_NAME = "hv_access_token"
REFRESH_COOKIE_NAME = "hv_refresh_token"
CSRF_COOKIE_NAME = "hv_csrf_token"
CSRF_HEADER_NAME = "x-csrf-token"

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1


def normalize_email(email: str) -> str:
    """Validate and canonicalize user email addresses."""
    cleaned = (email or "").strip().lower()
    if not EMAIL_RE.match(cleaned) or len(cleaned) > 254:
        raise ValueError("Please provide a valid email address.")
    return cleaned


def validate_password_strength(password: str) -> None:
    """Enforce strong password rules without exposing inputs."""
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(password) > 128:
        raise ValueError("Password must not exceed 128 characters.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must include at least one lowercase letter.")
    if not re.search(r"\d", password):
        raise ValueError("Password must include at least one digit.")
    if not re.search(r"[^A-Za-z0-9\s]", password):
        raise ValueError("Password must include at least one special character.")


def hash_password(password: str) -> str:
    """Hash a password with per-user salt using hashlib.scrypt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=64,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    digest_b64 = base64.b64encode(digest).decode("ascii")
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt_b64}${digest_b64}"


def verify_password(password: str, encoded_hash: str) -> bool:
    """Constant-time password verification against stored scrypt hash."""
    if not encoded_hash or not encoded_hash.startswith("scrypt$"):
        return False
    try:
        _, n_str, r_str, p_str, salt_b64, expected_b64 = encoded_hash.split("$", 5)
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(expected_b64.encode("ascii"))
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_str),
            r=int(r_str),
            p=int(p_str),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    """SHA-256 hex digest of an opaque refresh token for database storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(
    *,
    user_id: str,
    email: str,
    settings: Settings,
    expires_delta: timedelta | None = None,
) -> str:
    """Create a short-lived signed JWT access token."""
    now = datetime.now(timezone.utc)
    exp = now + (expires_delta or timedelta(minutes=settings.access_token_expire_minutes))
    payload = {
        "sub": user_id,
        "email": email,
        "type": "access",
        "jti": uuid.uuid4().hex,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret_key, algorithm="HS256")


def decode_access_token(token: str, settings: Settings) -> dict:
    """Decode and verify a JWT access token; raises HTTP 401 on invalid or expired tokens."""
    try:
        payload = jwt.decode(token, settings.jwt_secret_key, algorithms=["HS256"])
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Access token expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid authentication token.") from exc

    if payload.get("type") != "access" or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Invalid token claims.")
    return payload


def generate_refresh_token_pair() -> tuple[str, str, str]:
    """Generate (token_id, raw_opaque_token, sha256_hash)."""
    token_id = f"rt-{uuid.uuid4().hex}"
    raw_token = f"{token_id}.{secrets.token_urlsafe(48)}"
    return token_id, raw_token, hash_token(raw_token)


def set_auth_cookies(
    response: Response,
    *,
    access_token: str,
    refresh_token: str,
    csrf_token: str,
    settings: Settings,
) -> None:
    """Attach HttpOnly access/refresh cookies plus non-HttpOnly double-submit CSRF cookie."""
    access_max_age = settings.access_token_expire_minutes * 60
    refresh_max_age = settings.refresh_token_expire_days * 86400
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=access_max_age,
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=refresh_max_age,
        path="/api/auth",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=refresh_max_age,
        path="/",
    )


def clear_auth_cookies(response: Response) -> None:
    """Clear authentication and CSRF cookies cleanly on logout or revocation."""
    response.delete_cookie(key=ACCESS_COOKIE_NAME, path="/")
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/auth")
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/")


def verify_cookie_csrf(request: Request) -> None:
    """Verify double-submit CSRF token for cookie-authenticated state-changing requests."""
    if request.method.upper() in {"GET", "HEAD", "OPTIONS"}:
        return
    csrf_cookie = request.cookies.get(CSRF_COOKIE_NAME, "")
    csrf_header = request.headers.get(CSRF_HEADER_NAME, "")
    if not csrf_cookie or not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
        raise HTTPException(
            status_code=403,
            detail="CSRF token missing or invalid.",
        )


def extract_access_token_from_request(request: Request) -> tuple[str | None, bool]:
    """Return (token, used_cookie_auth) preferring explicit Bearer header over cookie."""
    auth_header = request.headers.get("authorization", "").strip()
    if auth_header:
        parts = auth_header.split(" ", 1)
        if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
            raise HTTPException(status_code=401, detail="Invalid Authorization header format.")
        return parts[1].strip(), False

    cookie_token = request.cookies.get(ACCESS_COOKIE_NAME)
    if cookie_token:
        return cookie_token, True
    return None, False


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-key sliding-window rate limiter for auth endpoints."""

    def __init__(self, window_seconds: int = 60) -> None:
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def check(self, key: str, limit: int) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= limit:
                raise HTTPException(
                    status_code=429,
                    detail="Too many authentication requests. Please wait and try again.",
                )
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
