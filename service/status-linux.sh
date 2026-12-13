#!/usr/bin/env bash
# Shows whether Natkom Streamer is running, its health, HTTPS certificate, where the settings are, and the newest log lines.
#   sudo bash service/status-linux.sh [--prefix DIR]
PREFIX=/opt/natkom-streamer; SVC=natkom-streamer
while [ $# -gt 0 ]; do case "$1" in --prefix) PREFIX="${2:-}"; shift 2;; *) shift;; esac; done
G=$'\033[1;32m'; R=$'\033[1;31m'; Y=$'\033[1;33m'; Z=$'\033[0m'
CFG="$PREFIX/service/config.json"
[ -f "$CFG" ] || { echo "${Y}Natkom Streamer is NOT installed in $PREFIX (run: sudo bash service/install-linux.sh).${Z}"; exit 1; }
cfg() { node -e 'try{const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=c[process.argv[2]];console.log(v===undefined?"":v)}catch{}' "$CFG" "$1"; }
PORT="$(cfg port)"; PORT="${PORT:-5131}"; HOST="$(cfg host)"; HTTPS="$(cfg https)"; SCHEME=http; [ "$HTTPS" = true ] && SCHEME=https
DATA="$PREFIX/data"

echo "Service state   : $(systemctl is-active $SVC 2>/dev/null) (enabled at boot: $(systemctl is-enabled $SVC 2>/dev/null))"
get() { node -e "require('$SCHEME').get({host:'127.0.0.1',port:$PORT,path:process.argv[1],timeout:3000,rejectUnauthorized:false},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>console.log(r.statusCode+' '+b.slice(0,300)))}).on('error',()=>console.log('000')).on('timeout',function(){this.destroy()})" "$1" 2>/dev/null; }
H="$(get /healthz)"
if [ "${H%% *}" = 200 ]; then echo "Server          : ${G}RUNNING${Z} on $SCHEME://127.0.0.1:$PORT  (listening for: ${HOST:-127.0.0.1})  ${H#* }"
else echo "Server          : ${R}NOT answering${Z} on port $PORT"; fi
for f in login.html seal.js; do
  [ "$(get /$f | cut -d' ' -f1)" = 200 ] && echo "Web file $f: ok" || echo "Web file $f: ${R}NOT served${Z} - install again from a complete copy"
done
[ "$(get /api/key | cut -d' ' -f1)" = 200 ] && echo "Password encryption key: ok" || echo "Password encryption key: ${R}not answering${Z}"
if [ "$HTTPS" = true ]; then
  CF="$(cfg tlsCert)"; CF="${CF:-$DATA/tls/cert.pem}"
  if [ -r "$CF" ]; then
    node -e 'const c=new (require("crypto").X509Certificate)(require("fs").readFileSync(process.argv[1]));console.log("Certificate     : "+process.argv[1]+"\n  valid until   : "+new Date(c.validTo).toISOString().slice(0,10)+"\n  covers        : "+(c.subjectAltName||"none").replace(/\n/g,", ")+"\n  fingerprint   : "+c.fingerprint256)' "$CF" 2>/dev/null || echo "Certificate     : $CF (cannot read it)"
  else echo "Certificate     : ${Y}$CF not found yet (it is created at the first HTTPS start)${Z}"; fi
else echo "HTTPS           : ${Y}OFF${Z} (re-run the installer with --https)"; fi
if [ -f "$DATA/db.json" ]; then
  echo "Settings        : $DATA/db.json  ($(stat -c %s "$DATA/db.json") bytes, saved $(stat -c %y "$DATA/db.json" | cut -d. -f1), $(ls "$DATA/backups" 2>/dev/null | grep -c '^db-') daily backup(s))"
else echo "Settings        : ${Y}$DATA/db.json not found (a new empty configuration is created at the first start)${Z}"; fi
echo "ffmpeg processes: $(pgrep -c -x ffmpeg || true)"
LOG="$(ls -t "$PREFIX"/logs/*.log 2>/dev/null | head -1)"
[ -n "$LOG" ] && { echo; echo "Newest log: $LOG"; tail -n 25 "$LOG"; }
