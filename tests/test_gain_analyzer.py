"""Public receiver analysis API, isolation, time accounting and matched-hour logic."""
import json
from http.server import ThreadingHTTPServer
from pathlib import Path
import tempfile
import threading
import time
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen

from analytics import Analytics
from gain_analyzer import analyze, filters, summarize
from server import Handler

HOUR = 3600
T = 1700002800  # UTC hour boundary


def sample(t, gain=27, accepted=600, strong=6, seconds=60, noise=-30):
    return dict(ts=t, gain=gain, seconds=seconds, accepted=accepted, strong=strong,
                ratio_den=accepted if strong is not None and accepted and 0 <= strong <= accepted else None,
                peak=-2, noise=noise, signal=-14)


def hour(start, first=900, second=1200, excess=False):
    for i in range(60):
        high = i >= 30
        yield sample(start+(i+1)*60, 38.6 if high else 28, second if high else first,
                     120 if excess and high else 6)


class GainAnalysis(unittest.TestCase):
    def test_sliding_intervals_and_gain_change(self):
        rows = [sample(t, 20 if t < 135 else 30) for t in range(0, 301, 15)]
        report = summarize(rows, 0, 300, 5)
        self.assertEqual(report['total']['seconds'], 300)
        self.assertEqual(report['total']['accepted'], 3000)
        self.assertEqual([x['seconds'] for x in report['gains']], [120,120])
        self.assertEqual(report['stable'], 240)
        self.assertEqual(report['unstable'], 4)
        self.assertEqual(report['overlap'], 9)
        self.assertEqual(report['suggestion']['status'], 'insufficient')

    def test_time_weighting_missing_pairs_and_zero_gain(self):
        rows = [sample(0, 0), sample(60, 0, 100, 10), sample(90, 0, 900, 0, 30, -45),
                sample(150, 0, 120, 999, 60, None), sample(210, None, None, None)]
        w = summarize(rows, 0, 210, 5)
        self.assertEqual(w['missing'], 1)
        x = w['gains'][0]
        self.assertEqual(x['gain'], 0)
        self.assertEqual(x['paired'], 90)
        self.assertAlmostEqual(x['strong_pct'], 1)
        self.assertAlmostEqual(x['noise'], -35)
        self.assertAlmostEqual(x['rate'], 1120/150)
        self.assertEqual(w['total']['seconds'], 210)
        self.assertEqual(w['total']['accepted'], 1120)

    def test_gap_and_window_boundaries(self):
        w = summarize([sample(0),sample(60),sample(180),sample(240),sample(300)], 1, 299, 5)
        self.assertEqual(w['total']['samples'], 2)
        self.assertEqual(w['gains'][0]['seconds'], 60)
        self.assertEqual(w['unstable'], 1)
        self.assertEqual(summarize([], 0, 60, 5)['gains'], [])
        self.assertIsNone(summarize([sample(60, None, None, None)], 0, 60, 5)['total']['strong_pct'])

    def test_candidates_use_common_hours_only(self):
        rows = list(hour(T)) + list(hour(T+HOUR))
        # Unmatched peak traffic would make 28 dB the apparent winner.
        rows.extend(sample(T+2*HOUR+i*60, 28, 12000) for i in range(1,61))
        report = summarize(rows, T, T+3*HOUR, 5)
        self.assertGreater(report['gains'][0]['rate'], report['gains'][1]['rate'])
        self.assertEqual(report['suggestion']['gain'], 38.6)
        self.assertEqual(report['suggestion']['rate'], 20)
        self.assertEqual(report['suggestion']['hours'], 2)
        self.assertEqual(report['gains'][0]['matched']['rate'], 15)
        self.assertEqual(summarize(rows, T, T+HOUR, 5)['suggestion']['status'], 'insufficient')

    def test_excess_ties_and_disjoint_hours_have_no_winner(self):
        for second, excess, status in [(1200, True, 'insufficient'), (900, False, 'tie')]:
            rows = list(hour(T, second=second, excess=excess)) + list(hour(T+HOUR, second=second, excess=excess))
            result = summarize(rows, T, T+2*HOUR, 5)['suggestion']
            self.assertEqual(result['status'], status)
            self.assertIsNone(result['gain'])
            if excess:
                self.assertEqual(summarize(rows, T, T+2*HOUR, 12)['suggestion']['gain'], 38.6)
        rows = [sample(T+i*60, 28 if i<=60 else 38) for i in range(1,121)]
        self.assertEqual(summarize(rows,T,T+2*HOUR,5)['suggestion']['status'], 'unmatched')

    def test_reject_invalid_queries(self):
        for q in ['x=1','demo=2','limit=NaN','limit=100.1','period=5h','period=1h&period=7d',
                  'start=0&end=5000000','start=3&end=3','start=1&end=2&startB=1&endB=3',
                  'start=0&end=1&startB=2','start=0&end=4294967296', 'a=1&'*100]:
            with self.subTest(q=q), self.assertRaises(ValueError):
                filters(q,T)
        self.assertEqual(filters('start=1&end=2&startB=2&endB=3',T)[2], [(1,2),(2,3)])
        self.assertEqual(filters('period=6h&limit=2.5',T), (False,2.5,[(T-21600,T)]))


class GainAPI(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db=Analytics(Path(tmp.name)/'analytics.sqlite3')
        self.db.initialize()

    def test_sector_hours_isolated_from_profiles_and_sites(self):
        with self.db.connect() as conn:
            for i, site, src, km in [(0,'one','adsb',999),(1,'one','adsb',45),(1,'one','mlat',400),
                                     (2,'two','adsb',129),(3,'two','adsb',99)]:
                conn.execute('INSERT INTO coverage VALUES (?,?,?,?,?,?,?,?,?)',
                             (T+i*HOUR,site,src,'low',1,5,8,7,km))
        result=analyze(self.db,False,5,[(T+1,T+2*HOUR),(T+2*HOUR,T+4*HOUR-1)],T+5*HOUR)
        self.assertTrue(result['different_sites'])
        first,second=result['windows']
        self.assertEqual(first['coverage']['sectors'],[dict(sector=1,hits=7,km=45)])
        self.assertEqual(second['coverage']['sectors'][0]['km'],129)
        self.assertEqual(first['coverage']['hours'],1)
        mixed=analyze(self.db,False,5,[(T,T+4*HOUR)],T+5*HOUR)['windows'][0]['coverage']
        self.assertTrue(mixed['mixed'])
        self.assertEqual(mixed['sectors'],[])
        expired=analyze(self.db,False,5,[(T,T+4*HOUR)],T+10*86400)['windows'][0]['coverage']
        self.assertEqual(expired['sectors'],[])

    def test_http_and_demo_do_not_require_receiver_or_write_history(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        server.verbose=False
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base=f'http://127.0.0.1:{server.server_port}/'
        for path,status in [('api/gain',503),('api/gain?limit=999',400),('gain_analyzer.py',404)]:
            with self.assertRaises(HTTPError) as err:
                urlopen(base+path)
            self.assertEqual(err.exception.code,status)
            err.exception.close()
        for asset in ('gain.html','gain.css','gain.mjs','gain-core.mjs'):
            with urlopen(base+asset) as response:
                self.assertTrue(response.read())
        with urlopen(base+'api/gain?demo=1') as response:
            payload=json.load(response)
            self.assertTrue(payload['demo'])
            self.assertEqual(payload['windows'][0]['suggestion']['gain'],38.6)
        server.analytics=self.db
        t=int(time.time())-180
        with self.db.connect() as conn:
            for ts in (t,t+60,t+120):
                conn.execute('INSERT INTO receiver VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                             (ts,60,999999,600,6,600,-12,-30,-1,30,0,0))
            before=list(conn.iterdump())
        with urlopen(base+'api/gain?period=1h') as response:
            self.assertEqual(response.headers['Cache-Control'],'no-store')
            data=json.load(response)
            self.assertFalse(data['demo'])
            g=data['windows'][0]['gains'][0]
            self.assertEqual(g['rate'],10)
            self.assertEqual(g['seconds'],120)
        with urlopen(base+f'api/gain?start={t}&end={t+60}&startB={t+60}&endB={t+120}') as response:
            self.assertEqual([w['total']['accepted'] for w in json.load(response)['windows']],[600,600])
        with self.db.connect() as conn:
            self.assertEqual(before,list(conn.iterdump()))
