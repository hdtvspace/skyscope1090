#!/usr/bin/env bash
# Keep the optional API key out of the web directory, logs, git and shell history.
set -euo pipefail
set +x
[[ $EUID -eq 0 ]] || { echo 'Run with sudo.' >&2; exit 1; }
file=/etc/skyscope1090/weather.env
[[ -f /etc/skyscope1090/server.env ]] || { echo 'Install or upgrade SkyScope first.' >&2; exit 1; }
case "${1:-}" in
  north|canary|auto|off) mode=$1;;
  *) echo 'Usage: sudo bash weather-setup.sh north|canary|auto|off' >&2; exit 2;;
esac
umask 077
key=''
if [[ -f $file ]]; then
    key=$(sed -n 's/^SKYSCOPE_AEMET_KEY=//p' "$file")
fi
if [[ $mode == canary ]]; then
    read -r -s -p 'AEMET API key (Enter keeps existing key, - removes key): ' secret
    echo
    if [[ $secret == - ]]; then key=''; elif [[ -n $secret ]]; then key=$secret; fi
fi
[[ "$key" =~ ^[A-Za-z0-9._=-]*$ ]] || { echo 'Unexpected API key format.' >&2; exit 2; }
tmp=$(mktemp "$file.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
printf 'SKYSCOPE_WEATHER=%s\nSKYSCOPE_AEMET_KEY=%s\n' "$mode" "$key" > "$tmp"
mv -f -- "$tmp" "$file"
systemctl restart skyscope1090.service
echo "SkyScope weather profile: $mode"
if [[ $mode == canary && -z $key ]]; then
    echo 'No API key. Public forecasts, warnings and airport reports remain available.'
fi
