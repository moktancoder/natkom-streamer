#!/usr/bin/env bash
# Natkom Streamer - Linux installer (Ubuntu / Debian with systemd).
#   sudo bash service/install-linux.sh [options]
# Options:
#   --port N           dashboard port (default 8080)
#   --host ADDR        127.0.0.1 = this server only; open it from your PC with an SSH tunnel (default, safest)
#                      0.0.0.0   = whole network (then use a firewall; the login page is plain HTTP)
#   --maint-hour N     daily cleanup hour in SERVER time, 0-23, -1 = off (default 4)
#   --daily-restart    also restart the server once a day (running streams resume by themselves)
#   --prefix DIR       install folder (default /opt/natkom-streamer)
#   --user NAME        account the service runs as (default natkom, created automatically)
# Safe to run again to upgrade: the data/ (streams, users) and logs/ folders are kept.
set -euo pipefail

PORT=8080; HOST=127.0.0.1; MAINT_HOUR=4; DAILY_RESTART=false; PREFIX=/opt/natkom-streamer; SVC_USER=natkom; SVC=natkom-streamer
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2;;
    --host) HOST="${2:-}"; shift 2;;
    --maint-hour) MAINT_HOUR="${2:-}"; shift 2;;
    --daily-restart) DAILY_RESTART=true; shift;;
    --prefix) PREFIX="${2:-}"; shift 2;;
    --user) SVC_USER="${2:-}"; shift 2;;
    -h|--help) sed -n '2,15p' "$0"; exit 0;;
    *) echo "Unknown option: $1  (use --help)"; exit 2;;
  esac
done
TEST="${NS_TEST:-0}"   # NS_TEST=1 = dry run used for testing (no root, no user, no systemd, no npm)
GREEN=$'\033[1;32m'; RESET=$'\033[0m'
say()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARNING:\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

[[ "$PORT" =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "--port must be a number from 1 to 65535"
[[ "$MAINT_HOUR" =~ ^-?[0-9]+$ ]] && [ "$MAINT_HOUR" -ge -1 ] && [ "$MAINT_HOUR" -le 23 ] || die "--maint-hour must be -1 (off) or 0-23"
[ "$HOST" = 127.0.0.1 ] || [ "$HOST" = 0.0.0.0 ] || die "--host must be 127.0.0.1 or 0.0.0.0"
[[ "$SVC_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "--user must be a simple lowercase account name"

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

if [ "$TEST" != 1 ] && systemctl is-active --quiet "$SVC"; then
  say "Stopping the running service for the upgrade"
  systemctl stop "$SVC"
fi
if [ "$TEST" != 1 ] && (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  die "Port $PORT is already used by another program. Choose another with --port, or stop that program."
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
for f in server.js monitor.js service/supervisor.js public/index.html public/login.html public/logo.svg public/monitor.js public/monitor.css package.json; do
  [ -f "$PREFIX/$f" ] || die "The installed copy is incomplete: $PREFIX/$f is missing. The folder you installed from is not a complete Natkom Streamer download; clone or download it again."
done

if [ "$TEST" != 1 ]; then
  say "Installing Node dependencies (npm install)"
  (cd "$PREFIX" && npm install --omit=dev --no-audit --no-fund) || die "npm install failed. Check the server's internet access, then run this script again."
fi

cat > "$PREFIX/service/config.json" <<CFG
{
  "ffmpeg": "$FF",
  "port": $PORT,
  "host": "$HOST",
  "maintHour": $MAINT_HOUR,
  "maintRestart": $DAILY_RESTART,
  "memLimitMb": 1024
}
CFG
chmod +x "$PREFIX"/service/*.sh 2>/dev/null || true
[ "$TEST" = 1 ] || chown -R "$SVC_USER:$SVC_USER" "$PREFIX"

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

[Install]
WantedBy=multi-user.target
UNITEOF

if [ "$TEST" = 1 ]; then say "Dry run finished (NS_TEST=1): nothing was started."; exit 0; fi

systemctl daemon-reload
systemctl enable "$SVC" >/dev/null 2>&1
systemctl restart "$SVC"

say "Waiting for Natkom Streamer to answer"
OK=0
for _ in $(seq 1 30); do
  if node -e "require('http').get({host:'127.0.0.1',port:$PORT,path:'/healthz',timeout:2000},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" 2>/dev/null; then OK=1; break; fi
  sleep 1
done
if [ "$OK" != 1 ]; then
  warn "No answer on port $PORT after 30 s. Look at:  sudo journalctl -u $SVC -n 50 --no-pager"
  exit 1
fi

LOGIN_OK=0
if node -e "require('http').get({host:'127.0.0.1',port:$PORT,path:'/login.html',timeout:3000},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))" 2>/dev/null; then LOGIN_OK=1; fi
[ "$LOGIN_OK" = 1 ] || warn "The server answers, but /login.html is not served. Check $PREFIX/public and: sudo journalctl -u $SVC -n 50 --no-pager"

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
cat <<DONE

${GREEN}Natkom Streamer is running${RESET} and starts automatically at every boot.

  Open it:
    on this server           http://127.0.0.1:$PORT
$( [ "$HOST" = 127.0.0.1 ] && printf '    from your Windows PC     run   ssh -L %s:127.0.0.1:%s YOUR_USER@%s   then browse http://localhost:%s\n' "$PORT" "$PORT" "${IP:-SERVER_IP}" "$PORT" || printf '    from the network         http://%s:%s   (open the port in your firewall; change the admin password!)\n' "${IP:-SERVER_IP}" "$PORT" )
  First login:               admin / admin123   <- change it now (Users tab)
  Your settings (streams, users) are stored in $PREFIX/data and survive reboots and updates;
  automatic backups: $PREFIX/data/backups and db.json.bak

  Status   sudo systemctl status $SVC
  Logs     sudo journalctl -u $SVC -f        (and $PREFIX/logs/)
  Restart  sudo systemctl restart $SVC       (running streams resume automatically)
  Remove   sudo bash $PREFIX/service/uninstall-linux.sh
DONE
