import io
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def make_png(width: int = 640, height: int = 420, color=(240, 120, 60), exif_orientation=None) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    if exif_orientation is not None:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        exif[0x010F] = "TestCamera"
        img.save(buf, format="JPEG", exif=exif)
    else:
        img.save(buf, format="PNG")
    return buf.getvalue()


def make_heic_like_jpeg() -> bytes:
    return make_png(320, 240, (30, 120, 200))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("FESTWAND_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("FESTWAND_ADMIN_PASSWORD", "test-passwort")
    monkeypatch.setenv("FESTWAND_SESSION_SECRET", "test-secret")
    monkeypatch.delenv("FESTWAND_WEB_DIST", raising=False)
    from app import main as main_mod
    from app.main import app

    main_mod.upload_limiter._hits.clear()
    main_mod.login_limiter._hits.clear()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def admin_client(client):
    r = client.post("/api/auth/login", json={"password": "test-passwort"})
    assert r.status_code == 200
    return client


def create_event(client, title="Sommerfest im Hof", event_date="2026-07-18", auto_approve=True):
    r = client.post(
        "/api/admin/events",
        json={"title": title, "event_date": event_date, "auto_approve": auto_approve},
    )
    assert r.status_code == 201, r.text
    return r.json()["event"]


def upload(client, slug, data=None, name="Anna", caption="Schöner Abend"):
    return client.post(
        f"/api/public/events/{slug}/photos",
        files={"file": ("foto.jpg", make_png() if data is None else data, "image/jpeg")},
        data={"guest_name": name, "caption": caption},
    )
