#!/usr/bin/env python3
"""Read-only SkyScope 1090 server. No pip dependencies, no decoder control."""
import argparse
import json
import mimetypes
import os
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
DECODERS = (Path('/run/readsb'), Path('/run/dump1090-fa'))
JSON_NAMES = frozenset(('aircraft.json', 'stats.json', 'receiver.json'))
ASSETS = frozenset(('index.html','style.css','app.mjs','core.mjs','map.mjs','demo.mjs','vector.mjs','vendor/maplibre-gl.js','vendor/maplibre-gl.css','vendor/maplibre-LICENSE.txt'))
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

class Handler(BaseHTTPRequestHandler):
    server_version = 'SkyScope1090/0.2.0'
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
        path = urlsplit(self.path).path
        if path.startswith('/data/'):
            name = path.removeprefix('/data/')
            if name not in JSON_NAMES:
                return self.error_json(404, 'Unknown decoder resource')
            data_dir = find_data_dir(self.server.data_dir)
            try:
                with (data_dir / name).open('rb') as f:
                    payload = f.read(MAX_BYTES + 1)
                if len(payload) > MAX_BYTES:
                    return self.error_json(413, 'Decoder JSON exceeds 32 MiB')
                # Decoder writers normally replace files atomically. Reject corrupt snapshots.
                decoded = json.loads(payload)
                if not isinstance(decoded, dict):
                    raise ValueError('Not a JSON object')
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

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--host', default=os.getenv('SKYSCOPE_HOST','127.0.0.1'))
    p.add_argument('--port', type=int, default=int(os.getenv('SKYSCOPE_PORT', str(DEFAULT_PORT))), help='HTTP port (default: 8089)')
    p.add_argument('--data-dir', default=os.getenv('SKYSCOPE_DATA_DIR'), help='Decoder JSON directory; otherwise auto-detect')
    p.add_argument('--verbose', action='store_true')
    args = p.parse_args()
    try:
        server = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as exc:
        p.exit(1, f'SkyScope could not listen on {args.host}:{args.port}: {exc}. Choose a free port with --port.\n')
    server.data_dir = args.data_dir
    server.verbose = args.verbose
    print(f'SkyScope 1090: http://{args.host}:{args.port}/ — decoder: {find_data_dir(args.data_dir)}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == '__main__':
    main()
