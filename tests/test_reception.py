"""Existing Analytics data only, no radio, network or production state."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from analytics import Analytics
from health import Monitor
from reception import compare, DAY, window

SITE = (10, 10)
HOUR = 20500 * DAY
NOW = HOUR + 48*60


class ReceptionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.a = Analytics(Path(tmp.name)/'analytics.db')
        self.a.initialize()
        with self.a.connect() as db:
            db.executemany("INSERT INTO traffic(ts,samples) VALUES(?,4)", [(HOUR+i*60,) for i in range(45)])
            def add(t, km, site='10.000,10.000', src='adsb', band='high', hits=100, sector=21):
                db.execute("INSERT INTO coverage VALUES(?,?,?,?,?,100,100,?,?)",
                           (t, site, src, band, sector, hits, km))
            for i, km in enumerate((120, 195, 205, 200, 980)):
                add(HOUR-i*DAY, km)
                add(HOUR-i*DAY-3600, 900)
            add(HOUR, 900, site='21.000,12.000')
            add(HOUR, 800, src='mlat')
            add(HOUR, 500, band='ground')
            add(HOUR, 100, hits=10, sector=22)

    def test_same_hour_same_site_only_and_threshold(self):
        self.assertEqual(window(NOW-1), HOUR-3600)
        self.assertEqual(window(NOW), HOUR)
        r = compare(self.a, SITE, NOW, 30)
        self.assertEqual(len(r['sectors']), 36)
        row = r['sectors'][21]
        self.assertEqual((row['current'],row['reference'],row['days']),(120,202.5,4))
        self.assertEqual(row['status'], 'drop')
        self.assertEqual(r['sectors'][22]['status'], 'learning')
        self.assertEqual(compare(self.a, SITE, NOW, 50)['sectors'][21]['status'], 'ok')
        self.assertEqual(compare(self.a, SITE, NOW, 0)['sectors'][21]['status'], 'ok')

    def test_quiet_missing_and_short_windows_cannot_warn(self):
        with self.a.connect() as db:
            db.execute("UPDATE coverage SET hits=39 WHERE hour=?", (HOUR,))
        self.assertEqual(compare(self.a, SITE, NOW, 30)['sectors'][21]['status'], 'quiet')
        with self.a.connect() as db:
            db.execute("DELETE FROM coverage WHERE hour=?", (HOUR,))
        self.assertIsNone(compare(self.a, SITE, NOW, 30)['sectors'][21]['change'])
        with self.a.connect() as db:
            db.execute("DELETE FROM traffic")
        self.assertEqual(compare(self.a, SITE, NOW, 30)['sectors'][21]['status'], 'short')

    def test_alert_deduplication_lost_contact_and_recovery(self):
        monitor = Monitor(env={})
        monitor.analytics = self.a
        monitor.range_check(None, SITE, NOW)
        for t in (NOW, NOW+15, NOW+300):
            monitor.reception_check(SITE, True, t)
        self.assertEqual(monitor.active, {})
        with self.a.connect() as db:
            db.execute("INSERT INTO traffic(ts,samples) VALUES(?,4)", (HOUR+54*60,))
        monitor.reception_check(SITE, True, NOW+600)
        self.assertEqual(monitor.active['range_loss']['directions'], [210])
        monitor.reception_check(SITE, False, NOW+610)
        self.assertIn('range_loss',monitor.active)
        self.assertNotIn('10.000', str(monitor.events))
        for i in (0,1):
            t = NOW + 900 + i*3600
            with self.a.connect() as db:
                db.execute('UPDATE coverage SET max_km=250 WHERE hour=?', (HOUR,))
                if i:
                    db.execute('UPDATE coverage SET hour=hour+3600 WHERE hour%86400=0')
                    db.execute('UPDATE traffic SET ts=ts+3600')
            monitor.reception_check(SITE, True, t)
        self.assertFalse(monitor.active)
        self.assertEqual([e['kind'] for e in monitor.events], ['recovery','fault'])

    def test_loss_must_repeat_in_same_direction(self):
        m = Monitor(env={})
        m.analytics = self.a
        with patch('reception.compare') as q:
            for n,sector in enumerate((10,20,10,10)):
                stamp = NOW+n*300
                q.return_value = dict(latest=stamp, sectors=[dict(start=sector, status='drop',change=-40,
                                                              current=120, reference=200, days=4)])
                m.reception_check(SITE, True, stamp)
                self.assertEqual(bool(m.active), n == 3)
        m.range_check(None, (20, 20), NOW+1600)
        self.assertFalse(m.active or m.pending)
