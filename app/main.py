"""FestWand FastAPI-Backend."""

from __future__ import annotations

import asyncio
import json
import re
import shutil
import sqlite3
import threading
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from . import __version__, auth, config, images, store
from .bus import bus
from .db import db, init_db


def _cleanup_stale_tmp(max_age_seconds: float = 3600) -> None:
    """Entfernt liegengebliebene ZIP-Temp-Dateien (z. B. nach abgebrochenem Download)."""
    now = time.time()
    for path in config.tmp_dir().glob("zip-*.zip"):
        try:
            if now - path.stat().st_mtime > max_age_seconds:
                path.unlink(missing_ok=True)
        except OSError:
            pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    _cleanup_stale_tmp()
    yield


app = FastAPI(
    title="FestWand",
    version=__version__,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


_UPLOAD_PATH_RE = re.compile(r"^/api/public/events/[^/]+/photos$")
# Multipart-Overhead (Boundaries, kleine Formularfelder) großzügig, aber begrenzt.
_UPLOAD_BODY_SLACK = 256 * 1024


@app.middleware("http")
async def security_headers(request: Request, call_next):
    # Große Uploads schon anhand des Content-Length ablehnen, bevor Starlette den
    # kompletten Multipart-Body in eine Temp-Datei spoolt.
    if request.method == "POST" and _UPLOAD_PATH_RE.match(request.url.path):
        raw_length = request.headers.get("content-length", "")
        if raw_length.isdigit() and int(raw_length) > config.MAX_UPLOAD_BYTES + _UPLOAD_BODY_SLACK:
            response = JSONResponse(
                status_code=413,
                content={
                    "detail": f"Das Foto ist zu groß (max. {config.MAX_UPLOAD_BYTES // (1024 * 1024)} MB)."
                },
            )
        else:
            response = await call_next(request)
    else:
        response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; font-src 'self'; connect-src 'self'; media-src 'self' blob:; "
        "frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
    )
    return response


class SlidingWindowLimiter:
    def __init__(self, limit: int, window_seconds: float) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            hits = [t for t in self._hits.get(key, []) if now - t < self.window]
            if len(hits) >= self.limit:
                self._hits[key] = hits
                return False
            hits.append(now)
            self._hits[key] = hits
            if len(self._hits) > 2000:
                cutoff = now - self.window
                self._hits = {k: v for k, v in self._hits.items() if v and v[-1] > cutoff}
            return True

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)


upload_limiter = SlidingWindowLimiter(config.UPLOAD_LIMIT_PER_MINUTE, 60)
login_limiter = SlidingWindowLimiter(config.LOGIN_LIMIT_PER_5_MIN, 300)


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


class LoginIn(BaseModel):
    password: str = Field(min_length=1, max_length=200)


class EventCreateIn(BaseModel):
    title: str
    event_date: Optional[str] = None
    auto_approve: bool = True


class EventUpdateIn(BaseModel):
    title: Optional[str] = None
    event_date: Optional[str] = None
    auto_approve: Optional[bool] = None
    uploads_paused: Optional[bool] = None
    slideshow_seconds: Optional[int] = None


# ── Basis & Auth ─────────────────────────────────────────────────────────────
@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "app": "festwand", "version": __version__}


auth_router = APIRouter(prefix="/api/auth", tags=["auth"])


@auth_router.get("/me")
def auth_me(request: Request) -> dict[str, bool]:
    return {"authenticated": auth.is_authenticated(request)}


@auth_router.post("/login")
def login(payload: LoginIn, request: Request, response: Response) -> dict[str, bool]:
    ip = client_ip(request)
    if not login_limiter.allow(ip):
        raise HTTPException(status_code=429, detail="Zu viele Anmeldeversuche – bitte kurz warten.")
    if not auth.check_password(payload.password):
        raise HTTPException(status_code=401, detail="Falsches Passwort.")
    login_limiter.reset(ip)
    token = auth.create_token()
    secure = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").split(",")[0].strip() == "https"
    )
    response.set_cookie(
        key=config.SESSION_COOKIE,
        value=token,
        max_age=config.SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )
    return {"ok": True}


@auth_router.post("/logout")
def logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(key=config.SESSION_COOKIE, path="/", samesite="lax")
    return {"ok": True}


app.include_router(auth_router)


# ── Admin-API ────────────────────────────────────────────────────────────────
admin_router = APIRouter(
    prefix="/api/admin",
    tags=["admin"],
    dependencies=[Depends(auth.require_admin)],
)


@admin_router.get("/events")
def admin_list_events() -> dict[str, Any]:
    with db() as conn:
        return {"events": store.list_admin_events(conn)}


@admin_router.post("/events", status_code=status.HTTP_201_CREATED)
async def admin_create_event(payload: EventCreateIn) -> dict[str, Any]:
    try:
        title = store.validate_title(payload.title)
        event_date = store.validate_event_date(payload.event_date)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    now = store.utcnow()
    with db() as conn:
        slug = store.new_slug(conn)
        cur = conn.execute(
            "INSERT INTO events (slug, title, event_date, auto_approve, uploads_paused, "
            "slideshow_seconds, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
            (
                slug,
                title,
                event_date,
                1 if payload.auto_approve else 0,
                config.SLIDESHOW_DEFAULT,
                now,
                now,
            ),
        )
        event = store.get_admin_event(conn, int(cur.lastrowid))
    assert event is not None
    return {"event": event}


@admin_router.get("/events/{event_id}")
def admin_get_event(event_id: int) -> dict[str, Any]:
    with db() as conn:
        event = store.get_admin_event(conn, event_id)
    if not event:
        raise HTTPException(status_code=404, detail="Event nicht gefunden.")
    return {"event": event}


@admin_router.patch("/events/{event_id}")
async def admin_update_event(event_id: int, payload: EventUpdateIn) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")

        title = row["title"]
        event_date = row["event_date"]
        auto_approve = row["auto_approve"]
        uploads_paused = row["uploads_paused"]
        slideshow_seconds = row["slideshow_seconds"]
        try:
            if payload.title is not None:
                title = store.validate_title(payload.title)
            if payload.event_date is not None:
                event_date = store.validate_event_date(payload.event_date)
            if payload.auto_approve is not None:
                auto_approve = 1 if payload.auto_approve else 0
            if payload.uploads_paused is not None:
                uploads_paused = 1 if payload.uploads_paused else 0
            if payload.slideshow_seconds is not None:
                slideshow_seconds = store.validate_slideshow(payload.slideshow_seconds)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        conn.execute(
            "UPDATE events SET title = ?, event_date = ?, auto_approve = ?, uploads_paused = ?, "
            "slideshow_seconds = ?, updated_at = ? WHERE id = ?",
            (
                title,
                event_date,
                auto_approve,
                uploads_paused,
                slideshow_seconds,
                store.utcnow(),
                event_id,
            ),
        )
        updated = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        event = store.get_admin_event(conn, event_id)

    assert updated is not None and event is not None
    await bus.publish(updated["slug"], {"type": "event_updated", "event": store.event_public_meta(updated)})
    return {"event": event}


@admin_router.delete("/events/{event_id}")
async def admin_delete_event(event_id: int) -> dict[str, bool]:
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")
        slug = row["slug"]
        conn.execute("DELETE FROM events WHERE id = ?", (event_id,))
    await bus.publish(slug, {"type": "event_deleted"})
    await run_in_threadpool(shutil.rmtree, config.uploads_dir() / str(event_id), True)
    return {"ok": True}


@admin_router.get("/events/{event_id}/photos")
def admin_list_photos(
    event_id: int,
    status_filter: Optional[str] = Query(
        default=None, alias="status", pattern="^(approved|pending)$"
    ),
) -> dict[str, Any]:
    with db() as conn:
        event = conn.execute("SELECT id FROM events WHERE id = ?", (event_id,)).fetchone()
        if not event:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")
        if status_filter:
            rows = conn.execute(
                "SELECT * FROM photos WHERE event_id = ? AND status = ? "
                "ORDER BY created_at DESC, id DESC",
                (event_id, status_filter),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM photos WHERE event_id = ? ORDER BY created_at DESC, id DESC",
                (event_id,),
            ).fetchall()
    return {"photos": [store.serialize_photo_admin(r) for r in rows]}


@admin_router.post("/events/{event_id}/photos/{photo_id}/approve")
async def admin_approve_photo(event_id: int, photo_id: int) -> dict[str, Any]:
    with db() as conn:
        event = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        photo = conn.execute(
            "SELECT * FROM photos WHERE id = ? AND event_id = ?", (photo_id, event_id)
        ).fetchone()
        if not event or not photo:
            raise HTTPException(status_code=404, detail="Foto nicht gefunden.")
        changed = photo["status"] != "approved"
        if changed:
            conn.execute("UPDATE photos SET status = 'approved' WHERE id = ?", (photo_id,))
            photo = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()
    assert photo is not None
    if changed:
        await bus.publish(
            event["slug"],
            {"type": "photo_added", "photo": store.serialize_photo_public(photo, event["slug"])},
        )
    return {"photo": store.serialize_photo_admin(photo)}


@admin_router.delete("/events/{event_id}/photos/{photo_id}")
async def admin_delete_photo(event_id: int, photo_id: int) -> dict[str, bool]:
    with db() as conn:
        row = conn.execute(
            "SELECT p.*, e.slug FROM photos p JOIN events e ON e.id = p.event_id "
            "WHERE p.id = ? AND p.event_id = ?",
            (photo_id, event_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Foto nicht gefunden.")
        conn.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
    images.remove_photo_files(event_id, row["file_id"])
    await bus.publish(row["slug"], {"type": "photo_removed", "photo_id": photo_id})
    return {"ok": True}


@admin_router.get("/events/{event_id}/zip")
def admin_download_zip(event_id: int, include_pending: bool = Query(default=True)):
    with db() as conn:
        event = conn.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        if not event:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")
        if include_pending:
            photos = conn.execute(
                "SELECT * FROM photos WHERE event_id = ? ORDER BY created_at ASC, id ASC",
                (event_id,),
            ).fetchall()
        else:
            photos = conn.execute(
                "SELECT * FROM photos WHERE event_id = ? AND status = 'approved' "
                "ORDER BY created_at ASC, id ASC",
                (event_id,),
            ).fetchall()
    if not photos:
        raise HTTPException(
            status_code=400,
            detail="Noch keine Fotos." if include_pending else "Noch keine freigegebenen Fotos.",
        )

    tmp = config.tmp_dir() / f"zip-{uuid.uuid4().hex}.zip"
    config.tmp_dir().mkdir(parents=True, exist_ok=True)
    written = 0
    used: set[str] = set()
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_STORED) as zf:
            for index, photo in enumerate(photos, start=1):
                path = images.full_path(event_id, photo["file_id"])
                if not path.is_file():
                    continue
                label = store.label_from_name(photo["guest_name"]) or "foto"
                arcname = f"{index:03d}_{label}.jpg"
                n = 2
                while arcname in used:
                    arcname = f"{index:03d}_{label}-{n}.jpg"
                    n += 1
                used.add(arcname)
                zf.write(path, arcname=arcname)
                written += 1
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    if written == 0:
        tmp.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Keine Fotodateien gefunden.")

    def _cleanup() -> None:
        tmp.unlink(missing_ok=True)

    return FileResponse(
        tmp,
        media_type="application/zip",
        filename=f"festwand-{event['slug']}-fotos.zip",
        background=BackgroundTask(_cleanup),
    )


def _admin_photo_file(photo_id: int, kind: str) -> FileResponse:
    with db() as conn:
        row = conn.execute("SELECT * FROM photos WHERE id = ?", (photo_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Foto nicht gefunden.")
    path = (
        images.full_path(row["event_id"], row["file_id"])
        if kind == "full"
        else images.thumb_path(row["event_id"], row["file_id"])
    )
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Bilddatei nicht gefunden.")
    return FileResponse(
        path,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@admin_router.get("/photos/{photo_id}/full.jpg")
def admin_photo_full(photo_id: int) -> FileResponse:
    return _admin_photo_file(photo_id, "full")


@admin_router.get("/photos/{photo_id}/thumb.jpg")
def admin_photo_thumb(photo_id: int) -> FileResponse:
    return _admin_photo_file(photo_id, "thumb")


app.include_router(admin_router)


# ── Öffentliche API ──────────────────────────────────────────────────────────
public_router = APIRouter(prefix="/api/public", tags=["public"])


def _get_public_event(slug: str) -> sqlite3.Row:
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE slug = ?", (slug,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Event nicht gefunden.")
    return row


@public_router.get("/events/{slug}")
def public_get_event(slug: str) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE slug = ?", (slug,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")
        return store.event_public(conn, row)


@public_router.get("/events/{slug}/photos")
def public_list_photos(slug: str) -> dict[str, Any]:
    with db() as conn:
        row = conn.execute("SELECT * FROM events WHERE slug = ?", (slug,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Event nicht gefunden.")
        data = store.event_public(conn, row)
    return {"photos": data["photos"]}


@public_router.post("/events/{slug}/photos", status_code=status.HTTP_201_CREATED)
async def public_upload_photo(
    slug: str,
    request: Request,
    file: UploadFile = File(...),
    guest_name: str = Form(default=""),
    caption: str = Form(default=""),
) -> dict[str, Any]:
    with db() as conn:
        event = conn.execute("SELECT * FROM events WHERE slug = ?", (slug,)).fetchone()
    if not event:
        raise HTTPException(status_code=404, detail="Event nicht gefunden.")
    if event["uploads_paused"]:
        raise HTTPException(status_code=423, detail="Uploads sind gerade pausiert. Schau gleich nochmal vorbei.")
    if not upload_limiter.allow(client_ip(request)):
        raise HTTPException(status_code=429, detail="Zu viele Uploads – bitte kurz warten.")

    chunks: list[bytes] = []
    total = 0
    try:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > config.MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail=f"Das Foto ist zu groß (max. {config.MAX_UPLOAD_BYTES // (1024 * 1024)} MB).",
                )
            chunks.append(chunk)
    finally:
        await file.close()
    if total == 0:
        raise HTTPException(status_code=400, detail="Die Datei ist leer.")

    data = b"".join(chunks)
    event_id = int(event["id"])
    file_id = uuid.uuid4().hex
    try:
        width, height = await run_in_threadpool(images.process_photo, data, event_id, file_id)
    except images.ImageTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except images.InvalidImage as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    name = store.clean_text(guest_name, 40) or None
    text = store.clean_text(caption, 140) or None
    original_name = store.clean_text(file.filename or "", 120) or None
    photo_status = "approved" if event["auto_approve"] else "pending"
    now = store.utcnow()
    try:
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO photos (event_id, file_id, original_name, guest_name, caption, "
                "status, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (event_id, file_id, original_name, name, text, photo_status, width, height, now),
            )
            photo = conn.execute("SELECT * FROM photos WHERE id = ?", (int(cur.lastrowid),)).fetchone()
    except sqlite3.IntegrityError as exc:
        # Event wurde während der Bildverarbeitung gelöscht.
        images.remove_photo_files(event_id, file_id)
        raise HTTPException(status_code=404, detail="Event nicht gefunden.") from exc
    except Exception:
        images.remove_photo_files(event_id, file_id)
        raise

    assert photo is not None
    if photo_status == "approved":
        await bus.publish(
            slug,
            {"type": "photo_added", "photo": store.serialize_photo_public(photo, slug)},
        )
        return {
            "status": "approved",
            "message": "Dein Foto ist an der Wand!",
            "photo": store.serialize_photo_public(photo, slug),
        }
    return {
        "status": "pending",
        "message": "Dein Foto wartet auf Freigabe.",
        "photo": None,
    }


def _public_photo_file(slug: str, photo_id: int, kind: str) -> FileResponse:
    with db() as conn:
        row = conn.execute(
            "SELECT p.* FROM photos p JOIN events e ON e.id = p.event_id "
            "WHERE p.id = ? AND e.slug = ? AND p.status = 'approved'",
            (photo_id, slug),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Foto nicht gefunden.")
    path = (
        images.full_path(row["event_id"], row["file_id"])
        if kind == "full"
        else images.thumb_path(row["event_id"], row["file_id"])
    )
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Bilddatei nicht gefunden.")
    return FileResponse(
        path,
        media_type="image/jpeg",
        # Nicht jahrelang unveränderlich cachen: gelöschte Fotos verschwinden so
        # spätestens nach Ablauf der kurzen Frist auch aus Browser-Caches.
        headers={"Cache-Control": "private, max-age=300"},
    )


@public_router.get("/events/{slug}/photos/{photo_id}/full.jpg")
def public_photo_full(slug: str, photo_id: int) -> FileResponse:
    return _public_photo_file(slug, photo_id, "full")


@public_router.get("/events/{slug}/photos/{photo_id}/thumb.jpg")
def public_photo_thumb(slug: str, photo_id: int) -> FileResponse:
    return _public_photo_file(slug, photo_id, "thumb")


@public_router.get("/events/{slug}/stream")
async def public_event_stream(slug: str, request: Request) -> StreamingResponse:
    with db() as conn:
        exists = conn.execute("SELECT 1 FROM events WHERE slug = ?", (slug,)).fetchone()
    if not exists:
        raise HTTPException(status_code=404, detail="Event nicht gefunden.")

    queue = bus.subscribe(slug)

    async def event_generator():
        try:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    continue
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                if payload.get("type") == "event_deleted":
                    break
        finally:
            bus.unsubscribe(slug, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


app.include_router(public_router)


# ── Frontend (gebautes Vite-dist) ────────────────────────────────────────────
def _safe_dist_file(rel: str) -> Optional[Any]:
    base = config.web_dist()
    if not base.is_dir():
        return None
    target = (base / rel).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    return target if target.is_file() else None


_ASSET_CACHE = "public, max-age=31536000, immutable"
_NO_CACHE = "no-cache, no-store, must-revalidate"


@app.get("/manifest.webmanifest")
def manifest_file():
    path = _safe_dist_file("manifest.webmanifest")
    if not path:
        raise HTTPException(status_code=404, detail="Manifest nicht gefunden.")
    return FileResponse(
        path,
        media_type="application/manifest+json",
        headers={"Cache-Control": _NO_CACHE},
    )


@app.get("/sw.js")
def service_worker_file():
    path = _safe_dist_file("sw.js")
    if not path:
        raise HTTPException(status_code=404, detail="Service Worker nicht gefunden.")
    return FileResponse(
        path,
        media_type="text/javascript",
        headers={"Cache-Control": _NO_CACHE, "Service-Worker-Allowed": "/"},
    )


@app.get("/icons/{filename}")
def icon_file(filename: str):
    if not re.fullmatch(r"[A-Za-z0-9._-]+", filename):
        raise HTTPException(status_code=404, detail="Icon nicht gefunden.")
    path = _safe_dist_file(f"icons/{filename}")
    if not path:
        raise HTTPException(status_code=404, detail="Icon nicht gefunden.")
    media = "image/png" if filename.endswith(".png") else "image/svg+xml" if filename.endswith(".svg") else None
    return FileResponse(
        path,
        media_type=media,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/assets/{asset_path:path}")
def asset_file(asset_path: str):
    path = _safe_dist_file(f"assets/{asset_path}")
    if not path:
        raise HTTPException(status_code=404, detail="Asset nicht gefunden.")
    return FileResponse(path, headers={"Cache-Control": _ASSET_CACHE})


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
def spa_fallback(full_path: str):
    if full_path.startswith("api/") or full_path == "health":
        raise HTTPException(status_code=404, detail="Nicht gefunden.")
    if full_path:
        direct = _safe_dist_file(full_path)
        if direct is not None:
            return FileResponse(direct, headers={"Cache-Control": _NO_CACHE})
        if "." in full_path.rsplit("/", 1)[-1]:
            raise HTTPException(status_code=404, detail="Datei nicht gefunden.")
    index = _safe_dist_file("index.html")
    if not index:
        raise HTTPException(
            status_code=503,
            detail="Frontend ist noch nicht gebaut (web/dist fehlt).",
        )
    return FileResponse(
        index,
        media_type="text/html; charset=utf-8",
        headers={"Cache-Control": _NO_CACHE},
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        headers=exc.headers,
    )
