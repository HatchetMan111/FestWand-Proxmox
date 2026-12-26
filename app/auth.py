"""Admin-Session per signiertem HTTP-only-Cookie (HMAC-SHA256)."""

from __future__ import annotations

import hashlib
import hmac
import time
from typing import Optional

from fastapi import HTTPException, Request

from . import config


def _signing_key() -> bytes:
    """Bindet die Session an Secret *und* Admin-Passwort.

    Dadurch werden bestehende Sessions ungültig, sobald das Admin-Passwort
    (oder das Session-Secret) geändert und der Dienst neu gestartet wird.
    """
    secret = config.session_secret().encode("utf-8")
    password = config.admin_password().encode("utf-8")
    return hmac.new(secret, b"festwand-session-v2\0" + password, hashlib.sha256).digest()


def create_token(now: Optional[int] = None) -> str:
    expires = (now if now is not None else int(time.time())) + config.SESSION_TTL_SECONDS
    payload = str(expires)
    signature = hmac.new(
        _signing_key(),
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return f"{payload}.{signature}"


def verify_token(token: Optional[str]) -> bool:
    if not token or "." not in token:
        return False
    payload, signature = token.rsplit(".", 1)
    if not payload.isdigit():
        return False
    if int(payload) < int(time.time()):
        return False
    try:
        key = _signing_key()
    except RuntimeError:
        return False
    expected = hmac.new(
        key,
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(signature, expected)


def is_authenticated(request: Request) -> bool:
    return verify_token(request.cookies.get(config.SESSION_COOKIE))


def require_admin(request: Request) -> None:
    if not is_authenticated(request):
        raise HTTPException(status_code=401, detail="Nicht angemeldet.")


def check_password(password: str) -> bool:
    expected = config.admin_password()
    return hmac.compare_digest(password.encode("utf-8"), expected.encode("utf-8"))
