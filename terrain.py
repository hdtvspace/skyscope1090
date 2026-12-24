"""Read-only, bounded import of HeyWhatsThat upintheair.json contours."""
import argparse
import json
import math
import re
from pathlib import Path

MAX_TERRAIN_BYTES = 4 * 1024 * 1024
MAX_RINGS = 24
MAX_POINTS = 4096
MAX_TOTAL_POINTS = 40000
SYSTEM_TERRAIN = Path('/etc/skyscope1090/upintheair.json')
LEGACY_TERRAIN = (
    Path('/usr/local/share/tar1090/html/upintheair.json'),
    Path('/usr/share/skyaware/html/upintheair.json'),
    Path('/usr/share/dump1090-fa/html/upintheair.json'),
    Path('/usr/share/dump1090-mutability/html/upintheair.json'),
)


def valid_number(x, low, high):
    return type(x) in (int, float) and low <= x <= high and math.isfinite(x)


def normalize_altitude(value):
    # The live HeyWhatsThat API returns altitudes as decimal strings (e.g. "3048").
    # Local/legacy exports may use JSON numbers. Do not coerce arbitrary values.
    if isinstance(value, str) and len(value) <= 64 and re.fullmatch(
            r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?', value):
        value = float(value)
        if math.isfinite(value) and value.is_integer() and -500 <= value <= 60000:
            value = int(value)
    if not valid_number(value, -500, 60000):
        raise ValueError('Altitude must be a finite number in metres (-500 to 60000)')
    return value


def coordinate(lat, lon):
    return valid_number(lat, -90, 90) and valid_number(lon, -180, 180)


def normalize_terrain(raw):
    """Preserve provider point order and altitude in metres; never invent geometry."""
    if not isinstance(raw, dict):
        raise ValueError('Expected JSON object')
    rings = raw.get('rings')
    if not isinstance(rings, list) or not 1 <= len(rings) <= MAX_RINGS:
        raise ValueError('Expected 1–24 terrain rings')
    normalized = []
    total = 0
    for index, ring in enumerate(rings, start=1):
        if not isinstance(ring, dict):
            raise ValueError(f'Ring {index}: expected JSON object')
        try:
            altitude = normalize_altitude(ring.get('alt'))
        except ValueError as exc:
            raise ValueError(f'Ring {index}: {exc}') from exc
        points = ring.get('points')
        if not isinstance(points, list):
            raise ValueError(f'Ring {index}: expected points array')
        if not points:  # provider may have no contour at a requested altitude
            continue
        total += len(points)
        if not 3 <= len(points) <= MAX_POINTS or total > MAX_TOTAL_POINTS:
            raise ValueError(f'Ring {index}: point limit exceeded or incomplete contour')
        clean = []
        for point_index, point in enumerate(points, start=1):
            if not isinstance(point, list) or len(point) < 2 or not coordinate(*point[:2]):
                raise ValueError(f'Ring {index}, point {point_index}: invalid latitude or longitude')
            clean.append(point[:2])
        if len(set(map(tuple, clean))) < 3:
            raise ValueError(f'Ring {index}: degenerate terrain contour')
        normalized.append({'alt': altitude, 'points': clean})
    if not normalized:
        raise ValueError('No terrain contours available')
    result = {'rings': sorted(normalized, key=lambda ring: ring['alt'])}
    # Some exports carry the panorama coordinates. Do not retain ID/title/other metadata.
    lat, lon = raw.get('lat'), raw.get('lon')
    if not coordinate(lat, lon):
        lat, lon = raw.get('latitude'), raw.get('longitude')
    if coordinate(lat, lon):
        result.update(lat=lat, lon=lon)
    return result


def read_terrain(path):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError('Terrain file not available')
    with path.open('rb') as f:
        payload = f.read(MAX_TERRAIN_BYTES + 1)
    if len(payload) > MAX_TERRAIN_BYTES:
        raise OverflowError('Terrain file exceeds 4 MiB')
    return normalize_terrain(json.loads(payload))


def find_terrain(configured=None, data_dir=None, root=None):
    """Explicit local source wins; never accept a web-request path or URL."""
    if configured:
        return Path(configured)
    choices = [SYSTEM_TERRAIN]
    if root:
        choices.append(Path(root) / 'upintheair.json')
    if data_dir:
        choices.append(Path(data_dir) / 'upintheair.json')
    choices.extend(LEGACY_TERRAIN)
    return next((p for p in choices if p.is_file()), SYSTEM_TERRAIN)


def main():
    parser = argparse.ArgumentParser(description='Validate a downloaded HeyWhatsThat terrain file')
    parser.add_argument('file', type=Path)
    args = parser.parse_args()
    try:
        data = read_terrain(args.file)
    except (OSError, ValueError, UnicodeError, OverflowError, RecursionError) as exc:
        parser.exit(1, f'Terrain file not usable: {type(exc).__name__}: {exc}\n')
    print(f"Valid terrain file: {len(data['rings'])} contours; "
          + ', '.join(f"{r['alt']} m" for r in data['rings']))


if __name__ == '__main__':
    main()
