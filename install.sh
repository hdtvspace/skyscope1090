#!/usr/bin/env bash
# Installs/reinstalls SkyScope only. Does not stop or edit any decoder or feeder.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo: sudo bash install.sh [--lan] [--port PORT] [--data-dir DIR] [--terrain-file FILE] [--storage-profile performance|balanced|saver] [--analytics-days N] [--coverage-days N] [--no-analytics] [--history-days N] [--history-interval N] [--history-max-points N] [--no-history] [--no-intelligence-update] or sudo bash install.sh --upgrade' >&2; exit 1; }
BASE="$(cd -- "$(dirname -- "$0")" && pwd)"
host=127.0.0.1; port=8089; data_dir=''; analytics_days=30; coverage_days=7; analytics_enabled=1; station_lat=''; station_lon=''; terrain_file=''
storage_profile=balanced; upgrade=0; intelligence_update=1; history_enabled=1; history_days=7; history_interval=15; history_max_points=500000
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
 --storage-profile) [[ $# -ge 2 ]] || exit 2; storage_profile="$2"; shift 2;;
 --no-analytics) analytics_enabled=0; shift;;
 --no-history) history_enabled=0; shift;;
 --history-days) [[ $# -ge 2 ]] || exit 2; history_days="$2"; shift 2;;
 --history-interval) [[ $# -ge 2 ]] || exit 2; history_interval="$2"; shift 2;;
 --history-max-points) [[ $# -ge 2 ]] || exit 2; history_max_points="$2"; shift 2;;
 --terrain-file) [[ $# -ge 2 ]] || exit 2; terrain_file="$2"; shift 2;;
 --station-lat) [[ $# -ge 2 ]] || exit 2; station_lat="$2"; shift 2;;
 --station-lon) [[ $# -ge 2 ]] || exit 2; station_lon="$2"; shift 2;;
 *) echo "Unknown argument: $1" >&2; exit 2;;
esac; done
[[ "$storage_profile" =~ ^(performance|balanced|saver)$ ]] || { echo 'Choose performance, balanced or saver.' >&2; exit 1; }
[[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1024 && 10#$port <= 65535 )) || { echo 'Choose a port from 1024 to 65535.' >&2; exit 1; }
port=$((10#$port))
[[ -z "$data_dir" || "$data_dir" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute data directory path without spaces.' >&2; exit 1; }
[[ -z "$terrain_file" || "$terrain_file" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'Use an absolute terrain file path without spaces.' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Install Python 3 first (sudo apt install python3).' >&2; exit 1; }
[[ "$analytics_days" =~ ^[0-9]{1,2}$ ]] && (( 10#$analytics_days >= 1 && 10#$analytics_days <= 90 )) || { echo 'Choose analytics retention 1–90 days.' >&2; exit 1; }
[[ "$coverage_days" =~ ^[0-9]{1,2}$ ]] && (( 10#$coverage_days >= 1 && 10#$coverage_days <= 30 )) || { echo 'Choose coverage retention 1–30 days.' >&2; exit 1; }
analytics_days=$((10#$analytics_days)); coverage_days=$((10#$coverage_days))
[[ "$history_days" =~ ^[0-9]{1,2}$ ]] && (( 10#$history_days >= 1 && 10#$history_days <= 30 )) || { echo 'Choose history retention 1–30 days.' >&2; exit 1; }
[[ "$history_interval" =~ ^[0-9]{1,2}$ ]] && (( 10#$history_interval >= 5 && 10#$history_interval <= 60 )) || { echo 'Choose a history sampling interval 5–60 seconds.' >&2; exit 1; }
[[ "$history_max_points" =~ ^[0-9]{1,7}$ ]] && (( 10#$history_max_points >= 50000 && 10#$history_max_points <= 2000000 )) || { echo 'Choose a history limit 50000–2000000 positions.' >&2; exit 1; }
history_days=$((10#$history_days)); history_interval=$((10#$history_interval)); history_max_points=$((10#$history_max_points))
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
install -m 0644 "$BASE/server.py" "$BASE/storage.py" "$BASE/stations.py" "$BASE/flight_history.py" "$BASE/analytics.py" "$BASE/photos.py" "$BASE/aerodromes.py" "$BASE/reception.py" "$BASE/targets.py" "$BASE/gain_analyzer.py" "$BASE/health.py" "$BASE/health_probes.py" "$BASE/notifications.py" "$BASE/terrain.py" "$BASE/us_airspace.py" "$BASE/weather.py" "$BASE/weather_sources.py" "$BASE/standing_data.py" "$BASE/mictronics_data.py" "$BASE/intelligence.py" "$BASE/LICENSE" "$BASE/THIRD_PARTY_NOTICES.md" /opt/skyscope1090/
install -m 0755 "$BASE/storage-profile.sh" /opt/skyscope1090/storage-profile.sh
install -m 0755 "$BASE/weather-setup.sh" /opt/skyscope1090/weather-setup.sh
install -m 0755 "$BASE/upintheair.sh" /opt/skyscope1090/upintheair.sh
for asset in stations.html stations.css stations.mjs stations-core.mjs index.html style.css app.mjs core.mjs aircraft-types.json flight-ids.json flight-ids.mjs map.mjs navigation.mjs spotting.mjs airspace.mjs layers.mjs us-layers.mjs timeline.mjs aircraft.mjs intelligence.mjs weather.mjs weather.css demo.mjs vector.mjs analytics.html analytics.css analytics.mjs analytics-core.mjs terrain.mjs history.html history.css history.mjs history-core.mjs gain.html gain.css gain.mjs gain-core.mjs health.html health.css health.mjs; do install -m 0644 "$BASE/web/$asset" "/opt/skyscope1090/web/$asset"; done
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
SKYSCOPE_HISTORY_DB=/var/lib/skyscope1090/history.sqlite3
SKYSCOPE_STORAGE_PROFILE=$storage_profile
SKYSCOPE_HISTORY_ENABLED=$history_enabled
SKYSCOPE_HISTORY_DAYS=$history_days
SKYSCOPE_HISTORY_INTERVAL=$history_interval
SKYSCOPE_HISTORY_MAX_POINTS=$history_max_points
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
Environment=SKYSCOPE_HISTORY_ENABLED=1
Environment=SKYSCOPE_HISTORY_DB=/var/lib/skyscope1090/history.sqlite3
EnvironmentFile=/etc/skyscope1090/server.env
EnvironmentFile=-/etc/skyscope1090/weather.env
EnvironmentFile=-/etc/skyscope1090/health.env
EnvironmentFile=-/etc/skyscope1090/notifications.env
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
# Optional, disabled by default. Keep journal access out of the web service.
cat > /etc/systemd/system/skyscope1090-probes.service <<'SERVICE'
[Unit]
Description=SkyScope local service states and numeric MLAT statistics

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -EsB /opt/skyscope1090/health_probes.py --export-health
RuntimeDirectory=skyscope1090-probes
RuntimeDirectoryPreserve=yes
RuntimeDirectoryMode=0755
TimeoutStartSec=20
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateNetwork=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX
RestrictSUIDSGID=yes
SERVICE
cat > /etc/systemd/system/skyscope1090-probes.timer <<'TIMER'
[Unit]
Description=Refresh optional SkyScope service and MLAT readings

[Timer]
OnActiveSec=1s
OnUnitActiveSec=60s
AccuracySec=2s

[Install]
WantedBy=timers.target
TIMER
systemctl daemon-reload
systemctl enable skyscope1090.service
if ! systemctl restart skyscope1090.service || ! python3 "$BASE/portcheck.py" --port "$port" --wait; then
    echo 'SkyScope did not start or did not respond. Check: journalctl -u skyscope1090 -n 40 --no-pager' >&2
    exit 1
fi
systemctl is-active --quiet skyscope1090.service || { echo 'SkyScope service is not active.' >&2; exit 1; }
systemctl --no-pager status skyscope1090.service
if [[ "$host" == 0.0.0.0 ]]; then echo "SkyScope: http://<Raspberry-Pi-IP>:$port/ (LAN, no authentication). Keep private; do not port-forward."; else echo "SkyScope: http://127.0.0.1:$port/ (local only; use SSH tunnel or --lan)."; fi
