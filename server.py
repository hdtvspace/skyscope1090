#!/usr/bin/env python3
"""SkyScope 1090: read-only decoder access and optional local analytics."""
import argparse
import json
import mimetypes
import os
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from analytics import Analytics, coords, PERIODS, SOURCES, BANDS
from terrain import read_terrain, find_terrain

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DECODERS = (Path('/run/readsb'), Path('/run/dump1090-fa'))
JSON_NAMES = frozenset(('aircraft.json', 'stats.json', 'receiver.json'))
ASSETS = frozenset(('index.html','style.css','app.mjs','core.mjs','map.mjs','aircraft.mjs','demo.mjs','vector.mjs','analytics.html','analytics.mjs','analytics.css','analytics-core.mjs','terrain.mjs','vendor/maplibre-gl.js','vendor/maplibre-gl.css','vendor/maplibre-LICENSE.txt'))
MAX_BYTES = 32 * 1024 * 1024
DEFAULT_PORT = 8089
mimetypes.add_type('text/javascript', '.mjs')

def find_data_dir(explicit=None):
    if explicit:
        return Path(explicit)
    for path in DECODERS:
        if (path / 'aircraft.json').is_file():
            return path
    return DECODERS[0]  # handle decoder start after web server

def decoder_json(data_dir, name):
    with (data_dir / name).open('rb') as f:
        payload = f.read(MAX_BYTES + 1)
    if len(payload) > MAX_BYTES:
        raise OverflowError('Decoder JSON exceeds 32 MiB')
    decoded = json.loads(payload)
    if not isinstance(decoded, dict):
        raise ValueError('Not a JSON object')
    return payload, decoded

def read_snapshots(explicit):
    directory = find_data_dir(explicit)
    result = []
    for name in ('stats.json','aircraft.json','receiver.json'):
        try:
            result.append(decoder_json(directory,name)[1])
        except (OSError,ValueError,UnicodeError,OverflowError):
            result.append(None)
    return result

class Handler(BaseHTTPRequestHandler):
    server_version = 'SkyScope1090/0.5.0'
    def respond(self, code, payload, mime='application/json; charset=utf-8', cache='no-store'):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', cache)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'strict-origin-when-cross-origin')
        self.send_header('X-Frame-Options', 'SAMEORIGIN')
        self.end_headers()
        if self.command != 'HEAD':
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                pass
    def error_json(self, code, message):
        self.respond(code, json.dumps({'error': message}).encode())
    def do_HEAD(self):
        self.do_GET()
    def do_GET(self):
        url = urlsplit(self.path)
        path = url.path
        if path == '/upintheair.json':
            try:
                source = find_terrain(getattr(self.server, 'terrain_file', None),
                                      find_data_dir(self.server.data_dir), ROOT)
                payload = read_terrain(source)
                return self.respond(200, json.dumps(payload, allow_nan=False).encode())
            except FileNotFoundError:
                return self.error_json(404, 'No local terrain file configured')
            except OverflowError:
                return self.error_json(413, 'Terrain file exceeds 4 MiB')
            except (ValueError, UnicodeError, RecursionError):
                return self.error_json(422, 'Invalid terrain JSON or unsupported contour')
            except OSError:
                return self.error_json(503, 'Terrain file cannot be read')
        if path == '/api/analytics':
            query = parse_qs(url.query)
            period = query.get('period',['24h'])[0]
            source = query.get('source',['adsb'])[0]
            band = query.get('band',['all'])[0]
            if period not in PERIODS or source not in SOURCES or band not in ('all',*BANDS):
                return self.error_json(400,'Invalid analytics filter')
            analytics = getattr(self.server,'analytics',None)
            if analytics is None:
                return self.error_json(503,'Receiver analytics is disabled or unavailable')
            try:
                payload = analytics.query(period,source,band)
                return self.respond(200,json.dumps(payload,allow_nan=False).encode())
            except Exception:
                return self.error_json(503,'Analytics database currently unavailable')
        if path.startswith('/data/'):
            name = path.removeprefix('/data/')
            if name not in JSON_NAMES:
                return self.error_json(404, 'Unknown decoder resource')
            data_dir = find_data_dir(self.server.data_dir)
            try:
                payload, _ = decoder_json(data_dir,name)
            except OverflowError:
                return self.error_json(413, 'Decoder JSON exceeds 32 MiB')
            except (OSError, ValueError, UnicodeError):
                return self.error_json(503, 'Decoder data currently unavailable')
            return self.respond(200, payload)
        name = 'index.html' if path == '/' else path.removeprefix('/')
        if name not in ASSETS:
            return self.error_json(404, 'Not found')
        try:
            payload = (WEB / name).read_bytes()
        except OSError:
            return self.error_json(404, 'Asset not found')
        mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
        self.respond(200, payload, mime + '; charset=utf-8', 'no-cache')
    def log_message(self, fmt, *args):
        # Polling every second per browser should not fill the journal.
        if self.server.verbose:
            super().log_message(fmt, *args)

def analytics_db_path(configured=None):
    # DynamicUser services need not have a resolvable home directory.
    # Never evaluate Path.home() when a database path is already configured.
    if configured:
        return Path(configured)
    state_dir = os.getenv('STATE_DIRECTORY')
    if state_dir:
        return Path(state_dir.split(os.pathsep, 1)[0]) / 'analytics.sqlite3'
    return Path.home() / '.local/state/skyscope1090/analytics.sqlite3'


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--host', default=os.getenv('SKYSCOPE_HOST','127.0.0.1'))
    p.add_argument('--port', type=int, default=int(os.getenv('SKYSCOPE_PORT', str(DEFAULT_PORT))), help='HTTP port (default: 8089)')
    p.add_argument('--data-dir', default=os.getenv('SKYSCOPE_DATA_DIR'), help='Decoder JSON directory; otherwise auto-detect')
    p.add_argument('--terrain-file', default=os.getenv('SKYSCOPE_TERRAIN_FILE') or None, help='Local upintheair.json path; otherwise auto-detect')
    p.add_argument('--analytics-db', default=os.getenv('SKYSCOPE_ANALYTICS_DB') or None)
    p.add_argument('--analytics-days', type=int, default=int(os.getenv('SKYSCOPE_ANALYTICS_DAYS','30')))
    p.add_argument('--coverage-days', type=int, default=int(os.getenv('SKYSCOPE_COVERAGE_DAYS','7')))
    p.add_argument('--no-analytics', action='store_true', default=os.getenv('SKYSCOPE_ANALYTICS_ENABLED','1')=='0')
    p.add_argument('--station-lat', type=float, default=os.getenv('SKYSCOPE_STATION_LAT') or None)
    p.add_argument('--station-lon', type=float, default=os.getenv('SKYSCOPE_STATION_LON') or None)
    p.add_argument('--verbose', action='store_true')
    args = p.parse_args()
    if not 1<=args.analytics_days<=90 or not 1<=args.coverage_days<=30:
        p.error('Analytics retention must be 1–90 days; coverage 1–30 days')
    station = (args.station_lat,args.station_lon)
    if any(v is not None for v in station) and not coords(*station):
        p.error('Provide both valid station latitude and longitude')
    if station==(None,None):
        station=None
    try:
        server = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as exc:
        p.exit(1, f'SkyScope could not listen on {args.host}:{args.port}: {exc}. Choose a free port with --port.\n')
    server.data_dir = args.data_dir
    server.terrain_file = args.terrain_file
    server.verbose = args.verbose
    server.analytics = None
    if not args.no_analytics:
        try:
            analytics = Analytics(analytics_db_path(args.analytics_db),args.analytics_days,args.coverage_days,station)
            analytics.start(lambda: read_snapshots(args.data_dir))
            server.analytics = analytics
        except Exception as exc:
            print(f'SkyScope: analytics unavailable ({type(exc).__name__}); live dashboard remains available.',flush=True)
    print(f'SkyScope 1090: http://{args.host}:{args.port}/ — decoder: {find_data_dir(args.data_dir)}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if server.analytics is not None:
            server.analytics.stop()
        server.server_close()

if __name__ == '__main__':
    main()
