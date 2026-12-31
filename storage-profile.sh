#!/usr/bin/env bash
# Run locally as administrator. The dashboard never writes receiver settings.
set -euo pipefail
if [[ $# != 1 || ! "$1" =~ ^(performance|balanced|saver)$ ]]; then
    echo 'Usage: sudo /opt/skyscope1090/storage-profile.sh performance|balanced|saver' >&2
    exit 2
fi
config=/etc/skyscope1090/server.env
[[ $EUID -eq 0 && -f "$config" && ! -L "$config" ]] || {
    echo 'Run as root on an installed SkyScope receiver.' >&2
    exit 1
}
temp=$(mktemp "${config}.XXXXXXXX")
trap 'rm -f -- "$temp"' EXIT
# Preserve all unrelated entries and never source the environment file.
awk -v profile="$1" '
    !/^[[:space:]]*SKYSCOPE_STORAGE_PROFILE[[:space:]]*=/ { print }
    END { print "SKYSCOPE_STORAGE_PROFILE=" profile }
' "$config" > "$temp"
chmod 0600 "$temp"
mv -- "$temp" "$config"
systemctl restart skyscope1090.service
printf 'SkyScope restarted with the %s storage profile. Verify in Health.\n' "$1"
