"""Station APIs, private-network polling and 24-hour comparison."""
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from analytics import Analytics
from server import Handler
import stations


def sample(now):
    return (dict(last1min=dict(start=now-60, end=now, messages=780,
                              local=dict(accepted=[380, 20], strong_signals=10, noise=-30)), gain_db=0),
            dict(now=now, aircraft=[dict(hex='AB1234', flight='PRIVATE', type='adsb_icao',
                                         lat=45, lon=4, seen_pos=1),
                                    dict(hex='AB1235', type='mlat'), dict(hex='AB1236', type='mode_s'),
                                    dict(hex='AB1237', flight='7777XCAN', type='adsb_icao')]),
            dict(lat=44, lon=4))


class StationTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)/'stations.json'

    def test_summary_privacy_and_staleness(self):
        now = int(time.time())
        health = dict(now=now, active=['private event'], host=dict(cpu_c=52))
        data, site = stations.summarize(sample(now), None, health, now)
        live = stations.clean_summary(data)['live']
        self.assertEqual(site, '44.000,4.000')
        self.assertEqual([live[k] for k in ('aircraft','positioned','adsb','mlat','mode_s')], [3,1,1,1,1])
        self.assertEqual((live['rate'], live['strong_pct'], live['gain'], live['alerts'], live['cpu_c']),
                         (13, 2.5, 0, 1, 52))
        self.assertAlmostEqual(live['range_km'],111.195,places=2)
        for text in ['AB1234','PRIVATE','private event','"lat"','"lon"',site]:
            self.assertNotIn(text, json.dumps(data))
        old = stations.summarize(sample(now-181), None, health, now+61)[0]['live']
        self.assertIsNone(old['alerts'])
        self.assertIsNone(old['aircraft'])
        self.assertIsNone(old['rate'])

    def test_hour_boundaries_and_sectors(self):
        end = int(time.time()//3600)*3600
        db = Analytics(self.path.with_suffix('.db'))
        db.initialize()
        db.collect(*sample(end-86400+60), now=end-86400+60)
        db.collect(*sample(end-60), now=end-60)
        stats, aircraft, rx = sample(end)
        stats['last1min']['messages'] = 0
        aircraft['aircraft'] = []
        db.collect(stats, aircraft, rx, now=end)
        history = stations.recorded_day(db, '44.000,4.000', end)
        hours = history['hours']
        self.assertEqual(len(hours),24)
        self.assertEqual(hours[0]['rate'],13)
        self.assertIsNone(hours[1]['rate'])
        self.assertEqual(hours[-1]['rate'],6.5)
        self.assertEqual(hours[-1]['aircraft'],3)
        self.assertEqual(hours[-1]['strong_pct'],2.5)
        self.assertEqual(len(history['sectors']),36)
        self.assertAlmostEqual(history['sectors'][0],111.195,places=2)
        self.assertEqual(history['sectors'][1:],[None]*35)
        self.assertEqual(stations.recorded_day(db,'other',end)['sectors'],[None]*36)

    def test_config(self):
        stations.write_config(self.path,'Höhe',[('West','https://EXAMPLE.test:443/')])
        saved = stations.read_config(self.path)
        self.assertEqual(saved, dict(local='Höhe',stations=[dict(name='West',url='https://example.test')]))
        self.assertEqual(stations.origin('http://[::1]:8089'), 'http://[::1]:8089')
        for bad in ['http://u:p@box','ftp://box','http://box/a','http://box:65536','http://box?x','http://box\n']:
            with self.assertRaises(ValueError):
                stations.write_config(self.path, 'North', [('South',bad)])
        with self.assertRaises(ValueError):
            stations.write_config(self.path, 'West',[('WEST','http://sample')])
        self.assertEqual(stations.read_config(self.path), saved)
        self.path.write_text('{')
        view = stations.Dashboard(self.path,lambda: (None, None, None)).overview(None)
        self.assertTrue(view['config_error'])
        self.assertEqual(len(view['stations']),1)

    def serve(self, path):
        httpd = ThreadingHTTPServer(('127.0.0.1',0),Handler)
        httpd.verbose = False
        httpd.network = stations.Dashboard(path,lambda: sample(int(time.time())))
        worker = threading.Thread(target=httpd.serve_forever,args=(.05,),daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        return httpd

    def get(self, server, path, status=200):
        client = HTTPConnection('127.0.0.1',server.server_port,timeout=4)
        try:
            client.request('GET',path)
            response = client.getresponse()
            self.assertEqual(response.status,status)
            return json.loads(response.read())
        finally:
            client.close()

    def test_two_receivers_and_outage(self):
        remote = self.serve(self.path.with_name('other.json'))
        center = self.serve(self.path)
        url = 'http://127.0.0.1:'+str(remote.server_port)
        stations.write_config(self.path,'Center',[('Other',url)])
        self.assertTrue(self.get(center,'/api/stations?demo=1')['demo'])
        self.get(center,'/api/stations?url=http://example.test',400)
        self.get(center,'/api/station?demo=1',400)
        self.assertNotIn('stations', self.get(center,'/api/station'))
        self.assertEqual(center.network.peers,{})
        def poll():
            rows = self.get(center,'/api/stations')['stations']
            self.assertTrue(rows[1]['polling'])
            for _ in range(100):
                time.sleep(.01)
                rows = self.get(center,'/api/stations')['stations']
                if not rows[1]['polling']:
                    return rows
            self.fail('poll did not complete')
        rows = poll()
        self.assertEqual(rows[1]['status'],'ok')
        self.assertEqual(rows[1]['data']['live']['aircraft'],3)
        remote.shutdown()
        remote.server_close()
        center.network.peers[url].started = None
        rows = poll()
        self.assertEqual(rows[0]['status'],'ok')
        self.assertEqual(rows[1]['status'],'offline')
        stations.write_config(self.path,'Center',[])
        self.assertEqual(len(self.get(center,'/api/stations')['stations']),1)

    @patch('stations.http.client.HTTPConnection')
    def test_no_redirects_or_untrusted_fields(self, client):
        response = client.return_value.getresponse.return_value
        response.status = 302
        url = 'http://receiver.test:8089'
        self.assertEqual(stations.request_station(url),('http',None))
        client.return_value.request.assert_called_once()
        response.status = 200
        data = stations.demo(int(time.time()))['stations'][0]['data']
        data['live']['secret'] = 'never relay'
        response.read.return_value = json.dumps(data).encode()
        status, result = stations.request_station(url)
        self.assertEqual(status,'ok')
        self.assertNotIn('secret',result['live'])
        data['history']['sectors'].pop()
        for bad in [json.dumps(data).encode(), b'x'*32769, b'[]']:
            response.read.return_value = bad
            self.assertEqual(stations.request_station(url),('invalid',None))
