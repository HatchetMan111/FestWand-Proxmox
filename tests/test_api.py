import io
import zipfile
from pathlib import Path

from PIL import Image

from conftest import create_event, make_png, upload


def test_health_and_missing_api(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["app"] == "festwand"
    assert client.get("/api/gibtsnicht").status_code == 404
    assert client.get("/api/admin/events").status_code == 401


def test_auth_login_logout(client):
    assert client.get("/api/auth/me").json() == {"authenticated": False}
    assert client.post("/api/auth/login", json={"password": "falsch"}).status_code == 401
    r = client.post("/api/auth/login", json={"password": "test-passwort"})
    assert r.status_code == 200
    assert "fw_session" in client.cookies
    assert client.get("/api/auth/me").json() == {"authenticated": True}
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").json() == {"authenticated": False}
    assert client.get("/api/admin/events").status_code == 401


def test_event_crud_and_validation(admin_client):
    event = create_event(admin_client)
    assert len(event["slug"]) == 8
    assert event["title"] == "Sommerfest im Hof"
    assert event["auto_approve"] is True and event["uploads_paused"] is False
    assert event["slideshow_seconds"] == 7
    assert event["photo_count"] == 0 and event["cover_url"] is None

    listed = admin_client.get("/api/admin/events").json()["events"]
    assert [e["id"] for e in listed] == [event["id"]]

    r = admin_client.patch(
        f"/api/admin/events/{event['id']}",
        json={
            "title": "  Sommerfest  2026 ",
            "auto_approve": False,
            "uploads_paused": True,
            "slideshow_seconds": 12,
        },
    )
    assert r.status_code == 200
    updated = r.json()["event"]
    assert updated["title"] == "Sommerfest 2026"
    assert updated["auto_approve"] is False and updated["uploads_paused"] is True
    assert updated["slideshow_seconds"] == 12

    assert admin_client.patch(
        f"/api/admin/events/{event['id']}", json={"slideshow_seconds": 2}
    ).status_code == 400
    assert admin_client.patch(
        f"/api/admin/events/{event['id']}", json={"title": "   "}
    ).status_code == 400
    assert admin_client.patch(
        f"/api/admin/events/{event['id']}", json={"event_date": "18.07.2026"}
    ).status_code == 400
    assert admin_client.post("/api/admin/events", json={"title": ""}).status_code == 400
    assert admin_client.get("/api/admin/events/99999").status_code == 404

    assert admin_client.delete(f"/api/admin/events/{event['id']}").status_code == 200
    assert admin_client.get(f"/api/admin/events/{event['id']}").status_code == 404
    assert admin_client.get(f"/api/public/events/{event['slug']}").status_code == 404


def test_upload_auto_approve_public_flow(admin_client):
    event = create_event(admin_client)
    slug = event["slug"]
    r = upload(admin_client, slug)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "approved"
    assert body["photo"]["guest_name"] == "Anna"
    assert body["photo"]["caption"] == "Schöner Abend"

    public = admin_client.get(f"/api/public/events/{slug}").json()
    assert public["title"] == "Sommerfest im Hof"
    assert len(public["photos"]) == 1
    photo = public["photos"][0]
    full = admin_client.get(photo["full_url"])
    assert full.status_code == 200 and full.headers["content-type"] == "image/jpeg"
    assert full.headers["cache-control"] == "private, max-age=300"
    thumb = admin_client.get(photo["thumb_url"])
    assert thumb.status_code == 200
    with Image.open(io.BytesIO(full.content)) as im:
        assert im.size == (640, 420)

    detail = admin_client.get(f"/api/admin/events/{event['id']}").json()["event"]
    assert detail["photo_count"] == 1 and detail["approved_count"] == 1
    assert detail["cover_url"].endswith("/thumb.jpg")
    photos = admin_client.get(f"/api/admin/events/{event['id']}/photos").json()["photos"]
    assert len(photos) == 1 and photos[0]["status"] == "approved"
    assert admin_client.get(photos[0]["full_url"]).status_code == 200
    assert admin_client.get(photos[0]["thumb_url"]).status_code == 200


def test_upload_pending_moderation_and_delete(admin_client):
    event = create_event(admin_client, title="Hochzeit", auto_approve=False)
    slug = event["slug"]
    r = upload(admin_client, slug)
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "pending" and body["photo"] is None
    assert admin_client.get(f"/api/public/events/{slug}").json()["photos"] == []

    admin_photos = admin_client.get(f"/api/admin/events/{event['id']}/photos").json()["photos"]
    assert len(admin_photos) == 1 and admin_photos[0]["status"] == "pending"
    pid = admin_photos[0]["id"]
    # Vorschau für Admin erlaubt, öffentlich nicht.
    assert admin_client.get(admin_photos[0]["thumb_url"]).status_code == 200
    assert admin_client.get(f"/api/public/events/{slug}/photos/{pid}/thumb.jpg").status_code == 404

    r = admin_client.post(f"/api/admin/events/{event['id']}/photos/{pid}/approve")
    assert r.status_code == 200 and r.json()["photo"]["status"] == "approved"
    assert len(admin_client.get(f"/api/public/events/{slug}").json()["photos"]) == 1
    assert admin_client.get(f"/api/public/events/{slug}/photos/{pid}/full.jpg").status_code == 200

    # Idempotentes Freigeben
    assert admin_client.post(f"/api/admin/events/{event['id']}/photos/{pid}/approve").status_code == 200

    # Zweites Foto bleibt pending und wird abgelehnt/gelöscht
    r2 = upload(admin_client, slug, name="Ben")
    assert r2.json()["status"] == "pending"
    pid2 = admin_client.get(f"/api/admin/events/{event['id']}/photos").json()["photos"][0]["id"]
    assert admin_client.delete(f"/api/admin/events/{event['id']}/photos/{pid2}").status_code == 200
    assert admin_client.get(f"/api/admin/photos/{pid2}/thumb.jpg").status_code == 404

    detail = admin_client.get(f"/api/admin/events/{event['id']}").json()["event"]
    assert detail["photo_count"] == 1 and detail["pending_count"] == 0


def test_uploads_paused_and_invalid_image(admin_client, monkeypatch):
    event = create_event(admin_client)
    slug = event["slug"]
    admin_client.patch(f"/api/admin/events/{event['id']}", json={"uploads_paused": True})
    r = upload(admin_client, slug)
    assert r.status_code == 423
    assert "pausiert" in r.json()["detail"]

    admin_client.patch(f"/api/admin/events/{event['id']}", json={"uploads_paused": False})
    r = upload(admin_client, slug, data=b"das ist kein bild")
    assert r.status_code == 400
    assert "kein gültiges Bild" in r.json()["detail"]
    r = upload(admin_client, slug, data=b"")
    assert r.status_code in (400, 422)

    from app import config
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 100)
    r = upload(admin_client, slug, data=make_png())
    assert r.status_code == 413
    assert "zu groß" in r.json()["detail"]


def test_exif_orientation_and_metadata_stripped(admin_client):
    event = create_event(admin_client)
    r = upload(admin_client, event["slug"], data=make_png(400, 200, exif_orientation=6))
    assert r.status_code == 201
    photo = r.json()["photo"]
    full = admin_client.get(photo["full_url"])
    with Image.open(io.BytesIO(full.content)) as im:
        assert im.size == (200, 400)
        assert len(im.getexif()) == 0
    # Thumbnail ebenfalls gedreht
    thumb = admin_client.get(photo["thumb_url"])
    with Image.open(io.BytesIO(thumb.content)) as im:
        assert im.size == (200, 400)


def test_zip_only_approved_and_cleanup(admin_client):
    event = create_event(admin_client, title="ZIP Test")
    slug = event["slug"]
    assert admin_client.get(f"/api/admin/events/{event['id']}/zip").status_code == 400

    p1 = upload(admin_client, slug, name="Anna", data=make_png(color=(255, 0, 0))).json()["photo"]
    upload(admin_client, slug, name="Ben", data=make_png(color=(0, 255, 0)))
    r = admin_client.get(f"/api/admin/events/{event['id']}/zip")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/zip"
    assert "attachment" in r.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        names = zf.namelist()
        assert names == ["001_anna.jpg", "002_ben.jpg"]
        assert len(zf.read(names[0])) > 100
    # Temp-Zip wird nach dem Download aufgeräumt
    from app import config
    assert list(config.tmp_dir().glob("zip-*.zip")) == []

    # Nach Freigabe-Modus: pending wird standardmäßig mit exportiert,
    # mit ?include_pending=false nur die freigegebenen Fotos.
    admin_client.patch(f"/api/admin/events/{event['id']}", json={"auto_approve": False})
    upload(admin_client, slug, name="Clara")
    r = admin_client.get(f"/api/admin/events/{event['id']}/zip")
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        names = zf.namelist()
        assert names == ["001_anna.jpg", "002_ben.jpg", "003_clara.jpg"]
    r = admin_client.get(f"/api/admin/events/{event['id']}/zip?include_pending=false")
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        assert zf.namelist() == ["001_anna.jpg", "002_ben.jpg"]
    assert p1["id"]

    # Auch ein Event nur mit wartenden Fotos liefert ein ZIP.
    only_pending = create_event(admin_client, title="Nur wartend", auto_approve=False)
    upload(admin_client, only_pending["slug"], name="Dora")
    r = admin_client.get(f"/api/admin/events/{only_pending['id']}/zip")
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        assert zf.namelist() == ["001_dora.jpg"]


def test_delete_event_removes_files(admin_client):
    from app import config
    event = create_event(admin_client)
    upload(admin_client, event["slug"])
    assert (config.uploads_dir() / str(event["id"])).is_dir()
    assert admin_client.delete(f"/api/admin/events/{event['id']}").status_code == 200
    assert not (config.uploads_dir() / str(event["id"])).exists()


def test_spa_and_pwa_static_serving(client, tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "icons").mkdir()
    (dist / "index.html").write_text("<!doctype html><title>FestWand</title>", encoding="utf-8")
    (dist / "manifest.webmanifest").write_text('{"name":"FestWand"}', encoding="utf-8")
    (dist / "sw.js").write_text("// sw", encoding="utf-8")
    (dist / "assets" / "app-abc.js").write_text("console.log(1)", encoding="utf-8")
    (dist / "icons" / "icon-192.png").write_bytes(make_png(192, 192))
    monkeypatch.setenv("FESTWAND_WEB_DIST", str(dist))

    r = client.get("/")
    assert r.status_code == 200 and "FestWand" in r.text
    assert r.headers["cache-control"].startswith("no-cache")
    assert "default-src 'self'" in r.headers["content-security-policy"]
    assert "camera=()" in r.headers["permissions-policy"]
    assert client.get("/admin/events/1").status_code == 200
    assert client.get("/wall/abc12345").text.startswith("<!doctype html>")
    assert client.get("/assets/app-abc.js").headers["cache-control"].endswith("immutable")
    m = client.get("/manifest.webmanifest")
    assert m.status_code == 200 and m.headers["content-type"].startswith("application/manifest+json")
    s = client.get("/sw.js")
    assert s.status_code == 200 and s.headers["cache-control"].startswith("no-cache")
    assert "javascript" in s.headers["content-type"]
    assert client.get("/icons/icon-192.png").status_code == 200
    assert client.get("/icons/evil.svg").status_code == 404
    assert client.get("/icons/..%2Findex.html").status_code in (404, 200)
    assert client.get("/api/foo").status_code == 404
    assert client.get("/foo.js").status_code == 404
    assert client.get("/health").json()["status"] == "ok"


def test_pixel_limit_is_enforced_before_decode(admin_client, monkeypatch):
    from app import config

    event = create_event(admin_client, title="Pixel Limit")
    # 640×420 = 268.800 Pixel > 1.000 → muss als 413 abgelehnt werden.
    monkeypatch.setattr(config, "MAX_IMAGE_PIXELS", 1_000)
    r = upload(admin_client, event["slug"], data=make_png())
    assert r.status_code == 413
    assert "zu viele Pixel" in r.json()["detail"]


def test_icc_profile_is_preserved(admin_client):
    from PIL import ImageCms

    icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    img = Image.new("RGB", (640, 420), (240, 120, 60))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", icc_profile=icc)
    event = create_event(admin_client, title="Farbprofil")
    r = upload(admin_client, event["slug"], data=buf.getvalue())
    assert r.status_code == 201, r.text
    photo = r.json()["photo"]
    with Image.open(io.BytesIO(admin_client.get(photo["full_url"]).content)) as im:
        assert im.info.get("icc_profile") == icc
        assert len(im.getexif()) == 0
    with Image.open(io.BytesIO(admin_client.get(photo["thumb_url"]).content)) as im:
        assert im.info.get("icc_profile") == icc


def test_upload_fields_are_sanitized(admin_client):
    event = create_event(admin_client, title="Textpflege")
    r = upload(
        admin_client,
        event["slug"],
        name="An\u202ena\x07",
        caption="Zeile1\nZeile2\u2066 ende",
    )
    assert r.status_code == 201
    photo = r.json()["photo"]
    assert photo["guest_name"] == "Anna"
    assert photo["caption"] == "Zeile1 Zeile2 ende"


def test_session_invalidated_when_admin_password_changes(admin_client, monkeypatch):
    assert admin_client.get("/api/auth/me").json() == {"authenticated": True}
    monkeypatch.setenv("FESTWAND_ADMIN_PASSWORD", "neues-passwort-123")
    assert admin_client.get("/api/auth/me").json() == {"authenticated": False}
    assert admin_client.get("/api/admin/events").status_code == 401
    assert admin_client.post("/api/auth/login", json={"password": "test-passwort"}).status_code == 401
    assert admin_client.post(
        "/api/auth/login", json={"password": "neues-passwort-123"}
    ).status_code == 200
    assert admin_client.get("/api/auth/me").json() == {"authenticated": True}


def test_upload_content_length_guard(admin_client, monkeypatch):
    from app import config

    event = create_event(admin_client, title="Body Guard")
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 100)
    # 300 KB Body liegt über MAX_UPLOAD_BYTES + 256 KB Multipart-Slack → 413
    # schon in der Middleware, bevor der Multipart-Parser ihn spoolt.
    r = admin_client.post(
        f"/api/public/events/{event['slug']}/photos",
        content=b"x" * (300 * 1024),
        headers={"content-type": "multipart/form-data; boundary=abc"},
    )
    assert r.status_code == 413
    assert "zu groß" in r.json()["detail"]
    assert r.headers["x-content-type-options"] == "nosniff"


def test_stale_zip_temp_files_are_cleaned(admin_client):
    import os
    import time as time_mod

    from app import config
    from app.main import _cleanup_stale_tmp

    config.tmp_dir().mkdir(parents=True, exist_ok=True)
    stale = config.tmp_dir() / "zip-stale.zip"
    fresh = config.tmp_dir() / "zip-fresh.zip"
    stale.write_bytes(b"alt")
    fresh.write_bytes(b"neu")
    old = time_mod.time() - 7200
    os.utime(stale, (old, old))
    _cleanup_stale_tmp()
    assert not stale.exists()
    assert fresh.exists()
    fresh.unlink()
