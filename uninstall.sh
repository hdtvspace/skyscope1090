#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo: sudo bash uninstall.sh'; exit 1; }
systemctl disable --now skyscope1090-probes.timer 2>/dev/null || true
systemctl stop skyscope1090-probes.service 2>/dev/null || true
rm -f /etc/systemd/system/skyscope1090-probes.{service,timer} /run/skyscope1090-probes/status.json
rmdir /run/skyscope1090-probes 2>/dev/null || true
systemctl disable --now skyscope1090.service 2>/dev/null || true
rm -f /etc/systemd/system/skyscope1090.service /etc/skyscope1090/server.env /opt/skyscope1090/server.py /opt/skyscope1090/storage.py /opt/skyscope1090/storage-profile.sh /opt/skyscope1090/stations.py /opt/skyscope1090/flight_history.py /opt/skyscope1090/intelligence.py /opt/skyscope1090/standing_data.py /opt/skyscope1090/mictronics_data.py /opt/skyscope1090/weather.py /opt/skyscope1090/weather_sources.py /opt/skyscope1090/weather-setup.sh /opt/skyscope1090/LICENSE /opt/skyscope1090/THIRD_PARTY_NOTICES.md /opt/skyscope1090/analytics.py /opt/skyscope1090/photos.py /opt/skyscope1090/aerodromes.py /opt/skyscope1090/reception.py /opt/skyscope1090/targets.py /opt/skyscope1090/gain_analyzer.py /opt/skyscope1090/health.py /opt/skyscope1090/health_probes.py /opt/skyscope1090/notifications.py /opt/skyscope1090/terrain.py /opt/skyscope1090/upintheair.sh
for asset in stations.html stations.css stations.mjs stations-core.mjs index.html style.css app.mjs core.mjs aircraft-types.json flight-ids.json flight-ids.mjs map.mjs navigation.mjs spotting.mjs airspace.mjs aircraft.mjs intelligence.mjs weather.mjs weather.css demo.mjs vector.mjs analytics.html analytics.css analytics.mjs analytics-core.mjs terrain.mjs history.html history.css history.mjs history-core.mjs gain.html gain.css gain.mjs gain-core.mjs health.html health.css health.mjs; do rm -f "/opt/skyscope1090/web/$asset"; done
for asset in maplibre-gl.js maplibre-gl.js.map maplibre-gl.css maplibre-LICENSE.txt .maplibre-version; do rm -f "/opt/skyscope1090/web/vendor/$asset"; done
rmdir /opt/skyscope1090/web/vendor 2>/dev/null || true
rmdir /opt/skyscope1090/web /opt/skyscope1090 /etc/skyscope1090 2>/dev/null || true
systemctl daemon-reload
printf 'Removed SkyScope 1090. Decoder and feeders were not changed. Local terrain files, stations.json, weather.env, health.env and notifications.env (may contain secrets) were preserved. Remove any optional MLAT cron job. Receiver analytics, health state, flight history and the aircraft cache were preserved in /var/lib/skyscope1090 (systemd may store it under /var/lib/private).\n'
