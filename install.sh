#!/usr/bin/env bash
# Installs/reinstalls SkyScope only. Does not stop or edit any decoder or feeder.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo: sudo bash install.sh [--lan] [--port PORT] [--data-dir DIR] [--terrain-file FILE] [--analytics-days N] [--coverage-days N] [--no-analytics] [--no-intelligence-update] or sudo bash install.sh --upgrade' >&2; exit 1; }
BASE="$(cd -- "$(dirname -- "$0")" && pwd)"
host=127.0.0.1; port=8089; data_dir=''; analytics_days=30; coverage_days=7; analytics_enabled=1; station_lat=''; station_lon=''; terrain_file=''
upgrade=0; intelligence_update=1
if [[ "${1:-}" == --upgrade ]]; then
    [[ $# == 1 && -f /etc/skyscope1090/server.env ]] || { echo 'Use --upgrade alone with an existing SkyScope installation.' >&2; exit 2; }
    # Read only the listener fields for preflight, never execute the environment file.
    host=$(sed -n 's/^SKYSCOPE_HOST=//p' /etc/skyscope1090/server.env)
    port=$(sed -n 's/^SKYSCOPE_PORT=//p' /etc/skyscope1090/server.env)
    [[ "$host" == 0.0.0.0 || "$host" == 127.0.0.1 ]] || { echo 'Unsupported bind address in server.env.' >&2; exit 2; }
    upgrade=1
    shift
fi
while (( $# )); do case "$1" in
 --lan) host=0.0.0.0; shift;;
 --port) [[ $# -ge 2 ]] || exit 2; port="$2"; shift 2;;
 --data-dir) [[ $# -ge 2 ]] || exit 2; data_dir="$2"; shift 2;;
 --analytics-days) [[ $# -ge 2 ]] || exit 2; analytics_days="$2"; shift 2;;
 --coverage-days) [[ $# -ge 2 ]] || exit 2; coverage_days="$2"; shift 2;;
 --no-intelligence-update) intelligence_update=0; shift;;
 --no-analytics) analytics_enabled=0; shift;;
 --terrain-file) [[ $# -ge 2 ]] || exit 2; terrain_file="$2"; shift 2;;
 --station-lat) [[ $# -ge 2 ]] || exit 2; station_lat="$2"; shift 2;;
 --station-lon) [[ $# -ge 2 ]] || exit 2; station_lon="$2"; shift 2;;
 *) echo "Unknown argument: $1" >&2; exit 2;;
esac; done
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1024 && 10#$port <= 65535 )) || { echo 'Choose a port from 1024 to 65535.' >&2; exit 1; }
port=$((10#$port))
[[ -z "$data_dir" || "$data_dir" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute data directory path without spaces.' >&2; exit 1; }
[[ -z "$terrain_file" || "$terrain_file" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute terrain file path without spaces.' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Install Python 3 first (sudo apt install python3).' >&2; exit 1; }
[[ "$analytics_days" =~ ^[0-9]{1,2}$ ]] && (( 10#$analytics_days >= 1 && 10#$analytics_days <= 90 )) || { echo 'Choose analytics retention 1–90 days.' >&2; exit 1; }
[[ "$coverage_days" =~ ^[0-9]{1,2}$ ]] && (( 10#$coverage_days >= 1 && 10#$coverage_days <= 30 )) || { echo 'Choose coverage retention 1–30 days.' >&2; exit 1; }
analytics_days=$((10#$analytics_days)); coverage_days=$((10#$coverage_days))
python3 - "$station_lat" "$station_lon" <<'VALIDATE'
import sys, math
lat,lon=sys.argv[1:]
if not lat and not lon: sys.exit(0)
try:
    assert all(c in '0123456789.+-' for c in lat+lon)
    a,b=float(lat),float(lon)
    assert math.isfinite(a) and math.isfinite(b) and -90<=a<=90 and -180<=b<=180
except (ValueError,AssertionError):
    sys.exit('Provide both valid --station-lat and --station-lon')
VALIDATE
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
install -m 0644 "$BASE/server.py" "$BASE/analytics.py" "$BASE/terrain.py" "$BASE/weather.py" "$BASE/weather_sources.py" "$BASE/standing_data.py" "$BASE/intelligence.py" "$BASE/LICENSE" "$BASE/THIRD_PARTY_NOTICES.md" /opt/skyscope1090/
install -m 0755 "$BASE/weather-setup.sh" /opt/skyscope1090/weather-setup.sh
install -m 0755 "$BASE/upintheair.sh" /opt/skyscope1090/upintheair.sh
for asset in index.html style.css app.mjs core.mjs map.mjs aircraft.mjs intelligence.mjs weather.mjs weather.css demo.mjs vector.mjs analytics.html analytics.css analytics.mjs analytics-core.mjs terrain.mjs; do install -m 0644 "$BASE/web/$asset" "/opt/skyscope1090/web/$asset"; done
# Optional vector engine: verified local JS/CSS, no npm or browser CDN.
# If offline or blocked, do not prevent an otherwise working installation.
if ! python3 "$BASE/fetch_maplibre.py" --dest /opt/skyscope1090/web/vendor; then
    echo 'MapLibre could not be installed; raster and offline maps remain available. Retry the installer when online.' >&2
fi
if (( ! upgrade )); then
cat > /etc/skyscope1090/server.env <<ENV
SKYSCOPE_INTELLIGENCE_UPDATE=$intelligence_update
SKYSCOPE_HOST=$host
SKYSCOPE_PORT=$port
SKYSCOPE_DATA_DIR=$data_dir
SKYSCOPE_TERRAIN_FILE=$terrain_file
SKYSCOPE_ANALYTICS_DB=/var/lib/skyscope1090/analytics.sqlite3
SKYSCOPE_ANALYTICS_ENABLED=$analytics_enabled
SKYSCOPE_ANALYTICS_DAYS=$analytics_days
SKYSCOPE_COVERAGE_DAYS=$coverage_days
SKYSCOPE_STATION_LAT=$station_lat
SKYSCOPE_STATION_LON=$station_lon
ENV
fi
chmod 0600 /etc/skyscope1090/server.env
cat > /etc/systemd/system/skyscope1090.service <<'SERVICE'
[Unit]
Description=SkyScope 1090 ADS-B dashboard and local receiver analytics
After=network.target

[Service]
Type=simple
DynamicUser=yes
StateDirectory=skyscope1090
StateDirectoryMode=0700
Environment=SKYSCOPE_INTELLIGENCE_DB=/var/lib/skyscope1090/aircraft.sqlite3
Environment=SKYSCOPE_INTELLIGENCE_UPDATE=1
Environment=SKYSCOPE_WEATHER=auto
EnvironmentFile=/etc/skyscope1090/server.env
EnvironmentFile=-/etc/skyscope1090/weather.env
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
