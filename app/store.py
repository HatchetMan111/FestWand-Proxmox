"""Datenbank-Helfer, Validierung und Serialisierung."""

from __future__ import annotations

import re
import secrets
import sqlite3
import unicodedata
from datetime import date, datetime, timezone
from typing import Any, Optional

from . import config

SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
SLUG_LENGTH = 8


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def clean_text(value: Optional[str], max_len: int) -> str:
    if not value:
        return ""
    text = str(value).replace("\r", " ").replace("\n", " ").replace("\t", " ")
    # Steuerzeichen, DEL/C1 und Bidi-Overrides entfernen (kein unsichtbares Umlenken
    # von Namen/Captions auf der Wand), Emoji-ZWJ aber erhalten.
    text = "".join(
        ch
        for ch in text
        if ord(ch) >= 32
        and not (0x7F <= ord(ch) <= 0x9F)
        and not (0x202A <= ord(ch) <= 0x202E)
        and not (0x2066 <= ord(ch) <= 0x2069)
    )
    text = re.sub(r"\s+", " ", text).strip()
    return text[:max_len].strip()


def validate_title(value: str) -> str:
    title = clean_text(value, 80)
    if not title:
        raise ValueError("Bitte gib einen Event-Namen ein.")
    return title


def validate_event_date(value: Optional[str]) -> str:
    raw = (value or "").strip()
    if not raw:
        return date.today().isoformat()
    try:
        parsed = date.fromisoformat(raw)
    except ValueError as exc:
        raise ValueError("Ungültiges Datum (erwartet YYYY-MM-DD).") from exc
    if parsed.year < 2000 or parsed.year > 2100:
        raise ValueError("Datum muss zwischen 2000 und 2100 liegen.")
    return parsed.isoformat()


def validate_slideshow(value: int) -> int:
    try:
        seconds = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Ungültige Slideshow-Dauer.") from exc
    if seconds < config.SLIDESHOW_MIN or seconds > config.SLIDESHOW_MAX:
        raise ValueError(
            f"Slideshow-Dauer muss zwischen {config.SLIDESHOW_MIN} und {config.SLIDESHOW_MAX} Sekunden liegen."
        )
    return seconds


def new_slug(conn: sqlite3.Connection) -> str:
    for _ in range(30):
        slug = "".join(secrets.choice(SLUG_ALPHABET) for _ in range(SLUG_LENGTH))
        exists = conn.execute("SELECT 1 FROM events WHERE slug = ?", (slug,)).fetchone()
        if not exists:
            return slug
    raise RuntimeError("Konnte keine freie Event-ID erzeugen.")


def public_base(slug: str) -> str:
    return f"/api/public/events/{slug}"


def serialize_photo_public(row: sqlite3.Row, slug: str) -> dict[str, Any]:
    base = public_base(slug)
    return {
        "id": row["id"],
        "guest_name": row["guest_name"],
        "caption": row["caption"],
        "created_at": row["created_at"],
        "width": row["width"],
        "height": row["height"],
        "thumb_url": f"{base}/photos/{row['id']}/thumb.jpg",
        "full_url": f"{base}/photos/{row['id']}/full.jpg",
    }


def serialize_photo_admin(row: sqlite3.Row) -> dict[str, Any]:
    base = f"/api/admin/photos/{row['id']}"
    return {
        "id": row["id"],
        "event_id": row["event_id"],
        "guest_name": row["guest_name"],
        "caption": row["caption"],
        "original_name": row["original_name"],
        "status": row["status"],
        "created_at": row["created_at"],
        "width": row["width"],
        "height": row["height"],
        "thumb_url": f"{base}/thumb.jpg",
        "full_url": f"{base}/full.jpg",
    }


def event_public_meta(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "slug": row["slug"],
        "title": row["title"],
        "event_date": row["event_date"],
        "auto_approve": bool(row["auto_approve"]),
        "uploads_paused": bool(row["uploads_paused"]),
        "slideshow_seconds": row["slideshow_seconds"],
    }


def event_public(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    photos = conn.execute(
        "SELECT * FROM photos WHERE event_id = ? AND status = 'approved' "
        "ORDER BY created_at ASC, id ASC",
        (row["id"],),
    ).fetchall()
    data = event_public_meta(row)
    data["photos"] = [serialize_photo_public(p, row["slug"]) for p in photos]
    return data


def _event_admin_query(where: str = "") -> str:
    return f"""
        SELECT e.*,
            (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id) AS photo_count,
            (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.status = 'approved') AS approved_count,
            (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id AND p.status = 'pending') AS pending_count,
            (SELECT p.id FROM photos p WHERE p.event_id = e.id AND p.status = 'approved'
                ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS cover_photo_id
        FROM events e
        {where}
    """


def event_admin_from_row(row: sqlite3.Row) -> dict[str, Any]:
    data = event_public_meta(row)
    cover_id = row["cover_photo_id"] if "cover_photo_id" in row.keys() else None
    data.update(
        {
            "id": row["id"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "photo_count": row["photo_count"],
            "approved_count": row["approved_count"],
            "pending_count": row["pending_count"],
            "cover_url": f"/api/admin/photos/{cover_id}/thumb.jpg" if cover_id else None,
        }
    )
    return data


def get_admin_event(conn: sqlite3.Connection, event_id: int) -> Optional[dict[str, Any]]:
    row = conn.execute(_event_admin_query("WHERE e.id = ?"), (event_id,)).fetchone()
    return event_admin_from_row(row) if row else None


def list_admin_events(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        _event_admin_query("ORDER BY e.created_at DESC, e.id DESC")
    ).fetchall()
    return [event_admin_from_row(r) for r in rows]


def label_from_name(name: Optional[str]) -> str:
    if not name:
        return ""
    ascii_name = (
        unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    )
    label = re.sub(r"[^a-zA-Z0-9]+", "-", ascii_name).strip("-").lower()
    return label[:32]
