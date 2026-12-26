#!/usr/bin/env bash
# =============================================================================
#  Mock-Harness für FestWand-Proxmox
#  Testet install/festwand.sh gegen gemockte Proxmox-Befehle (pct, pvesh,
#  pvesm, pveam, qm, curl, dpkg, openssl) – ohne echten Container.
#  Prüft: bash -n, ShellCheck, innere Heredoc-Skripte, Storage-/Template-Wahl,
#  Fresh-Install, One-Liner-Formen, Update (Config/Daten erhalten), Custom-Port,
#  Status/Uninstall, Validierung, Fehlerkette und Idempotenz.
#
#  Aufruf: bash harness/run.sh
# =============================================================================
set -uo pipefail

REPO="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
SCRIPT="$REPO/install/festwand.sh"
UNIT="$REPO/deploy/festwand.service"

if [[ $EUID -ne 0 ]]; then
  exec unshare -rm bash "$0" "$@"
fi

PASS=0
FAIL=0
FAILED=""
OUT=""
ERR=""
RC=0

pass() { PASS=$((PASS + 1)); printf '  \033[32mok\033[0m   %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); FAILED+="  - $1"$'\n'; printf '  \033[31mFAIL\033[0m %s\n' "$1"; }
check_eq() {
  local label=$1 got=$2 want=$3
  if [[ "$got" == "$want" ]]; then pass "$label"; else fail "$label (got: '${got}', want: '${want}')"; fi
}
check_contains() {
  local label=$1 hay=$2 needle=$3
  if [[ "$hay" == *"$needle"* ]]; then pass "$label"; else fail "$label (fehlt: '${needle}')"; fi
}
check_not_contains() {
  local label=$1 hay=$2 needle=$3
  if [[ "$hay" != *"$needle"* ]]; then pass "$label"; else fail "$label (unerwartet: '${needle}')"; fi
}

MKROOT="$(mktemp -d /tmp/fw-harness.XXXXXX)"
BIN="$MKROOT/bin"
mkdir -p "$BIN"
cleanup() {
  if [[ "${HARNESS_KEEP:-0}" == "1" ]]; then echo "HARNESS_KEEP=1 – behalten: $MKROOT"; else rm -rf "$MKROOT"; fi
}
trap cleanup EXIT

# ── Mocks schreiben ──────────────────────────────────────────────────────────
cat > "$BIN/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF

cat > "$BIN/dpkg" <<'EOF'
#!/usr/bin/env bash
if [[ "${1:-}" == "--print-architecture" ]]; then
  cat "${HARNESS_STATE}/arch" 2>/dev/null || echo amd64
  exit 0
fi
exec /usr/bin/dpkg "$@"
EOF

cat > "$BIN/openssl" <<'EOF'
#!/usr/bin/env bash
if [[ "${1:-}" == "rand" ]]; then
  case "${3:-}" in
    8)  echo "AdminPass1234567" ;;
    32) echo "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" ;;
    *)  echo "TestPassw0rdX" ;;
  esac
  exit 0
fi
exit 0
EOF

cat > "$BIN/pvesh" <<'EOF'
#!/usr/bin/env bash
S="${HARNESS_STATE:?}"
if [[ "${1:-}" == "get" && "${2:-}" == "/cluster/nextid" ]]; then
  cat "$S/nextid" 2>/dev/null || echo 130
  exit 0
fi
exit 1
EOF

cat > "$BIN/pvesm" <<'EOF'
#!/usr/bin/env bash
S="${HARNESS_STATE:?}"
if [[ "${1:-}" == "status" ]]; then
  cat "$S/pvesm.txt"
  exit 0
fi
exit 1
EOF

cat > "$BIN/qm" <<'EOF'
#!/usr/bin/env bash
S="${HARNESS_STATE:?}"
if [[ "${1:-}" == "status" ]]; then
  if [[ -f "$S/qm/${2:-}" ]]; then echo "status: running"; exit 0; else exit 255; fi
elif [[ "${1:-}" == "list" ]]; then
  echo "      VMID NAME                 STATUS     MEM(MB)    BOOTDISK(GB) PID"
  for f in "$S"/qm/*; do
    [[ -f "$f" ]] || continue
    printf '%-10s %-20s running    2048       32.00 0\n' "$(basename "$f")" "vm-$(basename "$f")"
  done
  exit 0
fi
exit 0
EOF

cat > "$BIN/pveam" <<'EOF'
#!/usr/bin/env bash
S="${HARNESS_STATE:?}"
case "${1:-}" in
  update) exit 0 ;;
  available)
    grep -E '^system' "$S/pveam.txt" 2>/dev/null || true
    exit 0 ;;
  list)
    st="${2:-local}"
    echo "NAME                                                         SIZE"
    while read -r _sec name; do
      [[ -n "${name:-}" ]] && echo "${st}:vztmpl/${name}   123.93MB"
    done < "$S/pveam.txt"
    exit 0 ;;
  download) exit 0 ;;
  *) exit 0 ;;
esac
EOF

cat > "$BIN/curl" <<'EOF'
#!/usr/bin/env bash
set -uo pipefail
S="${HARNESS_STATE:?}"
out=""; wfmt=""; url=""
args=("$@"); i=0
while ((i < ${#args[@]})); do
  a="${args[$i]}"
  case "$a" in
    -o) i=$((i + 1)); out="${args[$i]:-}" ;;
    -w) i=$((i + 1)); wfmt="${args[$i]:-}" ;;
    --retry|--retry-delay|--max-time|-u|--retry-max-time) i=$((i + 1)) ;;
    http://*|https://*) url="$a" ;;
    *) : ;;
  esac
  i=$((i + 1))
done
printf '%s\n' "${args[*]}" >> "$S/curl.log"

emit() {
  local body="$1" code="$2"
  if [[ -n "$out" && "$out" != "/dev/null" ]]; then
    printf '%s' "$body" > "$out"
  fi
  if [[ "$wfmt" == *"%{http_code}"* ]]; then
    if [[ "$wfmt" == *$'\n'* ]]; then
      printf '%s\n%s' "$body" "$code"
    else
      printf '%s' "$code"
    fi
  elif [[ -z "$out" || "$out" == "/dev/null" ]]; then
    printf '%s' "$body"
  fi
}

if [[ "$url" == http://* ]]; then
  rest="${url#http://}"
  if [[ "$rest" == */* ]]; then
    path="/${rest#*/}"
  else
    path="/"
  fi
  path="${path%%\?*}"
  if [[ "${HARNESS_HEALTH_FAIL:-0}" == "1" && "$path" == "/health" ]]; then
    emit '{"status":"error"}' 500
    exit 0
  fi
  case "$path" in
    /health) emit '{"status":"ok","app":"festwand","version":"1.0.0"}' 200 ;;
    /) emit '<!doctype html><html><head><title>FestWand – Eure Fotos. Live an der Wand.</title></head><body><div id="root"></div><script type="module" src="/assets/app-abc.js"></script></body></html>' 200 ;;
    /assets/app-abc.js) emit 'console.log("festwand")' 200 ;;
    /manifest.webmanifest) emit '{"name":"FestWand","short_name":"FestWand","display":"standalone"}' 200 ;;
    /sw.js) emit '/* sw */' 200 ;;
    /api/admin/events) emit '{"detail":"Nicht angemeldet."}' 401 ;;
    *) emit '{"detail":"Nicht gefunden."}' 404 ;;
  esac
  exit 0
fi
if [[ -n "$out" && "$out" != "/dev/null" ]]; then : > "$out"; fi
if [[ "$wfmt" == *$'\n'* ]]; then printf 'OK\n200'; elif [[ "$wfmt" == *"%{http_code}"* ]]; then printf '200'; fi
exit 0
EOF

cat > "$BIN/pct" <<'EOF'
#!/usr/bin/env bash
set -uo pipefail
S="${HARNESS_STATE:?}"
cmd="${1:-}"; shift || true
log() { printf '%s\n' "$*" >> "$S/pct.log"; }

service_active() {
  local id="$1" d="$S/ct/$id"
  [[ -d "$d" ]] || return 1
  [[ "$(cat "$d/state" 2>/dev/null || echo running)" == "running" ]] || return 1
  [[ -f "$d/fs/run/festwand.active" ]]
}

case "$cmd" in
  list)
    printf 'VMID       Status     Lock         Name\n'
    for d in "$S"/ct/*; do
      [[ -d "$d" ]] || continue
      id=$(basename "$d")
      st=$(cat "$d/state" 2>/dev/null || echo running)
      hn=$(awk -F': *' '/^hostname:/{print $2; exit}' "$d/config" 2>/dev/null || echo "")
      printf '%-10s %-10s %-12s %s\n' "$id" "$st" "" "$hn"
    done
    exit 0 ;;
  status)
    id="${1:-}"; d="$S/ct/$id"
    if [[ -d "$d" ]]; then echo "status: $(cat "$d/state" 2>/dev/null || echo running)"; exit 0; else exit 255; fi ;;
  config)
    id="${1:-}"; cat "$S/ct/$id/config" 2>/dev/null || exit 255; exit 0 ;;
  create)
    if [[ "${PCT_CREATE_FAIL:-0}" == "1" ]]; then echo "mock pct create failure" >&2; exit 1; fi
    id="$1"; shift
    log "create $id $*"
    d="$S/ct/$id"; mkdir -p "$d/fs"
    printf '%s\n' "$*" > "$d/args"
    {
      echo "hostname: festwand"
      while (($#)); do
        case "$1" in
          --hostname) echo "hostname: $2"; shift ;;
          --onboot) echo "onboot: $2"; shift ;;
          --unprivileged) echo "unprivileged: $2"; shift ;;
          --rootfs) echo "rootfs: $2"; shift ;;
          --net0) echo "net0: $2"; shift ;;
          --features) echo "features: $2"; shift ;;
          --memory) echo "memory: $2"; shift ;;
          --cores) echo "cores: $2"; shift ;;
        esac
        shift
      done
    } > "$d/config"
    echo running > "$d/state"
    exit 0 ;;
  set)
    id="$1"; shift; log "set $id $*"
    d="$S/ct/$id"
    if [[ "${1:-}" == "--onboot" && -f "$d/config" ]]; then
      sed -i "s/^onboot:.*/onboot: ${2:-1}/" "$d/config" 2>/dev/null || true
    fi
    exit 0 ;;
  start)
    id="$1"; d="$S/ct/$id"; echo running > "$d/state"; log "start $id"; exit 0 ;;
  stop)
    id="$1"; d="$S/ct/$id"; echo stopped > "$d/state"; log "stop $id"; exit 0 ;;
  reboot)
    log "reboot $1"; exit 0 ;;
  destroy)
    id="$1"; log "destroy $id ${*:2}"; rm -rf "${S:?}/ct/$id"; exit 0 ;;
  exec)
    id="$1"; shift; [[ "${1:-}" == "--" ]] && shift
    log "exec $id $*"
    d="$S/ct/$id"
    [[ -d "$d" ]] || { echo "CT $id existiert nicht" >&2; exit 1; }
    fs="$d/fs"
    cmdline="$*"

    # Innere Skripte (Runtime + App-Installation) abfangen und Artefakte simulieren.
    if [[ "$*" == "env DEBIAN_FRONTEND=noninteractive bash -s"* ]]; then
      inner_tmp="$(mktemp)"
      cat > "$inner_tmp"
      { echo "### exec $id $*"; cat "$inner_tmp"; echo "### end"; } >> "$S/inner.log"
      if [[ "$*" == *" bash -s -- "* ]]; then
        if [[ "${HARNESS_APP_FAIL:-0}" == "1" ]]; then
          echo "mock app install failure" >&2
          rm -f "$inner_tmp"
          exit 1
        fi
        port=""; user=""; idir=""; data=""; repo=""; branch=""
        seen=0; n=0
        for a in "$@"; do
          if ((seen)); then
            n=$((n + 1))
            case "$n" in
              1) port="$a" ;; 2) user="$a" ;; 3) idir="$a" ;; 4) data="$a" ;; 5) repo="$a" ;; 6) branch="$a" ;;
            esac
          elif [[ "$a" == "--" ]]; then
            seen=1
          fi
        done
        mkdir -p "$fs/opt/festwand/.git" "$fs/opt/festwand/web/dist/assets" "$fs/opt/festwand/web/dist/icons" \
          "$fs/opt/festwand/web/dist/fonts" "$fs/opt/festwand/deploy" "$fs/opt/festwand/app" \
          "$fs/opt/festwand/.venv/bin" "$fs/var/lib/festwand" "$fs/etc/festwand"
        cp "$HARNESS_REPO/deploy/festwand.service" "$fs/opt/festwand/deploy/festwand.service"
        printf '{"name":"festwand-web"}\n' > "$fs/opt/festwand/web/package.json"
        printf '<!doctype html><html><head><title>FestWand – Eure Fotos. Live an der Wand.</title></head><body><div id="root"></div><script type="module" src="/assets/app-abc.js"></script></body></html>\n' > "$fs/opt/festwand/web/dist/index.html"
        printf '/* sw */\n' > "$fs/opt/festwand/web/dist/sw.js"
        printf 'console.log("festwand")\n' > "$fs/opt/festwand/web/dist/assets/app-abc.js"
        printf '__version__ = "1.0.0"\n' > "$fs/opt/festwand/app/__init__.py"
        printf '#!/bin/sh\n' > "$fs/opt/festwand/.venv/bin/uvicorn"
        printf '1.0.0\n' > "$fs/opt/festwand/VERSION"
        printf '%s\n' "$port" > "$fs/opt/festwand/.mock_port"
        mkdir -p "$fs/run"; : > "$fs/run/festwand.active"
        rm -f "$inner_tmp"
        exit 0
      fi
      if [[ "${HARNESS_RUNTIME_FAIL:-0}" == "1" ]]; then
        echo "mock runtime install failure" >&2
        rm -f "$inner_tmp"
        exit 1
      fi
      mkdir -p "$fs/var/lib/festwand" "$fs/etc/festwand" "$fs/opt/festwand" "$fs/run"
      rm -f "$inner_tmp"
      exit 0
    fi

    case "$*" in
      "ip -4 -o addr show dev eth0"*)
        echo "2: eth0    inet $(cat "$S/ip" 2>/dev/null || echo 10.120.1.50)/24 brd 10.120.1.255 scope global eth0" ;;
      "hostname -I")
        cat "$S/ip" 2>/dev/null || echo "10.120.1.50" ;;
      "test -f "*)
        p="${cmdline#test -f }"; [[ -n "$p" && -f "$fs$p" ]] && exit 0 || exit 1 ;;
      "test -d "*)
        p="${cmdline#test -d }"; [[ -n "$p" && -d "$fs$p" ]] && exit 0 || exit 1 ;;
      "test -s "*)
        p="${cmdline#test -s }"; [[ -n "$p" && -s "$fs$p" ]] && exit 0 || exit 1 ;;
      "tee "*)
        dest="${@: -1}"
        mkdir -p "$fs$(dirname "$dest")"
        cat > "$fs$dest" ;;
      "install -d "*)
        dest="${@: -1}"
        mkdir -p "$fs$dest" ;;
      "cat /opt/festwand/VERSION")
        cat "$fs/opt/festwand/VERSION" 2>/dev/null || { echo "0.0.0"; exit 0; } ;;
      "cat /opt/festwand/deploy/festwand.service")
        cat "$fs/opt/festwand/deploy/festwand.service" 2>/dev/null || exit 1 ;;
      "cat /etc/festwand/festwand.env")
        cat "$fs/etc/festwand/festwand.env" 2>/dev/null || exit 1 ;;
      "sha256sum /etc/festwand/festwand.env")
        [[ -f "$fs/etc/festwand/festwand.env" ]] || exit 1
        hash=$(sha256sum "$fs/etc/festwand/festwand.env" | awk '{print $1}')
        echo "${hash}  /etc/festwand/festwand.env" ;;
      "chown "*|"chmod "*) : ;;
      *"systemctl is-active --quiet festwand"*)
        if service_active "$id"; then exit 0; else exit 3; fi ;;
      *"systemctl is-active festwand"*)
        if service_active "$id"; then echo active; exit 0; else echo inactive; exit 3; fi ;;
      *"systemctl restart festwand"*)
        if [[ "${(cat "$d/state" 2>/dev/null || echo running)}" != "running" ]]; then :; fi
        mkdir -p "$fs/run"; : > "$fs/run/festwand.active"; log "restart-service $id" ;;
      *"systemctl start festwand"*|*"systemctl daemon-reload"*|*"systemctl enable festwand"*)
        : ;;
      *"systemctl status"*|*"journalctl"*)
        echo "mock diagnostic (festwand.service)" ;;
      "ss -ltnp")
        echo "LISTEN 0 4096 0.0.0.0:8799 0.0.0.0:* users:((\"uvicorn\",pid=1,fd=3))" ;;
      "ip addr"|"ip -4 addr")
        echo "mock ip addr" ;;
      *) : ;;
    esac
    exit 0 ;;
  *) exit 0 ;;
esac
EOF

# Fehler in der Service-active-Prüfung im Mock vermeiden: Hilfsfunktion ohne Bash-Syntaxfehler.
python3 - "$BIN/pct" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
s = p.read_text()
s = s.replace('        if [[ "${(cat "$d/state" 2>/dev/null || echo running)}" != "running" ]]; then :; fi\n', '')
p.write_text(s)
PY

chmod +x "$BIN"/*

# ── Fixtures ─────────────────────────────────────────────────────────────────
new_state() {
  export HARNESS_STATE
  HARNESS_STATE=$(mktemp -d "$MKROOT/state.XXXXXX")
  mkdir -p "$HARNESS_STATE/home" "$HARNESS_STATE/ct" "$HARNESS_STATE/qm"
  {
    echo "Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %"
    echo "local             dir     active        71126168        63383008         7743160   89.11%"
    echo "local-lvm     lvmthin     active       165195776       140928517        24267259   85.31%"
  } > "$HARNESS_STATE/pvesm.txt"
  cat > "$HARNESS_STATE/pveam.txt" <<'EOF'
system          debian-12-standard_12.12-1_amd64.tar.zst
system          debian-13-standard_13.6-1_amd64.tar.zst
system          debian-13-standard_13.6-1_arm64.tar.zst
EOF
  echo amd64 > "$HARNESS_STATE/arch"
  echo 130 > "$HARNESS_STATE/nextid"
  echo 10.120.1.50 > "$HARNESS_STATE/ip"
  : > "$HARNESS_STATE/pct.log"
  : > "$HARNESS_STATE/curl.log"
  : > "$HARNESS_STATE/inner.log"
}

make_ct() { # <id> <hostname> [port] [admin_pw]
  local id=$1 hn=$2 port=${3:-8799} pw=${4:-AdminPass1234567}
  local d="$HARNESS_STATE/ct/$id"
  mkdir -p "$d/fs/opt/festwand/.git" "$d/fs/opt/festwand/web" "$d/fs/opt/festwand/deploy" \
    "$d/fs/opt/festwand/app" "$d/fs/opt/festwand/.venv/bin" "$d/fs/opt/festwand/web/dist/assets" \
    "$d/fs/var/lib/festwand" "$d/fs/etc/festwand" "$d/fs/run"
  cp "$REPO/app/__init__.py" "$d/fs/opt/festwand/app/__init__.py"
  printf '{"name":"festwand-web"}\n' > "$d/fs/opt/festwand/web/package.json"
  cp "$UNIT" "$d/fs/opt/festwand/deploy/festwand.service"
  printf '<!doctype html><title>FestWand</title><script type="module" src="/assets/app-abc.js"></script>\n' > "$d/fs/opt/festwand/web/dist/index.html"
  printf '/* sw */\n' > "$d/fs/opt/festwand/web/dist/sw.js"
  printf 'console.log("festwand")\n' > "$d/fs/opt/festwand/web/dist/assets/app-abc.js"
  printf '1.0.0\n' > "$d/fs/opt/festwand/VERSION"
  printf '#!/bin/sh\n' > "$d/fs/opt/festwand/.venv/bin/uvicorn"
  printf 'seed-data-unveraendert\n' > "$d/fs/var/lib/festwand/festwand.db"
  {
    echo "ADMIN_PASSWORD=${pw}"
    echo "SESSION_SECRET=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    echo "FESTWAND_DATA_DIR=/var/lib/festwand"
    echo "APP_PORT=${port}"
    echo "TZ=Europe/Berlin"
  } > "$d/fs/etc/festwand/festwand.env"
  cat > "$d/config" <<EOF
hostname: ${hn}
onboot: 1
unprivileged: 1
rootfs: local:subvol-${id}-disk-0,size=6G
net0: name=eth0,bridge=vmbr0,ip=dhcp
features: nesting=1,keyctl=1
EOF
  echo running > "$d/state"
  : > "$d/fs/run/festwand.active"
}

run_sh() {
  OUT=$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$HARNESS_STATE/home" LC_ALL=C \
    HARNESS_STATE="$HARNESS_STATE" HARNESS_REPO="$REPO" FESTWAND_NO_LOG=1 \
    CTID="${CTID:-}" CPU="${CPU:-}" RAM="${RAM:-}" DISK="${DISK:-}" UNPRIV="${UNPRIV:-}" \
    BRIDGE="${BRIDGE:-}" STATIC_IP="${STATIC_IP:-}" GATEWAY="${GATEWAY:-}" \
    CT_PASSWORD="${CT_PASSWORD:-}" STORAGE="${STORAGE:-}" \
    TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-}" APP_PORT="${APP_PORT:-}" \
    ADMIN_PASSWORD="${ADMIN_PASSWORD:-}" SESSION_SECRET="${SESSION_SECRET:-}" \
    PCT_CREATE_FAIL="${PCT_CREATE_FAIL:-0}" HARNESS_APP_FAIL="${HARNESS_APP_FAIL:-0}" \
    HARNESS_RUNTIME_FAIL="${HARNESS_RUNTIME_FAIL:-0}" HARNESS_HEALTH_FAIL="${HARNESS_HEALTH_FAIL:-0}" \
    bash "$SCRIPT" "$@" 2>"$HARNESS_STATE/err")
  RC=$?
  ERR=$(cat "$HARNESS_STATE/err")
  printf '%s' "$OUT" > "$HARNESS_STATE/last_out"; printf '%s' "$ERR" > "$HARNESS_STATE/last_err"
}

run_bash_c() {
  OUT=$(env -i PATH="$BIN:/usr/bin:/bin" HOME="$HARNESS_STATE/home" LC_ALL=C \
    HARNESS_STATE="$HARNESS_STATE" HARNESS_REPO="$REPO" FESTWAND_NO_LOG=1 \
    CTID="${CTID:-}" CPU="${CPU:-}" RAM="${RAM:-}" DISK="${DISK:-}" UNPRIV="${UNPRIV:-}" \
    BRIDGE="${BRIDGE:-}" STATIC_IP="${STATIC_IP:-}" GATEWAY="${GATEWAY:-}" \
    CT_PASSWORD="${CT_PASSWORD:-}" STORAGE="${STORAGE:-}" \
    TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-}" APP_PORT="${APP_PORT:-}" \
    ADMIN_PASSWORD="${ADMIN_PASSWORD:-}" SESSION_SECRET="${SESSION_SECRET:-}" \
    bash -c "$(cat "$SCRIPT")" "$@" 2>"$HARNESS_STATE/err")
  RC=$?
  ERR=$(cat "$HARNESS_STATE/err")
  printf '%s' "$OUT" > "$HARNESS_STATE/last_out"; printf '%s' "$ERR" > "$HARNESS_STATE/last_err"
}

# ── Statische Checks ─────────────────────────────────────────────────────────
echo "== Statische Checks =="
if bash -n "$SCRIPT"; then pass "bash -n install/festwand.sh"; else fail "bash -n install/festwand.sh"; fi
if command -v shellcheck >/dev/null 2>&1; then
  if shellcheck -S warning "$SCRIPT"; then pass "shellcheck -S warning sauber"; else fail "shellcheck -S warning"; fi
else
  echo "  skip shellcheck (nicht installiert)"
fi
check_contains "Unit: ExecStart uvicorn mit Platzhalter" "$(cat "$UNIT")" "ExecStart=/opt/festwand/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port __PORT__ --workers 1"
check_contains "Unit: Restart=always" "$(cat "$UNIT")" "Restart=always"
check_contains "Unit: User festwand" "$(cat "$UNIT")" "User=festwand"
check_contains "Unit: EnvironmentFile" "$(cat "$UNIT")" "EnvironmentFile=/etc/festwand/festwand.env"
check_contains "Unit: ProtectSystem strict" "$(cat "$UNIT")" "ProtectSystem=strict"
check_contains "Unit: ReadWritePaths /var/lib/festwand" "$(cat "$UNIT")" "ReadWritePaths=/var/lib/festwand"
check_not_contains "Unit: kein User=root" "$(cat "$UNIT")" "User=root"

# Innere Heredoc-Skripte syntaktisch prüfen
INNER_DIR="$MKROOT/inner"; mkdir -p "$INNER_DIR"
awk -v out="$INNER_DIR" '
  /<<.INNER./ { n++; f = out "/inner-" n ".sh"; inb = 1; next }
  inb && /^INNER$/ { close(f); inb = 0; next }
  inb { print > f }
' "$SCRIPT"
n_inner=$(find "$INNER_DIR" -name 'inner-*.sh' | wc -l)
check_eq "2 innere Heredoc-Skripte gefunden" "$n_inner" "2"
inner_ok=1
for f in "$INNER_DIR"/inner-*.sh; do
  if ! bash -n "$f"; then inner_ok=0; fi
done
if ((inner_ok)); then pass "bash -n aller inneren Skripte"; else fail "bash -n eines inneren Skripts"; fi

echo "== Hilfe / Argumente =="
new_state
run_sh --help
check_eq "--help Exit 0" "$RC" "0"
check_contains "--help zeigt Optionen" "$OUT" "--uninstall"
check_contains "--help zeigt Umgebungsvariablen" "$OUT" "ADMIN_PASSWORD"
check_contains "--help nennt RAW_URL" "$OUT" "raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh"

new_state
run_sh --bogus
check_eq "unbekannte Option Exit 1" "$RC" "1"
check_contains "unbekannte Option Meldung" "$OUT$ERR" "Unbekannte Option: --bogus"

echo "== Fresh Install (non-interactive, Defaults) =="
new_state
run_sh --non-interactive
check_eq "Fresh-Install Exit 0" "$RC" "0"
ctargs=$(cat "$HARNESS_STATE/ct/130/args" 2>/dev/null || true)
check_contains "create: Template debian-13 amd64" "$ctargs" "local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst"
check_contains "create: hostname festwand" "$ctargs" "--hostname festwand"
check_contains "create: cores 2" "$ctargs" "--cores 2"
check_contains "create: memory 2048" "$ctargs" "--memory 2048"
check_contains "create: swap 2048" "$ctargs" "--swap 2048"
check_contains "create: rootfs local:6 (Thin-Reserve beachtet)" "$ctargs" "--rootfs local:6"
check_contains "create: unprivileged 1" "$ctargs" "--unprivileged 1"
check_contains "create: Features nesting+keyctl" "$ctargs" "--features nesting=1,keyctl=1"
check_contains "create: onboot 1" "$ctargs" "--onboot 1"
check_contains "create: start 1" "$ctargs" "--start 1"
check_contains "create: DHCP net0" "$ctargs" "name=eth0,bridge=vmbr0,ip=dhcp"
check_contains "create: ASCII-Beschreibung mit Repo-URL" "$ctargs" "--description FestWand - Foto-Wand fuer Events - https://github.com/HatchetMan111/FestWand-Proxmox"
check_contains "pct set onboot 1 explizit" "$(cat "$HARNESS_STATE/pct.log")" "set 130 --onboot 1"

unit=$(cat "$HARNESS_STATE/ct/130/fs/etc/systemd/system/festwand.service" 2>/dev/null || true)
check_contains "Unit im CT: Port 8799 eingesetzt" "$unit" "--port 8799 --workers 1"
check_not_contains "Unit im CT: kein Platzhalter" "$unit" "__PORT__"
check_contains "Unit im CT: User festwand" "$unit" "User=festwand"
check_contains "Unit im CT: Restart=always" "$unit" "Restart=always"

envf=$(cat "$HARNESS_STATE/ct/130/fs/etc/festwand/festwand.env" 2>/dev/null || true)
check_contains "Env: generiertes Admin-Passwort" "$envf" "ADMIN_PASSWORD=AdminPass1234567"
check_contains "Env: Session-Secret" "$envf" "SESSION_SECRET=0123456789abcdef"
check_contains "Env: DATA_DIR" "$envf" "FESTWAND_DATA_DIR=/var/lib/festwand"
check_contains "Env: APP_PORT persistiert" "$envf" "APP_PORT=8799"

inner=$(cat "$HARNESS_STATE/inner.log")
check_contains "Inner Runtime: python3-venv" "$inner" "python3-venv"
check_contains "Inner Runtime: nodejs npm git" "$inner" "nodejs npm"
check_contains "Inner Runtime: apt-Lock-Retry" "$inner" "apt-Versuch"
check_contains "Inner App: git clone" "$inner" "git clone --depth 1 --branch"
check_contains "Inner App: git fetch/reset für Updates" "$inner" "git -C \"\$INSTALL_DIR\" fetch --depth 1"
check_contains "Inner App: venv + pip requirements" "$inner" "pip install --quiet --no-cache-dir -r requirements.txt"
check_contains "Inner App: npm ci + build" "$inner" "npm run build"
check_contains "Inner App: Node-Versions-Fallback" "$inner" "setup_22.x"
check_contains "Inner App: node_modules aufräumen" "$inner" "rm -rf \"\$INSTALL_DIR/web/node_modules\""
check_contains "Inner App: Dienstbenutzer" "$inner" "useradd --system"

plog=$(cat "$HARNESS_STATE/pct.log")
check_contains "pct: daemon-reload" "$plog" "systemctl daemon-reload"
check_contains "pct: enable festwand" "$plog" "systemctl enable festwand"
check_contains "pct: restart festwand" "$plog" "systemctl restart festwand"
check_contains "pct: chmod 640 Env" "$plog" "chmod 640 /etc/festwand/festwand.env"
check_contains "pct: Env root:festwand" "$plog" "chown root:festwand /etc/festwand/festwand.env"

curl_log=$(cat "$HARNESS_STATE/curl.log")
check_contains "Curl: Health-Check" "$curl_log" "http://10.120.1.50:8799/health"
check_contains "Curl: Root-Check" "$curl_log" "http://10.120.1.50:8799/"
check_contains "Curl: Manifest-Check" "$curl_log" "/manifest.webmanifest"
check_contains "Curl: SW-Check" "$curl_log" "/sw.js"
check_contains "Curl: Admin-API-Check" "$curl_log" "/api/admin/events"

check_contains "Verify: Service aktiv" "$OUT" "Service festwand ist aktiv"
check_contains "Verify: Health 200" "$OUT" "Health: GET http://10.120.1.50:8799/health -> 200"
check_contains "Verify: Web-UI 200" "$OUT" "Web-UI: GET / -> 200 (FestWand)"
check_contains "Verify: Asset 200" "$OUT" "Web-UI-Asset: /assets/app-abc.js -> 200"
check_contains "Verify: Manifest 200" "$OUT" "PWA: /manifest.webmanifest -> 200"
check_contains "Verify: SW 200" "$OUT" "PWA: /sw.js -> 200"
check_contains "Verify: Admin-API 401" "$OUT" "Admin-API ohne Login blockiert (HTTP 401)"
check_contains "Summary: installiert + Version" "$OUT" "FestWand wurde erfolgreich installiert (Version 1.0.0)"
check_contains "Summary: Web-UI-URL" "$OUT" "http://10.120.1.50:8799/"
check_contains "Summary: Admin-Block am Ende" "$OUT" "Admin-Zugang (direkt anmelden)"
check_contains "Summary: Admin-URL" "$OUT" "http://10.120.1.50:8799/admin"
check_contains "Summary: Admin-Passwort" "$OUT" "Passwort       : AdminPass1234567"
check_contains "Summary: TV/Beamer-Hinweis" "$OUT" "/wall/<event>"
check_contains "Summary: Update-Kommando mit RAW_URL" "$OUT" 'raw.githubusercontent.com/HatchetMan111/FestWand-Proxmox/main/install/festwand.sh)" -- --update'
check_contains "Summary: Status-Kommando" "$OUT" "-- --status"
check_contains "Summary: Entfernen-Kommando" "$OUT" "-- --uninstall --yes"

echo "== Custom-Parameter + Thin-Pool-Wahl =="
new_state
{
  echo "Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %"
  echo "local             dir     active        71126168        69000000         2126168   97.01%"
  echo "local-lvm     lvmthin     active       165195776        20000000       145195776   12.11%"
} > "$HARNESS_STATE/pvesm.txt"
CTID=140 CPU=2 RAM=2048 DISK=8 APP_PORT=8090 ADMIN_PASSWORD=MeinSicheresPasswort run_sh --non-interactive
check_eq "Custom-Install Exit 0" "$RC" "0"
ctargs=$(cat "$HARNESS_STATE/ct/140/args" 2>/dev/null || true)
check_contains "Custom: Thin-Pool bevorzugt (8 GB)" "$ctargs" "--rootfs local-lvm:8"
check_contains "Custom: memory 2048" "$ctargs" "--memory 2048"
check_contains "Custom: cores 2" "$ctargs" "--cores 2"
unit=$(cat "$HARNESS_STATE/ct/140/fs/etc/systemd/system/festwand.service" 2>/dev/null || true)
check_contains "Custom: Unit Port 8090" "$unit" "--port 8090"
check_contains "Summary: Port 8090" "$OUT" "http://10.120.1.50:8090/"
envf=$(cat "$HARNESS_STATE/ct/140/fs/etc/festwand/festwand.env" 2>/dev/null || true)
check_contains "Custom: eigenes ADMIN_PASSWORD übernommen" "$envf" "ADMIN_PASSWORD=MeinSicheresPasswort"
check_contains "Custom: APP_PORT=8090 persistiert" "$envf" "APP_PORT=8090"
check_contains "Summary: eigenes Passwort" "$OUT" "Passwort       : MeinSicheresPasswort"
check_contains "Custom: Summary Storage local-lvm" "$OUT" "(local-lvm)"

echo "== Static IP / Gateway =="
new_state
CTID=141 STATIC_IP=192.168.50.20/24 GATEWAY=192.168.50.1 run_sh --non-interactive
check_eq "Static-IP Exit 0" "$RC" "0"
check_contains "Static-IP: net0 mit ip+gw" "$(cat "$HARNESS_STATE/ct/141/args" 2>/dev/null || true)" "name=eth0,bridge=vmbr0,ip=192.168.50.20/24,gw=192.168.50.1"

echo "== Storage-Parsing (Bytes, inaktiv, Reserve) =="
new_state
{
  echo "Name             Type     Status     Total      Used  Available        %"
  echo "local             dir     active    76289286144 70000000000 6289286144 91.76%"
  echo "local-lvm     lvmthin     active   169160385792 20000000000 149160385792 11.82%"
} > "$HARNESS_STATE/pvesm.txt"
CTID=142 DISK=4 run_sh --non-interactive
check_eq "Bytes-Format Exit 0" "$RC" "0"
check_contains "Bytes-Format: Thin-Pool erkannt" "$(cat "$HARNESS_STATE/ct/142/args" 2>/dev/null || true)" "--rootfs local-lvm:4"

new_state
{
  echo "Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %"
  echo "local-lvm     lvmthin     inactive      165195776        140000000        120000000   85.00%"
  echo "local             dir     active         71126168        50000000         21126168   73.00%"
} > "$HARNESS_STATE/pvesm.txt"
CTID=143 DISK=6 run_sh --non-interactive
check_eq "Inaktiver Thin-Pool wird übersprungen" "$RC" "0"
check_contains "Inaktiv: Fallback auf local" "$(cat "$HARNESS_STATE/ct/143/args" 2>/dev/null || true)" "--rootfs local:6"

new_state
{
  echo "Name             Type     Status     Total (KiB)      Used (KiB) Available (KiB)        %"
  echo "local             dir     active        71126168        69800000          1326168   98.00%"
  echo "local-lvm     lvmthin     active       165195776       160000000          5195776   96.85%"
} > "$HARNESS_STATE/pvesm.txt"
run_sh --non-interactive
check_eq "Alles zu voll → Exit 1" "$RC" "1"
check_contains "Storage-Reserve-Meldung" "$OUT$ERR" "Kein Storage hat genug freien Platz"
check_not_contains "Kein pct create bei vollem Storage" "$(cat "$HARNESS_STATE/pct.log")" "create "

new_state
echo "system          debian-13-standard_13.6-1_arm64.tar.zst" > "$HARNESS_STATE/pveam.txt"
run_sh --non-interactive
check_eq "Kein amd64-Template → Exit 1" "$RC" "1"
check_contains "Template-Architektur-Meldung" "$OUT$ERR" "für Architektur amd64"

echo "== Validierung =="
new_state; RAM=256 run_sh --non-interactive
check_eq "RAM 256 → Exit 1" "$RC" "1"
check_contains "RAM-Meldung" "$OUT$ERR" "RAM muss zwischen 512"

new_state; CPU=0 run_sh --non-interactive
check_eq "CPU 0 → Exit 1" "$RC" "1"
check_contains "CPU-Meldung" "$OUT$ERR" "CPU muss zwischen 1 und 64"

new_state; DISK=2 run_sh --non-interactive
check_eq "DISK 2 → Exit 1" "$RC" "1"
check_contains "DISK-Meldung" "$OUT$ERR" "DISK muss zwischen 4"

new_state; APP_PORT=80 run_sh --non-interactive
check_eq "Port 80 → Exit 1" "$RC" "1"
check_contains "Port-Bereichsmeldung" "$OUT$ERR" "Port muss zwischen 1024 und 65535"

new_state; APP_PORT=70000 run_sh --non-interactive
check_eq "Port 70000 → Exit 1" "$RC" "1"

new_state; ADMIN_PASSWORD=kurz run_sh --non-interactive
check_eq "Zu kurzes ADMIN_PASSWORD → Exit 1" "$RC" "1"
check_contains "Admin-PW-Meldung" "$OUT$ERR" "mindestens 8 Zeichen"

new_state; STORAGE=gibtsnicht run_sh --non-interactive
check_eq "Unbekannter Storage → Exit 1" "$RC" "1"
check_contains "Storage-Meldung" "$OUT$ERR" "existiert nicht"

new_state; CTID=142 STATIC_IP=192.168.50.20/24 run_sh --non-interactive
check_eq "STATIC_IP ohne GATEWAY → Exit 1" "$RC" "1"
check_contains "Gateway-Meldung" "$OUT$ERR" "GATEWAY fehlt"

new_state; echo running > "$HARNESS_STATE/qm/124"; CTID=124 run_sh --non-interactive
check_eq "Belegte VM-ID → Exit 1" "$RC" "1"
check_contains "Belegte-ID-Meldung" "$OUT$ERR" "bereits belegt"
check_not_contains "Kein pct create bei belegter ID" "$(cat "$HARNESS_STATE/pct.log")" "create "

new_state; make_ct 124 anderes-app; CTID=124 run_sh --non-interactive
check_eq "Fremder CT unter ID → Exit 1" "$RC" "1"
check_contains "Fremder-CT-Meldung" "$OUT$ERR" "gehört nicht zu FestWand"

echo "== Fehlerkette =="
new_state
PCT_CREATE_FAIL=1 run_sh --non-interactive
check_eq "pct create Fehler → Exit ≠ 0" "$([[ $RC -ne 0 ]] && echo 1 || echo 0)" "1"
check_contains "Fehlerkette: FEHLER-Block" "$OUT$ERR" "==================== FEHLER ===================="
check_contains "Fehlerkette: Phase Container-Erstellung" "$OUT$ERR" "Phase     : Container-Erstellung"
check_contains "Fehlerkette: Befehl pct create" "$OUT$ERR" "pct create"
check_contains "Fehlerkette: CTID" "$OUT$ERR" "CTID      : 130"
check_contains "Fehlerkette: mock-Fehlermeldung" "$OUT$ERR" "mock pct create failure"
check_contains "Fehlerkette: --debug-Tipp" "$OUT$ERR" "--debug"

new_state
HARNESS_APP_FAIL=1 run_sh --non-interactive
check_eq "App-Install-Fehler → Exit ≠ 0" "$([[ $RC -ne 0 ]] && echo 1 || echo 0)" "1"
check_contains "Fehlerkette App: Phase App-Installation" "$OUT$ERR" "Phase     : App-Installation"
check_contains "Fehlerkette App: mock app install failure" "$OUT$ERR" "mock app install failure"

new_state
HARNESS_HEALTH_FAIL=1 run_sh --non-interactive
check_eq "Health-Fehler → Exit 1" "$RC" "1"
check_contains "Health-Fehler: Meldung" "$OUT$ERR" "Health-Check antwortet nicht"
check_contains "Health-Fehler: Diagnose systemctl" "$OUT$ERR" "mock diagnostic (festwand.service)"

echo "== Update: Konfiguration + Daten erhalten, Custom-Port bleibt =="
new_state
make_ct 125 festwand 8123 "BestehendesPasswort"
data_hash_before=$(sha256sum "$HARNESS_STATE/ct/125/fs/var/lib/festwand/festwand.db" | awk '{print $1}')
env_hash_before=$(sha256sum "$HARNESS_STATE/ct/125/fs/etc/festwand/festwand.env" | awk '{print $1}')
run_sh --update --id 125
check_eq "Update Exit 0" "$RC" "0"
check_contains "Update: Summary aktualisiert" "$OUT" "erfolgreich aktualisiert"
check_contains "Update: Konfiguration erhalten" "$OUT" "Konfiguration erhalten (SHA-256"
check_contains "Update: persistierter Port 8123 bleibt" "$(cat "$HARNESS_STATE/ct/125/fs/etc/systemd/system/festwand.service" 2>/dev/null || true)" "--port 8123"
check_contains "Update: Verify prüft Port 8123" "$OUT" "Health: GET http://10.120.1.50:8123/health -> 200"
check_contains "Update: Summary URL Port 8123" "$OUT" "http://10.120.1.50:8123/admin"
check_contains "Update: bestehendes Admin-Passwort erhalten" "$OUT" "Passwort       : BestehendesPasswort"
env_hash_after=$(sha256sum "$HARNESS_STATE/ct/125/fs/etc/festwand/festwand.env" | awk '{print $1}')
data_hash_after=$(sha256sum "$HARNESS_STATE/ct/125/fs/var/lib/festwand/festwand.db" | awk '{print $1}')
check_eq "Update: Env-Datei unverändert" "$env_hash_after" "$env_hash_before"
check_eq "Update: Daten unverändert" "$data_hash_after" "$data_hash_before"
check_not_contains "Update: kein neuer CT angelegt" "$(cat "$HARNESS_STATE/pct.log")" "create "
check_contains "Update: daemon-reload + restart" "$(cat "$HARNESS_STATE/pct.log")" "systemctl restart festwand"

echo "== Update: expliziter Portwechsel (--port) =="
new_state
make_ct 125 festwand 8123 "BestehendesPasswort"
data_hash_before=$(sha256sum "$HARNESS_STATE/ct/125/fs/var/lib/festwand/festwand.db" | awk '{print $1}')
run_sh --update --id 125 --port 9000
check_eq "Portwechsel Update Exit 0" "$RC" "0"
check_contains "Portwechsel: Unit Port 9000" "$(cat "$HARNESS_STATE/ct/125/fs/etc/systemd/system/festwand.service" 2>/dev/null || true)" "--port 9000"
envf=$(cat "$HARNESS_STATE/ct/125/fs/etc/festwand/festwand.env" 2>/dev/null || true)
check_contains "Portwechsel: Env APP_PORT=9000" "$envf" "APP_PORT=9000"
check_contains "Portwechsel: Admin-Passwort erhalten" "$envf" "ADMIN_PASSWORD=BestehendesPasswort"
check_contains "Portwechsel: Verify prüft 9000" "$OUT" "Health: GET http://10.120.1.50:9000/health -> 200"
check_contains "Portwechsel: Summary URL 9000" "$OUT" "http://10.120.1.50:9000/admin"
check_contains "Portwechsel: Summary Konfiguration aktualisiert" "$OUT" "Konfiguration aktualisiert (z. B. Port 9000)"
check_contains "Portwechsel: Meldung Port geändert" "$OUT" "Port auf 9000 geändert"
check_contains "Portwechsel: bestehendes Admin-Passwort angezeigt" "$OUT" "Passwort       : BestehendesPasswort"
data_hash_after=$(sha256sum "$HARNESS_STATE/ct/125/fs/var/lib/festwand/festwand.db" | awk '{print $1}')
check_eq "Portwechsel: Daten unverändert" "$data_hash_after" "$data_hash_before"

# Zweiter Update-Lauf ohne --port behält den neuen Port 9000 bei.
run_sh --update --id 125
check_eq "Update nach Portwechsel Exit 0" "$RC" "0"
check_contains "Update nach Portwechsel: Port 9000 bleibt" "$(cat "$HARNESS_STATE/ct/125/fs/etc/systemd/system/festwand.service" 2>/dev/null || true)" "--port 9000"
check_contains "Update nach Portwechsel: SHA unverändert" "$OUT" "Konfiguration erhalten (SHA-256"

new_state
make_ct 125 festwand 8123 "BestehendesPasswort"
run_sh --update --id 125 --port 80
check_eq "Update mit ungültigem Port → Exit 1" "$RC" "1"
check_contains "Update mit ungültigem Port: Meldung" "$OUT$ERR" "Port muss zwischen 1024 und 65535"
check_not_contains "Update mit ungültigem Port: kein Neustart" "$(cat "$HARNESS_STATE/pct.log")" "restart-service"
check_contains "Update mit ungültigem Port: Env unverändert" "$(cat "$HARNESS_STATE/ct/125/fs/etc/festwand/festwand.env" 2>/dev/null || true)" "APP_PORT=8123"

echo "== One-Liner-Formen =="
new_state
make_ct 125 festwand
run_bash_c -- --update
check_eq "bash -c '...' -- --update → Exit 0" "$RC" "0"
check_contains "bash -c -- --update: CT 125" "$OUT" "CTID       : 125"
check_contains "bash -c -- --update: Summary" "$OUT" "erfolgreich aktualisiert"

new_state
make_ct 125 festwand
run_bash_c --id 125 --non-interactive
check_eq "bash -c '...' --id 125 (ohne --, \$0-Fallback) → Exit 0" "$RC" "0"
check_contains "\$0-Fallback: CT 125 aktualisiert" "$OUT" "CTID       : 125"
check_contains "\$0-Fallback: Summary" "$OUT" "erfolgreich aktualisiert"

new_state
make_ct 125 festwand
run_bash_c -- --status '"'
check_eq "bash -c '...' -- --status mit Copy-Paste-Zitat → Exit 0" "$RC" "0"
check_contains "Copy-Paste-Zitat: Status CTID" "$OUT" "Container : 125 (festwand)"
check_contains "Status: Service active" "$OUT" "Service   : active (festwand)"
check_contains "Status: HTTP 200" "$OUT" "HTTP      : 200 -> http://10.120.1.50:8799/health"
check_contains "Status: Admin-Hinweis" "$OUT" "Passwort in /etc/festwand/festwand.env"

new_state
run_bash_c -- --non-interactive
check_eq "bash -c '...' -- --non-interactive (Fresh) → Exit 0" "$RC" "0"
check_contains "bash -c Fresh: CT 130 erstellt" "$(cat "$HARNESS_STATE/pct.log")" "create 130 "
check_contains "bash -c Fresh: Summary" "$OUT" "http://10.120.1.50:8799/"

new_state
make_ct 125 festwand
CTID="" run_bash_c -- --non-interactive
check_eq "Install ohne --id findet bestehenden CT → Update Exit 0" "$RC" "0"
check_contains "Auto-Find: bestehende Installation erkannt" "$OUT" "Bestehende FestWand-Installation gefunden: CT 125"
check_contains "Auto-Find: Summary aktualisiert" "$OUT" "erfolgreich aktualisiert"
check_not_contains "Auto-Find: kein neuer CT" "$(cat "$HARNESS_STATE/pct.log")" "create "

echo "== Status / Uninstall / Update-Fehler =="
new_state
make_ct 125 festwand 8799 "BestehendesPasswort"
run_sh --status
check_eq "Status Exit 0" "$RC" "0"
check_contains "Status: Version" "$OUT" "Version   : 1.0.0"
check_contains "Status: Admin-URL" "$OUT" "Admin     : http://10.120.1.50:8799/admin"

new_state
run_sh --status
check_eq "Status ohne Installation → Exit 1" "$RC" "1"
check_contains "Status ohne Installation: Meldung" "$OUT$ERR" "Keine FestWand-Installation gefunden"

new_state
make_ct 125 festwand
run_sh --uninstall --non-interactive
check_eq "Uninstall non-interactive ohne --yes → Exit 1" "$RC" "1"
check_contains "Uninstall-Schutz-Meldung" "$OUT$ERR" "braucht --yes"
check_not_contains "Uninstall-Schutz: destroy nicht aufgerufen" "$(cat "$HARNESS_STATE/pct.log")" "destroy 125"

new_state
make_ct 125 festwand
run_sh --uninstall --non-interactive --yes
check_eq "Uninstall mit --yes → Exit 0" "$RC" "0"
check_contains "Uninstall: destroy --purge" "$(cat "$HARNESS_STATE/pct.log")" "destroy 125 --purge"
check_contains "Uninstall: Erfolgsmeldung" "$OUT" "wurde gelöscht"

new_state
make_ct 125 festwand
rm -rf "$HARNESS_STATE/ct/125/fs/opt/festwand/.git"
run_sh --update --id 125
check_eq "Update ohne .git → Exit 1" "$RC" "1"
check_contains "Update ohne .git: Meldung" "$OUT$ERR" "enthält keine FestWand-Installation"

echo "== ACME-Sicherheitschecks =="
check_not_contains "Installer: kein Secure-Cookie-Zwang" "$(cat "$SCRIPT")" "Secure; SameSite"

# ── Ergebnis ─────────────────────────────────────────────────────────────────
echo
if ((FAIL > 0)); then
  printf '\033[31mFAIL\033[0m %d von %d Prüfungen fehlgeschlagen:\n%s' "$FAIL" "$((PASS + FAIL))" "$FAILED"
  exit 1
fi
printf '\033[32mERGEBNIS: ALLE %d PRÜFUNGEN GRÜN\033[0m\n' "$PASS"
