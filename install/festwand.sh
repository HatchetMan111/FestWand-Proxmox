#!/usr/bin/env bash
# =============================================================================
#  FestWand – Proxmox VE One-Liner Installer (Community-Scripts-Stil)
#  Repo:   https://github.com/HatchetMan111/FestWand-Proxmox
#  Zweck:  Erstellt einen Debian-13-LXC (unprivileged) und installiert FestWand:
#          eine schlanke, selbstgehostete Foto-Wand für Feste und Events.
#          Gäste scannen einen QR-Code, laden Fotos ohne Konto hoch und sehen
#          sie live auf TV, Beamer oder Monitor (Vollbild-Wand per URL).
#          Backend: FastAPI + SQLite + Pillow (inkl. HEIC) im venv, Frontend:
#          React/Vite-UI mit PWA-Shell, systemd-Service, Port 8799.
#  Aufruf (auf dem Proxmox-Host, als root):
#      bash -c "$(wget --no-cache --no-cookies -qLO - https://raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)"
#  Optionen (direkt hinter dem schließenden Anführungszeichen):
#      ... " --id 150 --port 8799 --memory 2048 --disk 6
#      ... " --update | --status | --uninstall [--yes] | --debug
#  Nicht-interaktiv (Automation):
#      CTID=150 CPU=2 RAM=2048 DISK=6 ADMIN_PASSWORD=MeinPasswort123 \
#      bash festwand.sh --non-interactive
# =============================================================================
set -Eeuo pipefail

# ── App-spezifische Konstanten ───────────────────────────────────────────────
APP_NAME="FestWand"
APP_SLUG="festwand"
REPO_OWNER="HatchetMan111"
REPO_NAME="FestWand-Proxmox"
REPO_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}"
REPO_BRANCH="main"
RAW_URL="https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/install/${APP_SLUG}.sh"
APP_PORT_EXPLICIT=0
if [[ -n "${APP_PORT:-}" ]]; then
  APP_PORT_EXPLICIT=1
else
  APP_PORT=8799
fi
INSTALL_DIR="/opt/${APP_SLUG}"
DATA_DIR="/var/lib/${APP_SLUG}"
ETC_DIR="/etc/${APP_SLUG}"
ENV_FILE="${ETC_DIR}/${APP_SLUG}.env"
SERVICE_NAME="${APP_SLUG}"
SERVICE_USER="${APP_SLUG}"
HEALTH_PATH="/health"
DEFAULT_VERSION="1.0.0"
LOG_FILE="/tmp/${APP_SLUG}-install.log"

# ── Defaults (per Umgebungsvariable überschreibbar) ─────────────────────────
DEFAULT_CPU=2
DEFAULT_RAM=2048
DEFAULT_DISK=6
DEFAULT_BRIDGE="vmbr0"
DEFAULT_OS="debian"
DEFAULT_OS_VERSION="13"

# ── Zustand ─────────────────────────────────────────────────────────────────
CTID="${CTID:-}"
CPU="${CPU:-$DEFAULT_CPU}"
RAM="${RAM:-$DEFAULT_RAM}"
DISK="${DISK:-$DEFAULT_DISK}"
UNPRIV="${UNPRIV:-1}"
BRIDGE="${BRIDGE:-$DEFAULT_BRIDGE}"
STATIC_IP="${STATIC_IP:-}"
GATEWAY="${GATEWAY:-}"
CT_PASSWORD="${CT_PASSWORD:-}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"
SESSION_SECRET="${SESSION_SECRET:-}"
STORAGE="${STORAGE:-}"
TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-local}"
TEMPLATE_VOLID=""
CT_IP=""
NON_INTERACTIVE=0
ASSUME_YES=0
ACTION="install"
CURRENT_STAGE="Initialisierung"
ENV_CHANGED_EXPECTED=0

# ── Ausgabe ─────────────────────────────────────────────────────────────────
if [[ -t 1 ]]; then
  GN=$'\033[1;32m'; YW=$'\033[1;33m'; RD=$'\033[1;31m'
  BL=$'\033[1;34m'; CL=$'\033[0m'
else
  GN=""; YW=""; RD=""; BL=""; CL=""
fi
msg_info() { printf '%s[INFO]%s %s\n' "$BL" "$CL" "$*"; }
msg_ok()   { printf '%s[ OK ]%s %s\n' "$GN" "$CL" "$*"; }
msg_warn() { printf '%s[WARN]%s %s\n' "$YW" "$CL" "$*"; }
msg_err()  { printf '%s[FAIL]%s %s\n' "$RD" "$CL" "$*" >&2; }

# Vollständige Fehlerkette inkl. Service-/Journal-Diagnose statt nur der letzten Zeile.
on_error() {
  local exit_code=$1 line=$2 cmd=$3
  trap - ERR
  set +e
  {
    printf '\n==================== FEHLER ====================\n'
    printf 'Exit-Code : %s\n' "$exit_code"
    printf 'Zeile     : %s\n' "$line"
    printf 'Befehl    : %s\n' "$cmd"
    printf 'Phase     : %s\n' "$CURRENT_STAGE"
    printf 'CTID      : %s\n' "${CTID:-<noch nicht gesetzt>}"
    printf '================================================\n'
  } >&2
  if [[ -n "${CTID:-}" ]] && command -v pct >/dev/null 2>&1 && pct status "$CTID" &>/dev/null; then
    {
      printf -- '---- systemctl status %s ----\n' "$SERVICE_NAME"
      pct exec "$CTID" -- systemctl status "$SERVICE_NAME" --no-pager -l 2>&1 | tail -n 20
      printf -- '---- journalctl -u %s -n 100 ----\n' "$SERVICE_NAME"
      pct exec "$CTID" -- journalctl -u "$SERVICE_NAME" -n 100 --no-pager 2>&1 | tail -n 100
      printf -- '---- Lauschende Ports ----\n'
      pct exec "$CTID" -- ss -ltnp 2>&1 | tail -n 25
    } >&2
  fi
  if [[ -f "$LOG_FILE" ]]; then
    {
      printf -- '---- Log %s (letzte 20 Zeilen) ----\n' "$LOG_FILE"
      tail -n 20 "$LOG_FILE"
    } >&2
  fi
  printf 'Tipp: für den vollständigen Bash-Trace (set -x) erneut mit --debug starten.\n' >&2
}
trap 'on_error "$?" "$LINENO" "$BASH_COMMAND"' ERR

usage() {
  cat <<EOF
${APP_NAME}-Installer für Proxmox VE

  bash ${APP_SLUG}.sh [Optionen]

Optionen:
  --update            Vorhandene Installation aktualisieren (Code, Abhängigkeiten, UI-Build)
  --status            Zustand der bestehenden Installation anzeigen
  --uninstall         Vorhandenen ${APP_NAME}-CT inkl. Daten löschen (braucht --yes)
  --yes, -y           Rückfrage bei --uninstall überspringen
  --id <VMID>         Bestehenden Container explizit adressieren (bei --update/--status/--uninstall)
  --port PORT         Web-Port im Container (Default: ${APP_PORT}, 1024–65535)
  --cpu N             vCPU-Kerne (Default: ${DEFAULT_CPU})
  --memory MB         RAM in MB (Default: ${DEFAULT_RAM})
  --disk GB           Disk in GB (Default: ${DEFAULT_DISK})
  --ip CIDR           Statische IP, z. B. 192.168.1.50/24 (Default: DHCP)
  --gateway IP        Gateway für statische IP
  --storage NAME      Rootfs-Storage erzwingen (Default: automatisch, Thin-Pools bevorzugt)
  --template-storage NAME  Storage für das LXC-Template (Default: ${TEMPLATE_STORAGE})
  --debug, -x         Bash-Trace (set -x) für vollständige Fehlersuche
  --non-interactive   Keine Rückfragen, Defaults + Umgebungsvariablen verwenden
  -h, --help          Diese Hilfe

Umgebungsvariablen:
  CTID CPU RAM DISK UNPRIV BRIDGE STATIC_IP GATEWAY STORAGE TEMPLATE_STORAGE
  CT_PASSWORD ADMIN_PASSWORD APP_PORT

Passwörter:
  ADMIN_PASSWORD    Admin-Passwort für die Web-UI (min. 8 Zeichen; leer = generieren)
  CT_PASSWORD       root-Passwort des LXC (nur für pct enter; leer = generieren)

Beispiele:
  bash -c "\$(wget --no-cache --no-cookies -qLO - ${RAW_URL})"
  CTID=150 ADMIN_PASSWORD=MeinPasswort123 bash ${APP_SLUG}.sh --non-interactive
  bash -c "\$(wget --no-cache --no-cookies -qLO - ${RAW_URL})" -- --update
  bash -c "\$(wget --no-cache --no-cookies -qLO - ${RAW_URL})" -- --status
  bash -c "\$(wget --no-cache --no-cookies -qLO - ${RAW_URL})" -- --uninstall --yes
EOF
}

# ── Argumente ────────────────────────────────────────────────────────────────
# `bash -c "$(wget …)" --id 150` setzt $0 auf "--id" (und $1 auf "150") –
# `bash -c "$(wget …)" -- --update` setzt $0 auf "--" und $1 auf "--update".
# Copy-Paste kann ein überzähliges Anführungszeichen hinterlassen.
parse_args() {
  local -a args=("$@")
  if [[ "$0" == -* && "$0" != "--" ]]; then
    args=("$0" "${args[@]}")
  fi
  local i=0 arg
  while ((i < ${#args[@]})); do
    arg="${args[$i]}"
    case "$arg" in
      ""|"--"|"\""|"'")  ;;
      --update)          ACTION="update" ;;
      --status)          ACTION="status" ;;
      --uninstall)       ACTION="uninstall" ;;
      --yes|-y)          ASSUME_YES=1 ;;
      --debug|-x)        set -x ;;
      --non-interactive) NON_INTERACTIVE=1 ;;
      --id)
        ((i + 1 < ${#args[@]})) || { msg_err "--id braucht eine Container-ID."; exit 1; }
        i=$((i + 1)); CTID="${args[$i]}" ;;
      --id=*)            CTID="${arg#*=}" ;;
      --port)
        ((i + 1 < ${#args[@]})) || { msg_err "--port braucht eine Portnummer."; exit 1; }
        i=$((i + 1)); APP_PORT="${args[$i]}"; APP_PORT_EXPLICIT=1 ;;
      --port=*)          APP_PORT="${arg#*=}"; APP_PORT_EXPLICIT=1 ;;
      --cpu|--cores)
        ((i + 1 < ${#args[@]})) || { msg_err "--cpu braucht eine Zahl."; exit 1; }
        i=$((i + 1)); CPU="${args[$i]}" ;;
      --cpu=*|--cores=*) CPU="${arg#*=}" ;;
      --memory|--ram)
        ((i + 1 < ${#args[@]})) || { msg_err "--memory braucht MB."; exit 1; }
        i=$((i + 1)); RAM="${args[$i]}" ;;
      --memory=*|--ram=*) RAM="${arg#*=}" ;;
      --disk)
        ((i + 1 < ${#args[@]})) || { msg_err "--disk braucht GB."; exit 1; }
        i=$((i + 1)); DISK="${args[$i]}" ;;
      --disk=*)          DISK="${arg#*=}" ;;
      --ip)
        ((i + 1 < ${#args[@]})) || { msg_err "--ip braucht ein CIDR."; exit 1; }
        i=$((i + 1)); STATIC_IP="${args[$i]}" ;;
      --ip=*)            STATIC_IP="${arg#*=}" ;;
      --gateway)
        ((i + 1 < ${#args[@]})) || { msg_err "--gateway braucht eine IP."; exit 1; }
        i=$((i + 1)); GATEWAY="${args[$i]}" ;;
      --gateway=*)       GATEWAY="${arg#*=}" ;;
      --storage)
        ((i + 1 < ${#args[@]})) || { msg_err "--storage braucht einen Namen."; exit 1; }
        i=$((i + 1)); STORAGE="${args[$i]}" ;;
      --storage=*)       STORAGE="${arg#*=}" ;;
      --template-storage)
        ((i + 1 < ${#args[@]})) || { msg_err "--template-storage braucht einen Namen."; exit 1; }
        i=$((i + 1)); TEMPLATE_STORAGE="${args[$i]}" ;;
      --template-storage=*) TEMPLATE_STORAGE="${arg#*=}" ;;
      -h|--help)         usage; exit 0 ;;
      *)                 msg_err "Unbekannte Option: $arg"; usage; exit 1 ;;
    esac
    i=$((i + 1))
  done
}
parse_args "$@"

require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || {
    msg_err "Bitte als root ausführen (Proxmox-Shell oder sudo -i)."
    exit 1
  }
  command -v pct >/dev/null || {
    msg_err "pct nicht gefunden – läuft das auf einem Proxmox-VE-Host?"
    exit 1
  }
}

# ── Interaktion ──────────────────────────────────────────────────────────────
ask() { # <prompt> <default> <zielvariable>
  local prompt=$1 default=$2 __var=$3 answer=""
  if ((NON_INTERACTIVE)); then
    printf -v "$__var" '%s' "$default"
    return
  fi
  if [[ -n "$default" ]]; then
    read -erp "${prompt} [${default}]: " answer
  else
    read -erp "${prompt}: " answer
  fi
  printf -v "$__var" '%s' "${answer:-$default}"
}

ask_yes_no() { # <prompt> <default: y|n>
  local prompt=$1 default=${2:-n} answer=""
  if ((NON_INTERACTIVE)); then
    [[ "$default" == "y" ]]
    return
  fi
  read -r -p "${prompt} [j/N]: " answer
  answer=${answer:-$default}
  [[ "$answer" =~ ^[jJyY]$ ]]
}

# ── Container-Helfer ─────────────────────────────────────────────────────────
next_free_id() {
  local id
  id=$(pvesh get /cluster/nextid --output-format json 2>/dev/null | tr -d '"' || true)
  [[ "$id" =~ ^[0-9]+$ ]] || id=100
  while pct status "$id" &>/dev/null || qm status "$id" &>/dev/null; do
    id=$((id + 1))
  done
  printf '%s\n' "$id"
}

validate_ctid() {
  local id=$1
  [[ "$id" =~ ^[0-9]+$ ]] || { msg_err "CTID muss numerisch sein (ist: ${id:-leer})."; return 1; }
  ((id >= 100 && id <= 999999999)) || {
    msg_err "CTID muss zwischen 100 und 999999999 liegen."
    return 1
  }
  if pct status "$id" &>/dev/null || qm status "$id" &>/dev/null; then
    msg_err "ID $id ist bereits belegt (CT oder VM)."
    return 1
  fi
  return 0
}

ct_running() {
  local st
  st=$(pct status "$1" 2>/dev/null) || return 1
  [[ "$st" == *running* ]]
}

ct_hostname() {
  pct config "$1" 2>/dev/null | awk -F': *' '/^hostname:/ {print $2; exit}' | tr -d '\r' || true
}

require_ours_ct() {
  local hn
  hn=$(ct_hostname "$CTID")
  if [[ "$hn" != "$APP_SLUG" ]]; then
    msg_err "CT ${CTID} gehört nicht zu ${APP_NAME} (Hostname: ${hn:-unbekannt}, erwartet: ${APP_SLUG})."
    exit 1
  fi
}

find_existing_ct() {
  local id
  id=$(pct list 2>/dev/null | awk -v n="$APP_SLUG" '
    NR > 1 {
      line = $0
      sub(/[[:space:]]+$/, "", line)
      nf = split(line, f, /[[:space:]]+/)
      if (nf >= 3 && f[nf] == n) { print f[1]; exit }
    }') || true
  [[ -n "$id" ]] || return 1
  printf '%s\n' "$id"
}

# ── Zugangsdaten / Env-Datei ─────────────────────────────────────────────────
generate_admin_password() { openssl rand -hex 8; }
generate_session_secret() { openssl rand -hex 32; }

write_env_file() {
  local admin_pw=$1 secret=$2 tmp
  tmp=$(mktemp)
  {
    printf '# FestWand – erzeugt von install/%s.sh\n' "$APP_SLUG"
    printf 'ADMIN_PASSWORD=%s\n' "$admin_pw"
    printf 'SESSION_SECRET=%s\n' "$secret"
    printf 'FESTWAND_DATA_DIR=%s\n' "$DATA_DIR"
    printf 'APP_PORT=%s\n' "$APP_PORT"
    printf 'TZ=Europe/Berlin\n'
  } > "$tmp"
  pct exec "$CTID" -- install -d -m 750 "$ETC_DIR"
  pct exec "$CTID" -- tee "$ENV_FILE" >/dev/null < "$tmp"
  rm -f "$tmp"
  pct exec "$CTID" -- chown root:"$SERVICE_USER" "$ENV_FILE"
  pct exec "$CTID" -- chmod 640 "$ENV_FILE"
  ENV_CHANGED_EXPECTED=1
}

# Bestehende Env-Datei erhalten; fehlende Werte ergänzen. Setzt ADMIN_PASSWORD + SESSION_SECRET.
ensure_env_file() {
  local raw="" loaded_pw="" loaded_secret="" loaded_port="" port_changed=0
  if pct exec "$CTID" -- test -f "$ENV_FILE" 2>/dev/null; then
    raw=$(pct exec "$CTID" -- cat "$ENV_FILE" 2>/dev/null | tr -d '\r' || true)
    loaded_pw=$(printf '%s\n' "$raw" | awk -F= '/^ADMIN_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}')
    loaded_secret=$(printf '%s\n' "$raw" | awk -F= '/^SESSION_SECRET=/{sub(/^[^=]*=/,""); print; exit}')
    loaded_port=$(printf '%s\n' "$raw" | awk -F= '/^APP_PORT=/{sub(/^[^=]*=/,""); print; exit}')
  fi
  if [[ "$loaded_port" =~ ^[0-9]+$ ]] && ((loaded_port >= 1024 && loaded_port <= 65535)); then
    if ((APP_PORT_EXPLICIT == 1)) && [[ "$APP_PORT" != "$loaded_port" ]]; then
      port_changed=1
    else
      APP_PORT="$loaded_port"
    fi
  fi
  if [[ -n "$loaded_pw" && -n "$loaded_secret" ]]; then
    ADMIN_PASSWORD="$loaded_pw"
    SESSION_SECRET="$loaded_secret"
    if ((port_changed)); then
      write_env_file "$ADMIN_PASSWORD" "$SESSION_SECRET"
      msg_ok "Port auf ${APP_PORT} geändert – Zugangsdaten bleiben erhalten (${ENV_FILE})"
    else
      msg_info "Bestehende Konfiguration bleibt erhalten (${ENV_FILE})"
    fi
    return 0
  fi
  [[ -n "$loaded_pw" ]] || loaded_pw="${ADMIN_PASSWORD:-$(generate_admin_password)}"
  [[ -n "$loaded_secret" ]] || loaded_secret="${SESSION_SECRET:-$(generate_session_secret)}"
  ADMIN_PASSWORD="$loaded_pw"
  SESSION_SECRET="$loaded_secret"
  write_env_file "$ADMIN_PASSWORD" "$SESSION_SECRET"
  msg_ok "Konfiguration nach ${ENV_FILE} geschrieben (Modus 640)"
}

load_admin_credentials() {
  local raw pw
  raw=$(pct exec "$CTID" -- cat "$ENV_FILE" 2>/dev/null | tr -d '\r' || true)
  pw=$(printf '%s\n' "$raw" | awk -F= '/^ADMIN_PASSWORD=/{sub(/^[^=]*=/,""); print; exit}')
  [[ -n "$pw" ]] && ADMIN_PASSWORD="$pw"
}

load_installed_port() {
  local raw port
  raw=$(pct exec "$CTID" -- cat "$ENV_FILE" 2>/dev/null | tr -d '\r' || true)
  port=$(printf '%s\n' "$raw" | awk -F= '/^APP_PORT=/{sub(/^[^=]*=/,""); print; exit}')
  if [[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1024 && port <= 65535)); then
    APP_PORT="$port"
  fi
}

validate_port() {
  [[ "$APP_PORT" =~ ^[0-9]+$ ]] && ((APP_PORT >= 1024 && APP_PORT <= 65535)) || {
    msg_err "Port muss zwischen 1024 und 65535 liegen (ist: ${APP_PORT})."; exit 1; }
}

# ── Validierung ──────────────────────────────────────────────────────────────
validate_settings() {
  [[ "$CPU" =~ ^[0-9]+$ ]] && ((CPU >= 1 && CPU <= 64)) || {
    msg_err "CPU muss zwischen 1 und 64 liegen (ist: ${CPU})."; exit 1; }
  [[ "$RAM" =~ ^[0-9]+$ ]] && ((RAM >= 512 && RAM <= 1048576)) || {
    msg_err "RAM muss zwischen 512 und 1048576 MB liegen (ist: ${RAM})."; exit 1; }
  [[ "$DISK" =~ ^[0-9]+$ ]] && ((DISK >= 4 && DISK <= 4096)) || {
    msg_err "DISK muss zwischen 4 und 4096 GB liegen (ist: ${DISK})."; exit 1; }
  [[ "$UNPRIV" == "0" || "$UNPRIV" == "1" ]] || {
    msg_err "UNPRIV muss 0 oder 1 sein."; exit 1; }
  [[ -n "$BRIDGE" ]] || { msg_err "BRIDGE darf nicht leer sein."; exit 1; }
  validate_port
  if [[ -n "$STATIC_IP" ]]; then
    [[ "$STATIC_IP" =~ ^[0-9.]+/[0-9]{1,2}$ ]] || {
      msg_err "STATIC_IP muss CIDR sein, z. B. 192.168.1.50/24."; exit 1; }
    [[ -n "$GATEWAY" ]] || { msg_err "STATIC_IP gesetzt, aber GATEWAY fehlt."; exit 1; }
  fi
  if [[ -n "${ADMIN_PASSWORD:-}" && ${#ADMIN_PASSWORD} -lt 8 ]]; then
    msg_err "ADMIN_PASSWORD muss mindestens 8 Zeichen lang sein."
    exit 1
  fi
  return 0
}

# ── Storage: Thin-Pools zuerst, aber nur mit Reserve ─────────────────────────
select_storage() {
  if [[ -n "$STORAGE" ]]; then
    local known
    known=$(pvesm status --content rootdir 2>/dev/null | awk -v s="$STORAGE" 'NR>1 && $1 == s {print $1; exit}' || true)
    if [[ "$known" != "$STORAGE" ]]; then
      msg_err "Storage '$STORAGE' existiert nicht oder unterstützt kein rootdir."
      exit 1
    fi
    msg_warn "Storage '${STORAGE}' explizit vorgegeben – Platz/Reserve selbst geprüft?"
    return
  fi

  # pvesm status: Name Type Status Total Used Available %. PVE 9 druckt KiB
  # (Header enthält "KiB"), ältere Versionen Bytes – der Header verrät die Einheit.
  local -a rows=()
  mapfile -t rows < <(pvesm status --content rootdir 2>/dev/null | LC_ALL=C awk '
    NR==1 { kib = ($0 ~ /KiB/) ? 1 : 0; next }
    $3 != "active" { next }
    {
      total = $4
      avail = $(NF-1)
      div = kib ? 1048576 : 1073741824
      printf "%s %s %.1f %.1f\n", $1, $2, total / div, avail / div
    }')

  local thin_pick="" thin_pick_avail="" other_pick="" other_pick_avail=""
  local row name type total_gb avail_gb reserve_gb fits
  for row in "${rows[@]}"; do
    read -r name type total_gb avail_gb <<< "$row"
    case "$type" in
      lvmthin|zfspool|btrfs)
        # Thin-Pool nur wählen, wenn nach der Disk mind. 25 % (min. 5 GB) frei bleiben.
        reserve_gb=$(LC_ALL=C awk -v t="$total_gb" 'BEGIN { r = t + 0; r = r * 0.25; if (r < 5) r = 5; printf "%.1f", r }')
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$DISK" -v r="$reserve_gb" \
          'BEGIN { a += 0; d += 0; r += 0; print (a - d >= r) ? "1" : "0" }')
        if [[ "$fits" == "1" && -z "$thin_pick" ]]; then
          thin_pick="$name"; thin_pick_avail="$avail_gb"
        fi
        ;;
      dir|lvm)
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$DISK" 'BEGIN { a += 0; d += 0; print (a >= d) ? "1" : "0" }')
        if [[ "$fits" == "1" && -z "$other_pick" ]]; then
          other_pick="$name"; other_pick_avail="$avail_gb"
        fi
        ;;
    esac
  done

  if [[ -n "$thin_pick" ]]; then
    STORAGE="$thin_pick"
    msg_info "Storage automatisch gewählt: ${STORAGE} (Thin-Pool, ${thin_pick_avail} GB frei)"
  elif [[ -n "$other_pick" ]]; then
    STORAGE="$other_pick"
    msg_info "Storage automatisch gewählt: ${STORAGE} (${other_pick_avail} GB frei)"
    msg_info "Hinweis: Thin-Pool hatte nicht genug Platz/Reserve – daher ${STORAGE}."
  else
    msg_err "Kein Storage hat genug freien Platz für ${DISK} GB (Thin-Pool zusätzlich mit 25 %/min. 5 GB Reserve)."
    msg_info "pvesm status prüfen, aufräumen, kleineres Disk wählen oder STORAGE explizit setzen."
    exit 1
  fi
}

# ── Template ─────────────────────────────────────────────────────────────────
select_template() {
  CURRENT_STAGE="Template"
  local arch tpl
  arch=$(dpkg --print-architecture 2>/dev/null || echo amd64)
  msg_info "Aktualisiere Template-Liste (pveam update)"
  pveam update >/dev/null 2>&1 || true

  tpl=$(pveam available --section system 2>/dev/null \
    | awk -v p="^${DEFAULT_OS}-${DEFAULT_OS_VERSION}-standard_" -v a="_${arch}." \
        '$2 ~ p && index($2, a) > 0 {print $2}' \
    | sort -V | tail -n1)
  [[ -n "$tpl" ]] || {
    msg_err "Kein Template ${DEFAULT_OS}-${DEFAULT_OS_VERSION}-standard für Architektur ${arch} verfügbar."
    exit 1
  }

  local tpl_vols=""
  tpl_vols=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null || true)
  if [[ "$tpl_vols" != *"/${tpl}"* ]]; then
    msg_info "Lade Template ${tpl} nach ${TEMPLATE_STORAGE}"
    pveam download "$TEMPLATE_STORAGE" "$tpl" >/dev/null 2>&1 || true
    tpl_vols=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null || true)
  fi

  TEMPLATE_VOLID=$(printf '%s\n' "$tpl_vols" | awk -v b="$tpl" '
    {
      line = $0
      sub(/^.*\//, "", line)
      sub(/[[:space:]].*$/, "", line)
      if (line == b) { print $1; exit }
    }' || true)
  [[ -n "$TEMPLATE_VOLID" ]] || {
    msg_err "Template ${tpl} wurde nicht in '${TEMPLATE_STORAGE}' gefunden (pveam list ${TEMPLATE_STORAGE})."
    exit 1
  }
  msg_ok "Template: ${TEMPLATE_VOLID}"
}

# ── Container ────────────────────────────────────────────────────────────────
create_container() {
  CURRENT_STAGE="Container-Erstellung"
  local net="name=eth0,bridge=${BRIDGE}"
  if [[ -n "$STATIC_IP" ]]; then
    net+=",ip=${STATIC_IP}"
    [[ -n "$GATEWAY" ]] && net+=",gw=${GATEWAY}"
  else
    net+=",ip=dhcp"
  fi

  local -a args=(
    "$CTID" "$TEMPLATE_VOLID"
    --hostname "$APP_SLUG"
    --cores "$CPU"
    --memory "$RAM"
    --swap "$RAM"
    --rootfs "${STORAGE}:${DISK}"
    --net0 "$net"
    --unprivileged "$UNPRIV"
    --features "nesting=1,keyctl=1"
    --onboot 1
    --start 1
    --description "${APP_NAME} - Foto-Wand fuer Events - ${REPO_URL}"
  )
  [[ -n "$CT_PASSWORD" ]] && args+=(--password "$CT_PASSWORD")

  msg_info "Erstelle Container ${CTID}: ${CPU} vCPU, ${RAM} MB RAM, ${DISK} GB Disk, ${STORAGE}"
  pct create "${args[@]}"
  pct set "$CTID" --onboot 1 >/dev/null
  local ob
  ob=$(pct config "$CTID" 2>/dev/null | awk -F': *' '/^onboot:/ {print $2; exit}' || true)
  [[ "$ob" == "1" ]] || {
    msg_err "onboot konnte nicht auf 1 gesetzt werden (ist: ${ob:-leer})."
    exit 1
  }
  msg_ok "Container ${CTID} erstellt und gestartet (onboot: 1)"
}

wait_for_container() {
  CURRENT_STAGE="Container-Start"
  local i
  for ((i = 1; i <= 60; i++)); do
    ct_running "$CTID" && break
    sleep 1
  done
  ct_running "$CTID" || {
    msg_err "Container ${CTID} läuft nach 60 s nicht."
    exit 1
  }

  for ((i = 1; i <= 90; i++)); do
    CT_IP=$(pct exec "$CTID" -- ip -4 -o addr show dev eth0 2>/dev/null \
      | awk '{print $4}' | cut -d/ -f1 | head -n1 | tr -d '\r' || true)
    [[ -n "$CT_IP" ]] && break
    sleep 1
  done
  [[ -n "$CT_IP" ]] || {
    msg_err "Container ${CTID} hat keine IPv4-Adresse erhalten."
    pct exec "$CTID" -- ip addr || true
    exit 1
  }
  msg_ok "Container-IP: ${CT_IP}"
}

# ── Laufzeit im Container ────────────────────────────────────────────────────
install_runtime() {
  CURRENT_STAGE="Laufzeit (APT)"
  msg_info "Installiere Python 3, Node.js, git und Basiswerkzeuge im Container"
  pct exec "$CTID" -- env DEBIAN_FRONTEND=noninteractive bash -s <<'INNER'
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

# apt-Lock-Retry: bei parallelen apt-Läufen im frischen CT bis zu 5× warten.
ok=0
for attempt in 1 2 3 4 5; do
  if apt-get update -qq -o Acquire::Retries=3 \
    && apt-get install -y -qq --no-install-recommends -o Acquire::Retries=3 \
         ca-certificates curl git openssl python3 python3-venv python3-pip \
         nodejs npm iproute2 procps tzdata; then
    ok=1
    break
  fi
  echo "apt-Versuch ${attempt} fehlgeschlagen (evtl. Lock) – warte 10 s" >&2
  sleep 10
done
[[ "$ok" -eq 1 ]] || { echo "apt-Installation nach 5 Versuchen fehlgeschlagen." >&2; exit 1; }
apt-get check >/dev/null
for pkg in ca-certificates curl git openssl python3 python3-venv python3-pip nodejs npm iproute2 tzdata; do
  dpkg -s "$pkg" >/dev/null 2>&1 || { echo "Paket ${pkg} fehlt nach apt-Installation." >&2; exit 1; }
done
timedatectl set-timezone Europe/Berlin >/dev/null 2>&1 || true
node --version
npm --version
python3 --version
INNER
  msg_ok "Laufzeit bereit (Python 3, Node.js, git)"
}

# Holt/aktualisiert den Code, baut das venv, baut das React-Frontend und legt Rechte gerade.
run_app_install_inner() {
  CURRENT_STAGE="App-Installation"
  msg_info "Installiere/aktualisiere FestWand im Container (git, venv, npm build) ..."
  pct exec "$CTID" -- env DEBIAN_FRONTEND=noninteractive bash -s -- \
    "$APP_PORT" "$SERVICE_USER" "$INSTALL_DIR" "$DATA_DIR" "$REPO_URL" "$REPO_BRANCH" <<'INNER'
set -Eeuo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
PORT="$1"; SERVICE_USER="$2"; INSTALL_DIR="$3"; DATA_DIR="$4"; REPO_URL="$5"; REPO_BRANCH="$6"

if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
fi
install -d -m 750 -o "$SERVICE_USER" -g "$SERVICE_USER" "$DATA_DIR"
install -d -m 750 /etc/festwand

# Vite 8 braucht Node >= 20.19 bzw. >= 22.12 – Debian 13 liefert 20.19.
node_ok=$(node -e 'const [a,b]=process.versions.node.split(".").map(Number); console.log((a>22||(a===22&&b>=12)||(a===20&&b>=19))?"1":"0")' 2>/dev/null || echo 0)
if [[ "$node_ok" != "1" ]]; then
  echo "Node.js zu alt – installiere Node.js 22 (NodeSource) ..."
  curl -fsSL --retry 3 --max-time 60 https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
  bash /tmp/nodesource_setup.sh >/dev/null
  rm -f /tmp/nodesource_setup.sh
  apt-get install -y -qq --no-install-recommends nodejs
fi

if [[ -d "$INSTALL_DIR/.git" ]]; then
  git config --global --add safe.directory "$INSTALL_DIR" 2>/dev/null || true
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$REPO_BRANCH"
  git -C "$INSTALL_DIR" reset --hard "origin/${REPO_BRANCH}"
else
  rm -rf "$INSTALL_DIR"
  git clone --depth 1 --branch "$REPO_BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi

cd "$INSTALL_DIR"
if [[ ! -x "$INSTALL_DIR/.venv/bin/python" ]]; then
  python3 -m venv "$INSTALL_DIR/.venv"
fi
"$INSTALL_DIR/.venv/bin/python" -m pip install --quiet --upgrade pip
"$INSTALL_DIR/.venv/bin/python" -m pip install --quiet --no-cache-dir -r requirements.txt

cd "$INSTALL_DIR/web"
export npm_config_cache=/tmp/festwand-npm-cache
if ! npm ci --no-audit --no-fund --fetch-retries=3 --fetch-timeout=120000; then
  echo "npm ci fehlgeschlagen – versuche npm install ..."
  npm install --no-audit --no-fund --fetch-retries=3 --fetch-timeout=120000
fi
npm run build
test -s dist/index.html
test -s dist/sw.js
rm -rf "$INSTALL_DIR/web/node_modules" "$npm_config_cache"

cd "$INSTALL_DIR"
"$INSTALL_DIR/.venv/bin/python" -c 'import app; print(app.__version__)' > "$INSTALL_DIR/VERSION"
chmod 644 "$INSTALL_DIR/VERSION"
chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR"
echo "FestWand $(cat "$INSTALL_DIR/VERSION") bereit (Port ${PORT})"
INNER
  msg_ok "FestWand-Code gebaut, Abhängigkeiten installiert und Rechte gesetzt"
}

setup_service() {
  CURRENT_STAGE="systemd-Service"
  local unit_raw unit_tmp
  unit_raw=$(pct exec "$CTID" -- cat "${INSTALL_DIR}/deploy/${SERVICE_NAME}.service" 2>/dev/null || true)
  if [[ "$unit_raw" != *"ExecStart=/opt/${APP_SLUG}/.venv/bin/uvicorn"* || "$unit_raw" != *"__PORT__"* ]]; then
    msg_err "systemd-Unit in ${INSTALL_DIR}/deploy/${SERVICE_NAME}.service fehlt oder ist ungültig."
    exit 1
  fi
  unit_tmp=$(mktemp)
  printf '%s\n' "$unit_raw" | sed "s/__PORT__/${APP_PORT}/g" > "$unit_tmp"
  pct exec "$CTID" -- tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null < "$unit_tmp"
  rm -f "$unit_tmp"
  pct exec "$CTID" -- chmod 644 "/etc/systemd/system/${SERVICE_NAME}.service"
  pct exec "$CTID" -- systemctl daemon-reload
  pct exec "$CTID" -- systemctl enable "$SERVICE_NAME" >/dev/null
  msg_ok "Service ${SERVICE_NAME}.service installiert und aktiviert (Port ${APP_PORT})"
}

# ── Verifikation ─────────────────────────────────────────────────────────────
show_diagnostics() {
  msg_info "---- Diagnose ----"
  pct exec "$CTID" -- systemctl status "$SERVICE_NAME" --no-pager -l 2>&1 | tail -n 25 || true
  pct exec "$CTID" -- journalctl -u "$SERVICE_NAME" -n 100 --no-pager 2>&1 || true
  pct exec "$CTID" -- ss -ltnp 2>&1 || true
}

verify() {
  CURRENT_STAGE="Verifikation"
  local ok=1 i active=0 http_ok=0 code body resp asset path
  for ((i = 1; i <= 30; i++)); do
    if pct exec "$CTID" -- systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null; then
      active=1
      break
    fi
    sleep 2
  done
  if ((active)); then
    msg_ok "Service ${SERVICE_NAME} ist aktiv"
  else
    msg_err "Service ${SERVICE_NAME} ist NICHT aktiv"
    ok=0
  fi

  for ((i = 1; i <= 45; i++)); do
    resp=$(curl -sS --max-time 8 -w $'\n%{http_code}' "http://${CT_IP}:${APP_PORT}${HEALTH_PATH}" 2>/dev/null || true)
    code="${resp##*$'\n'}"
    body="${resp%$'\n'*}"
    if [[ "$code" == "200" && "$body" == *'"status"'* && "$body" == *'"ok"'* ]]; then
      http_ok=1
      break
    fi
    sleep 2
  done
  if ((http_ok)); then
    msg_ok "Health: GET http://${CT_IP}:${APP_PORT}${HEALTH_PATH} -> 200"
  else
    msg_err "Health-Check antwortet nicht auf Port ${APP_PORT} (HTTP ${code:-000})"
    ok=0
  fi

  resp=$(curl -sSL --max-time 10 -w $'\n%{http_code}' "http://${CT_IP}:${APP_PORT}/" 2>/dev/null || true)
  code="${resp##*$'\n'}"
  body="${resp%$'\n'*}"
  if [[ "$code" == "200" && "$body" == *"FestWand"* ]]; then
    msg_ok "Web-UI: GET / -> 200 (FestWand)"
  else
    msg_err "Web-UI nicht erreichbar (HTTP ${code:-000})"
    ok=0
  fi

  asset=$(printf '%s\n' "$body" | sed -n 's/.*src="\(\/assets\/[^"]*\.js\)".*/\1/p' | head -n1 || true)
  if [[ -n "$asset" ]]; then
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "http://${CT_IP}:${APP_PORT}${asset}" 2>/dev/null || true)
    if [[ "$code" == "200" ]]; then
      msg_ok "Web-UI-Asset: ${asset} -> 200"
    else
      msg_err "Web-UI-Asset ${asset} -> HTTP ${code:-000}"
      ok=0
    fi
  else
    msg_err "Kein JS-Asset im HTML gefunden – UI unvollständig."
    ok=0
  fi

  for path in /manifest.webmanifest /sw.js; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "http://${CT_IP}:${APP_PORT}${path}" 2>/dev/null || true)
    if [[ "$code" == "200" ]]; then
      msg_ok "PWA: ${path} -> 200"
    else
      msg_err "PWA: ${path} -> HTTP ${code:-000}"
      ok=0
    fi
  done

  code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 8 "http://${CT_IP}:${APP_PORT}/api/admin/events" 2>/dev/null || true)
  if [[ "$code" == "401" ]]; then
    msg_ok "Admin-API ohne Login blockiert (HTTP 401)"
  else
    msg_err "Admin-API nicht geschützt (HTTP ${code:-000}, erwartet 401)"
    ok=0
  fi

  if ((!ok)); then
    show_diagnostics
    msg_err "Installation unvollständig – siehe Ausgabe oben."
    exit 1
  fi
}

summary() {
  local verdict ver storage_info rootfs disk_info
  if [[ "$ACTION" == "update" ]]; then verdict="aktualisiert"; else verdict="installiert"; fi
  ver=$(pct exec "$CTID" -- cat "$INSTALL_DIR/VERSION" 2>/dev/null | tr -d '\r\n' || true)
  [[ -n "$ver" ]] || ver="${DEFAULT_VERSION}"
  if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
    load_admin_credentials || true
  fi

  printf '\n'
  msg_ok "${APP_NAME} wurde erfolgreich ${verdict} (Version ${ver})."
  printf '  Web-UI     : %shttp://%s:%s/%s\n' "$GN" "$CT_IP" "$APP_PORT" "$CL"
  printf '  Admin      : http://%s:%s/admin\n' "$CT_IP" "$APP_PORT"
  printf '  TV/Beamer  : Wand-Link im Admin-Bereich („Wand öffnen“), z. B. http://%s:%s/wall/<event>\n' "$CT_IP" "$APP_PORT"
  printf '  Gäste      : Gäste-Link + QR-Code + Poster ebenfalls im Admin-Bereich\n'
  printf '  Konfig     : %s (Modus 640, root:%s)\n' "$ENV_FILE" "$SERVICE_USER"
  printf '  Daten      : %s (SQLite + Fotos)\n' "$DATA_DIR"
  printf '  Hostname   : %s\n' "$APP_SLUG"
  printf '  CTID       : %s\n' "$CTID"
  rootfs=$(pct config "$CTID" 2>/dev/null | awk -F': ' '/^rootfs/ {print $2; exit}' || true)
  storage_info="${STORAGE:-}"
  if [[ -z "$storage_info" && -n "$rootfs" ]]; then
    storage_info="${rootfs%%:*}"
  fi
  disk_info=$(printf '%s\n' "$rootfs" | sed -n 's/.*size=\([^,]*\).*/\1/p')
  [[ -n "$disk_info" ]] || disk_info="${DISK}G"
  printf '  Ressourcen : %s vCPU, %s MB RAM, %s Disk' "$CPU" "$RAM" "$disk_info"
  [[ -n "$storage_info" ]] && printf ' (%s)' "$storage_info"
  printf '\n'
  if [[ -n "${CT_PASSWORD:-}" ]]; then
    printf '  Root-PW    : %s (nur für pct enter; wird im Klartext angezeigt – danach ändern!)\n' "$CT_PASSWORD"
  fi
  printf '  Konsole    : pct enter %s\n' "$CTID"
  printf '  Update     : bash -c "$(wget --no-cache --no-cookies -qLO - %s)" -- --update\n' "$RAW_URL"
  printf '  Status     : bash -c "$(wget --no-cache --no-cookies -qLO - %s)" -- --status\n' "$RAW_URL"
  printf '  Entfernen  : bash -c "$(wget --no-cache --no-cookies -qLO - %s)" -- --uninstall --yes\n' "$RAW_URL"
  printf '\n  ══════════════════════════════════════════════════════════\n'
  printf '  Admin-Zugang (direkt anmelden):\n'
  printf '  Web-UI / Admin : %shttp://%s:%s/admin%s\n' "$GN" "$CT_IP" "$APP_PORT" "$CL"
  if [[ -n "${ADMIN_PASSWORD:-}" ]]; then
    printf '  Passwort       : %s\n' "$ADMIN_PASSWORD"
  else
    printf '  Passwort       : siehe %s\n' "$ENV_FILE"
  fi
  printf '  ══════════════════════════════════════════════════════════\n'
}

# ── Update ───────────────────────────────────────────────────────────────────
update_script() {
  CURRENT_STAGE="Update"
  pct status "$CTID" &>/dev/null || {
    msg_err "Container ${CTID} existiert nicht."
    exit 1
  }
  require_ours_ct
  if ! ct_running "$CTID"; then
    msg_info "Starte gestoppten Container ${CTID}"
    pct start "$CTID"
  fi
  wait_for_container
  pct exec "$CTID" -- test -d "${INSTALL_DIR}/.git" || {
    msg_err "CT ${CTID} enthält keine ${APP_NAME}-Installation (${INSTALL_DIR}/.git fehlt)."
    exit 1
  }
  pct exec "$CTID" -- test -f "${INSTALL_DIR}/web/package.json" || {
    msg_err "CT ${CTID} enthält keinen FestWand-Code (web/package.json fehlt)."
    exit 1
  }

  local env_hash_before env_hash_after
  env_hash_before=$(pct exec "$CTID" -- sha256sum "$ENV_FILE" 2>/dev/null | awk '{print $1}' | tr -d '\r' || true)
  ensure_env_file
  run_app_install_inner
  setup_service
  pct exec "$CTID" -- systemctl restart "$SERVICE_NAME"
  verify

  env_hash_after=$(pct exec "$CTID" -- sha256sum "$ENV_FILE" 2>/dev/null | awk '{print $1}' | tr -d '\r' || true)
  if [[ -n "$env_hash_before" && "$env_hash_before" == "$env_hash_after" ]]; then
    msg_ok "Konfiguration erhalten (SHA-256 ${env_hash_before:0:12}… unverändert)"
  elif [[ -z "$env_hash_before" ]]; then
    msg_warn "Konfigurations-Hash vor dem Update nicht ermittelbar – Erhalt nicht prüfbar."
  elif ((ENV_CHANGED_EXPECTED == 1)); then
    msg_ok "Konfiguration aktualisiert (z. B. Port ${APP_PORT}); Zugangsdaten und Daten bleiben erhalten."
  else
    msg_warn "Konfigurations-Hash hat sich geändert (${env_hash_before:0:12}… -> ${env_hash_after:0:12}…)."
  fi
  msg_ok "Daten in ${DATA_DIR} bleiben unberührt (Events, Fotos, Einstellungen)."
  msg_ok "Update abgeschlossen."
}

# ── Status ───────────────────────────────────────────────────────────────────
status_script() {
  CURRENT_STAGE="Status"
  if [[ -z "$CTID" ]]; then
    CTID=$(find_existing_ct || true)
    [[ -n "$CTID" ]] || {
      msg_err "Keine ${APP_NAME}-Installation gefunden (kein CT mit Hostname ${APP_SLUG})."
      exit 1
    }
  fi
  pct status "$CTID" &>/dev/null || {
    msg_err "CT ${CTID} existiert nicht."
    exit 1
  }
  require_ours_ct
  load_installed_port

  local state="stopped" ip="" svc="inactive" http_code="000" version="unbekannt"
  ct_running "$CTID" && state="running"
  if [[ "$state" == "running" ]]; then
    pct exec "$CTID" -- systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null && svc="active" || true
    ip=$(pct exec "$CTID" -- hostname -I 2>/dev/null | tr ' ' '\n' | sed -n '1p' | tr -d '\r' || true)
    if [[ -n "$ip" ]]; then
      http_code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 \
        "http://${ip}:${APP_PORT}${HEALTH_PATH}" 2>/dev/null || true)
      [[ -n "$http_code" ]] || http_code="000"
    fi
    version=$(pct exec "$CTID" -- cat "$INSTALL_DIR/VERSION" 2>/dev/null | tr -d '\r\n' || true)
    [[ -n "$version" ]] || version="unbekannt"
  fi
  printf '  Container : %s (%s)\n' "$CTID" "$APP_SLUG"
  printf '  Zustand   : %s\n' "$state"
  printf '  Service   : %s (%s)\n' "$svc" "$SERVICE_NAME"
  printf '  Version   : %s\n' "$version"
  printf '  IP        : %s\n' "${ip:-<keine>}"
  printf '  HTTP      : %s -> http://%s:%s%s\n' "$http_code" "${ip:-<ip>}" "$APP_PORT" "$HEALTH_PATH"
  printf '  Admin     : http://%s:%s/admin (Passwort in %s)\n' "${ip:-<ip>}" "$APP_PORT" "$ENV_FILE"
  [[ "$state" == "running" && "$svc" == "active" ]] || exit 1
}

# ── Deinstallation ───────────────────────────────────────────────────────────
uninstall_script() {
  CURRENT_STAGE="Deinstallation"
  if [[ -z "$CTID" ]]; then
    CTID=$(find_existing_ct || true)
    [[ -n "$CTID" ]] || {
      msg_err "Keine ${APP_NAME}-Installation gefunden (kein CT mit Hostname ${APP_SLUG})."
      exit 0
    }
  fi
  pct status "$CTID" &>/dev/null || {
    msg_info "CT ${CTID} existiert nicht – nichts zu tun."
    exit 0
  }
  require_ours_ct
  if ((ASSUME_YES != 1)); then
    if ((NON_INTERACTIVE)); then
      msg_err "--uninstall im --non-interactive-Modus braucht --yes."
      exit 1
    fi
    if ! ask_yes_no "CT ${CTID} (${APP_SLUG}) inklusive aller Fotos und Daten endgültig löschen?" n; then
      msg_info "Abgebrochen – nichts gelöscht."
      exit 0
    fi
  fi
  msg_info "Stoppe und lösche CT ${CTID} ..."
  pct stop "$CTID" >/dev/null 2>&1 || true
  pct destroy "$CTID" --purge
  msg_ok "CT ${CTID} (${APP_NAME}) wurde gelöscht."
  pvesm status --content rootdir || true
}

# ── Hauptablauf ──────────────────────────────────────────────────────────────
main() {
  require_root
  : > "$LOG_FILE" 2>/dev/null || true
  chmod 600 "$LOG_FILE" 2>/dev/null || true
  if [[ "${FESTWAND_NO_LOG:-0}" != "1" ]]; then
    exec > >(tee -a "$LOG_FILE") 2> >(tee -a "$LOG_FILE" >&2)
  fi
  msg_info "Protokoll: ${LOG_FILE}"

  if [[ "$ACTION" == "status" ]]; then
    status_script
    exit 0
  fi
  if [[ "$ACTION" == "uninstall" ]]; then
    uninstall_script
    exit 0
  fi

  if [[ "$ACTION" == "update" ]]; then
    if [[ -z "$CTID" ]]; then
      CTID=$(find_existing_ct || true)
    fi
    if [[ -z "$CTID" ]]; then
      if ((NON_INTERACTIVE)); then
        msg_err "Kein bestehender ${APP_NAME}-CT gefunden – bitte CTID (oder --id) setzen."
        exit 1
      fi
      ask "Container-ID der bestehenden Installation" "" CTID
      [[ -n "$CTID" ]] || { msg_err "Keine Container-ID angegeben."; exit 1; }
    fi
    validate_port
    update_script
    summary
    exit 0
  fi

  # Installationspfad: bestehende Installation per Hostname finden (idempotent).
  if [[ -z "$CTID" ]]; then
    local existing
    existing=$(find_existing_ct || true)
    if [[ -n "$existing" ]]; then
      CTID="$existing"
      msg_warn "Bestehende ${APP_NAME}-Installation gefunden: CT ${CTID} (Hostname ${APP_SLUG})."
    else
      CTID=$(next_free_id)
    fi
  fi

  # Idempotenz: existierender Container → Update anbieten statt neu anlegen.
  if pct status "$CTID" &>/dev/null; then
    msg_warn "Container ${CTID} existiert bereits."
    require_ours_ct
    if ask_yes_no "Update von ${APP_NAME} in ${CTID} durchführen?" y; then
      validate_port
      ACTION="update"
      update_script
      summary
      exit 0
    fi
    msg_info "Kein Update gewünscht – beende."
    exit 0
  fi

  validate_settings

  # Interaktive Abfragen (Defaults in Klammern).
  if ((!NON_INTERACTIVE)); then
    local input
    ask "Container-ID" "$CTID" input
    while ! validate_ctid "$input"; do
      ask "Container-ID" "$CTID" input
    done
    CTID="$input"

    ask "CPU-Kerne" "$CPU" CPU
    ask "RAM in MB (min. 512)" "$RAM" RAM
    ask "Disk in GB (min. 4)" "$DISK" DISK

    if ask_yes_no "Unprivileged Container (empfohlen)?" y; then
      UNPRIV=1
    else
      UNPRIV=0
      msg_warn "Privileged Container: mehr Rechte im Host-Kernel. Nur wenn die App es zwingend braucht."
    fi

    ask "Statische IP (CIDR, leer = DHCP)" "$STATIC_IP" STATIC_IP
    if [[ -n "$STATIC_IP" ]]; then
      ask "Gateway" "$GATEWAY" GATEWAY
    fi
    ask "Root-Passwort für den Container (leer = generieren)" "$CT_PASSWORD" CT_PASSWORD
    [[ -n "$CT_PASSWORD" ]] || CT_PASSWORD=$(openssl rand -base64 12 | tr -d '/+=')
    ask "Admin-Passwort für die Web-UI (min. 8 Zeichen, leer = generieren)" "$ADMIN_PASSWORD" ADMIN_PASSWORD
  fi

  validate_settings
  if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
    ADMIN_PASSWORD=$(generate_admin_password)
  fi

  select_storage
  select_template
  validate_ctid "$CTID" || exit 1
  create_container
  wait_for_container
  install_runtime
  run_app_install_inner
  ensure_env_file
  setup_service
  pct exec "$CTID" -- systemctl restart "$SERVICE_NAME"
  verify
  summary
}

main "$@"
