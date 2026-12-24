import json
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer
from terrain import read_terrain, find_terrain, normalize_terrain, MAX_TERRAIN_BYTES
from server import Handler


def fixture():
    # Synthetic contours; coordinates intentionally unrelated to any real receiver.
    return {'lat': 50, 'lon': 8, 'id': 'not-served', 'title': 'not-served', 'rings': [
        {'alt': '12192', 'points': [[53, 8], [50, 13], [47, 8], [50, 3]]},
        {'alt': '3048', 'points': [[51, 8, 0], [50, 10], [49, 8], [50, 6]]},
        {'alt': 100, 'points': []}
    ]}


class TerrainTests(unittest.TestCase):
    def test_exact_provider_format_sorted_and_minimized(self):
        data = normalize_terrain(fixture())
        self.assertEqual([r['alt'] for r in data['rings']], [3048, 12192])
        self.assertEqual(data['rings'][0]['points'][0], [51, 8])
        self.assertEqual((data['lat'], data['lon']), (50, 8))
        self.assertNotIn('id', data)
        self.assertNotIn('title', data)

    def test_live_api_altitude_strings_and_numeric_exports(self):
        points = [[1, 2], [3, 4], [5, 6]]
        for value, expected in [('3048', 3048), ('6096', 6096),
                                ('9144', 9144), ('12192', 12192),
                                ('150.5', 150.5), (3048, 3048)]:
            with self.subTest(value=value):
                actual = normalize_terrain({'rings': [{'alt': value, 'points': points}]})
                self.assertEqual(actual, {'rings': [{'alt': expected, 'points': points}]})
                self.assertIn(type(actual['rings'][0]['alt']), (int, float))
        for value in [True, None, 'NaN', 'Infinity', '1e1000', '60001', '-501', '3_048', ' 3048 ', '']:
            with self.subTest(value=value):
                with self.assertRaisesRegex(ValueError, 'Ring 1: Altitude'):
                    normalize_terrain({'rings': [{'alt': value, 'points': points}]})

    def test_cli_reports_specific_error(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'invalid.json'
            path.write_text(json.dumps({'rings': [{'alt': 'invalid', 'points': []}]}))
            result = subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1] / 'terrain.py'), str(path)],
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Ring 1: Altitude', result.stderr)

    def test_import_script_from_other_directory_and_preserves_old_file(self):
        # Mock only the network request; exercise the real CLI and atomic install.
        root = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as d:
            directory = Path(d)
            mock = directory / 'curl'
            mock.write_text('''#!/bin/sh
set -eu
while [ "$#" -gt 0 ]; do
    case "$1" in
      --output) shift; cp "$TEST_PAYLOAD" "$1"; exit "${TEST_CURL_EXIT:-0}";;
    esac
    shift
done
exit 2
''')
            mock.chmod(0o755)
            source = directory / 'provider.json'
            dest = directory / 'existing.json'
            dest.write_text('old file')
            env = dict(os.environ, PATH=d + os.pathsep + os.environ['PATH'],
                       TMPDIR=d, TEST_PAYLOAD=str(source), TEST_CURL_EXIT='0')
            cmd = ['sh', str(root / 'upintheair.sh'), 'EXAMPLE', str(dest)]
            source.write_text(json.dumps(fixture()))
            result = subprocess.run(cmd, cwd=d, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('Terrain file installed', result.stdout)
            self.assertEqual(dest.read_bytes(), source.read_bytes())
            self.assertEqual(dest.stat().st_mode & 0o777, 0o644)
            self.assertFalse(list(directory.glob('skyscope-terrain.*')))
            self.assertFalse(list(directory.glob('existing.json.tmp.*')))

            previous = dest.read_bytes()
            # Bad JSON, network error and a failed atomic install preserve the data.
            for payload, curl_exit, output in [('not JSON', '0', dest),
                                               (json.dumps(fixture()), '22', dest),
                                               (json.dumps(fixture()), '0', directory / 'missing' / 'out.json')]:
                source.write_text(payload)
                env['TEST_CURL_EXIT'] = curl_exit
                result = subprocess.run(cmd[:-1] + [str(output)], cwd=d, env=env,
                                        capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Download retained for diagnostics:', result.stderr)
                if payload == 'not JSON':
                    self.assertIn('JSONDecodeError', result.stderr)
                kept = list(directory.glob('skyscope-terrain.*'))
                self.assertEqual(len(kept), 1)
                self.assertEqual(kept[0].read_text(), payload)
                self.assertEqual(kept[0].stat().st_mode & 0o777, 0o600)
                kept[0].unlink()
                self.assertEqual(dest.read_bytes(), previous)
                self.assertFalse(list(directory.glob('existing.json.tmp.*')))

            # Interactive ID entry also works without storing or printing the ID.
            source.write_text(json.dumps(fixture()))
            result = subprocess.run(['sh', str(root / 'upintheair.sh'), '', str(dest)],
                                    input='EXAMPLE\n', cwd=d, env=env,
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn('EXAMPLE', result.stdout + result.stderr)

    def test_antimeridian_coordinates_preserved(self):
        raw = {'rings': [{'alt': 3048, 'points': [[1, 179], [0, -179], [-1, 179]]}]}
        self.assertEqual(normalize_terrain(raw), raw)

    def test_invalid_and_empty_files_rejected(self):
        for bad in [None, {}, {'rings': []}, {'rings': [{'alt': 100, 'points': []}]},
                    {'rings': [{'alt': 'not a number', 'points': [[1, 2], [3, 4], [5, 6]]}]},
                    {'rings': [{'alt': float('nan'), 'points': [[1, 2], [3, 4], [5, 6]]}]},
                    {'rings': [{'alt': 3048, 'points': [[1, 2], [3, 4], [91, 6]]}]},
                    {'rings': [{'alt': 3048, 'points': [[1, 2], [1, 2], [1, 2]]}]},
                    {'rings': [{'alt': 3048, 'points': [[1, 2]] * 4097}]},
                    {'rings': fixture()['rings'] * 25}]:
            with self.subTest(bad=str(bad)[:40]):
                with self.assertRaises(ValueError):
                    normalize_terrain(bad)

    def test_explicit_and_auto_discovery_priority(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            system = root / 'system.json'
            legacy = root / 'legacy.json'
            decoder = root / 'decoder'
            decoder.mkdir()
            local = decoder / 'upintheair.json'
            with patch('terrain.SYSTEM_TERRAIN', system), patch('terrain.LEGACY_TERRAIN', (legacy,)):
                legacy.touch()
                self.assertEqual(find_terrain(data_dir=decoder), legacy)
                local.touch()
                self.assertEqual(find_terrain(data_dir=decoder), local)
                system.touch()
                self.assertEqual(find_terrain(data_dir=decoder), system)
                # A missing explicit path must not silently use another receiver.
                self.assertEqual(find_terrain(root / 'missing'), root / 'missing')

    def test_http_and_live_radar_independence(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'upintheair.json'
            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            server.data_dir = d
            server.terrain_file = str(path)
            server.verbose = False
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            base = f'http://127.0.0.1:{server.server_port}'
            try:
                for contents, status in [(None, 404), ('not JSON', 422), (' ' * (MAX_TERRAIN_BYTES+1), 413)]:
                    if contents is not None:
                        path.write_text(contents)
                    with self.assertRaises(HTTPError) as err:
                        urlopen(base + '/upintheair.json')
                    self.assertEqual(err.exception.code, status)
                    with urlopen(base + '/') as response:
                        self.assertIn(b'SkyScope', response.read())
                path.write_text(json.dumps(fixture()))
                with urlopen(base + '/upintheair.json?file=/etc/passwd') as response:
                    data = json.load(response)
                    self.assertEqual(data, normalize_terrain(fixture()))
                    self.assertEqual(response.headers['Cache-Control'], 'no-store')
                with urlopen(base + '/terrain.mjs') as response:
                    self.assertIn('javascript', response.headers['Content-Type'])
                with self.assertRaises(HTTPError) as err:
                    urlopen(base + '/terrain.py')
                self.assertEqual(err.exception.code, 404)
            finally:
                server.shutdown()
                server.server_close()
                t.join()

    def test_regular_file_and_limits(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(FileNotFoundError):
                read_terrain(Path(d))
            path = Path(d) / 'terrain.json'
            path.write_text(json.dumps(fixture()))
            self.assertEqual(read_terrain(path), normalize_terrain(fixture()))


if __name__ == '__main__':
    unittest.main()
