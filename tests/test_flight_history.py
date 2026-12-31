"""Private history tests with synthetic decoder samples only."""
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from contextlib import closing
from http.server import ThreadingHTTPServer
from urllib.request import urlopen
from urllib.error import HTTPError
from unittest.mock import patch

from flight_history import FlightHistory, observations, SESSION_GAP, SESSION_LIMIT
from server import Handler, main


def aircraft(hexid='AA0101', flight='TEST01', **kw):
    return dict(hex=hexid, flight=flight, r='X-TEST', t='AT76', type='adsb_icao',
                lat=28.0, lon=-15.1, seen=0.1, seen_pos=1.0, alt_baro=12000,
                gs=230, track=20, rssi=-12.3) | kw


def snapshot(now, *planes):
    return {'now': now, 'aircraft': list(planes)}


class HistoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root/'history.sqlite3'
        self.now = int(time.time())//15*15
        self.h = FlightHistory(self.path, days=7, interval=15, max_points=500)

    def collect(self, offset, *planes):
        now = self.now+offset
        self.h.collect(snapshot(now,*planes),(28,-15),now)

    def list(self, offset=0, **kw):
        return self.h.listing(now=self.now+offset,**kw)

    def test_only_recent_positions_and_real_source(self):
        fixed = aircraft('AA0102', '7777XCAN')
        stale = aircraft('AA0103', seen_pos=35)
        invalid = aircraft('AA0104', lat=100)
        bad = aircraft('AA0105', seen_pos=float('nan'))
        mode_s = aircraft('AA0106',type='mode_s')
        no_age = aircraft('AA0107',seen_pos=None)
        vehicle = aircraft('AA0110',category='C2')
        mlat = aircraft('AA0108',mlat=['lat','lon'],alt_baro='ground')
        other = aircraft('~AA0109',type='tisb_icao',alt_baro=None,alt_geom=5000)
        first = aircraft(rssi=-12.34)
        self.collect(0,first,first,fixed,stale,invalid,bad,mode_s,no_age,mlat,other,vehicle)
        data = self.list()
        self.assertEqual((data['total'],data['unique_aircraft'],data['points']),(3,3,3))
        self.assertEqual(self.list(kind='mlat')['total'],1)
        self.assertEqual(self.list(kind='other')['total'],1)
        row = next(s for s in data['sessions'] if s['hex']=='AA0101')
        point = self.h.track(row['id'])['points'][0]
        self.assertEqual((point['t'],point['alt_ft'],point['gs_kt'],point['rssi_dbfs'],point['source']),
                         (self.now-1,12000,230,-12.3,'adsb'))
        self.assertGreater(point['range_km'],0)
        self.assertEqual(self.path.stat().st_mode & 0o777,0o600)
        # A stale snapshot never becomes fresh just because a browser is open.
        self.h.collect(snapshot(self.now,aircraft()),None,self.now+400)
        self.assertEqual(self.list(400)['points'],3)

    def test_business_jet_model_survives_generic_decoder_description(self):
        model = 'Dassault Falcon 8X EASy III'
        self.collect(0, aircraft(t='FA8X', desc='L3J', model=model))
        row = self.list()['sessions'][0]
        self.assertEqual((row['type'], row['description']), ('FA8X', model))

    def test_sessions_restart_callsign_and_gap(self):
        self.collect(0,aircraft(flight='', r='', t=''))
        self.collect(15,aircraft())
        self.collect(15,aircraft())  # duplicate decoder tick
        self.h = FlightHistory(self.path)
        self.collect(30,aircraft(type='mlat',alt_baro=13000))
        row = self.list(30)['sessions'][0]
        self.assertEqual((row['flight'],row['reg'],row['type'],row['samples'],row['sources'],row['max_alt_ft']),
                         ('TEST01','X-TEST','AT76',3,3,13000))
        self.assertEqual([p['t'] for p in self.h.track(row['id'])['points']],
                         [self.now-1,self.now+14,self.now+29])
        self.collect(45,aircraft(flight='TEST02'))
        self.collect(45+SESSION_GAP+15,aircraft(flight='TEST02'))
        data = self.list(45+SESSION_GAP+15)
        self.assertEqual(data['total'],3)
        self.assertEqual(data['unique_aircraft'],1)
        self.assertIsNotNone(self.h.track(row['id']))

    def test_conflicting_registration_creates_new_session(self):
        self.collect(0,aircraft())
        self.collect(15,aircraft(r='X-OTHER'))
        data=self.list(15)
        self.assertEqual(data['total'],2)
        self.assertEqual({s['reg'] for s in data['sessions']},{'X-TEST','X-OTHER'})

    def test_trailing_fields_and_ground(self):
        self.collect(0,aircraft(flight='TEST01  ',r='UNKNOWN',t='ZZZZ',alt_baro='ground',gs=50000,rssi=3))
        row=self.list()['sessions'][0]
        point=self.h.track(row['id'])['points'][0]
        self.assertEqual((row['flight'],row['reg'],row['type']),('TEST01','',''))
        self.assertEqual(point['ground'],1)
        self.assertIsNone(point['alt_ft'])
        self.assertIsNone(point['gs_kt'])
        self.assertIsNone(point['rssi_dbfs'])

    def test_retention_and_capacity_remove_complete_sessions(self):
        self.h = FlightHistory(self.path,days=1,interval=15,max_points=3)
        self.collect(0,aircraft('AA0101'))
        self.collect(15,aircraft('AA0101'))
        old = self.list(15)['sessions'][0]['id']
        self.collect(30,aircraft('AA0102'))
        self.collect(45,aircraft('AA0102'))
        data=self.list(45)
        self.assertEqual((data['total'],data['points']),(1,2))
        self.assertTrue(data['capacity_limited'])
        self.assertIsNone(self.h.track(old))
        self.h.collect(None,None,self.now+86400+60)
        self.assertEqual(self.list(86460,period='7d')['points'],0)
        self.assertEqual(self.list(86460,period='7d')['total'],0)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM positions').fetchone()[0],0)

    def test_long_session_split(self):
        # Sparse samples maintain continuity up to the 12-hour safety bound.
        for offset in range(0,SESSION_LIMIT+15,600):
            self.collect(offset,aircraft())
        self.collect(SESSION_LIMIT+15,aircraft())
        data=self.list(SESSION_LIMIT+15,period='7d')
        self.assertEqual(data['total'],2)
        self.assertTrue(all(s['last']-s['first']<SESSION_LIMIT for s in data['sessions']))

    def test_pagination_literal_search(self):
        self.collect(0,*(aircraft(f'AA{i:04X}',f'DEMO{i:03}',r='X-TEST') for i in range(65)))
        a=self.list()
        b=self.list(page=2)
        self.assertEqual((len(a['sessions']),len(b['sessions']),a['total']),(50,15,65))
        self.assertFalse(set(s['id'] for s in a['sessions'])&set(s['id'] for s in b['sessions']))
        self.assertEqual(self.list(query='DEMO021')['total'],1)
        self.assertEqual(self.list(query='x-test')['total'],65)
        self.assertEqual(self.list(query="' OR 1=1 --")['total'],0)
        self.assertEqual(self.list(query='%')['total'],0)

    def test_wrong_database_is_not_modified(self):
        path=self.root/'analytics.sqlite3'
        with closing(sqlite3.connect(path)) as db:
            db.execute('CREATE TABLE stats (test INTEGER)')
            db.commit()
        original=path.read_bytes()
        with self.assertRaises(ValueError):
            FlightHistory(path)
        self.assertEqual(path.read_bytes(),original)


    def test_local_type_discoveries_and_expiry(self):
        for day in (-4,-3,-2):
            self.collect(day*86400,aircraft())
        self.collect(0,aircraft('ABC111',t='FA8X'),aircraft('ABC222',t='SERV'),
                     aircraft('ABC333',t='ZZZZ'),aircraft('ABC444',t='C172',flight='FA8X'))
        data = self.h.discoveries(self.now)
        types = {s['type']:s for s in data['types']}
        self.assertEqual(set(types), {'FA8X','AT76','C172'})
        self.assertFalse(types['AT76']['rare'] or types['AT76']['recent'])
        self.assertTrue(types['FA8X']['recent'] and types['FA8X']['rare'])
        self.assertEqual(self.h.listing(query='type:FA8X',now=self.now)['total'],1)
        self.assertNotIn('ABC111', json.dumps(data))
        self.assertIs(data,self.h.discoveries(self.now+30))
        later = self.h.discoveries(self.now+86500)
        self.assertFalse(any(t['recent'] for t in later['types']))
        self.assertFalse(self.h.discoveries(self.now+8*86400)['types'])

    def test_no_rarity_without_baseline(self):
        self.collect(0,aircraft())
        row = self.h.discoveries(self.now)['types'][0]
        self.assertFalse(row['rare'])
        self.assertTrue(row['recent'])

    def test_http(self):
        self.collect(0,aircraft())
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        server.data_dir=self.root;server.verbose=False;server.flight_history=self.h
        worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
        self.addCleanup(worker.join);self.addCleanup(server.server_close);self.addCleanup(server.shutdown)
        base=f'http://127.0.0.1:{server.server_port}/'
        with urlopen(base+'api/history/types') as r:
            self.assertEqual(json.load(r)['types'][0]['type'],'AT76')
        with urlopen(base+'api/history?period=24h&q=TEST&source=adsb&page=1') as r:
            data=json.load(r)
            self.assertEqual(r.headers['Cache-Control'],'no-store')
            ident=data['sessions'][0]['id']
        with urlopen(base+f'api/history/track?id={ident}') as r:
            self.assertEqual(len(json.load(r)['points']),1)
        for route,status in [('api/history/types?bad=1',400),('api/history?period=x',400),('api/history?page=0',400),
                             ('api/history?source=adsb&source=mlat',400),('api/history?bad=1',400),
                             ('api/history/track?id=0',400),('api/history/track?id=99999',404),
                             ('history.sqlite3',404),('flight_history.py',404)]:
            with self.subTest(route=route),self.assertRaises(HTTPError) as err:
                urlopen(base+route)
            self.assertEqual(err.exception.code,status)
            err.exception.close()
        for asset in ('history.html','history.css','history.mjs','history-core.mjs'):
            with urlopen(base+asset) as r:
                self.assertGreater(len(r.read()),50)
        server.flight_history=None
        with self.assertRaises(HTTPError) as err:
            urlopen(base+'api/history')
        self.assertEqual(err.exception.code,503)
        err.exception.close()


class HistoryStartupTests(unittest.TestCase):
    def test_dynamic_user_upgrade_enables_history_without_home(self):
        with tempfile.TemporaryDirectory() as temp, \
                patch.dict('os.environ',{'STATE_DIRECTORY':temp,'SKYSCOPE_HISTORY_ENABLED':'1'},clear=True), \
                patch('sys.argv',['server.py','--no-analytics','--weather','off']), \
                patch('pathlib.Path.home',side_effect=RuntimeError('No home')) as home, \
                patch('server.ThreadingHTTPServer') as server_class, patch('builtins.print'):
            main()
            h=server_class.return_value.flight_history
            self.assertIsNotNone(h)
            self.assertEqual(h.path,Path(temp)/'history.sqlite3')
            self.assertTrue(h.path.exists())
            self.assertFalse(h.thread.is_alive())
            home.assert_not_called()

    def test_explicit_opt_out_preserves_existing_database(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'history.sqlite3'
            h=FlightHistory(path)
            now=time.time()
            h.collect(snapshot(now,aircraft()),None,now)
            initial=h.listing(now=now)['points']
            with patch.dict('os.environ',{'STATE_DIRECTORY':temp,'SKYSCOPE_HISTORY_ENABLED':'1'},clear=True), \
                    patch('sys.argv',['server.py','--no-history','--no-analytics','--weather','off']), \
                    patch('pathlib.Path.home',side_effect=RuntimeError('No home')) as home, \
                    patch('server.ThreadingHTTPServer') as server_class, patch('builtins.print'):
                main()
                self.assertIsNone(server_class.return_value.flight_history)
                home.assert_not_called()
            self.assertEqual(h.listing(now=now)['points'],initial)


if __name__=='__main__':
    unittest.main()
