#!/usr/bin/env python3
"""Rendert die PWA-Icons aus web/public/favicon.svg (Dev-Werkzeug, Playwright nötig)."""

from __future__ import annotations

from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "web" / "public"
ICONS = PUBLIC / "icons"
SVG = (PUBLIC / "favicon.svg").read_text(encoding="utf-8")


def html_for(size: int, *, maskable: bool = False) -> str:
    scale = 0.84 if maskable else 1.0
    rounded = "" if maskable else "border-radius: 0;"
    return f"""<!doctype html><html><head><style>
    html,body {{ margin:0; padding:0; background:#17130f; }}
    .wrap {{ width:{size}px; height:{size}px; display:flex; align-items:center; justify-content:center;
             overflow:hidden; background:#17130f; {rounded} }}
    svg {{ width:{size * scale}px; height:{size * scale}px; display:block; }}
    </style></head><body><div class="wrap">{SVG}</div></body></html>"""


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    jobs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        ("apple-touch-icon-180.png", 180, False),
        ("favicon-32.png", 32, False),
    ]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for filename, size, maskable in jobs:
            page = browser.new_page(viewport={"width": size, "height": size}, device_scale_factor=1)
            page.set_content(html_for(size, maskable=maskable))
            page.screenshot(path=str(ICONS / filename), omit_background=False)
            page.close()
            print(f"wrote {ICONS / filename} ({size}x{size})")
        browser.close()


if __name__ == "__main__":
    main()
