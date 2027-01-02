#!/usr/bin/env python3
"""SkyScope 1090: read-only decoder access and optional local analytics."""
import argparse
import json
import mimetypes
import os
import re
import sqlite3
import signal
from storage import StorageMonitor, DEFAULT_PROFILE, PROFILES
import time
import weather
import us_airspace
import gain_analyzer
import health
import stations
from flight_history import FlightHistory, PERIODS as HISTORY_PERIODS, SOURCES as HISTORY_SOURCES
import photos
import aerodromes
from intelligence import lookup, enrich_snapshot
from standing_data import start_updates
from mictronics_data import start_updates as start_mictronics_updates, cache_path
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from analytics import Analytics, coords, PERIODS, SOURCES, BANDS
from terrain import read_terrain, find_terrain

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DECODERS = (Path('/run/readsb'), Path('/run/dump1090-fa'))
JSON_NAMES = frozenset(('aircraft.json', 'stats.json', 'receiver.json'))
ASSETS = frozenset(('stations.html','stations.css','stations.mjs','stations-core.mjs','health.html','health.css','health.mjs','gain.html','gain.css','gain.mjs','gain-core.mjs','index.html','style.css','app.mjs','core.mjs','aircraft-types.json','flight-ids.json','flight-ids.mjs','map.mjs','navigation.mjs','spotting.mjs','airspace.mjs','layers.mjs','us-layers.mjs','timeline.mjs','aircraft.mjs','intelligence.mjs','weather.mjs','weather.css','demo.mjs','vector.mjs','analytics.html','analytics.mjs','analytics.css','analytics-core.mjs','terrain.mjs','history.html','history.css','history.mjs','history-core.mjs','vendor/maplibre-gl.js','vendor/maplibre-gl.js.map','vendor/maplibre-gl.css','vendor/maplibre-LICENSE.txt'))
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

def read_snapshots(explicit, database=None):
    directory = find_data_dir(explicit)
    result = []
    for name in ('stats.json','aircraft.json','receiver.json'):
        try:
            result.append(decoder_json(directory,name)[1])
        except (OSError,ValueError,UnicodeError,OverflowError,RecursionError):
            result.append(None)
    # Vehicle codes can come from an ICAO24 match even when readsb omits t.
    if database and result[1] is not None:
        try:
            result[1] = enrich_snapshot(database, result[1])
        except (OSError, ValueError, TypeError, sqlite3.Error):
            pass  # Keep the original receiver sample if a cache is unavailable.
    return result

class Handler(BaseHTTPRequestHandler):
    server_version = 'SkyScope1090/0.20.0'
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
        if path in ('/api/station', '/api/stations'):
            if path == '/api/stations' and url.query == 'demo=1':
                return self.respond(200, json.dumps(stations.demo(int(time.time()))).encode())
            if url.query:
                return self.error_json(400, 'Station endpoints do not accept remote URLs or filters')
            network = getattr(self.server, 'network', None)
            if network is None:
                return self.error_json(503, 'Station summary unavailable')
            try:
                payload = network.local(self.server) if path == '/api/station' else network.overview(self.server)
                return self.respond(200, json.dumps(payload, allow_nan=False).encode())
            except (OSError, ValueError, TypeError, RecursionError, OverflowError):
                return self.error_json(503, 'Station data unavailable')
        if path == '/api/storage':
            monitor = getattr(self.server, 'storage', None)
            if url.query or not monitor:
                return self.error_json(400 if url.query else 503, 'Storage profile unavailable')
            return self.respond(200, json.dumps(monitor.settings()).encode())
        if path in ('/api/health', '/api/health/summary'):
            if url.query not in ('', 'demo=0', 'demo=1'):
                return self.error_json(400, 'Invalid health filter')
            now = int(time.time())
            monitor = getattr(self.server, 'health', None)
            result = health.demo_snapshot(now) if url.query == 'demo=1' else (
                monitor.snapshot if monitor else None)
            if not result or not health.fresh(result['now'], now, 60):
                return self.error_json(503, 'Receiver health is starting, disabled or unavailable')
            if path.endswith('/summary'):
                result = dict(active=len(result['active']), pending=len(result['pending']))
            return self.respond(200, json.dumps(result, allow_nan=False).encode())
        if path.startswith('/api/us-airspace/'):
            if url.query:
                return self.error_json(400, 'Airspace takes no query parameters')
            return us_airspace.serve(self, path.removeprefix('/api/us-airspace/'))
        if path == '/api/weather' or path.startswith('/api/radar/'):
            return weather.serve(self, path)
        if path in ('/LICENSE', '/THIRD_PARTY_NOTICES.md'):
            try:
                return self.respond(200, (ROOT / path[1:]).read_bytes(), 'text/plain; charset=utf-8', 'no-cache')
            except OSError:
                return self.error_json(404, 'Notice not installed')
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
        if path == '/api/airports':
            try:
                box = aerodromes.bounds(url.query)
            except ValueError:
                return self.error_json(400, 'Invalid map bounds')
            try:
                result = aerodromes.nearby(getattr(self.server, 'intelligence_db', None), box)
                return self.respond(200, json.dumps(result,allow_nan=False).encode())
            except (OSError, sqlite3.Error, ValueError):
                return self.error_json(503, 'Airport database unavailable')
        if path == '/api/aircraft':
            # Keep /data/aircraft.json byte-for-byte identical to the decoder.
            try:
                payload, snapshot = decoder_json(find_data_dir(self.server.data_dir), 'aircraft.json')
                data = enrich_snapshot(getattr(self.server, 'intelligence_db', None), snapshot)
                return self.respond(200, json.dumps(data, allow_nan=False).encode())
            except OverflowError:
                return self.error_json(413, 'Decoder JSON exceeds 32 MiB')
            except (OSError, ValueError, UnicodeError, TypeError, RecursionError):
                return self.error_json(503, 'Aircraft data currently unavailable')
        if path in ('/api/intelligence', '/api/photo'):
            photo = path == '/api/photo'
            if photo and (self.command != 'GET' or not self.headers.get('X-SkyScope-Photo')):
                return self.error_json(400, 'Explicit photo request required')
            if len(url.query) > 40:
                return self.error_json(400, 'Invalid aircraft selection')
            query = parse_qs(url.query, keep_blank_values=True)
            keys = query.get('hex', [])
            if (len(query) != 1 or len(keys) != 1 or
                    not re.fullmatch('~?[a-fA-F0-9]{6}', keys[0])):
                return self.error_json(400, 'Invalid aircraft selection')
            database = getattr(self.server, 'intelligence_db', None)
            ready = database and database.is_file()
            status = 'pending' if getattr(self.server, 'updates', False) else 'disabled'
            try:
                # Both views must still refer to the current decoder target.
                snapshot = decoder_json(find_data_dir(self.server.data_dir), 'aircraft.json')[1]
                target = keys[0].upper()
                planes = snapshot.get('aircraft')
                if not isinstance(planes, list):
                    raise ValueError('Missing aircraft list')
                aircraft = next((p for p in planes if isinstance(p, dict) and
                                 str(p.get('hex')).upper() == target), None)
                if not aircraft:
                    return self.error_json(404, 'changed' if photo else 'Aircraft no longer present')
                try:
                    payload = lookup(database, aircraft)
                except (OSError, sqlite3.Error):
                    payload = lookup(None, aircraft, secondary_path=cache_path(database) if database else None)
                    if not any(payload.get(k) for k in ('reference', 'mictronics', 'family',
                                                       'identity_warning', 'flight_id', 'callsign_hint')):
                        raise
                    payload['status'] = 'unavailable'
                if photo:
                    reg = self.headers['X-SkyScope-Photo']
                    if not photos.matches(reg,aircraft,payload,snapshot.get('now'),time.time()):
                        return self.error_json(409, 'changed')
                    status_code, result = self.server.photo_lookup.get(reg,self.server_version)
                    return self.respond(status_code,json.dumps(result).encode())
                if not ready:
                    payload['status'] = status
                return self.respond(200, json.dumps(payload, allow_nan=False).encode())
            except (OSError, ValueError, OverflowError, sqlite3.Error, TypeError, RecursionError):
                return self.error_json(503, 'Aircraft details currently unavailable')
        if path == '/api/history/types':
            if url.query:
                return self.error_json(400, 'Type summary takes no parameters')
            history = getattr(self.server, 'flight_history', None)
            if history is None:
                return self.error_json(503, 'Flight history is disabled or unavailable')
            try:
                return self.respond(200, json.dumps(history.discoveries(), allow_nan=False).encode())
            except (OSError, sqlite3.Error, ValueError):
                return self.error_json(503, 'Type summary unavailable')
        if path in ('/api/history', '/api/history/track'):
            if len(url.query) > 400:
                return self.error_json(400, 'Invalid history filter')
            query = parse_qs(url.query, keep_blank_values=True)
            allowed = {'id'} if path.endswith('/track') else {'period','q','source','page'}
            if set(query)-allowed or any(len(v)!=1 for v in query.values()):
                return self.error_json(400, 'Invalid history filter')
            history = getattr(self.server, 'flight_history', None)
            if path.endswith('/track'):
                ident = query.get('id',[''])[0]
                if not re.fullmatch('[1-9][0-9]{0,15}',ident):
                    return self.error_json(400, 'Invalid history selection')
            else:
                period = query.get('period',['24h'])[0]
                search = query.get('q',[''])[0]
                kind = query.get('source',['all'])[0]
                page = query.get('page',['1'])[0]
                if (period not in HISTORY_PERIODS or kind not in ('all', *HISTORY_SOURCES) or
                        len(search)>40 or not re.fullmatch('[1-9][0-9]{0,4}',page) or int(page)>40000):
                    return self.error_json(400, 'Invalid history filter')
            if history is None:
                return self.error_json(503, 'Flight history is disabled or unavailable')
            try:
                if path.endswith('/track'):
                    data = history.track(int(ident))
                    if data is None:
                        return self.error_json(404, 'Observation session expired or not found')
                else:
                    data = history.listing(period, search, kind, int(page))
                return self.respond(200, json.dumps(data, allow_nan=False).encode())
            except (OSError, sqlite3.Error, ValueError):
                return self.error_json(503, 'Flight history database currently unavailable')
        if path == '/api/gain':
            now = int(time.time())
            try:
                demo, limit, windows = gain_analyzer.filters(url.query, now)
            except ValueError:
                return self.error_json(400, 'Invalid gain filters or overlapping measurement windows')
            analytics = getattr(self.server, 'analytics', None)
            if not demo and analytics is None:
                return self.error_json(503, 'Receiver Analytics is disabled or unavailable')
            try:
                result = gain_analyzer.analyze(analytics, demo, limit, windows, now)
                return self.respond(200, json.dumps(result, allow_nan=False).encode())
            except (OSError, sqlite3.Error, ValueError, OverflowError):
                return self.error_json(503, 'Receiver measurements unavailable')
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
        if name == 'vendor/maplibre-gl.js.map':
            return self.respond(200, payload, 'application/json; charset=utf-8', 'no-cache')
        # An offline upgrade may still have the original three-file bundle.
        # Avoid advertising a missing source map to the browser's inspector.
        if name == 'vendor/maplibre-gl.js' and not (WEB / (name+'.map')).is_file():
            payload = payload.removesuffix(b'//# sourceMappingURL=maplibre-gl.js.map\n')
        mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
        self.respond(200, payload, mime + '; charset=utf-8', 'no-cache')
    def log_message(self, fmt, *args):
        # Polling every second per browser should not fill the journal.
        if self.server.verbose and not self.path.startswith(('/api/intelligence','/api/photo')):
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
    p.add_argument('--stations-file', type=Path, default=os.getenv('SKYSCOPE_STATIONS_FILE') or stations.CONFIG,
                   help='Administrator-managed receiver list for the multi-station dashboard')
    p.add_argument('--terrain-file', default=os.getenv('SKYSCOPE_TERRAIN_FILE') or None, help='Local upintheair.json path; otherwise auto-detect')
    p.add_argument('--intelligence-db', type=Path, default=os.getenv('SKYSCOPE_INTELLIGENCE_DB') or None,
                   help='Local aircraft and route cache (SQLite)')
    p.add_argument('--update-intelligence', action=argparse.BooleanOptionalAction,
                   default=os.getenv('SKYSCOPE_INTELLIGENCE_UPDATE', '0') == '1',
                   help='Refresh local aircraft data daily in the background')
    p.add_argument('--analytics-db', default=os.getenv('SKYSCOPE_ANALYTICS_DB') or None)
    p.add_argument('--analytics-days', type=int, default=int(os.getenv('SKYSCOPE_ANALYTICS_DAYS','30')))
    p.add_argument('--coverage-days', type=int, default=int(os.getenv('SKYSCOPE_COVERAGE_DAYS','7')))
    p.add_argument('--history-db', type=Path, default=os.getenv('SKYSCOPE_HISTORY_DB') or None,
                   help='Separate local flight history SQLite database')
    p.add_argument('--history', action=argparse.BooleanOptionalAction,
                   default=None if 'SKYSCOPE_HISTORY_ENABLED' not in os.environ else
                   os.getenv('SKYSCOPE_HISTORY_ENABLED') == '1',
                   help='Enable or disable recording of observed positions')
    p.add_argument('--history-days', type=int, default=int(os.getenv('SKYSCOPE_HISTORY_DAYS','7')))
    p.add_argument('--history-interval', type=int, default=int(os.getenv('SKYSCOPE_HISTORY_INTERVAL','15')))
    p.add_argument('--history-max-points', type=int, default=int(os.getenv('SKYSCOPE_HISTORY_MAX_POINTS','500000')))
    p.add_argument('--storage-profile', choices=tuple(PROFILES),
                   default=os.getenv('SKYSCOPE_STORAGE_PROFILE', DEFAULT_PROFILE),
                   help='SQLite write profile for analytics and flight history (default: balanced)')
    p.add_argument('--no-health', action='store_true', default=os.getenv('SKYSCOPE_HEALTH_ENABLED','1')=='0')
    p.add_argument('--no-analytics', action='store_true', default=os.getenv('SKYSCOPE_ANALYTICS_ENABLED','1')=='0')
    p.add_argument('--station-lat', type=float, default=os.getenv('SKYSCOPE_STATION_LAT') or None)
    p.add_argument('--station-lon', type=float, default=os.getenv('SKYSCOPE_STATION_LON') or None)
    p.add_argument('--weather', choices=('off','radar','auto','north','canary'),
                   default=os.getenv('SKYSCOPE_WEATHER','radar'), help='Weather source profile')
    p.add_argument('--verbose', action='store_true')
    args = p.parse_args()
    if args.storage_profile not in PROFILES:
        p.error('Choose a storage profile: performance, balanced or saver')
    if not 1<=args.analytics_days<=90 or not 1<=args.coverage_days<=30:
        p.error('Analytics retention must be 1–90 days; coverage 1–30 days')
    if (not 1<=args.history_days<=30 or not 5<=args.history_interval<=60 or
            not 50000<=args.history_max_points<=2000000):
        p.error('History retention: 1–30 days, interval: 5–60 seconds, limit: 50000–2000000 points')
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
    server.us_airspace = us_airspace.Airspace()
    server.terrain_file = args.terrain_file
    def traffic_snapshots():
        return read_snapshots(args.data_dir, args.intelligence_db)
    server.network = stations.Dashboard(args.stations_file, traffic_snapshots, station)
    server.verbose = args.verbose
    server.intelligence_db = args.intelligence_db
    server.photo_lookup = photos.PhotoLookup()
    server.updates = args.update_intelligence
    if server.updates:
        if not server.intelligence_db:
            server.server_close()
            p.error('--update-intelligence requires --intelligence-db')
        start_updates(server.intelligence_db)
        start_mictronics_updates(server.intelligence_db)
        aerodromes.start_updates(server.intelligence_db)
    # systemd sends SIGTERM on restart. Stop through the same cleanup path
    # as Ctrl-C, including a termination request during recorder startup.
    stopping = serving = False
    def terminate(signum, frame):
        nonlocal stopping
        stopping = True
        if serving:
            raise KeyboardInterrupt
    previous_term = signal.signal(signal.SIGTERM, terminate)
    server.analytics = None
    if not args.no_analytics:
        try:
            analytics = Analytics(analytics_db_path(args.analytics_db),args.analytics_days,args.coverage_days,station,
                                  profile=args.storage_profile)
            analytics.start(traffic_snapshots)
            server.analytics = analytics
        except Exception as exc:
            print(f'SkyScope: analytics unavailable ({type(exc).__name__}); live dashboard remains available.',flush=True)
    server.flight_history = None
    if args.history is True or (args.history is None and args.history_db):
        try:
            path = args.history_db or analytics_db_path(args.analytics_db).with_name('history.sqlite3')
            history = FlightHistory(path, args.history_days, args.history_interval, args.history_max_points,
                                    profile=args.storage_profile)
            def history_snapshot():
                directory = find_data_dir(args.data_dir)
                try:
                    snapshot = decoder_json(directory, 'aircraft.json')[1]
                    snapshot = enrich_snapshot(server.intelligence_db, snapshot)
                except (OSError,ValueError,TypeError,OverflowError,UnicodeError,sqlite3.Error):
                    snapshot = None
                rx = station
                if not rx and snapshot is not None:
                    try:
                        receiver = decoder_json(directory,'receiver.json')[1]
                        rx = (receiver.get('lat'),receiver.get('lon'))
                    except (OSError,ValueError,OverflowError,UnicodeError):
                        pass
                return snapshot, rx
            history.start(history_snapshot)
            server.flight_history = history
            print(f'SkyScope: flight history recording ({args.history_interval}s, up to {args.history_days} days).', flush=True)
        except Exception as exc:
            print(f'SkyScope: flight history unavailable ({type(exc).__name__}); live dashboard remains available.', flush=True)
    server.storage = StorageMonitor(args.storage_profile, server.analytics, server.flight_history,
                                    server.intelligence_db,
                                    cache_path(server.intelligence_db) if server.intelligence_db else None,
                                    aerodromes.cache_path(server.intelligence_db) if server.intelligence_db else None)
    server.health = None
    if not args.no_health:
        try:
            state = Path(str(server.analytics.path)+'.health.json') if server.analytics else None
            monitor = health.Monitor(state, station, server.intelligence_db)
            monitor.storage = server.storage
            monitor.history_unavailable = bool(args.history is not False and
                                               (args.history or args.history_db) and not server.flight_history)
            monitor.start(lambda: read_snapshots(args.data_dir), server.analytics,
                          not args.no_analytics and server.analytics is None)
            server.health = monitor
        except Exception as exc:
            print(f'SkyScope: health unavailable ({type(exc).__name__}).', flush=True)
    server.weather = weather.Weather('radar') if args.weather == 'radar' else None
    if args.weather in ('auto', 'north', 'canary'):
        def locate():
            if station:
                return station
            try:
                rx = decoder_json(find_data_dir(args.data_dir), 'receiver.json')[1]
                return (rx.get('lat'),rx.get('lon'))
            except (OSError,ValueError,OverflowError):
                return None
        server.weather = weather.Weather(args.weather,os.environ.pop('SKYSCOPE_AEMET_KEY',''),server.analytics)
        server.weather.start(locate)
    print(f'SkyScope 1090: http://{args.host}:{args.port}/ — decoder: {find_data_dir(args.data_dir)}', flush=True)
    try:
        serving = True
        if not stopping:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        serving = False
        # Signal both collectors before waiting, then drain each private queue.
        for collector in (server.analytics, server.flight_history):
            if collector:
                collector.stop_event.set()
        if server.weather:
            server.weather.stop_event.set()
        if server.health is not None:
            server.health.stop()
        if server.analytics is not None:
            server.analytics.stop()
        if server.flight_history is not None:
            server.flight_history.stop()
        server.server_close()
        signal.signal(signal.SIGTERM, previous_term)

if __name__ == '__main__':
    main()
