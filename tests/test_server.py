import json, tempfile, threading, unittest
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer
from server import Handler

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
        for p in ['/server.py','/data/../server.py','/data/%2e%2e/server.py','/data/secret.json','/vendor/.maplibre-version','/vendor/../server.py']:
            with self.assertRaises(HTTPError) as ctx: urlopen(self.base+p)
            self.assertEqual(ctx.exception.code,404)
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

if __name__=='__main__': unittest.main()
