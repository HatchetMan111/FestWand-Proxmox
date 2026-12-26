#!/usr/bin/env bash
# Erzeugt Demo-JPEGs aus web/public/demo/*.svg für lokale Tests/Previews.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/.demo-photos}"
mkdir -p "$OUT"
python3 - "$ROOT" "$OUT" <<'PY'
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

root, out = Path(sys.argv[1]), Path(sys.argv[2])
demo = root / "web" / "public" / "demo"
names = ["sunset", "lights", "table"]
variants = [(0.0, 1.0), (1.0, 1.08), (2.0, 1.16)]
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1600, "height": 1100}, device_scale_factor=1)
    for idx, name in enumerate(names):
        svg = (demo / f"{name}.svg").read_text(encoding="utf-8")
        for v, (hue, zoom) in enumerate(variants):
            page.set_content(f"""<!doctype html><html><head><style>
              html,body{{margin:0;background:#17130f;overflow:hidden}}
              .wrap{{width:1600px;height:1100px;overflow:hidden;transform:scale({zoom});transform-origin:center}}
              svg{{width:1600px;height:1100px;display:block;filter:hue-rotate({hue*37}deg) saturate(1.05) contrast(1.02)}}
            </style></head><body><div class="wrap">{svg}</div></body></html>""")
            page.screenshot(path=str(out / f"{name}-{v+1}.jpg"), type="jpeg", quality=88)
    browser.close()
print(f"Demo-Fotos in {out}")
PY
