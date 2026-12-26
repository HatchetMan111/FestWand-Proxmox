"""Konfiguration – alles über Umgebungsvariablen, keine Secrets im Code."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_IMAGE_PIXELS = 80_000_000
SESSION_COOKIE = "fw_session"
SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
UPLOAD_LIMIT_PER_MINUTE = 180
LOGIN_LIMIT_PER_5_MIN = 12

SLIDESHOW_MIN = 3
SLIDESHOW_MAX = 30
SLIDESHOW_DEFAULT = 7


def data_dir() -> Path:
    raw = os.environ.get("FESTWAND_DATA_DIR") or os.environ.get("DATA_DIR")
    return Path(raw).expanduser().resolve() if raw else (BASE_DIR / "data").resolve()


def db_path() -> Path:
    return data_dir() / "festwand.db"


def uploads_dir() -> Path:
    return data_dir() / "uploads"


def tmp_dir() -> Path:
    return data_dir() / "tmp"


def web_dist() -> Path:
    raw = os.environ.get("FESTWAND_WEB_DIST")
    return Path(raw).expanduser().resolve() if raw else (BASE_DIR / "web" / "dist").resolve()


def admin_password() -> str:
    value = os.environ.get("FESTWAND_ADMIN_PASSWORD") or os.environ.get("ADMIN_PASSWORD") or ""
    if not value:
        raise RuntimeError(
            "ADMIN_PASSWORD ist nicht gesetzt. Bitte /etc/festwand/festwand.env prüfen."
        )
    return value


def session_secret() -> str:
    value = os.environ.get("FESTWAND_SESSION_SECRET") or os.environ.get("SESSION_SECRET") or ""
    if not value:
        raise RuntimeError(
            "SESSION_SECRET ist nicht gesetzt. Bitte /etc/festwand/festwand.env prüfen."
        )
    return value
