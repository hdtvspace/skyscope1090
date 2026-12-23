import json
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.request import urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer

from analytics import Analytics, parse_stats, distance_bearing
from server import Handler

NOW=1700000100  # exact five-minute boundary
SITE={'lat':50.0,'lon':8.0}
def stats(end=NOW,accepted=(5700,60),strong=100,gain=38.6,ppm=-4.1):
    return {'gain_db':gain,'estimated_ppm':ppm,'last1min':{'start':end-60,'end':end,'messages':6000,'local':{
        'accepted':list(accepted),'strong_signals':strong,'signal':-18,'noise':-34,'peak_signal':-2,'blocks_dropped':0}}}
def aircraft(stamp=NOW):
    return {'now':stamp,'aircraft':[
        {'hex':'AABBCC','type':'adsb_icao','lat':50.5,'lon':8,'alt_baro':12000,'seen':0,'seen_pos':1},
        {'hex':'BBCCDD','type':'mlat','lat':50,'lon':8.6,'alt_baro':31000,'seen':0,'seen_pos':2},
        {'hex':'CCDDEE','type':'adsb_icao','mlat':['lat','lon'],'lat':49.8,'lon':8,'alt_baro':'ground','seen':0,'seen_pos':3},
        {'hex':'DDEEFF','type':'adsb_icao','lat':50.9,'lon':8,'seen':0,'seen_pos':50},
        {'hex':'EEFFAA','type':'adsr_icao','lat':50.7,'lon':8,'seen':0,'seen_pos':0},
        {'hex':'FFAAEE','type':'mode_s','seen':0},
    ]}
class AnalyticsTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.path=Path(self.temp.name)/'history.sqlite3'
        self.a=Analytics(self.path)
        self.a.initialize()
    def tearDown(self):
        self.a.stop(); self.temp.cleanup()
    def test_stats_completed_interval_and_nulls(self):
        item=parse_stats(stats(),NOW)
        self.assertEqual(item[2:6],(6000,5760,100,5760))
        self.assertEqual(item[9:12],(38.6,-4.1,0))
        self.assertIsNone(parse_stats(stats(),NOW+181))
        missing=parse_stats({'last1min':{'start':NOW-60,'end':NOW,'messages':0}},NOW)
        self.assertEqual(missing[2],0)
        self.assertIsNone(missing[3]); self.assertIsNone(missing[9])
        self.assertIsNone(parse_stats(stats(accepted=(0,),strong=0),NOW)[5])
        self.assertIsNone(parse_stats(stats(accepted=(1,),strong=2),NOW)[5])
        self.assertEqual(parse_stats(stats(gain=0,ppm=0),NOW)[9:11],(0,0))
    def test_repeated_decoder_intervals_and_snapshots_deduplicated(self):
        self.a.collect(stats(),aircraft(),SITE,NOW)
        self.a.collect(stats(),aircraft(),SITE,NOW+15)
        # Reopen simulates a service restart with the same decoder snapshot.
        other=Analytics(self.path);other.initialize()
        other.collect(stats(),aircraft(),SITE,NOW+16)
        q=other.query(now=NOW+20)
        self.assertEqual(len(q['stats']),1)
        self.assertEqual(q['stats'][0]['samples'],1)
        self.assertEqual(q['traffic'][0]['samples'],1)
        self.assertAlmostEqual(q['stats'][0]['strong_pct'],100*100/5760)
        self.assertEqual(q['stats'][0]['rate'],100)
        self.assertEqual(q['traffic'][0]['total'],6)
        self.assertEqual(q['traffic'][0]['mlat'],2)
        self.assertEqual(q['traffic'][0]['peak_total'],6)
        self.assertEqual(q['coverage']['hits'],1)
        self.assertEqual(q['coverage']['polar'][0]['sector'],0)
        self.assertEqual(other.query(src='mlat',now=NOW+20)['coverage']['hits'],2)
        self.assertEqual(other.query(band='high',now=NOW+20)['coverage']['hits'],0)
        self.assertEqual(other.query(band='mid',now=NOW+20)['coverage']['hits'],1)
        self.assertNotIn('AABBCC',json.dumps(q))
        with sqlite3.connect(self.path) as conn:
            self.assertNotIn('AABBCC',' '.join(conn.iterdump()))
    def test_weighted_strong_share_not_average_and_missing_intervals(self):
        self.a.collect(stats(end=NOW,accepted=(100,),strong=10),None,None,NOW)
        self.a.collect(stats(end=NOW+60,accepted=(900,),strong=0),None,None,NOW+60)
        # Invalid strong count must not pollute even a coarse bucket's denominator.
        self.a.collect(stats(end=NOW+120,accepted=(10,),strong=99),None,None,NOW+120)
        q=self.a.query(period='7d',now=NOW+120)
        # NOW is divisible by 300; all three intervals in one five-minute bucket.
        self.assertEqual(len(q['stats']),1)
        self.assertAlmostEqual(q['stats'][0]['strong_pct'],1.0)
        self.assertEqual(q['stats'][0]['samples'],3)
        self.assertEqual(q['stats'][0]['strong_count'],109)
    def test_coverage_station_change_does_not_mix_geometry(self):
        self.a.collect(None,aircraft(),SITE,NOW)
        self.a.collect(None,aircraft(NOW+15),{'lat':50.1,'lon':8},NOW+15)
        q=self.a.query(now=NOW+20)
        self.assertEqual(q['station']['lat'],50.1)
        self.assertEqual(q['coverage']['hits'],1)
        self.assertAlmostEqual(q['coverage']['polar'][0]['max_km'],44.48,places=1)
    def test_stale_positions_and_no_station(self):
        self.a.collect(None,aircraft(NOW-500),SITE,NOW)
        q=self.a.query(now=NOW)
        self.assertEqual(q['traffic'],[])
        self.a.collect(None,aircraft(),{},NOW)
        q=self.a.query(now=NOW)
        self.assertEqual(q['traffic'][0]['total'],6)
        self.assertIsNone(q['station'])
        self.assertEqual(q['coverage']['hits'],0)
    def test_new_samples_same_minute_are_aggregated(self):
        self.a.collect(None,aircraft(),SITE,NOW)
        other=aircraft(NOW+15); other['aircraft']=other['aircraft'][:1]
        self.a.collect(None,other,SITE,NOW+15)
        q=self.a.query(now=NOW+30)
        self.assertEqual(q['traffic'][0]['samples'],2)
        self.assertEqual(q['traffic'][0]['total'],3.5)
        self.assertEqual(q['traffic'][0]['peak_total'],6)
        self.assertEqual(q['coverage']['hits'],2)
    def test_retention_and_cap(self):
        self.a.days=1; self.a.coverage_days=1
        self.a.collect(stats(),aircraft(),SITE,NOW)
        later=NOW+2*86400
        self.a.collect(stats(end=later),aircraft(later),SITE,later)
        with self.a.connect() as conn:
            self.assertEqual(conn.execute('SELECT count(*) FROM receiver').fetchone()[0],1)
            self.assertEqual(conn.execute('SELECT count(*) FROM traffic').fetchone()[0],1)
            self.assertEqual(conn.execute('SELECT count(*) FROM coverage').fetchone()[0],3)
        self.a.collect(None,aircraft(later+3600),SITE,later+3600)
        with patch('analytics.MAX_CELLS',3):
            with self.a.connect() as conn:
                self.a.prune(conn,later+3600)
                self.assertEqual(conn.execute('SELECT count(*) FROM coverage').fetchone()[0],3)
    def test_gain_log_keeps_actual_changes_and_detects_gaps(self):
        for end,gain in [(NOW-3660,25),(NOW-3540,28),(NOW-3480,28),(NOW-3000,None),(NOW-2900,31)]:
            self.a.collect(stats(end=end,gain=gain),None,None,end)
        changes=self.a.query(period='1h',now=NOW)['gain_changes']
        self.assertEqual(len(changes),2)
        self.assertEqual((changes[0]['previous_gain'],changes[0]['new_gain']), (28,31))
        self.assertEqual(changes[0]['observation_gap'],580)
        self.assertEqual((changes[1]['previous_gain'], changes[1]['new_gain']), (25,28))
    def test_distance_and_filter_validation(self):
        distance,bearing=distance_bearing(0,179.5,0,-179.5)
        self.assertAlmostEqual(distance,111.195,places=2)
        self.assertAlmostEqual(bearing,90)
        self.assertRaises(ValueError,self.a.query,'999d')
    def test_http_endpoint(self):
        self.a.collect(stats(),aircraft(),SITE,NOW)
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        server.analytics=self.a;server.data_dir=self.temp.name;server.verbose=False
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        base=f'http://127.0.0.1:{server.server_port}'
        try:
            with urlopen(base+'/analytics.html') as r: self.assertIn(b'Receiver Analytics',r.read())
            with urlopen(base+'/analytics.mjs') as r: self.assertIn('javascript',r.headers['Content-Type'])
            with urlopen(base+'/api/analytics?period=24h&source=adsb') as r:
                self.assertTrue(json.load(r)['enabled']);self.assertEqual(r.headers['Cache-Control'],'no-store')
            for path,code in [('/api/analytics?period=invalid',400),('/analytics.py',404),('/history.sqlite3',404)]:
                with self.assertRaises(HTTPError) as err:urlopen(base+path)
                self.assertEqual(err.exception.code,code)
            server.analytics=None
            with self.assertRaises(HTTPError) as err:urlopen(base+'/api/analytics')
            self.assertEqual(err.exception.code,503)
        finally:
            server.shutdown();server.server_close();thread.join()

if __name__=='__main__': unittest.main()
