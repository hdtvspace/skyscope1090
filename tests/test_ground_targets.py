"""Ground traffic must not increase receiver totals or enter the flight log."""
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from analytics import parse_aircraft
from flight_history import observations
from health import receiver_data
from intelligence import lookup
from server import read_snapshots
from standing_data import SCHEMA
from stations import summarize
from targets import non_aircraft


NOW = 1770000000
SITE = (50, 10)


def target(i, **fields):
    return dict(hex=f'A0{i:04X}', type='adsb_icao', seen=0, seen_pos=0,
                lat=50+i/100, lon=10, alt_baro='ground', **fields)


class GroundTargetTests(unittest.TestCase):
    def test_only_aircraft_contribute_to_totals_range_coverage_and_history(self):
        parked = target(1, t='A319', gs=0)
        taxiing = target(2, t='P28R', gs=11)
        planes = [parked, taxiing]
        vehicles = [target(3, category='C1'), target(4, category='c2 '),
                    target(5, t=' GND'), target(6, t='SERV'), target(7, t='emer')]
        traffic = dict(aircraft=planes+vehicles, now=NOW)
        expected = dict(aircraft=planes, now=NOW)
        baseline = parse_aircraft(expected, SITE, NOW)
        self.assertEqual(baseline[1]['total'], 2)
        self.assertEqual(parse_aircraft(traffic, SITE, NOW), baseline)
        self.assertEqual(receiver_data({}, traffic, SITE, NOW), receiver_data({}, expected, SITE, NOW))
        self.assertEqual(summarize(({}, traffic, {}), SITE, {}, NOW),
                         summarize(({}, expected, {}), SITE, {}, NOW))
        _, points = observations(traffic, SITE, NOW, 15)
        self.assertEqual([p['type'] for p in points], ['A319', 'P28R'])
        self.assertFalse(non_aircraft(target(1, t='C1', flight='SERV')))

    def test_ground_card_cannot_acquire_a_flight_route(self):
        for plane, name in [(dict(t='GND'), 'Ground vehicle'),
                            (dict(t='SERV'), 'Airport service vehicle'),
                            (dict(category='C1', t='GND'), 'Airport emergency vehicle'),
                            (dict(category='C2'), 'Airport service vehicle')]:
            result = lookup(None, dict(plane, hex='AB0012', flight='RCH042'))
            self.assertEqual(result['model'], name)
            self.assertEqual(result['route']['status'], 'ground')
            self.assertNotIn('flight_id', result)

    def test_station_and_analytics_snapshots_use_identity_cache_without_editing_raw_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            db = path/'aircraft.sqlite3'
            with sqlite3.connect(db) as conn:
                conn.executescript(SCHEMA)
                conn.execute("INSERT INTO metadata VALUES (1234,0)")
                conn.execute("INSERT INTO aircraft(hex,type) VALUES ('A00001','SERV')")
            raw = dict(now=NOW, aircraft=[target(1), target(2, t='B752')])
            (path/'aircraft.json').write_text(json.dumps(raw))
            samples = read_snapshots(path, db)
            self.assertEqual(samples[1]['aircraft'][0]['t'], 'SERV')
            self.assertEqual(summarize(samples, SITE, {}, NOW)[0]['live']['aircraft'], 1)
            self.assertEqual(lookup(db, raw['aircraft'][0])['model'], 'Airport service vehicle')
            self.assertEqual(read_snapshots(path)[1], raw)
