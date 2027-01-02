import json
import threading
import time
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from server import Handler
import us_airspace as faa


NOW = 1798905600
POLYGON = {'type': 'Polygon', 'coordinates': [[[-101, 34], [-100, 34], [-100, 35], [-101, 34]]]}
LIST = [{'notam_id': '7/0010', 'description': '  Test  city  ', 'state': 'TX', 'type': 'TEST'},
        {'notam_id': '7/0011', 'description': 'No polygon'}]
XML = b"""<XNOTAM-Update><Group><Add><Not><NotUid>
<txtNameAcctFac>FDC</txtNameAcctFac><dateIndexYear>2027</dateIndexYear><noSeqNo>0010</noSeqNo>
</NotUid><dateEffective>2027-01-02T16:00:00</dateEffective>
<dateExpire>2027-01-02T20:00:00+02:00</dateExpire></Not></Add></Group></XNOTAM-Update>"""


def page(*properties, **extra):
    rows = [dict(type='Feature', properties=props, geometry=POLYGON) for props in properties]
    return json.dumps(dict(type='FeatureCollection', features=rows, **extra)).encode()


def shapes(stamp=NOW, **extra):
    return page({'NOTAM_KEY': '7/0010'}, {'NOTAM_KEY': '7/0010-2'},
                {'NOTAM_KEY': '6/9900'}, timeStamp=stamp, **extra)


def area(oid=1, **properties):
    return dict(OBJECTID=oid, NAME='NORTH', TYPE_CODE='MOA') | properties


class AirspaceTests(unittest.TestCase):
    def test_join_by_notice_not_order_or_shape_count(self):
        with patch.object(faa, 'fetch', side_effect=[shapes(), json.dumps(LIST)]):
            doc = faa.restrictions(NOW)
        self.assertEqual([f['properties']['code'] for f in doc['features']], ['7/0010', '7/0010'])
        self.assertEqual([n['id'] for n in doc['notices']], ['7/0010', '7/0011'])
        self.assertEqual(doc['notices'][0]['title'], 'Test city')

    def test_tfr_rejects_stale_incomplete_or_invalid_feeds(self):
        for raw in [shapes(NOW-601), shapes(NOW+121), shapes(None), shapes(numberMatched=4),
                    page({'NOTAM_KEY': 'arbitrary'}, timeStamp=NOW)]:
            with patch.object(faa, 'fetch', side_effect=[raw, json.dumps(LIST)]):
                with self.assertRaises(ValueError):
                    faa.restrictions(NOW)
        with patch.object(faa, 'fetch', side_effect=[shapes(), '[{"notam_id":"7/../../path"}]']):
            with self.assertRaises(ValueError):
                faa.restrictions(NOW)

    def test_window_uses_utc_and_matches_the_notice(self):
        self.assertEqual(faa.notice_period(XML, '7/0010'),
                         dict(id='7/0010', start=NOW, end=NOW+7200))
        missing = XML.replace(b'2027-01-02T20:00:00+02:00', b'')
        self.assertIsNone(faa.notice_period(missing, '7/0010')['end'])
        with self.assertRaises(ValueError):
            faa.notice_period(XML, '7/0011')
        for bad in [b'<!DOCTYPE test>'+XML, XML.replace(b'20:00', b'16:00'), XML.replace(b'FDC', b'ABC')]:
            with self.assertRaises(ValueError):
                faa.notice_period(bad, '7/0010')

    def test_expiry_retry_and_notice_allowlist(self):
        feeds = [shapes(), json.dumps(LIST), XML, OSError('offline'), page(timeStamp=NOW+360), '[]']
        with patch.object(faa.time, 'time', return_value=NOW) as clock, patch.object(
                faa, 'fetch', side_effect=feeds) as fetch:
            data = faa.Airspace()
            self.assertEqual(fetch.call_count, 0)
            with self.assertRaises(ValueError):
                data.period('7/0010')
            self.assertEqual(data.layer('tfr')['refreshIn'], 300)
            clock.return_value += 250
            self.assertEqual(data.layer('tfr')['refreshIn'], 50)
            self.assertEqual(data.period('7/0010'), data.period('7/0010'))
            self.assertEqual(fetch.call_args.args[0], 'https://tfr.faa.gov/download/detail_7_0010.xml')
            with self.assertRaises(ValueError):
                data.period('7/0099')
            clock.return_value += 50
            with self.assertRaises(ValueError):
                data.period('7/0010')
            with self.assertRaises(OSError):
                data.layer('tfr')
            with self.assertRaises(ValueError):
                data.layer('tfr')
            self.assertEqual(fetch.call_count, 4)
            clock.return_value += 60
            self.assertEqual(data.layer('tfr')['features'], [])
            with self.assertRaises(ValueError):
                data.period('7/0010')

    def test_map_age_limits_cache_even_if_download_is_recent(self):
        with patch.object(faa.time, 'time', return_value=NOW) as clock, patch.object(
                faa, 'fetch', side_effect=[shapes(NOW-575), json.dumps(LIST), OSError('offline')]):
            cache = faa.Airspace()
            self.assertEqual(cache.layer('tfr')['refreshIn'], 25)
            clock.return_value += 25
            with self.assertRaises(OSError):
                cache.layer('tfr')
        for listing in [[], LIST+LIST]:
            with patch.object(faa, 'fetch', side_effect=[shapes(), json.dumps(listing)]):
                with self.assertRaises(ValueError):
                    faa.restrictions(NOW)

    def test_sua_pages_and_cache(self):
        first = page(area(), properties={'exceededTransferLimit': True})
        last = page(area(2, TYPE_CODE='R', NAME='R-0001'))
        with patch.object(faa, 'fetch', side_effect=[first, last]) as fetch:
            cache = faa.Airspace()
            doc = cache.layer('sua')
            self.assertEqual(doc['refreshIn'], 86400)
            self.assertEqual([row['properties']['code'] for row in doc['features']], ['MOA', 'R'])
            cache.layer('sua')
            self.assertEqual(fetch.call_count, 2)
            query = parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual(query['resultOffset'], ['1'])
        for bad in [first, page(exceededTransferLimit=True), b'{"error": 500}']:
            with patch.object(faa, 'fetch', side_effect=[first, bad]):
                with self.assertRaises(ValueError):
                    faa.chart('sua')

    def test_centers_exclude_other_boundary_types(self):
        upper = area(TYPE_CODE='ARTCC', LEVEL_='U', IDENT='ZAA')
        lower = area(2, TYPE_CODE='ARTCC', LEVEL_='L', IDENT='ZAA')
        with patch.object(faa, 'fetch', return_value=page(upper, lower)) as fetch:
            doc = faa.chart('artcc')
            self.assertEqual([f['properties']['code'] for f in doc['features']], ['U', 'L'])
            query = parse_qs(urlsplit(fetch.call_args.args[0]).query)
            self.assertEqual(query['where'], ["TYPE_CODE='ARTCC'"])
        for bad in [area(), upper | {'LEVEL_': 'other'}]:
            with patch.object(faa, 'fetch', return_value=page(bad)):
                with self.assertRaises(ValueError):
                    faa.chart('artcc')

    def test_http_only_fixed_resources_and_no_store(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.addCleanup(server.server_close)
        server.verbose = False
        server.us_airspace = faa.Airspace()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)

        def request(resource, status):
            client = HTTPConnection(*server.server_address, timeout=5)
            try:
                client.request('GET', '/api/us-airspace/'+resource)
                response = client.getresponse()
                self.assertEqual(response.status, status)
                self.assertEqual(response.getheader('Cache-Control'), 'no-store')
                return json.loads(response.read())
            finally:
                client.close()

        with patch.object(faa, 'fetch', side_effect=[
                shapes(int(time.time())), json.dumps(LIST), XML, OSError('private details')]) as fetch:
            request('sua?url=other', 400)
            request('notam/7_0010.xml', 404)
            request('unknown', 404)
            request('notam/7_0010', 503)
            self.assertEqual(fetch.call_count, 0)
            self.assertEqual(request('tfr', 200)['source'], 'tfr')
            self.assertEqual(request('notam/7_0010', 200)['end'], NOW+7200)
            self.assertNotIn('private details', request('sua', 503)['error'])
