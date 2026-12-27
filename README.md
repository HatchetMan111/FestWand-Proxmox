# FestWand – Foto-Wand für Events

**Gäste scannen einen QR-Code, laden Fotos hoch – die erscheinen live an TV, Beamer oder Monitor.**  
Schlank, modern, ohne Konto-Zwang für Gäste, ohne Cloud und in wenigen Minuten als Proxmox-LXC selbst gehostet.

![FestWand Admin-Ansicht](docs/preview.png)

## Highlights

- **Für Gäste:** QR scannen, Foto aufnehmen oder aus der Galerie wählen – kein Login, keine App. HEIC (iPhone) und JPEG/PNG/WebP, max. 25 MB. Metadaten (EXIF, GPS) werden entfernt.
- **Live-Wand für TV/Beamer:** eigene URL im Vollbild, bildschirmfüllende Fotos (auch auf 4K), automatische Slideshow mit sanfter Ken-Burns-Animation, Live-Updates per SSE, Wake Lock, Tastatursteuerung und kompakte QR-Einblendung in der Ecke.
- **Admin-Bereich:** Events anlegen, Fotos moderieren (Auto-Freigabe oder manuell), Uploads pausieren, Slideshow-Tempo setzen, ZIP-Download aller Fotos (inkl. wartender), QR-Code/Poster drucken, Event inkl. Daten löschen.
- **Modern & leicht:** React/Vite-Frontend im Editorial-Look (eigene Design-Tokens, lokale Fonts, keine CDN-Abhängigkeiten), FastAPI-Backend mit SQLite und Pillow, ein systemd-Service, ein Port.
- **PWA-fähig:** Manifest, Icons, Offline-Shell und Service Worker (im sicheren Kontext, siehe [PWA & HTTPS](#pwa--https)).
- **Ein Installer:** Debian-13-LXC (unprivileged), Storage-/Template-Auswahl, Update, Status und Uninstall über denselben One-Liner.

## Screenshots

| TV-/Beamer-Wand | Gäste-Ansicht (mobil) |
| --- | --- |
| ![Wand](docs/preview-wall.png) | ![Mobil](docs/preview-mobile.png) |

| Admin-Event | Landingpage |
| --- | --- |
| ![Admin-Event](docs/preview-admin.png) | ![Landingpage](docs/preview-landing.png) |

Weitere Eindrücke: [Poster zum Ausdrucken](docs/preview-poster.png)

## Schnellstart auf Proxmox VE

Auf dem **Proxmox-Host als root** ausführen (PVE 8/9, Internetzugang für Template/Pakete):

```bash
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)"
```

Der Installer fragt nach Container-ID, CPU, RAM, Disk, unprivileged, optional statischer IP/Gateway sowie optional einem eigenen Admin-Passwort (leer = sicher generiert). Am Ende zeigt er **Web-UI-URL, Admin-Passwort** (einmalig) und alle Links.

**Nicht-interaktiv** (z. B. für Automation, Defaults: 2 vCPU / 2048 MB / 6 GB / Port 8799 / DHCP):

```bash
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --non-interactive
```

Eigene Werte:

```bash
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --id 150 --port 8799 --memory 2048 --disk 6
```

### Was angelegt wird

| Punkt | Wert |
| --- | --- |
| Typ | LXC, Debian 13, unprivileged, `nesting=1,keyctl=1`, `onboot=1` |
| Standardressourcen | 2 vCPU, 2048 MB RAM, 6 GB Disk (Storage automatisch nach freiem Platz) |
| Port | `8799` (per `--port` änderbar, bleibt bei Updates erhalten) |
| Pfade | `/opt/festwand` (App), `/var/lib/festwand` (SQLite + Fotos), `/etc/festwand/festwand.env` (640, `root:festwand`) |
| Dienst | `festwand.service`, User `festwand`, gehärtete systemd-Unit, `Restart=always` |
| Storage-Wahl | Thin-Pool nur wenn 25 % Reserve (min. 5 GB) frei bleiben, sonst `dir`-Storage; sonst klare Fehlermeldung vor dem Anlegen |

## So funktioniert es

1. **Admin öffnen:** `http://<CT-IP>:8799/admin` und mit dem Admin-Passwort anmelden.
2. **Event anlegen:** Titel, Datum, Auto-Freigabe an/aus. Jedes Event bekommt einen 8-stelligen, nicht erratbaren Slug.
3. **Links teilen:** Im Event **„QR & Poster“** öffnen:
   - **Gäste-Link + QR** (`/e/<slug>`) – QR als PNG herunterladen oder A4-Poster drucken.
   - **Wand-Link** (`/wall/<slug>`) – auf TV/Beamer im Browser im Vollbild öffnen (F11 oder Button).
4. **Fotos erscheinen live:** Freigegebene Uploads werden per SSE sofort an alle Wand-Browser geschoben; Moderation/Löschen aktualisiert die Wand ebenso.

### Wand-Modus

- URL-Parameter: `?interval=3..60` (Slideshow-Sekunden, überschreibt Event-Einstellung), `?qr=0` (QR-Karte ausblenden).
- Tastatur: `Leertaste` Pause/Fortsetzen, `←`/`→` vor/zurück, `F` Vollbild, `Q` QR-Karte ein/aus.
- Fotos füllen den verfügbaren Vollbildbereich (hochskaliert auf große TVs/4K); die QR-Karte sitzt kompakt unten rechts und bleibt mit Ruhezone zuverlässig scanbar.
- Auf schmalen Handy-Displays bleiben Event-Titel ganz (kein Wortbruch mitten im Wort); die Statuszeile rückt bei Bedarf in eine zweite Zeile.
- Bei nur einem Foto bleibt es stehen; bei leerer Wand erscheint ein ruhiger QR-Startscreen.
- Tipp: Auf dem TV einen Browser (z. B. Chromium/Firefox im Kiosk-/Vollbildmodus) auf die Wand-URL zeigen lassen.

### Upload-Regeln

- Erlaubte Formate: JPEG, PNG, WebP, HEIC/HEIF (via `pillow-heif`); SVG und Nicht-Bilder werden abgelehnt.
- Max. 25 MB pro Foto, max. 80 Megapixel; Bilder werden auf max. 2560 px (voll) bzw. 720 px (Thumb) normalisiert, EXIF/GPS entfernt, Ausrichtung korrigiert.
- Rate-Limit: 180 Uploads/Minute pro IP (NAT-freundlich), Login-Versuche: 12 fehlgeschlagene pro 5 Minuten.
- Optional: Auto-Freigabe deaktivieren → Uploads landen als „Wartet“ und werden im Admin per „Freigeben“ (einzeln oder alle) an die Wand geschickt.

## Update, Status, Entfernen

Derselbe veröffentlichte One-Liner, nur mit anderem Flag:

```bash
# Update (Code, Abhängigkeiten, Frontend-Build; Config & Daten bleiben unberührt)
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --update

# Status (CT, Service, Version, HTTP-Check, Admin-URL)
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --status

# Entfernen (Container inkl. Fotos/Daten; interaktiv mit Rückfrage)
bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --uninstall
```

- `--update` findet die bestehende Installation automatisch (oder per `--id`), prüft/aktualisiert das Repo, baut das Frontend neu und startet den Dienst neu. Vorher/Nachher wird die SHA-256 der Env-Datei verglichen; Admin-Passwort, Session-Secret, Port und Daten bleiben erhalten.
- `--uninstall --yes` (oder `--non-interactive --yes`) löscht ohne Rückfrage; ohne `--yes` bricht der nicht-interaktive Modus ab.
- Der Installer ist idempotent: Ein erneuter Aufruf ohne Flag erkennt eine bestehende FestWand-Installation und bietet das Update an.

## PWA & HTTPS

- **Manifest, Icons, Theme-Color, Apple-Touch-Icon** funktionieren auch über `http://<CT-IP>:8799` – „Zum Homescreen“ ist auf iOS/Android möglich.
- **Service Worker + Offline-Shell** brauchen einen **sicheren Kontext**: `http://localhost`/`127.0.0.1`, SSH-Tunnel oder HTTPS. Über reines LAN-HTTP wird der Service Worker vom Browser nicht registriert; die App zeigt bei Verbindungsverlust trotzdem einen klaren Offline-Hinweis, sobald die Shell geladen ist.
- Für echte PWA/Offline-Nutzung im LAN oder von außen: HTTPS-Reverse-Proxy (Caddy, Traefik, nginx) vor `http://<CT-IP>:8799` setzen. Die App ist dafür vorbereitet (`--proxy-headers`, Forwarded-Proto für Secure-Cookies).
- Getestet wurde die PWA inkl. Service Worker und Offline-Neuladen über einen SSH-Tunnel auf `localhost` (siehe Live-Nachweis).

## Sicherheit & Datenschutz

- Kein Cloud-Dienst, keine externen Schriften/CDNs, keine Telemetrie. Fotos und DB bleiben im LXC unter `/var/lib/festwand`.
- Admin-Schutz: ein Passwort, HMAC-signiertes Session-Cookie (`HttpOnly`, `SameSite=Lax`, `Secure` bei HTTPS), Login-Rate-Limit, Admin-API ohne Login immer `401`.
- Gäste-Endpunkte sind bewusst ohne Login (QR-Einladung), aber: 8-Zeichen-Slug mit hoher Entropie, kein Listing fremder Events, Upload-Rate-Limit, max. 25 MB, Bildvalidierung, EXIF-Strip, keine Pfad-Traversal-Pfade.
- Container: unprivileged, eigener Systemuser, gehärtete Unit (`ProtectSystem=strict`, `NoNewPrivileges`, `PrivateTmp`, `RestrictAddressFamilies`, `ReadWritePaths=/var/lib/festwand`), Env-Datei `640 root:festwand`.
- **Admin-Passwort ändern:** in `/etc/festwand/festwand.env` (`ADMIN_PASSWORD=...`, mind. 8 Zeichen) setzen und `pct exec <CTID> -- systemctl restart festwand`. Das beim Install generierte Passwort wird nur einmal in der Zusammenfassung angezeigt. Bestehende Admin-Sessions werden dabei ungültig (die Session-Signatur ist an Passwort und Session-Secret gebunden).
- Es gibt **kein eingebautes HTTPS** – gedacht für LAN/Event-WLAN hinter einem HTTPS-Proxy, wenn Gäste von außerhalb zugreifen sollen. Bei öffentlicher Exposition: Proxy mit TLS, ggf. Zugriffsbeschränkung, und die Gäste-URL nicht weiteröffentlichen.
- **Datensparsamkeit:** Gäste können Namen/Caption optional eintragen; EXIF/GPS werden entfernt. Für Fotos gilt das Recht am eigenen Bild – Einverständnis der Gäste einholen.

## Architektur

```
Gast (Handy) ──QR──► /e/<slug>   Upload (multipart, max 25 MB)
                                   │
                                   ▼
Admin (Browser) ──► /admin   FastAPI (uvicorn, 1 Worker, Port 8799)
                                   │  SQLite (WAL) + Pillow/pillow-heif
                                   │  SSE /api/public/events/<slug>/stream
TV/Beamer ────────► /wall/<slug> ◄─┘  (Live: photo_added / photo_removed / event_updated)
```

- **Backend:** Python 3.13, FastAPI, SQLite (WAL), Pillow + pillow-heif, In-Memory-Eventbus, SSE. Bilder werden in `uploads/` als `_full.jpg` (≤2560 px) und `_thumb.jpg` (≤720 px) gespeichert.
- **Frontend:** React 19 + TypeScript + Vite 8, React Router, lucide-react, qrcode; eigenes CSS-Designsystem, lokale Fonts (Fraunces/Manrope, OFL). Kein UI-Framework, kein CDN.
- **PWA:** `manifest.webmanifest`, Service Worker (`/sw.js`, vom Build generiert, versioniert), App-Shell-Cache, `/api/*` nie gecacht.
- **Tests:** `pytest` (API/Upload/EXIF/ZIP/Security), `harness/run.sh` (Mock-Proxmox-Installer-Tests), `harness/ui_check.py` (Playwright: mobile/desktop Layouts, PWA/Offline, komplette Funktionsstrecke).

### Routen

| Route | Zweck |
| --- | --- |
| `/` | Landingpage mit Produktüberblick |
| `/admin/login`, `/admin`, `/admin/events/:id` | Admin-Login, Dashboard, Event-Verwaltung (Fotos/Einstellungen/QR) |
| `/e/:slug` | Gäste-Seite: Upload + Live-Galerie |
| `/wall/:slug` | TV-/Beamer-Wand (Vollbild, Slideshow, QR, Live) |
| `/poster/:slug` | Druckbares A4-Poster mit QR-Code |
| `/health` | Health-Check JSON |

### API (Kurzüberblick)

| Methode & Pfad | Beschreibung |
| --- | --- |
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` | Admin-Session |
| `GET/POST /api/admin/events` · `GET/PATCH/DELETE /api/admin/events/{id}` | Events verwalten |
| `GET /api/admin/events/{id}/photos?status=approved\|pending` | Fotos moderieren |
| `POST /api/admin/events/{id}/photos/{photo_id}/approve` · `DELETE .../photos/{photo_id}` | Freigeben/Löschen |
| `GET /api/admin/events/{id}/zip` | ZIP aller Fotos (mit `?include_pending=false` nur freigegebene) |
| `GET /api/public/events/{slug}` · `GET .../photos` · `POST .../photos` | Öffentliche Event-Daten, Galerie, Upload |
| `GET /api/public/events/{slug}/photos/{id}/full.jpg\|thumb.jpg` | Freigegebene Bilder |
| `GET /api/public/events/{slug}/stream` | SSE-Live-Stream für Wand/Galerie |

## Projektstruktur

```
app/                  FastAPI-Backend (main, auth, db, images, store, bus, config)
web/                  React/Vite-Frontend inkl. PWA-Manifest, Icons, Fonts
deploy/festwand.service   gehärtete systemd-Unit (Port-Platzhalter __PORT__)
install/festwand.sh   Proxmox-One-Liner (Install/Update/Status/Uninstall)
harness/run.sh        Mock-Harness für den Installer (189 Checks)
harness/ui_check.py   Playwright-QA (333 Checks: Layout, PWA/Offline, Funktion)
tests/                pytest-Suite (16 Tests)
docs/                 Vorschaubilder für dieses README
scripts/              Icon-/Demo-Bild-Generierung (Entwicklung)
```

## Lokale Entwicklung

```bash
# Backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
FESTWAND_DATA_DIR=/tmp/festwand-dev/data ADMIN_PASSWORD=test-passwort \
SESSION_SECRET=dev-secret .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8799

# Frontend (Dev-Server mit /api-Proxy auf 8799)
cd web && npm ci && npm run dev

# Tests
.venv/bin/python -m pytest
bash harness/run.sh
/usr/bin/python3 harness/ui_check.py --base-url http://127.0.0.1:8799 --password test-passwort
```

## Bekannte Stolpersteine

- **Storage voll / Reserve:** Der Installer legt nur auf Storage an, der nach Abzug der Disk genug frei hat; bei Thin-Pools müssen 25 % (min. 5 GB) Reserve übrig bleiben. Ist nichts passend, kommt eine klare Meldung vor dem Anlegen – mit `--storage <name>` oder mehr Platz lösen.
- **Template-Architektur:** Es wird nur ein `amd64`-Template verwendet; fehlt es, wird die passende Architektur gemeldet. Der Installer lädt bei Bedarf `debian-13-standard` nach.
- **Port ändern:** `--port 8080` beim Install oder Update (`--update --port 8080`) setzen; der Port wird in `festwand.env` (`APP_PORT`) gespeichert und bei späteren `--update`/`--status`-Läufen beibehalten.
- **Alte Node-Version im Template:** Debian 13 bringt Node 20.19 mit (passt zu Vite 8); bei älteren Templates installiert der Installer automatisch Node 22 über NodeSource.
- **Offline/PWA über LAN-HTTP:** Service Worker nur auf `localhost`/HTTPS – siehe [PWA & HTTPS](#pwa--https).
- **HEIC:** funktioniert dank `pillow-heif`; sehr exotische RAW-Formate nicht.
- **Mehrere Instanzen:** Der Installer erkennt FestWand an Hostname/CT-Konfiguration; fremde Container werden nie angefasst.
- **Kein E-Mail-/Push-Versand:** Einladung erfolgt über QR/Poster/Link.

## Mögliche Erweiterungen

- **Mehrfach-Upload + Fortschritt:** mehrere Fotos auf einmal wählen, Upload-Fortschritt und Retry pro Foto.
- **Moderator-Link / Team-Zugang:** eingeschränkter Link nur für Freigabe/Löschen, ohne Einstellungen und ohne Admin-Passwort-Weitergabe.
- **Event-Branding & Wand-Modi:** Akzentfarbe/Logo/Begrüßung pro Event, Grid-/Collage-Modus und „Neueste zuerst“ auf der Wand.
- **Konfigurierbare Public-URL + HTTPS-Rezept:** `FESTWAND_PUBLIC_URL` für QR/Poster (z. B. hinter Reverse-Proxy) inkl. Caddy-Beispiel für echte PWA/Offline-Nutzung im LAN.
- **Backup/Restore & Archiv:** alle Events inkl. DB/Fotos als Paket exportieren/importieren und alte Events automatisch archivieren.

## Live-Nachweis

Getestet am **26./27.12.2026** auf **ProxSmartHome** (Proxmox VE 9.1.1, Kernel 6.17.2-2-pve) mit dem veröffentlichten Raw-One-Liner. Erstinstallation mit Code-Commit `0e9de0f`, Bug-Audit-, QR/Wand/ZIP- und Mobile-Updates auf `21cb906`, `8045e0c`, `798e211` und zuletzt `b70c87f` (main):

| Prüfung | Ergebnis |
| --- | --- |
| Installation via Raw-One-Liner (`--non-interactive`) | Exit **0**; CT **113** `festwand` auf **10.120.1.211**, Port **8799** |
| CT-Konfiguration | `unprivileged: 1`, `onboot: 1`, `cores: 2`, `memory: 2048`, `rootfs: local:113/vm-113-disk-0.raw,size=6G`, `features: nesting=1,keyctl=1` |
| Verify im Installer | Health 200, UI 200 (FestWand), Asset 200, Manifest 200, SW 200, Admin-API 401 |
| Reboot (`pct reboot 113`) | Dienst nach Neustart aktiv (neue PID), `/health` **200**, `enabled` |
| Update (`-- --update`, zuletzt auf `b70c87f`) | Exit **0**; Env-SHA-256 `c2d0fc5a…` unverändert, Daten in `/var/lib/festwand` unberührt, Port 8799 erhalten, Service + Health 200 |
| QR-Code (Wand/Poster, live) | Per OpenCV aus Screenshots dekodiert; Ziel-URL stimmt mit Gäste-Link überein, QR sitzt vollständig in der Karte |
| ZIP-Download (live, wartendes Foto) | HTTP 200; Archiv enthält das wartende Foto; `?include_pending=false` liefert nur Freigegebene |
| Status (`-- --status`) | Exit **0**; CT 113 running, Service active, Version 1.0.0, HTTP 200 |
| Playwright live (über SSH-Tunnel, inkl. PWA/Service Worker/Offline) | **333/333** grün: Viewports 320–1920, Login/Upload/Live-Wand/Moderation/Pause, Desktop-Interaktion, Offline-Reload |
| Backend-Tests lokal | **16/16** pytest grün |
| Mock-Installer-Harness lokal | **189/189** grün (u. a. Storage-Wahl, One-Liner-Formen, Update-Port, Fehlerkette) |

Die Live-Instanz läuft unter **http://10.120.1.211:8799/** (`/admin` mit dem beim Install generierten Passwort). Die Demo-Events für die Vorschaubilder wurden danach wieder entfernt; die Instanz ist leer und bereit für eigene Events. Passwörter stehen nicht im Repository.

## Lizenz

MIT – siehe [LICENSE](LICENSE).
