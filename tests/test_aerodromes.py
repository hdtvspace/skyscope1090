"""Small synthetic OurAirports fixtures, including an antimeridian viewport."""
from contextlib import closing
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import urlopen
from urllib.error import HTTPError

import aerodromes as fields
from server import Handler

AIRPORTS = """ident,name,latitude_deg,longitude_deg,type
TEST,Test Field,40,5,large_airport
T-02,Tiny,40.5,5.1,small_airport
T-03,East,40,179.6,medium_airport
T-04,West,40,-179.6,medium_airport
CLOSED,Closed,40,5,closed
PAD,Heliport,40,5,heliport
NULL,No coordinates,,,large_airport
"""
STRIPS = """airport_ident,closed,le_ident,le_latitude_deg,le_longitude_deg,he_ident,he_latitude_deg,he_longitude_deg
TEST,0,09,40,4.99,27,40,5.01
TEST,1,09R,40,4.99,27L,40,5.01
TEST,0,09L,40,4.99,27R,40,
TEST,0,10,40,5,28,40,5
TEST,0,01,44,5,19,44.01,5
TEST,0,H1,40,4.99,H2,40,5.01
T-02,0,18,40.51,5.1,36,40.49,5.1
"""
QUERY = 'south=39&north=41&west=4&east=6&detail=2'


class AirportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.db = root/'aircraft.sqlite3'
        self.air = root/'airports.csv'
        self.rwy = root/'runways.csv'
        self.air.write_text(AIRPORTS)
        self.rwy.write_text(STRIPS)
        with patch('aerodromes.download',side_effect=AssertionError('offline')):
            self.assertEqual(fields.rebuild(self.db,self.air,self.rwy),(4,2))

    def test_valid_open_sites_and_real_endpoints_only(self):
        result = fields.nearby(self.db,fields.bounds(QUERY))
        self.assertEqual(result['source'],'OurAirports')
        self.assertEqual([a['code'] for a in result['airports']],['TEST','T-02'])
        self.assertEqual(result['airports'][0]['runways'],[['09',40,4.99,'27',40,5.01]])
        far = fields.nearby(self.db,(39,41,4,6,0))['airports']
        self.assertEqual(len(far),1)
        self.assertEqual(far[0]['runways'],[])
        wrapped = fields.nearby(self.db,(39,41,178,-178,0))['airports']
        self.assertEqual({a['code'] for a in wrapped},{'T-03','T-04'})

    def test_previous_cache_survives_bad_data_and_network_failure(self):
        path = fields.cache_path(self.db)
        original = path.read_bytes()
        self.rwy.write_text('broken')
        with self.assertRaises(ValueError):
            fields.rebuild(self.db,self.air,self.rwy)
        with patch('aerodromes.download',side_effect=OSError()),self.assertRaises(OSError):
            fields.rebuild(self.db)
        self.assertEqual(original,path.read_bytes())
        self.assertFalse(self.db.exists())

    def test_airport_only_database_works_before_runway_import(self):
        fields.cache_path(self.db).unlink()
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("CREATE TABLE airports(code,name,icao,lat,lon)")
            db.execute("INSERT INTO airports VALUES('DEMO','Demo','DEMO',40,5)")
            db.commit()
        result = fields.nearby(self.db,fields.bounds(QUERY))
        self.assertEqual(result['source'],'VRS')
        self.assertEqual(result['airports'][0]['runways'],[])

    def test_http_local_only_and_validates_box(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        server.verbose=False
        server.intelligence_db=self.db
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url=f'http://127.0.0.1:{server.server_port}/api/airports?'
        with patch('aerodromes.download',side_effect=AssertionError('network on pan')):
            with urlopen(url+QUERY) as response:
                self.assertEqual(len(json.load(response)['airports']),2)
            for bad in ['',QUERY+'&detail=0',QUERY+'&url=x',QUERY.replace('39','NaN'),
                        QUERY.replace('west=4','west=-176'),QUERY.replace('=2','=3')]:
                with self.assertRaises(HTTPError) as err:
                    urlopen(url+bad)
                self.assertEqual(err.exception.code,400)
            server.intelligence_db=None
            with self.assertRaises(HTTPError) as err:
                urlopen(url+QUERY)
            self.assertEqual(err.exception.code,503)
