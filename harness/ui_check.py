#!/usr/bin/env python3
"""FestWand UI-/PWA-/Funktions-QA mit Playwright.

Beispiele:
  python3 harness/ui_check.py --base-url http://127.0.0.1:8799 --password test-passwort
  python3 harness/ui_check.py --base-url http://localhost:18799 --password ... --screens-dir /tmp/shots

Prüft:
  - Mobile 320–430 px: kein horizontales Scrollen, Inputs >= 16 px, Touch-Ziele >= 40 px
  - Desktop/Tablet 768–1920 px: kein horizontales Scrollen, Fokus sichtbar, Hover vorhanden
  - PWA: Manifest, Icons, Meta-Tags, Service Worker + Offline (auf localhost/HTTPS)
  - Funktion: Admin-Login, Event anlegen, Gast-Upload, Live-Wand per SSE,
    Slideshow, Tastatursteuerung, Moderation, Upload-Pause, Aufräumen
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.parse
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
SAMPLE = HERE / "sample.jpg"
SAMPLE2 = HERE / "sample2.jpg"


class QA:
    def __init__(self, verbose: bool = False) -> None:
        self.verbose = verbose
        self.total_pass = 0
        self.total_fail = 0
        self.failures: list[str] = []
        self.section_name = ""
        self.section_pass = 0
        self.section_fail = 0

    def section(self, name: str) -> None:
        self._flush()
        self.section_name = name
        self.section_pass = 0
        self.section_fail = 0
        if self.verbose:
            print(f"\n== {name} ==")

    def _flush(self) -> None:
        if not self.section_name:
            return
        total = self.section_pass + self.section_fail
        status = "OK" if self.section_fail == 0 else "FEHLER"
        print(f"[{status}] {self.section_name}: {self.section_pass}/{total} grün")
        self.section_name = ""

    def check(self, condition: bool, name: str, detail: str = "") -> bool:
        if condition:
            self.section_pass += 1
            self.total_pass += 1
            if self.verbose:
                print(f"  PASS {name}")
        else:
            self.section_fail += 1
            self.total_fail += 1
            msg = f"{self.section_name}: {name}" + (f" – {detail}" if detail else "")
            self.failures.append(msg)
            print(f"  FAIL {name}" + (f": {detail}" if detail else ""))
        return bool(condition)

    def finish(self) -> int:
        self._flush()
        print(f"\nERGEBNIS: {self.total_pass}/{self.total_pass + self.total_fail} Prüfungen grün")
        if self.failures:
            print("Fehlgeschlagen:")
            for item in self.failures:
                print(f"  - {item}")
        return 1 if self.total_fail else 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="FestWand UI/PWA-QA")
    parser.add_argument("--base-url", default="http://127.0.0.1:8799")
    parser.add_argument("--password", default="test-passwort")
    parser.add_argument("--screens-dir", default="")
    parser.add_argument("--verbose", action="store_true")
    parser.add_argument("--skip-functional", action="store_true")
    parser.add_argument("--skip-viewports", action="store_true")
    parser.add_argument("--skip-pwa", action="store_true")
    parser.add_argument("--report", default="")
    return parser.parse_args()


def attach_error_collectors(page):
    errors: list[str] = []

    def on_pageerror(exc):
        errors.append(f"pageerror: {exc}")

    def on_console(message):
        if message.type == "error":
            text = message.text
            # Offline-/Navigationsabbrüche sind erwartbar; HTTP-Fehler prüft der Response-Listener.
            if "Failed to load resource" in text and (
                "ERR_INTERNET_DISCONNECTED" in text
                or "ERR_FAILED" in text
                or "ERR_ABORTED" in text
                or "favicon" in text
            ):
                return
            errors.append(f"console: {text}")

    def on_response(response):
        status = response.status
        url = response.url
        if status >= 400 and "/api/public/events/" not in url and "/stream" not in url:
            errors.append(f"HTTP {status}: {url}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)
    page.on("response", on_response)
    return errors


def overflow_report(page):
    return page.evaluate(
        """() => {
        const inner = window.innerWidth;
        const scrollWidth = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
        window.scrollTo(200, 0);
        const scrollX = window.scrollX;
        window.scrollTo(0, 0);
        const bad = [];
        if (scrollWidth > inner + 1) {
            const allowed = (el) => el.closest('.tabs, .copy-field, .tabs, .tabs, .tabs');
            for (const el of document.querySelectorAll('body *')) {
                const rect = el.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0) continue;
                if (rect.right <= inner + 1 && rect.left >= -1) continue;
                if (allowed(el)) continue;
                const style = getComputedStyle(el);
                if (style.position === 'fixed') continue;
                bad.push({
                    tag: el.tagName,
                    cls: String(el.className || '').slice(0, 70),
                    left: Math.round(rect.left),
                    right: Math.round(rect.right),
                });
                if (bad.length >= 6) break;
            }
        }
        const html = getComputedStyle(document.documentElement);
        const body = getComputedStyle(document.body);
        return {
            inner, scrollWidth, scrollX,
            overflowX: html.overflowX || body.overflowX,
            overscrollX: html.overscrollBehaviorX || body.overscrollBehaviorX,
            bad,
        };
    }"""
    )


def input_font_report(page):
    return page.evaluate(
        """() => {
        const out = [];
        for (const el of document.querySelectorAll('input, select, textarea')) {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (rect.width === 0 || rect.height === 0 || style.display === 'none' || style.visibility === 'hidden') continue;
            if (parseFloat(style.fontSize) < 16) {
                out.push({ tag: el.tagName, type: el.type, id: el.id, fontSize: style.fontSize });
            }
        }
        return out;
    }"""
    )


def touch_target_report(page):
    return page.evaluate(
        """() => {
        const out = [];
        const selector = [
            'button', '.btn', '.icon-btn', '.tab', '.filter-pill', '.switch',
            '.admin-nav-item', '.guest-photo', '.photo-tile__open',
            '.guest-footer__brand', '.event-card__title', '.logo',
        ].join(',');
        for (const el of document.querySelectorAll(selector)) {
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            if (rect.width === 0 || rect.height === 0 || style.display === 'none' || style.visibility === 'hidden') continue;
            if (el.closest('.sr-only')) continue;
            if (rect.height < 39.5) {
                out.push({
                    tag: el.tagName,
                    cls: String(el.className || '').slice(0, 50),
                    label: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 28),
                    height: Math.round(rect.height),
                });
            }
        }
        return out.slice(0, 10);
    }"""
    )


def wait_route_ready(page, route_name: str) -> None:
    selectors = {
        "landing": ".landing-hero",
        "login": "#admin-password",
        "admin": ".page-head",
        "event": ".event-head, .state-card",
        "guest": ".guest-intro, .guest-state-card",
        "wall": ".wall",
        "poster": ".poster, .state-card",
    }
    page.wait_for_selector(selectors[route_name], timeout=12000)
    page.wait_for_timeout(180)


def take_screen(page, screens_dir: Path | None, name: str) -> None:
    if not screens_dir:
        return
    screens_dir.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(screens_dir / f"{name}.png"), full_page=False)


def run_viewport_checks(qa: QA, browser, base: str, password: str, event: dict, screens_dir: Path | None) -> None:
    mobile_widths = [320, 360, 375, 390, 414, 430]
    desktop_widths = [768, 1024, 1280, 1440, 1920]
    slug = event["slug"]
    routes = [
        ("landing", "/"),
        ("login", "/admin/login"),
        ("guest", f"/e/{slug}"),
        ("wall", f"/wall/{slug}"),
        ("poster", f"/poster/{slug}"),
        ("admin", "/admin"),
        ("event", f"/admin/events/{event['id']}"),
    ]
    screenshot_widths = {320, 390, 768, 1440}
    screenshot_routes = {"landing", "guest", "wall", "poster", "admin", "event", "login"}

    for width in mobile_widths + desktop_widths:
        mobile = width < 768
        qa.section(f"Viewport {width}px ({'mobil' if mobile else 'desktop'})")
        ctx = browser.new_context(
            viewport={"width": width, "height": 844 if mobile else 900},
            is_mobile=mobile,
            has_touch=mobile,
            device_scale_factor=2 if mobile else 1,
        )
        page = ctx.new_page()
        errors = attach_error_collectors(page)
        try:
            # Login-Seite ohne Cookie prüfen
            page.goto(base + "/admin/login", wait_until="load")
            wait_route_ready(page, "login")
            for route_name, path in routes:
                if route_name == "login":
                    pass
                else:
                    page.goto(base + path, wait_until="load")
                    wait_route_ready(page, route_name)
                overflow = overflow_report(page)
                qa.check(
                    overflow["scrollWidth"] <= overflow["inner"] + 1 and overflow["scrollX"] == 0,
                    f"{route_name}: kein horizontales Scrollen",
                    f"scrollWidth={overflow['scrollWidth']} inner={overflow['inner']} scrollX={overflow['scrollX']} bad={overflow['bad']}",
                )
                if mobile:
                    qa.check(overflow["overflowX"] == "clip", f"{route_name}: overflow-x clip")
                    qa.check(overflow["overscrollX"] == "none", f"{route_name}: overscroll-behavior-x none")
                    fonts = input_font_report(page)
                    qa.check(not fonts, f"{route_name}: Inputs >= 16px", str(fonts))
                    touch = touch_target_report(page)
                    qa.check(not touch, f"{route_name}: Touch-Ziele >= 40px", str(touch))
                if screens_dir and width in screenshot_widths and route_name in screenshot_routes:
                    if route_name in {"landing", "guest", "wall", "poster"} or (
                        route_name in {"admin", "event", "login"} and width in {390, 1440}
                    ):
                        page.wait_for_timeout(250)
                        take_screen(page, screens_dir, f"{route_name}-{width}")
                # Jetzt für Admin-Routen einloggen
                if route_name == "login":
                    login_response = ctx.request.post(
                        base + "/api/auth/login", data={"password": password}
                    )
                    qa.check(login_response.ok, f"API-Login für Admin-Ansichten ({width}px)")
            qa.check(not errors, f"keine JS-/Asset-Fehler bei {width}px", "; ".join(errors[:4]))
        except Exception as exc:  # noqa: BLE001
            qa.check(False, f"Viewport {width}px ohne Exception", f"{type(exc).__name__}: {exc}")
        finally:
            ctx.close()


def run_interaction_checks(qa: QA, browser, base: str, password: str) -> None:
    qa.section("Desktop-Interaktion (Fokus, Hover)")
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    errors = attach_error_collectors(page)
    try:
        page.goto(base + "/", wait_until="load")
        page.wait_for_selector(".landing-hero")
        page.keyboard.press("Tab")
        focus = page.evaluate(
            """() => {
            const el = document.activeElement;
            const style = getComputedStyle(el);
            return {
                tag: el ? el.tagName : null,
                focusVisible: el ? el.matches(':focus-visible') : false,
                outlineWidth: parseFloat(style.outlineWidth || '0'),
                outlineStyle: style.outlineStyle,
            };
        }"""
        )
        qa.check(
            focus["focusVisible"] and (focus["outlineWidth"] >= 2 or focus["outlineStyle"] != "none"),
            "Tastaturfokus sichtbar",
            str(focus),
        )
        button = page.locator(".landing-cta .btn--accent").first
        before = button.evaluate("el => getComputedStyle(el).backgroundColor")
        button.hover()
        page.wait_for_timeout(320)
        after = button.evaluate("el => getComputedStyle(el).backgroundColor")
        qa.check(before != after, "Hover-Zustand auf Primär-Button", f"{before} -> {after}")
        qa.check(not errors, "keine JS-Fehler auf Landing", "; ".join(errors[:3]))
    finally:
        ctx.close()


def run_pwa_checks(qa: QA, browser, base: str, slug: str, screens_dir: Path | None) -> None:
    qa.section("PWA-Bausteine, Service Worker & Offline")
    parsed = urllib.parse.urlparse(base)
    secure_context = parsed.scheme == "https" or parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errors = attach_error_collectors(page)
    try:
        page.goto(base + "/", wait_until="load")
        page.wait_for_selector(".landing-hero")
        manifest_href = page.locator('link[rel="manifest"]').get_attribute("href")
        qa.check(bool(manifest_href), "Manifest ist verlinkt")
        meta = page.evaluate(
            """() => ({
            viewport: document.querySelector('meta[name="viewport"]')?.content || '',
            theme: document.querySelector('meta[name="theme-color"]')?.content || '',
            appleCapable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content || '',
            appleStatus: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.content || '',
            appleTitle: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content || '',
            appleIcon: document.querySelector('link[rel="apple-touch-icon"]')?.href || '',
        })"""
        )
        qa.check("viewport-fit=cover" in meta["viewport"], "viewport-fit=cover")
        qa.check(bool(meta["theme"]), "theme-color")
        qa.check(meta["appleCapable"] == "yes", "apple-mobile-web-app-capable")
        qa.check(bool(meta["appleTitle"]), "apple-mobile-web-app-title")
        qa.check(bool(meta["appleIcon"]), "apple-touch-icon verlinkt")

        manifest = page.evaluate(
            """async (href) => {
            const res = await fetch(href);
            const data = await res.json();
            return { status: res.status, type: res.headers.get('content-type') || '', data };
        }""",
            manifest_href,
        )
        m = manifest["data"]
        qa.check(manifest["status"] == 200, "Manifest HTTP 200")
        qa.check(
            all(m.get(key) for key in ("name", "short_name", "start_url", "theme_color", "background_color")),
            "Manifest Pflichtfelder",
            str({k: m.get(k) for k in ("name", "short_name", "start_url")}),
        )
        qa.check(m.get("display") == "standalone", "Manifest display=standalone")
        icons = m.get("icons") or []
        sizes = {icon.get("sizes") for icon in icons}
        purposes = {icon.get("purpose", "any") for icon in icons}
        qa.check("192x192" in sizes and "512x512" in sizes, "Manifest Icons 192 + 512")
        qa.check("maskable" in purposes, "Manifest maskable Icon")

        icon_checks = page.evaluate(
            """async () => {
            const out = {};
            const load = (src) => new Promise((resolve) => {
                const img = new Image();
                img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
                img.onerror = () => resolve({ ok: false, w: 0, h: 0 });
                img.src = src;
            });
            const list = [
                ['icon192', '/icons/icon-192.png', 192],
                ['icon512', '/icons/icon-512.png', 512],
                ['maskable', '/icons/icon-maskable-512.png', 512],
                ['apple', '/icons/apple-touch-icon-180.png', 180],
                ['favicon', '/favicon.svg', 0],
            ];
            for (const [name, src, expect] of list) {
                const res = await fetch(src);
                const loaded = await load(src);
                out[name] = { status: res.status, expect, ...loaded };
            }
            return out;
        }"""
        )
        for name, info in icon_checks.items():
            qa.check(info["status"] == 200 and info["ok"], f"Icon {name} lädt", str(info))
            if info["expect"]:
                qa.check(
                    info["w"] == info["expect"] and info["h"] == info["expect"],
                    f"Icon {name} hat {info['expect']}px",
                    f"{info['w']}x{info['h']}",
                )
        sw_res = page.evaluate(
            """async () => {
            const res = await fetch('/sw.js');
            return { status: res.status, type: res.headers.get('content-type') || '' };
        }"""
        )
        qa.check(sw_res["status"] == 200 and "javascript" in sw_res["type"], "sw.js HTTP 200 + JS", str(sw_res))

        if not secure_context:
            qa.check(True, "Service Worker/Offline im LAN-HTTP übersprungen (kein Secure Context)")
            page.goto(base + f"/e/{slug}", wait_until="load")
            page.wait_for_selector(".guest-intro, .guest-state-card")
            qa.check(not errors, "keine JS-Fehler (PWA-Basis)", "; ".join(errors[:3]))
            return

        sw = page.evaluate(
            """async () => {
            const reg = await navigator.serviceWorker.ready;
            return { active: !!reg.active, scope: reg.scope, caches: await caches.keys() };
        }"""
        )
        qa.check(sw["active"], "Service Worker aktiv", str(sw))
        qa.check(any(key.startswith("festwand-shell-") for key in sw["caches"]), "App-Shell-Cache vorhanden", str(sw["caches"]))

        page.goto(base + f"/e/{slug}", wait_until="load")
        page.wait_for_selector(".guest-intro")
        if not page.evaluate("!!navigator.serviceWorker.controller"):
            page.reload(wait_until="load")
            page.wait_for_selector(".guest-intro")
        qa.check(page.evaluate("!!navigator.serviceWorker.controller"), "Seite wird vom Service Worker kontrolliert")

        ctx.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(900)
        body = page.locator("body").inner_text()
        banner = page.locator(".offline-banner")
        qa.check("Keine Verbindung" in body, "Offline: klare Meldung statt weißer Seite", body[:140])
        qa.check(banner.count() > 0, "Offline: Banner sichtbar")
        take_screen(page, screens_dir, "guest-offline-390")
        ctx.set_offline(False)
        page.reload(wait_until="load")
        page.wait_for_selector(".guest-intro")
        qa.check(not errors, "keine JS-Fehler im PWA-/Offline-Test", "; ".join(errors[:4]))
    except Exception as exc:  # noqa: BLE001
        qa.check(False, "PWA-/Offline-Test ohne Exception", f"{type(exc).__name__}: {exc}")
    finally:
        ctx.close()


def api_create_event(api, base: str, title: str, event_date: str, auto_approve: bool) -> dict:
    response = api.post(
        base + "/api/admin/events",
        data={"title": title, "event_date": event_date, "auto_approve": auto_approve},
    )
    if not response.ok:
        raise RuntimeError(f"Event anlegen fehlgeschlagen: {response.status} {response.text()}")
    return response.json()["event"]


def run_functional_checks(qa: QA, browser, base: str, password: str, screens_dir: Path | None) -> None:
    qa.section("Funktion: Login, Upload, Live-Wand, Moderation")
    if not SAMPLE.exists() or not SAMPLE2.exists():
        qa.check(False, "Sample-Fotos vorhanden", f"{SAMPLE} / {SAMPLE2}")
        return

    api_ctx = browser.new_context()
    api = api_ctx.request
    login_api = api.post(base + "/api/auth/login", data={"password": password})
    if not login_api.ok:
        qa.check(False, "Admin-API-Login", f"HTTP {login_api.status} {login_api.text()[:120]}")
        api_ctx.close()
        return

    temp_events: list[int] = []
    try:
        event = api_create_event(api, base, "Sommerfest", "2026-10-03", True)
        temp_events.append(event["id"])
        slug = event["slug"]

        admin_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        admin_login = admin_ctx.request.post(base + "/api/auth/login", data={"password": password})
        qa.check(admin_login.ok, "Admin-Login per UI-Cookie")
        admin_page = admin_ctx.new_page()
        admin_errors = attach_error_collectors(admin_page)

        # UI-Login auf der Login-Seite testen
        login_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        login_page = login_ctx.new_page()
        login_page.goto(base + "/admin", wait_until="load")
        login_page.wait_for_selector("#admin-password", timeout=10000)
        qa.check("/admin/login" in login_page.url, "Geschützte Admin-Route leitet zum Login")
        login_page.fill("#admin-password", "falsches-passwort")
        login_page.get_by_role("button", name="Anmelden").click()
        login_page.wait_for_selector(".form-error", timeout=8000)
        qa.check(True, "Falsches Passwort zeigt Fehlermeldung")
        login_page.fill("#admin-password", password)
        login_page.get_by_role("button", name="Anmelden").click()
        login_page.wait_for_url("**/admin", timeout=10000)
        login_page.wait_for_selector(".page-head", timeout=10000)
        qa.check(True, "Login über UI funktioniert")
        login_ctx.close()

        # Gast-Seite (mobil) und Wand (TV) öffnen
        guest_ctx = browser.new_context(
            viewport={"width": 390, "height": 844},
            is_mobile=True,
            has_touch=True,
            device_scale_factor=2,
        )
        guest_page = guest_ctx.new_page()
        guest_errors = attach_error_collectors(guest_page)
        wall_ctx = browser.new_context(viewport={"width": 1920, "height": 1080})
        wall_page = wall_ctx.new_page()
        wall_errors = attach_error_collectors(wall_page)

        wall_page.goto(base + f"/wall/{slug}?interval=3", wait_until="load")
        wall_page.wait_for_selector(".wall-idle", timeout=10000)
        qa.check("Mach das erste Foto" in wall_page.locator(".wall-idle").inner_text(), "Wand zeigt Leerzustand mit QR-Aufruf")

        guest_page.goto(base + f"/e/{slug}", wait_until="load")
        guest_page.wait_for_selector(".upload-card")
        qa.check("Dein Foto für die Wand" in guest_page.locator(".upload-card").inner_text(), "Gast-Seite zeigt Upload-Karte")

        guest_page.locator("input[type=file]").nth(1).set_input_files(str(SAMPLE))
        guest_page.wait_for_selector("#guest-name", timeout=8000)
        guest_page.fill("#guest-name", "Lina")
        guest_page.fill("#guest-caption", "Hallo Wand!")
        take_screen(guest_page, screens_dir, "flow-guest-selected-390")
        guest_page.get_by_role("button", name="An die Wand schicken").click()
        guest_page.wait_for_selector(".upload-card--success", timeout=15000)
        qa.check(
            "Dein Foto ist an der Wand!" in guest_page.locator(".upload-card--success").inner_text(),
            "Upload erfolgreich (auto-freigegeben)",
        )
        take_screen(guest_page, screens_dir, "flow-guest-success-390")

        wall_page.wait_for_selector(".wall-slide", timeout=10000)
        wall_page.wait_for_timeout(500)
        caption = wall_page.locator(".wall-caption").inner_text()
        qa.check("Hallo Wand!" in caption and "Lina" in caption, "Neues Foto erscheint live an der Wand", caption)
        qa.check(wall_page.locator(".wall-counter").inner_text() == "1 / 1", "Wand-Zähler 1 / 1")
        qr_card = wall_page.locator(".wall-qr").bounding_box()
        qr_canvas = wall_page.locator(".wall-qr canvas").bounding_box()
        photo_box = wall_page.locator(".wall-photo").bounding_box()
        qr_inside = bool(
            qr_card
            and qr_canvas
            and qr_canvas["x"] >= qr_card["x"]
            and qr_canvas["y"] >= qr_card["y"]
            and qr_canvas["x"] + qr_canvas["width"] <= qr_card["x"] + qr_card["width"]
            and qr_canvas["y"] + qr_canvas["height"] <= qr_card["y"] + qr_card["height"]
        )
        qa.check(
            qr_inside and bool(qr_canvas) and 120 <= qr_canvas["width"] <= 230,
            "QR-Code sitzt unverschoben und kompakt in der Karte",
        )
        qa.check(bool(photo_box) and photo_box["height"] >= 1080 * 0.8, "Foto füllt die Wand im Vollbild")
        # Schmale Handy-Ansicht: Event-Titel oben darf nicht mitten im Wort umbrechen.
        narrow_ctx = browser.new_context(viewport={"width": 320, "height": 568})
        narrow_wall = narrow_ctx.new_page()
        narrow_wall.goto(base + f"/wall/{slug}", wait_until="load")
        narrow_wall.wait_for_selector(".wall-slide", timeout=10000)
        narrow_info = narrow_wall.evaluate(
            """() => {
              const el = document.querySelector('.wall-brand strong');
              if (!el) return { lines: 0, overflow: 99, text: '' };
              const text = el.textContent || '';
              const node = el.firstChild;
              const range = document.createRange();
              let lines = 1, lastTop = null;
              for (let i = 0; i < text.length; i++) {
                if (text[i] === ' ') continue;
                range.setStart(node, i);
                range.setEnd(node, i + 1);
                const r = range.getBoundingClientRect();
                if (r.width === 0) continue;
                if (lastTop !== null && Math.abs(r.top - lastTop) > 2) lines++;
                lastTop = r.top;
              }
              return { lines, overflow: el.scrollWidth - el.clientWidth, text };
            }"""
        )
        qa.check(
            narrow_info["lines"] == 1 and narrow_info["overflow"] <= 0,
            "Mobile Wand: Event-Titel bricht nicht mitten im Wort",
            str(narrow_info),
        )
        narrow_ctx.close()
        qa.check(guest_page.locator(".guest-gallery .guest-photo").count() == 1, "Gast-Galerie zeigt freigegebenes Foto")

        # Zweites Foto + Auto-Slideshow (interval=3)
        guest_page.get_by_role("button", name="Noch ein Foto").click()
        guest_page.locator("input[type=file]").nth(1).set_input_files(str(SAMPLE2))
        guest_page.fill("#guest-name", "Tom")
        guest_page.fill("#guest-caption", "Zweites Foto")
        guest_page.get_by_role("button", name="An die Wand schicken").click()
        guest_page.wait_for_selector(".upload-card--success", timeout=15000)
        wall_page.wait_for_function(
            "document.querySelector('.wall-counter')?.textContent?.includes('2 / 2')", timeout=10000
        )
        qa.check(True, "Zweites Foto erscheint live (2 / 2)")
        first_src = wall_page.locator(".wall-photo").get_attribute("src")
        wall_page.wait_for_timeout(3700)
        second_src = wall_page.locator(".wall-photo").get_attribute("src")
        qa.check(bool(first_src) and first_src != second_src, "Auto-Slideshow wechselt das Foto", f"{first_src} -> {second_src}")

        # Tastatursteuerung
        wall_page.keyboard.press("Space")
        wall_page.wait_for_timeout(250)
        qa.check(wall_page.locator(".wall-chip--warn").count() > 0, "Leertaste pausiert Slideshow")
        wall_page.keyboard.press("Space")
        wall_page.wait_for_timeout(250)
        qa.check(wall_page.locator(".wall-chip--warn").count() == 0, "Leertaste setzt Slideshow fort")
        counter_before = wall_page.locator(".wall-counter").inner_text()
        wall_page.keyboard.press("ArrowLeft")
        wall_page.wait_for_timeout(350)
        counter_after = wall_page.locator(".wall-counter").inner_text()
        qa.check(counter_before != counter_after, "Pfeiltasten blättern", f"{counter_before} -> {counter_after}")
        qa.check(wall_page.locator(".wall-qr").count() == 1, "QR-Karte an der Wand sichtbar")
        wall_page.keyboard.press("q")
        wall_page.wait_for_timeout(250)
        qa.check(wall_page.locator(".wall-qr").count() == 0, "Q blendet QR-Karte aus")
        wall_page.keyboard.press("q")
        # Fokus auf Pause-Button: Leertaste darf nur den nativen Klick auslösen.
        wall_page.locator(".wall-ctl--main").click()
        wall_page.wait_for_timeout(200)
        qa.check(wall_page.locator(".wall-chip--warn").count() > 0, "Klick auf Pause pausiert Slideshow")
        wall_page.keyboard.press("Space")
        wall_page.wait_for_timeout(250)
        qa.check(
            wall_page.locator(".wall-chip--warn").count() == 0,
            "Leertaste auf fokussiertem Button toggelt nicht doppelt",
        )
        take_screen(wall_page, screens_dir, "flow-wall-1920")

        # Moderation: pending -> Freigabe -> live an der Wand
        pending_event = api_create_event(api, base, "QA Moderation", "2026-10-04", False)
        temp_events.append(pending_event["id"])
        pending_slug = pending_event["slug"]
        guest_page.goto(base + f"/e/{pending_slug}", wait_until="load")
        guest_page.wait_for_selector(".upload-card")
        guest_page.locator("input[type=file]").nth(1).set_input_files(str(SAMPLE))
        guest_page.fill("#guest-name", "Mia")
        guest_page.get_by_role("button", name="An die Wand schicken").click()
        guest_page.wait_for_selector(".upload-card--success", timeout=15000)
        qa.check(
            "wartet auf Freigabe" in guest_page.locator(".upload-card--success").inner_text(),
            "Manuelle Freigabe: Gast sieht Wartehinweis",
        )
        pending_wall = wall_ctx.new_page()
        attach_error_collectors(pending_wall)
        pending_wall.goto(base + f"/wall/{pending_slug}", wait_until="load")
        pending_wall.wait_for_selector(".wall-idle", timeout=10000)
        qa.check(pending_wall.locator(".wall-slide").count() == 0, "Ausstehendes Foto noch nicht an der Wand")

        admin_page.goto(base + f"/admin/events/{pending_event['id']}", wait_until="load")
        admin_page.wait_for_selector(".event-head", timeout=10000)
        admin_page.wait_for_selector(".pending-banner", timeout=10000)
        qa.check("1 Foto wartet" in admin_page.locator(".pending-banner").inner_text(), "Admin sieht Freigabe-Hinweis")
        qa.check(
            admin_page.locator('.event-actions a[href$="/zip"]').count() == 1,
            "ZIP-Download ist auch mit wartendem Foto verfügbar",
        )
        take_screen(admin_page, screens_dir, "flow-admin-pending-1440")
        admin_page.get_by_role("button", name="Alle freigeben").click()
        admin_page.wait_for_selector(".pending-banner", state="detached", timeout=10000)
        qa.check(True, "Alle freigeben funktioniert")
        pending_wall.wait_for_selector(".wall-slide", timeout=10000)
        qa.check(pending_wall.locator(".wall-counter").inner_text() == "1 / 1", "Freigegebenes Foto erscheint live an der Wand")

        # Uploads pausieren / fortsetzen
        admin_page.get_by_role("tab", name="Einstellungen").click()
        pause_switch = admin_page.get_by_role("switch", name="Uploads pausieren")
        pause_switch.click()
        admin_page.wait_for_timeout(600)
        qa.check(pause_switch.get_attribute("aria-checked") == "true", "Upload-Pause aktiviert")
        guest_page.goto(base + f"/e/{pending_slug}", wait_until="load")
        guest_page.wait_for_selector(".upload-card--paused", timeout=10000)
        qa.check(True, "Gast-Seite zeigt Pause-Zustand")
        pause_switch.click()
        admin_page.wait_for_timeout(700)
        qa.check(pause_switch.get_attribute("aria-checked") == "false", "Upload-Pause deaktiviert")
        guest_page.wait_for_selector(".upload-card:not(.upload-card--paused)", timeout=8000)
        qa.check(True, "Gast-Seite reagiert live auf Fortsetzen")

        # Gelöschtes Event, während die Wand offline war → nach Reconnect sauber beendet.
        offline_event = api_create_event(api, base, "QA Offline-Löschung", "2026-10-05", True)
        temp_events.append(offline_event["id"])
        offline_ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        offline_page = offline_ctx.new_page()
        offline_page.goto(base + f"/wall/{offline_event['slug']}", wait_until="load")
        offline_page.wait_for_selector(".wall-idle", timeout=10000)
        offline_ctx.set_offline(True)
        offline_page.wait_for_timeout(400)
        api.delete(f"{base}/api/admin/events/{offline_event['id']}")
        offline_ctx.set_offline(False)
        try:
            offline_page.wait_for_function(
                "document.body.innerText.includes('Event beendet')", timeout=15000
            )
            offline_ended = True
        except Exception:  # noqa: BLE001
            offline_ended = False
        qa.check(offline_ended, "Gelöschtes Event: Wand zeigt nach Offline-Reconnect „Event beendet“")
        offline_ctx.close()

        qa.check(not guest_errors, "keine JS-Fehler auf Gast-Seite", "; ".join(guest_errors[:3]))
        qa.check(not wall_errors, "keine JS-Fehler auf der Wand", "; ".join(wall_errors[:3]))
        qa.check(not admin_errors, "keine JS-Fehler im Admin", "; ".join(admin_errors[:3]))

        admin_ctx.close()
        guest_ctx.close()
        wall_ctx.close()
    except Exception as exc:  # noqa: BLE001
        qa.check(False, "Funktionstest ohne Exception", f"{type(exc).__name__}: {exc}")
    finally:
        for event_id in temp_events:
            try:
                api.delete(base + f"/api/admin/events/{event_id}")
            except Exception:  # noqa: BLE001
                pass
        api_ctx.close()


def main() -> int:
    args = parse_args()
    base = args.base_url.rstrip("/")
    password = args.password
    screens_dir = Path(args.screens_dir).resolve() if args.screens_dir else None
    qa = QA(verbose=args.verbose)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        api_ctx = browser.new_context()
        api = api_ctx.request
        try:
            login = api.post(base + "/api/auth/login", data={"password": password})
            if not login.ok:
                print(f"Admin-Login fehlgeschlagen: HTTP {login.status} {login.text()[:160]}", file=sys.stderr)
                return 2
            events = api.get(base + "/api/admin/events").json().get("events", [])
            created_for_ui = False
            if events:
                ui_event = events[0]
            else:
                ui_event = api_create_event(api, base, "FestWand QA", "2026-10-03", True)
                created_for_ui = True

            if not args.skip_viewports:
                run_viewport_checks(qa, browser, base, password, ui_event, screens_dir)
            if not args.skip_functional:
                run_functional_checks(qa, browser, base, password, screens_dir)
            run_interaction_checks(qa, browser, base, password)
            if not args.skip_pwa:
                run_pwa_checks(qa, browser, base, ui_event["slug"], screens_dir)
            if created_for_ui:
                try:
                    api.delete(base + f"/api/admin/events/{ui_event['id']}")
                except Exception:  # noqa: BLE001
                    pass
        finally:
            api_ctx.close()
            browser.close()

    code = qa.finish()
    if args.report:
        Path(args.report).write_text(
            json.dumps(
                {
                    "base_url": base,
                    "passed": qa.total_pass,
                    "failed": qa.total_fail,
                    "failures": qa.failures,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    return code


if __name__ == "__main__":
    raise SystemExit(main())
