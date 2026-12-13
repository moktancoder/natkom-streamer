#!/usr/bin/env bash
# Natkom Streamer - Linux installer (Ubuntu / Debian with systemd).
#   sudo bash service/install-linux.sh [options]
# Options:
#   --port N           dashboard port (default 5131)
#   --host ADDR        127.0.0.1 = this server only; open it from your PC with an SSH tunnel (default, safest)
#                      0.0.0.0   = whole network (then use HTTPS and a firewall)
#   --https            encrypt the dashboard and login (a self-signed certificate is created automatically)
#   --no-https         turn HTTPS off again
#   --tls-cert FILE --tls-key FILE
#                      use your own certificate (PEM files, e.g. from your company CA or Let's Encrypt) instead of the self-signed one.
#                      The files are copied to <install folder>/data/tls/. Run the installer again after the certificate is renewed.
#   --regen-cert       delete the automatic self-signed certificate; a new one is made at start (for example after a name change)
#   --maint-hour N     daily cleanup hour in SERVER time, 0-23, -1 = off (default 4)
#   --daily-restart    also restart the server once a day (running streams resume by themselves)
#   --no-daily-restart turn the daily restart off again
#   --prefix DIR       install folder (default /opt/natkom-streamer)
#   --user NAME        account the service runs as (default natkom, created automatically)
# Safe to run again to upgrade: data/ (streams, users, certificate) and logs/ are kept, and the choices you made earlier
# (port, host, HTTPS, maintenance) are remembered unless you give a new value.
set -euo pipefail

PORT=""; HOST=""; MAINT_HOUR=""; DAILY_RESTART=""; HTTPS=""; TLS_CERT_SRC=""; TLS_KEY_SRC=""; REGEN=false
PREFIX=/opt/natkom-streamer; SVC_USER=natkom; SVC=natkom-streamer
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2;;
    --host) HOST="${2:-}"; shift 2;;
    --maint-hour) MAINT_HOUR="${2:-}"; shift 2;;
    --daily-restart) DAILY_RESTART=true; shift;;
    --no-daily-restart) DAILY_RESTART=false; shift;;
    --https) HTTPS=true; shift;;
    --no-https) HTTPS=false; shift;;
    --tls-cert) TLS_CERT_SRC="${2:-}"; shift 2;;
    --tls-key) TLS_KEY_SRC="${2:-}"; shift 2;;
    --regen-cert) REGEN=true; shift;;
    --prefix) PREFIX="${2:-}"; shift 2;;
    --user) SVC_USER="${2:-}"; shift 2;;
    -h|--help) sed -n '2,/^set -e/{/^set -e/!p}' "$0"; exit 0;;
    *) echo "Unknown option: $1  (use --help)"; exit 2;;
  esac
done
TEST="${NS_TEST:-0}"   # NS_TEST=1 = dry run used for testing (no root, no user, no systemd, no npm)
GREEN=$'\033[1;32m'; RESET=$'\033[0m'
say()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARNING:\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# ---- remember the choices of an earlier installation (unless a new value was given on the command line) ----
OLDCFG="$PREFIX/service/config.json"
if [ -f "$OLDCFG" ] && command -v node >/dev/null; then
  eval "$(node -e '
    try {
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8").replace(/^\uFEFF/, ""));
      const q = v => "\x27" + String(v).replace(/[^A-Za-z0-9_.\/:@+-]/g, "") + "\x27";
      if (c.port !== undefined) console.log("OLD_PORT=" + q(c.port));
      if (c.host) console.log("OLD_HOST=" + q(c.host));
      if (c.https !== undefined) console.log("OLD_HTTPS=" + q(!!c.https));
      if (c.maintHour !== undefined) console.log("OLD_MAINT=" + q(c.maintHour));
      if (c.maintRestart !== undefined) console.log("OLD_RESTART=" + q(!!c.maintRestart));
      if (c.tlsCert) console.log("OLD_TLSCERT=" + q(c.tlsCert));
      if (c.tlsKey) console.log("OLD_TLSKEY=" + q(c.tlsKey));
    } catch {}' "$OLDCFG" 2>/dev/null || true)"
fi
PORT="${PORT:-${OLD_PORT:-5131}}"; HOST="${HOST:-${OLD_HOST:-127.0.0.1}}"; MAINT_HOUR="${MAINT_HOUR:-${OLD_MAINT:-4}}"
DAILY_RESTART="${DAILY_RESTART:-${OLD_RESTART:-false}}"; HTTPS="${HTTPS:-${OLD_HTTPS:-false}}"
CUSTOM_CERT="${OLD_TLSCERT:-}"; CUSTOM_KEY="${OLD_TLSKEY:-}"

[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "--port must be a number from 1 to 65535"
[[ "$MAINT_HOUR" =~ ^-?[0-9]+$ ]] && [ "$MAINT_HOUR" -ge -1 ] && [ "$MAINT_HOUR" -le 23 ] || die "--maint-hour must be -1 (off) or 0-23"
[ "$HOST" = 127.0.0.1 ] || [ "$HOST" = 0.0.0.0 ] || die "--host must be 127.0.0.1 or 0.0.0.0"
[[ "$SVC_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "--user must be a simple lowercase account name"
if [ -n "$TLS_CERT_SRC$TLS_KEY_SRC" ]; then
  [ -n "$TLS_CERT_SRC" ] && [ -n "$TLS_KEY_SRC" ] || die "--tls-cert and --tls-key must be given together"
  [ -r "$TLS_CERT_SRC" ] || die "Cannot read the certificate file: $TLS_CERT_SRC"
  [ -r "$TLS_KEY_SRC" ]  || die "Cannot read the key file: $TLS_KEY_SRC"
  HTTPS=true   # your own certificate only makes sense with HTTPS
fi
if [ "$HTTPS" != true ]; then CUSTOM_CERT=""; CUSTOM_KEY=""; fi
SCHEME=http; [ "$HTTPS" = true ] && SCHEME=https

if [ "$TEST" != 1 ]; then
  [ "$(id -u)" -eq 0 ] || die "Please run with sudo:   sudo bash $0"
  command -v systemctl >/dev/null || die "systemd was not found. This installer supports Ubuntu/Debian with systemd."
fi
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SRC/server.js" ] || die "server.js not found in $SRC - run this script from the cloned natkom-streamer folder."

say "Checking requirements"
command -v node >/dev/null || die "Node.js is not installed. Install Node.js 22 LTS first (see README.md, section 'Install on Linux')."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>18||(a===18&&b>=15)?0:1)' || die "Node.js $(node -v) is too old. Version 18.15 or newer is required (see README.md, section 'Install on Linux')."
NODE_BIN="$(command -v node)"
FF="$(command -v ffmpeg || true)"
[ -n "$FF" ] || die "ffmpeg is not installed.  Run:  sudo apt install -y ffmpeg"
PROTOS="$(ffmpeg -hide_banner -protocols 2>/dev/null || true)"
grep -qw srt <<<"$PROTOS"  || warn "this ffmpeg has no SRT support. SRT streams will not work (Ubuntu's ffmpeg package normally includes it)."
grep -qw rtmp <<<"$PROTOS" || warn "this ffmpeg has no RTMP support."
echo "Node   : $NODE_BIN ($(node -v))"
echo "FFmpeg : $FF ($(ffmpeg -version 2>/dev/null | head -1 | cut -d' ' -f1-3))"
echo "Mode   : $SCHEME://  host $HOST  port $PORT"

# every web file the login page and dashboard need: the folder we install FROM must be complete (checked before anything is changed)
REQUIRED="server.js monitor.js package.json service/supervisor.js public/index.html public/login.html public/seal.js public/logo.svg public/monitor.js public/monitor.css"
for f in $REQUIRED; do
  [ -f "$SRC/$f" ] || die "This folder is incomplete: $f is missing in $SRC. Clone or download the WHOLE Natkom Streamer project again and run the installer from there."
done

if [ "$TEST" != 1 ] && systemctl is-active --quiet "$SVC"; then
  say "Stopping the running service for the upgrade"
  systemctl stop "$SVC"
fi
if [ "$TEST" != 1 ] && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  die "Port $PORT is already used by another program (stop any 'npm start' you left running, or choose another port with --port)."
fi

if [ "$TEST" != 1 ] && ! id "$SVC_USER" >/dev/null 2>&1; then
  say "Creating service account '$SVC_USER' (no login, no shell)"
  useradd --system --home-dir "$PREFIX" --no-create-home --shell /usr/sbin/nologin "$SVC_USER"
fi

mkdir -p "$PREFIX"
if [ "$(cd "$PREFIX" && pwd)" != "$SRC" ]; then
  say "Copying program files to $PREFIX (your data/ and logs/ are kept)"
  tar -C "$SRC" --exclude=./.git --exclude=./.github --exclude=./data --exclude=./logs --exclude=./node_modules --exclude=./service/config.json -cf - . | tar -C "$PREFIX" -xf -
fi
mkdir -p "$PREFIX/data" "$PREFIX/logs"

# keep a configuration that lives in the folder you installed from (for example from a test run with 'npm start'), but never over one that is already installed
if [ "$(cd "$PREFIX" && pwd)" != "$SRC" ] && [ ! -s "$PREFIX/data/db.json" ] && [ -s "$SRC/data/db.json" ]; then
  cp -a "$SRC/data/." "$PREFIX/data/"
  echo "${GREEN}Kept your existing streams and users:${RESET} copied them from $SRC/data to $PREFIX/data"
fi
for f in $REQUIRED; do
  [ -f "$PREFIX/$f" ] || die "The installed copy is incomplete: $PREFIX/$f is missing. Clone or download the project again."
done

# ---- HTTPS certificate handling ----
TLS_DIR="$PREFIX/data/tls"
if [ "$REGEN" = true ]; then
  rm -rf "$TLS_DIR"; echo "Old self-signed certificate removed: a new one is created at the next start."
fi
if [ -n "$TLS_CERT_SRC" ]; then
  mkdir -p "$TLS_DIR"
  install -m 0644 "$TLS_CERT_SRC" "$TLS_DIR/custom-cert.pem"
  install -m 0600 "$TLS_KEY_SRC"  "$TLS_DIR/custom-key.pem"
  CUSTOM_CERT="$TLS_DIR/custom-cert.pem"; CUSTOM_KEY="$TLS_DIR/custom-key.pem"
  echo "Your own certificate is installed in $TLS_DIR"
fi
TLS_JSON=""
if [ -n "$CUSTOM_CERT" ] && [ -n "$CUSTOM_KEY" ]; then
  TLS_JSON=$(printf '  "tlsCert": "%s",\n  "tlsKey": "%s",' "$CUSTOM_CERT" "$CUSTOM_KEY")$'\n'   # (command substitution strips the last newline, so it is added back)
fi

if [ "$TEST" != 1 ]; then
  say "Installing Node dependencies (npm install)"
  (cd "$PREFIX" && npm install --omit=dev --no-audit --no-fund) || die "npm install failed. Check the server's internet access, then run this script again."
  if [ "$HTTPS" = true ] && [ ! -d "$PREFIX/node_modules/selfsigned" ] && ! command -v openssl >/dev/null; then
    warn "Neither the 'selfsigned' library nor 'openssl' is available: HTTPS cannot create its certificate. Run: sudo apt install -y openssl"
  fi
fi

cat > "$PREFIX/service/config.json" <<CFG
{
  "ffmpeg": "$FF",
  "port": $PORT,
  "host": "$HOST",
  "https": $HTTPS,
$TLS_JSON  "maintHour": $MAINT_HOUR,
  "maintRestart": $DAILY_RESTART,
  "memLimitMb": 1024
}
CFG
chmod +x "$PREFIX"/service/*.sh 2>/dev/null || true
if [ "$TEST" != 1 ]; then
  chown -R "$SVC_USER:$SVC_USER" "$PREFIX"
  # the data folder holds the password hashes, the login secret and the HTTPS private key: the service account only
  chmod 700 "$PREFIX/data"; [ -d "$TLS_DIR" ] && chmod 700 "$TLS_DIR"
  find "$PREFIX/data" -maxdepth 2 -type f \( -name 'db.json*' -o -name 'key.pem' -o -name 'custom-key.pem' \) -exec chmod 600 {} + 2>/dev/null || true
fi

UNIT=/etc/systemd/system/$SVC.service; [ "$TEST" != 1 ] || UNIT="$PREFIX/$SVC.service"
say "Writing the systemd service ($UNIT)"
cat > "$UNIT" <<UNITEOF
[Unit]
Description=Natkom Streamer (streaming relay)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$PREFIX
ExecStart=$NODE_BIN $PREFIX/service/supervisor.js
Restart=always
RestartSec=5
TimeoutStopSec=40
KillMode=control-group
LimitNOFILE=65535
NoNewPrivileges=true
PrivateTmp=true
UMask=0077

[Install]
WantedBy=multi-user.target
UNITEOF

if [ "$TEST" = 1 ]; then say "Dry run finished (NS_TEST=1): nothing was started."; exit 0; fi

systemctl daemon-reload
systemctl enable "$SVC" >/dev/null 2>&1
systemctl restart "$SVC"

# small helper: GET a path on the local server, print the HTTP status (000 = no answer)
probe() { node -e "require('$SCHEME').get({host:'127.0.0.1',port:$PORT,path:process.argv[1],timeout:3000,rejectUnauthorized:false},r=>{console.log(r.statusCode);r.resume()}).on('error',()=>console.log('000')).on('timeout',function(){this.destroy()})" "$1" 2>/dev/null || echo 000; }

say "Waiting for Natkom Streamer to answer"
OK=0
for _ in $(seq 1 30); do
  [ "$(probe /healthz)" = 200 ] && { OK=1; break; }
  sleep 1
done
if [ "$OK" != 1 ]; then
  warn "No answer on port $PORT after 30 s. Look at:  sudo journalctl -u $SVC -n 50 --no-pager"
  exit 1
fi
[ "$(probe /login.html)" = 200 ] || warn "The server answers, but /login.html is not served. Check $PREFIX/public and: sudo journalctl -u $SVC -n 50 --no-pager"
[ "$(probe /seal.js)" = 200 ]    || warn "The password-encryption script /seal.js is not served. Reinstall from a complete copy."
[ "$(probe /api/key)" = 200 ]    || warn "The password-encryption key (/api/key) does not answer. Check: sudo journalctl -u $SVC -n 50 --no-pager"

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
FPR=""
if [ "$HTTPS" = true ]; then
  CF="${CUSTOM_CERT:-$TLS_DIR/cert.pem}"
  [ -r "$CF" ] && FPR="$(node -e 'try{console.log(new (require("crypto").X509Certificate)(require("fs").readFileSync(process.argv[1])).fingerprint256)}catch{}' "$CF" 2>/dev/null || true)"
fi
cat <<DONE

${GREEN}Natkom Streamer is running${RESET} and starts automatically at every boot.

  Open it:
    on this server           $SCHEME://127.0.0.1:$PORT
$( [ "$HOST" = 127.0.0.1 ] && printf '    from your PC             run   ssh -L %s:127.0.0.1:%s YOUR_USER@%s   then browse %s://localhost:%s\n' "$PORT" "$PORT" "${IP:-SERVER_IP}" "$SCHEME" "$PORT" || printf '    from the network         %s://%s:%s   (allow only your own network in the firewall, see below)\n' "$SCHEME" "${IP:-SERVER_IP}" "$PORT" )
  First login:               admin / admin123   <- change it now (Users tab)
$( if [ "$HTTPS" = true ]; then
     echo "  Encryption:                HTTPS on; the password is also encrypted inside the page before it is sent."
     [ -n "$CUSTOM_CERT" ] && echo "  Certificate:               your own ($CUSTOM_CERT)" || echo "  Certificate:               self-signed, $TLS_DIR/cert.pem  (browsers show a one-time warning, see README 8.2)"
     [ -n "$FPR" ] && echo "  SHA-256 fingerprint:       $FPR   (compare it with the one the browser shows)"
   else
     echo "  Encryption:                HTTPS is OFF. Re-run with --https to encrypt the login (needed before opening it to the network)."
   fi )
$( [ "$HOST" = 0.0.0.0 ] && printf '  Firewall (example):        sudo ufw allow from 192.168.1.0/24 to any port %s proto tcp\n' "$PORT" )
  Your settings (streams, users) are stored in $PREFIX/data and survive reboots and updates;
  automatic backups: $PREFIX/data/backups and db.json.bak

  Status   sudo bash $PREFIX/service/status-linux.sh
  Logs     sudo journalctl -u $SVC -f        (and $PREFIX/logs/)
  Restart  sudo systemctl restart $SVC       (running streams resume automatically)
  Remove   sudo bash $PREFIX/service/uninstall-linux.sh
DONE
