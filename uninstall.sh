#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo: sudo bash uninstall.sh'; exit 1; }
systemctl disable --now skyscope1090.service 2>/dev/null || true
rm -f /etc/systemd/system/skyscope1090.service /etc/skyscope1090/server.env /opt/skyscope1090/server.py
for asset in index.html style.css app.mjs core.mjs map.mjs demo.mjs; do rm -f "/opt/skyscope1090/web/$asset"; done
rmdir /opt/skyscope1090/web /opt/skyscope1090 /etc/skyscope1090 2>/dev/null || true
systemctl daemon-reload
printf 'Removed SkyScope 1090. Decoder and feeders were not changed.\n'
