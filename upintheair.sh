#!/bin/sh
# Download and validate a local HeyWhatsThat contour without changing the decoder.
set -eu

usage() {
    printf '%s\n' 'Usage: upintheair.sh [PANORAMA_ID [ABSOLUTE_OUTPUT_PATH]]' \
        'Without an ID, prompts for it interactively.' \
        'Default output: /etc/skyscope1090/upintheair.json' \
        'Altitudes: 10000, 20000, 30000 and 40000 ft; refraction: 0.25.'
}

case "${1:-}" in -h|--help) usage; exit 0;; esac
if [ "$#" -gt 2 ]; then usage >&2; exit 2; fi
id=${1:-}
dest=${2:-/etc/skyscope1090/upintheair.json}
case "$dest" in /*) ;; *) echo 'Use an absolute output path.' >&2; exit 2;; esac
if [ -z "$id" ]; then
    printf 'HeyWhatsThat panorama ID (value after ?view=): ' >&2
    IFS= read -r id || exit 2
fi
# Encode the ID in the query, and reject empty or malformed IDs.
case "$id" in ''|*[!a-zA-Z0-9_-]*) echo 'Invalid panorama ID: use the ID, not the full URL.' >&2; exit 2;; esac
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
validator="$script_dir/terrain.py"
if [ ! -f "$validator" ]; then validator=/opt/skyscope1090/terrain.py; fi
if [ ! -f "$validator" ]; then
    echo 'Terrain validator missing. Install or update SkyScope 1090 first.' >&2
    exit 1
fi
command -v curl >/dev/null || { echo 'Install curl first (sudo apt install curl).' >&2; exit 1; }
command -v python3 >/dev/null || { echo 'Python 3 is required.' >&2; exit 1; }
umask 077
tmp=$(mktemp "${TMPDIR:-/tmp}/skyscope-terrain.XXXXXX")
stage=''
success=0
cleanup() {
    if [ -n "$stage" ]; then rm -f -- "$stage"; fi
    if [ "$success" -eq 1 ]; then
        rm -f -- "$tmp"
    else
        printf 'Download retained for diagnostics: %s\n' "$tmp" >&2
    fi
}
trap cleanup 0
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

curl --fail --location --silent --show-error --proto '=https' --proto-redir '=https' \
    --connect-timeout 20 --max-time 120 --max-filesize 4194304 --get \
    --data-urlencode "id=$id" --data-urlencode 'refraction=0.25' \
    --data-urlencode 'alts=3048,6096,9144,12192' \
    --output "$tmp" 'https://www.heywhatsthat.com/api/upintheair.json'
python3 "$validator" "$tmp"

# Stage on the destination filesystem, then atomically replace the old file.
# Never touch a working file when the download, validation or install fails.
stage=$(mktemp "${dest}.tmp.XXXXXX") || {
    echo 'Cannot write the destination; check the directory and run with sudo if needed.' >&2
    exit 1
}
install -m 0644 -- "$tmp" "$stage"
mv -fT -- "$stage" "$dest"
stage=''
success=1
printf 'Terrain file installed: %s\nReload SkyScope in your browser.\n' "$dest"
