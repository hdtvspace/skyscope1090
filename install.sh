#!/usr/bin/env bash
# Installs/reinstalls SkyScope only. Does not stop or edit any decoder or feeder.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo: sudo bash install.sh [--lan] [--port PORT] [--data-dir DIR]' >&2; exit 1; }
BASE="$(cd -- "$(dirname -- "$0")" && pwd)"
host=127.0.0.1; port=8089; data_dir=''
while (( $# )); do case "$1" in
 --lan) host=0.0.0.0; shift;;
 --port) [[ $# -ge 2 ]] || exit 2; port="$2"; shift 2;;
 --data-dir) [[ $# -ge 2 ]] || exit 2; data_dir="$2"; shift 2;;
 *) echo "Unknown argument: $1" >&2; exit 2;;
esac; done
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1024 && 10#$port <= 65535 )) || { echo 'Choose a port from 1024 to 65535.' >&2; exit 1; }
port=$((10#$port))
[[ -z "$data_dir" || "$data_dir" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute data directory path without spaces.' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Install Python 3 first (sudo apt install python3).' >&2; exit 1; }
command -v systemctl >/dev/null || { echo 'systemd is required for this installer.' >&2; exit 1; }
python3 -c 'import sys; assert sys.version_info >= (3,9)' || { echo 'Python 3.9 or newer required.' >&2; exit 1; }
# Preflight before writing files or stopping any service. Permit an upgrade on
# the same port only if all listeners on it belong to the current SkyScope PID.
current_pid=$(systemctl show --property=MainPID --value skyscope1090.service 2>/dev/null || true)
if ! python3 "$BASE/portcheck.py" --host "$host" --port "$port" --service-pid "${current_pid:-0}"; then
    echo 'Installation aborted before any changes. Choose another free port, e.g. --port 8090.' >&2
    exit 1
fi
install -d -m 0755 /opt/skyscope1090/web /etc/skyscope1090
install -m 0644 "$BASE/server.py" /opt/skyscope1090/server.py
for asset in index.html style.css app.mjs core.mjs map.mjs demo.mjs vector.mjs; do install -m 0644 "$BASE/web/$asset" "/opt/skyscope1090/web/$asset"; done
# Optional vector engine: verified local JS/CSS, no npm or browser CDN.
# If offline or blocked, do not prevent an otherwise working installation.
if ! python3 "$BASE/fetch_maplibre.py" --dest /opt/skyscope1090/web/vendor; then
    echo 'MapLibre could not be installed; raster and offline maps remain available. Retry the installer when online.' >&2
fi
cat > /etc/skyscope1090/server.env <<ENV
SKYSCOPE_HOST=$host
SKYSCOPE_PORT=$port
SKYSCOPE_DATA_DIR=$data_dir
ENV
chmod 0644 /etc/skyscope1090/server.env
cat > /etc/systemd/system/skyscope1090.service <<'SERVICE'
[Unit]
Description=SkyScope 1090 ADS-B read-only dashboard
After=network.target

[Service]
Type=simple
DynamicUser=yes
EnvironmentFile=/etc/skyscope1090/server.env
ExecStart=/usr/bin/python3 /opt/skyscope1090/server.py
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true

[Install]
WantedBy=multi-user.target
SERVICE
systemctl daemon-reload
systemctl enable skyscope1090.service
if ! systemctl restart skyscope1090.service || ! python3 "$BASE/portcheck.py" --port "$port" --wait; then
    echo 'SkyScope did not start or did not respond. Check: journalctl -u skyscope1090 -n 40 --no-pager' >&2
    exit 1
fi
systemctl is-active --quiet skyscope1090.service || { echo 'SkyScope service is not active.' >&2; exit 1; }
systemctl --no-pager status skyscope1090.service
if [[ "$host" == 0.0.0.0 ]]; then echo "SkyScope: http://<Raspberry-Pi-IP>:$port/ (LAN, no authentication). Keep private; do not port-forward."; else echo "SkyScope: http://127.0.0.1:$port/ (local only; use SSH tunnel or --lan)."; fi
