"""Write profiles, recovery, health accounting and graceful service restart."""
from contextlib import closing
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

from analytics import Analytics
from flight_history import FlightHistory
from storage import StorageMonitor, Window, WriteBuffer, database_bytes, device_writes, process_writes

ROOT = Path(__file__).resolve().parents[1]


def fixture(now, flight='TEST1'):
    return dict(now=now, aircraft=[
        dict(hex='ABC001',flight=flight,type='adsb_icao',lat=50.1,lon=8.2,seen_pos=1,alt_baro=8000),
        dict(hex='ABC002',flight='TEST2',type='mlat',lat=50.3,lon=8.3,seen_pos=3,alt_baro='ground'),
        dict(hex='ABC003',type='adsb_icao',lat=50.4,lon=8.4,seen_pos=0,category='C2')])


def tables(path):
    with closing(sqlite3.connect(path)) as db:
        assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
        return {name: db.execute('SELECT * FROM '+name+' ORDER BY 1,2').fetchall()
                for name, in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


class RecorderTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.now = int(time.time())//3600*3600 + 3555

    def pair(self, profile):
        directory = self.root/profile
        a = Analytics(directory/'stats.db', profile=profile)
        a.initialize()
        h = FlightHistory(directory/'history.db', profile=profile)
        return a, h

    def test_profiles_keep_identical_rows_across_hour_and_session_boundaries(self):
        results = []
        for profile, batch in [('performance',1),('balanced',4),('saver',8)]:
            a, h = self.pair(profile)
            for i in range(13):
                now = self.now+i*15
                planes = fixture(now if i != 4 else now-15, 'TEST1' if i < 6 else 'TEST4')
                a.collect({'last1min':{'end':now,'start':now-60,'messages':800}}, planes,
                          {'lat':50,'lon':8},now)
                h.collect(planes,(50,8),now)
                self.assertEqual(h.buffer.commits, (i+1)//batch)
                self.assertEqual(a.buffer.commits, (i+1)//batch)
                if i == 0 and batch > 1:
                    summary = h.listing(now=now)
                    self.assertIsNone(summary['last_snapshot'])
                    self.assertEqual(summary['last_observed'], now)
                    self.assertEqual(a.query(now=now)['last_data'], now)
            h.stop()
            a.stop()
            self.assertEqual(h.buffer.status()['pending'],0)
            self.assertEqual(h.listing(now=now)['points'],24)
            self.assertEqual(h.listing(now=now)['total'],3)
            results.append((tables(a.path), tables(h.path)))
        self.assertEqual(results[0],results[1])
        self.assertEqual(results[0],results[2])

    def test_mid_batch_error_rolls_back_and_retries_without_double_count(self):
        a,h = self.pair('balanced')
        for rec in (a,h):
            def collect(i):
                t = self.now+i*15
                if rec is a:
                    a.collect(None,fixture(t),{},t)
                else:
                    h.collect(fixture(t),None,t)
            for i in range(3):
                collect(i)
            original = rec._record
            def fail(*args):
                original(*args)
                raise sqlite3.OperationalError('simulated I/O failure')
            with patch.object(rec,'_record',side_effect=fail), self.assertRaises(sqlite3.OperationalError):
                collect(3)
            self.assertEqual(rec.buffer.status()['pending'],4)
            self.assertEqual(rec.buffer.commits,0)
            if rec is a:
                self.assertFalse(a.query(now=self.now+60)['traffic'])
                self.assertEqual(a.last_prune,0)
            else:
                self.assertEqual(h.listing(now=self.now+60)['points'],0)
            collect(4)
            self.assertEqual(rec.buffer.commits,1)
        self.assertEqual(h.listing(now=self.now+60)['points'],10)
        self.assertEqual(sum(r[1] for r in tables(a.path)['traffic']),5)

    def test_custom_sampler_and_bounded_retry(self):
        self.assertEqual(WriteBuffer('saver',5,None).batch,24)
        self.assertEqual(WriteBuffer('performance',5,None).batch,1)
        self.assertEqual(WriteBuffer('balanced',35,None).seconds,35)
        self.assertEqual(WriteBuffer('saver',60,None).batch,2)
        def fail(rows):
            raise OSError()
        buf = WriteBuffer('balanced',30,fail)
        buf.add(0)
        with patch('builtins.print'):
            for i in range(1,8):
                with self.assertRaises(OSError):
                    buf.add(i)
        self.assertEqual(buf.items,[0,1,2,3])
        self.assertEqual(buf.dropped,4)
        kept = []
        buf.write = kept.extend
        buf.flush()
        self.assertEqual(kept,[0,1,2,3])

    def test_busy_receiver_flushes_early(self):
        written = []
        buf = WriteBuffer('saver', 5, written.extend)
        for i in range(8):
            buf.add(i,2000)
        self.assertEqual(written,list(range(8)))
        self.assertEqual(buf.rows,0)

    def test_deadline_and_retention_on_missing_data(self):
        a,h = self.pair('saver')
        now = self.now
        with patch('storage.time.monotonic',side_effect=[0,125]):
            h.collect(fixture(now),None,now)
            h.collect(None,None,now+125)
        self.assertEqual(h.buffer.commits,1)
        h.collect(None,None,now+8*86400)
        h.stop()
        self.assertEqual(tables(h.path)['positions'],[])

    @unittest.skipUnless(os.name=='posix','SIGTERM shutdown')
    def test_service_sigterm_flushes_pending_and_restart_preserves_history(self):
        for name,value in [('aircraft',fixture(time.time())),('stats',{}),('receiver',dict(lat=50,lon=8))]:
            (self.root/(name+'.json')).write_text(json.dumps(value))
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port = sock.getsockname()[1]
        args = [sys.executable,str(ROOT/'server.py'),'--port',str(port),'--no-health','--weather','off',
                '--data-dir',str(self.root),'--history-db',str(self.root/'history.sqlite3'),
                '--analytics-db',str(self.root/'stats.sqlite3')]
        url = f'http://127.0.0.1:{port}/api/storage'
        env = {k:v for k,v in os.environ.items() if not k.startswith('SKYSCOPE_')}
        with subprocess.Popen(args,env=env,stdout=subprocess.DEVNULL) as proc:
            try:
                for _ in range(100):
                    self.assertIsNone(proc.poll())
                    try:
                        with urlopen(url, timeout=1) as r:
                            value = json.load(r)
                        if all(value['recorders'][k]['pending'] for k in ('history','analytics')):
                            break
                    except URLError:
                        pass
                    time.sleep(.05)
                else:
                    self.fail('Recorders did not queue data')
                self.assertEqual(value['profile'],'balanced')
                self.assertNotIn(str(self.root),json.dumps(value))
                with self.assertRaises(HTTPError) as err:
                    urlopen(url+'?profile=saver', timeout=2)
                self.assertEqual(err.exception.code,400)
                err.exception.close()
            finally:
                proc.terminate()
                self.assertEqual(proc.wait(timeout=12),0)
        history = FlightHistory(self.root/'history.sqlite3', profile='saver')
        self.assertEqual(history.listing()['points'],2)
        self.assertEqual(len(tables(self.root/'stats.sqlite3')['traffic']),1)


class MeterTests(unittest.TestCase):
    def test_partial_full_and_reset_windows(self):
        q = Window()
        q.add(0,100)
        self.assertIsNone(q.delta(3600))
        q.add(15,107)
        self.assertEqual(q.delta(3600),dict(seconds=15,bytes=7))
        for t in range(30,90001,15):
            q.add(t,t+100)
        for seconds in (3600,86400):
            self.assertEqual(q.delta(seconds),dict(seconds=seconds,bytes=seconds))
        q.add(90015,1)
        self.assertIsNone(q.delta(3600))
        q.add(90030,0,counter=False)
        self.assertEqual(q.delta(86400)['bytes'],-1)
        q.add(90200,42)
        self.assertIsNone(q.delta(86400))
        q.add(90215,None)
        self.assertFalse(q.samples)

    def test_linux_io_and_parent_device(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            self.assertIsNone(process_writes(root/'missing'))
            (root/'io').write_text('wchar: 8000\nwrite_bytes: 4096\ncancelled_write_bytes: 99\n')
            self.assertEqual(process_writes(root/'io'),4096)
            self.assertEqual(device_writes(root,root),(None,None))
            disk = root/'mmcblk0'
            partition = disk/'mmcblk0p2'
            partition.mkdir(parents=True)
            (partition/'partition').write_text('2')
            (disk/'stat').write_text('1 2 3 4 5 6 11 8 9 10 11')
            dev = root.stat().st_dev
            (root/f'{os.major(dev)}:{os.minor(dev)}').symlink_to(partition)
            self.assertEqual(device_writes(root,root),('mmcblk0',11*512))
            (disk/'stat').write_text('bad')
            self.assertEqual(device_writes(root,root),(None,None))

    def test_db_size_and_no_fictitious_counters(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'data'
            self.assertIsNone(database_bytes(path))
            path.write_bytes(b'123')
            Path(str(path)+'-wal').write_bytes(b'45')
            self.assertEqual(database_bytes(path),5)
            monitor = StorageMonitor('saver',None,None,path)
            with patch('storage.process_writes',return_value=None), patch('storage.device_writes',return_value=(None,None)):
                result = monitor.read()
            self.assertEqual(result['databases']['aircraft'],5)
            self.assertNotIn(str(path),json.dumps(result))
            self.assertIsNone(result['process_hour'])
            self.assertIsNone(result['device_bytes'])
