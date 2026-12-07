#!/usr/bin/env bash
# Removes the Natkom Streamer service.  sudo bash service/uninstall-linux.sh [--purge] [--prefix DIR] [--user NAME]
# Without --purge your streams, users and logs (the install folder) are kept. --purge deletes them and the service account too.
set -euo pipefail
SVC=natkom-streamer; PREFIX=/opt/natkom-streamer; SVC_USER=natkom; PURGE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --purge) PURGE=1; shift;;
    --prefix) PREFIX="${2:-}"; shift 2;;
    --user) SVC_USER="${2:-}"; shift 2;;
    -h|--help) sed -n '2,3p' "$0"; exit 0;;
    *) echo "Unknown option: $1"; exit 2;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "Please run with sudo."; exit 1; }
systemctl disable --now "$SVC" 2>/dev/null || true
rm -f "/etc/systemd/system/$SVC.service"; systemctl daemon-reload
echo "Service removed. Natkom Streamer no longer starts automatically."
if [ "$PURGE" = 1 ]; then
  rm -rf "$PREFIX"; id "$SVC_USER" >/dev/null 2>&1 && userdel "$SVC_USER" || true
  echo "Deleted $PREFIX and the '$SVC_USER' account."
else
  echo "Your streams, users and logs are still in $PREFIX  (add --purge to delete them)."
fi
