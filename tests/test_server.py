import json, os, tempfile, threading, unittest
from unittest.mock import patch
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer
from server import Handler, main, analytics_db_path

class ServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        self.server = ThreadingHTTPServer(('127.0.0.1',0),Handler)
        self.server.data_dir = self.temp.name
        self.server.verbose = False
        self.thread = threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.server.server_port}'
    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join(); self.temp.cleanup()
    def test_assets_and_whitelist(self):
        with urlopen(self.base+'/') as r: self.assertIn(b'SkyScope',r.read())
        with urlopen(self.base+'/app.mjs') as r: self.assertIn('javascript',r.headers['Content-Type'])
        with urlopen(self.base+'/vector.mjs') as r: self.assertIn('javascript',r.headers['Content-Type'])
        with urlopen(self.base+'/airspace.mjs') as r:
            self.assertIn('javascript',r.headers['Content-Type'])
            self.assertIn(b'class SessionTracks',r.read())
        with urlopen(self.base+'/aircraft.mjs') as r:
            self.assertIn('javascript',r.headers['Content-Type'])
            self.assertIn(b'function drawSymbol',r.read())
        for p in ['/server.py','/data/../server.py','/data/%2e%2e/server.py','/data/secret.json','/vendor/.maplibre-version','/vendor/../server.py']:
            with self.assertRaises(HTTPError) as ctx: urlopen(self.base+p)
            self.assertEqual(ctx.exception.code,404)
    def test_only_verified_bundle_map_name_is_served(self):
        vendor=self.path/'vendor'
        vendor.mkdir()
        source=b'var example=1;\n'
        directive=b'//# sourceMappingURL=maplibre-gl.js.map\n'
        js=vendor/'maplibre-gl.js'
        js.write_bytes(source+directive)
        (vendor/'private.js.map').write_text('private')
        with patch('server.WEB',self.path):
            url=self.base+'/vendor/maplibre-gl.js'
            with urlopen(url) as r:
                self.assertEqual(r.read(),source)
            self.assertEqual(js.read_bytes(),source+directive)
            doc={'version':3,'file':'maplibre-gl.js','sources':['a.js'],'mappings':''}
            (vendor/'maplibre-gl.js.map').write_text(json.dumps(doc))
            with urlopen(url) as r:
                self.assertEqual(r.read(),source+directive)
            with urlopen(url+'.map') as r:
                self.assertEqual(r.headers.get_content_type(),'application/json')
                self.assertEqual(json.load(r),doc)
            with self.assertRaises(HTTPError) as err:
                urlopen(self.base+'/vendor/private.js.map')
            self.assertEqual(err.exception.code,404)

    def test_weather_disabled_and_credentials_private(self):
        from weather import Weather
        with urlopen(self.base+'/api/weather') as r:
            self.assertEqual(json.load(r)['status'],'off')
        self.server.weather=Weather('canary','test-secret')
        self.server.weather.clear('canary')
        with urlopen(self.base+'/api/weather') as r:
            response=r.read()
            self.assertTrue(json.loads(response)['keyConfigured'])
            self.assertNotIn(b'test-secret',response)
        for route in ('/weather.env','/weather.py','/api/radar/unknown'):
            with self.assertRaises(HTTPError) as ctx:
                urlopen(self.base+route)
            self.assertEqual(ctx.exception.code,404)

    def test_timed_weather_local_api(self):
        from weather import Weather
        import time
        endpoint=self.base+'/api/radar/'
        with self.assertRaises(HTTPError) as err:
            urlopen(endpoint+'frames/noaa')
        self.assertEqual(err.exception.code,503)
        self.server.weather=Weather('radar')
        now=int(time.time())
        with patch('weather_sources.frame_index',return_value={now:None}):
            with urlopen(endpoint+'frames/noaa') as r:
                self.assertEqual(json.load(r),{'source':'noaa','times':[now]})
        with patch('weather_sources.fetch',return_value=b'\x89PNG\r\n\x1a\nexample') as get:
            with urlopen(endpoint+f'noaa/{now}/7/32/46.png') as r:
                self.assertEqual(r.headers.get_content_type(),'image/png')
                self.assertIn('private',r.headers['Cache-Control'])
            for path in ('frames/unknown',f'noaa/{now+1}/7/32/46.png',f'noaa/{now}/7/32/128.png'):
                with self.assertRaises(HTTPError):
                    urlopen(endpoint+path)
            self.assertEqual(get.call_count,1)

    def test_live_and_missing(self):
        with self.assertRaises(HTTPError) as ctx: urlopen(self.base+'/data/aircraft.json')
        self.assertEqual(ctx.exception.code,503)
        (self.path/'aircraft.json').write_text('{"now":1,"aircraft":[]}')
        with urlopen(self.base+'/data/aircraft.json') as r:
            self.assertEqual(json.load(r)['aircraft'],[])
            self.assertEqual(r.headers['Cache-Control'],'no-store')
        (self.path/'stats.json').write_text('broken')
        with self.assertRaises(HTTPError) as ctx: urlopen(self.base+'/data/stats.json')
        self.assertEqual(ctx.exception.code,503)

class StartupTests(unittest.TestCase):
    def run_without_home(self, env, args=()):
        """Exercise main() as a service user with no resolvable home directory."""
        with patch.dict(os.environ, env, clear=True), \
                patch('sys.argv', ['server.py', *args]), \
                patch('pathlib.Path.home', side_effect=RuntimeError('Could not determine home directory.')) as home, \
                patch('server.ThreadingHTTPServer') as server_class, \
                patch('builtins.print'):
            main()
            server = server_class.return_value
            server.serve_forever.assert_called_once()
            server.server_close.assert_called_once()
            return server.analytics, home.call_count

    def test_dynamic_user_configured_database(self):
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / 'analytics.sqlite3'
            analytics, home_calls = self.run_without_home({'SKYSCOPE_ANALYTICS_DB': str(database)})
            self.assertEqual(home_calls, 0)
            self.assertIsNotNone(analytics)
            self.assertEqual(analytics.path, database)
            self.assertTrue(database.is_file())

    def test_systemd_state_directory_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            analytics, home_calls = self.run_without_home({'STATE_DIRECTORY': directory})
            self.assertEqual(home_calls, 0)
            self.assertEqual(analytics.path, Path(directory) / 'analytics.sqlite3')
            self.assertTrue(analytics.path.is_file())

    def test_command_line_overrides_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'override.sqlite3'
            analytics, home_calls = self.run_without_home(
                {'SKYSCOPE_ANALYTICS_DB': str(Path(directory) / 'other.sqlite3')},
                ['--analytics-db', str(path)])
            self.assertEqual(home_calls, 0)
            self.assertEqual(analytics.path, path)
            self.assertTrue(path.is_file())
            self.assertFalse((Path(directory) / 'other.sqlite3').exists())

    def test_disabled_never_resolves_home(self):
        for env, args in [({}, ['--no-analytics']), ({'SKYSCOPE_ANALYTICS_ENABLED': '0'}, [])]:
            with self.subTest(env=env,args=args):
                analytics, home_calls = self.run_without_home(env, args)
                self.assertEqual(home_calls, 0)
                self.assertIsNone(analytics)

    def test_no_database_and_no_home_live_fallback(self):
        analytics, home_calls = self.run_without_home({})
        self.assertEqual(home_calls, 1)
        self.assertIsNone(analytics)

    def test_profile_precedence_and_invalid_settings(self):
        with tempfile.TemporaryDirectory() as d:
            env={'STATE_DIRECTORY':d,'SKYSCOPE_STORAGE_PROFILE':'saver'}
            a,_ = self.run_without_home(env)
            self.assertEqual(a.buffer.seconds,120)
            a,_ = self.run_without_home(env,['--storage-profile','performance'])
            self.assertEqual(a.buffer.seconds,15)
            with patch('sys.stderr'), self.assertRaises(SystemExit) as exc:
                self.run_without_home(dict(env,SKYSCOPE_STORAGE_PROFILE='invalid'))
            self.assertEqual(exc.exception.code,2)

    def test_manual_default_path(self):
        with patch.dict(os.environ, {}, clear=True), patch('pathlib.Path.home', return_value=Path('/home/example')):
            self.assertEqual(analytics_db_path(), Path('/home/example/.local/state/skyscope1090/analytics.sqlite3'))

if __name__=='__main__': unittest.main()
