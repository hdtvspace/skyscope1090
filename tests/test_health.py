"""Receiver health, rule transitions and opt-in delivery. No outbound traffic."""
from http.server import ThreadingHTTPServer
import json
import subprocess
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

from health import Monitor, rules_from, RETENTION, MAX_EVENTS
import health_probes as probes
from notifications import Notifications, permitted
from server import Handler

NOW = 1770000000


def probe(now=NOW, temp=55, rows=(), offset=0):
    return dict(host=dict(cpu_c=temp, ram_pct=40, disk_pct=50, free_gib=10, uptime=100),
                services=list(rows), clock=dict(offset_ms=offset, synced=True), probe_time=now)


def stats(now, strong=100, accepted=6000, dropped=0):
    return dict(last1min=dict(start=now-60, end=now, local=dict(accepted=[accepted, 0],
                strong_signals=strong, blocks_dropped=dropped, gain_db=28, noise=-30)))


def tick(m, seconds, planes=(), sample=None, host=None, stale=False, site=(10, 10)):
    now = NOW+seconds
    air = dict(now=now-(40 if stale else 1), aircraft=list(planes))
    m.update((sample, air, dict(lat=site[0], lon=site[1])), host or probe(now), now)
    return m.snapshot


class HealthTests(unittest.TestCase):
    def test_storage_alert_requires_full_hour_and_confirmed_readings(self):
        m = Monitor(env={'SKYSCOPE_HEALTH_WRITES_MIB':'10'})
        with patch.object(m,'storage') as meter:
            def reading(sec, mib):
                meter.read.return_value = dict(process_hour=dict(seconds=sec, bytes=mib*2**20), recorders={})
            reading(1800,20)
            tick(m,0)
            tick(m,15)
            self.assertFalse(m.pending or m.active)
            reading(3600,12)
            tick(m,30)
            self.assertIn('writes_mib',m.pending)
            tick(m,45)
            self.assertIn('writes_mib',m.active)
            meter.read.return_value = dict(process_hour=None, recorders={})
            tick(m,60)
            tick(m,75)
            self.assertIn('writes_mib',m.active)
            reading(3600,5)
            tick(m,90)
            tick(m,105)
            self.assertFalse(m.active)
            self.assertEqual([e['kind'] for e in m.events],['recovery','fault'])
            m.rules['writes_mib'] = 0
            reading(3600,100)
            tick(m,120)
            tick(m,135)
            self.assertFalse(m.active)

    def test_quiet_night_outage_and_recovery(self):
        m = Monitor(env={})
        for i in [0, 15, 30]:
            state = tick(m, i)
            self.assertEqual(state['receiver']['aircraft'], 0)
            self.assertIsNone(state['receiver']['rate'])
            self.assertFalse(state['events'])
        self.assertEqual(tick(m, 45, stale=True)['pending'], ['aircraft'])
        self.assertEqual(len(tick(m, 60, stale=True)['active']), 1)
        self.assertEqual(len(tick(m, 75, stale=True)['events']), 1)
        self.assertTrue(tick(m, 90)['active'])
        result = tick(m, 105)
        self.assertFalse(result['active'])
        self.assertEqual([e['kind'] for e in result['events']], ['recovery', 'fault'])

    def test_distinct_stats_and_disabled_thresholds(self):
        m = Monitor(env={'SKYSCOPE_HEALTH_MIN_RATE': '120'})
        for t in (0, 15, 30):
            tick(m, t, sample=stats(NOW, strong=600, dropped=1))
            self.assertFalse(m.active)
        tick(m, 60, sample=stats(NOW+60, strong=600, dropped=1))
        self.assertEqual(set(m.active), {'min_rate','strong_pct','dropped'})
        for t in [75, 90]:
            tick(m, t, sample=stats(NOW+75, accepted=12000))
        self.assertEqual(len(m.active), 3)
        tick(m, 120, sample=stats(NOW+120, accepted=12000))
        self.assertFalse(m.active)
        for t in [135, 150]:
            tick(m, t)
        self.assertEqual(set(m.active), {'stats'})
        other = Monitor(env={'SKYSCOPE_HEALTH_STRONG_PCT': '0'})
        for t in [0, 60]:
            tick(other, t, sample=stats(NOW+t, strong=6000))
        self.assertFalse(other.active)
        self.assertEqual(other.snapshot['receiver']['strong_pct'], 100)

    def test_malformed_and_low_traffic_intervals(self):
        m = Monitor(env={})
        for t in (0, 60):
            tick(m, t, sample=stats(NOW+t, strong=300, accepted=300))
        self.assertFalse(m.active)
        for i, sample in enumerate(({'last1min': {'end': []}}, stats(NOW-300), None)):
            self.assertIsNone(tick(m, 90+i*15, sample=sample)['receiver']['gain'])
        self.assertIn('stats', m.active)

    def test_service_state_clock_and_sync_require_distinct_probes(self):
        m = Monitor(env={})
        def state(t, status, stamp):
            mlat = dict(now=NOW+stamp, sync='no peers')
            rows = [dict(name='wingbits', group='Feeder', status=status, mlat=None),
                    dict(name='adsbfi-mlat', group='MLAT', status='active', mlat=mlat)]
            tick(m, t, host=probe(NOW+stamp, rows=rows, offset=-102))
        state(0, 'inactive', 0)
        state(15, 'inactive', 0)
        self.assertFalse(m.active)
        state(60, 'active', 60)
        self.assertEqual(set(m.active), {'clock','sync:adsbfi-mlat'})
        state(120, 'inactive', 120)
        state(180, 'inactive', 180)
        self.assertIn('unit:wingbits', m.active)
        tick(m, 240, host=probe(NOW+240, offset=None))
        tick(m, 300, host=probe(NOW+300, offset=None))
        self.assertEqual(len(m.active), 3)

    def test_helper_snapshot_is_one_reading_across_multiple_polls(self):
        m = Monitor(env={})
        rows = [dict(name='readsb', group='Decoder', status='failed', mlat=None)]
        for t in (0, 60):
            tick(m, t, host=dict(probe(NOW+t, rows=rows), service_time=NOW))
        self.assertFalse(m.active)
        tick(m, 120, host=dict(probe(NOW+120, rows=rows), service_time=NOW+95))
        self.assertIn('unit:readsb', m.active)

    def test_watch_matches_dedup_and_local_lookup(self):
        m = Monitor(env={'SKYSCOPE_HEALTH_FAVORITES':'demo42, f-abcd, a00003',
                         'SKYSCOPE_HEALTH_TYPES':'at76,A400'})
        planes = [dict(hex='a00001', flight='Demo42 ', t='AT76', seen=4),
                  dict(hex='a00002', r='F-ABCD', seen=5),
                  dict(hex='a00003', seen=4), dict(hex='a00004', t='AT76', seen=2),
                  dict(hex='a00005', t='AT76', seen=45),
                  dict(hex='a00006', t='AT76', seen=0, flight='7777XCAN')]
        tick(m, 0, planes=planes, stale=True)
        self.assertFalse(m.events)
        for t in (15, 30, 1800):
            tick(m, t, planes)
        self.assertEqual([e['kind'] for e in m.events], ['type','favorite','favorite','favorite'])
        self.assertEqual(len(tick(m, 3615, planes)['events']), 8)
        with patch('health.enrich_snapshot', side_effect=lambda db, snap: dict(
                snap, aircraft=[dict(snap['aircraft'][0], t='A400')])):
            self.assertIn('A400', tick(m, 3630, [dict(hex='a00007', seen=2)])['events'][0]['detail'])

    def test_record_source_cooldown_and_site(self):
        m = Monitor(env={})
        def position(lat, **kwargs):
            return dict(dict(hex='aaaaaa', seen=1, type='adsb_icao', seen_pos=1, lat=lat, lon=10), **kwargs)
        for bad in (position(14, type='mlat'), position(14, seen_pos=30),
                    position(14, flight='7777XCAN'), position(14, t='SERV'),
                    position(14, category='C1'), position(21)):
            self.assertIsNone(tick(m, 0, [bad])['record_km'])
        self.assertFalse(tick(m, 15, [position(10.5)])['events'])
        tick(m, 30, [position(11)])
        self.assertEqual(m.events[0]['kind'], 'range')
        tick(m, 45, [position(12)])
        self.assertEqual(len(m.events), 1)
        self.assertGreater(m.record, 220)
        tick(m, 960, [position(13)])
        self.assertEqual(len(m.events), 2)
        tick(m, 1920, [position(16)], site=(11,10))
        self.assertEqual(len(m.events), 2)

    def test_state_restore_retention_and_permissions(self):
        with tempfile.TemporaryDirectory() as td:
            state = Path(td)/'receiver.health.json'
            m = Monitor(state, env={})
            for t in (0, 15):
                tick(m, t, host=probe(temp=81))
            self.assertTrue(m.snapshot['persistent'])
            self.assertEqual(state.stat().st_mode & 0o777, 0o600)
            m = Monitor(state, env={})
            tick(m, 30, host=probe(temp=81))
            self.assertEqual(len(m.events), 1)
            for i in range(220):
                m.event(NOW+31+i, 'type', 'Example', 'AT76')
            tick(m, 270, host=probe(temp=81))
            self.assertEqual(len(m.events), MAX_EVENTS)
            m = Monitor(state, env={})
            self.assertIn('temp_c', m.active)
            self.assertFalse(tick(m, RETENTION+300, host=probe(temp=None))['events'])
            self.assertIn('temp_c', m.active)
            state.write_text('broken')
            m = Monitor(state, env={})
            self.assertFalse(m.persistent)
            self.assertTrue(tick(m, 0)['persistent'])
            m = Monitor(Path(td)/'missing'/'abc.health.json', env={})
            self.assertFalse(tick(m, 0)['persistent'])

    def test_rules_and_config_validation(self):
        settings, invalid = rules_from({'SKYSCOPE_HEALTH_CLOCK_MS':'NaN','SKYSCOPE_HEALTH_TYPES':' A400,AT76,at76',
                                       'SKYSCOPE_HEALTH_FAVORITES':'TEST=12','SKYSCOPE_HEALTH_DISK_PCT':'104'})
        self.assertEqual(set(invalid), {'clock_ms','favorites','disk_pct'})
        self.assertEqual(settings['types'], ['A400','AT76'])
        self.assertEqual(settings['clock_ms'], 100)
        self.assertFalse(settings['favorites'])


class ProbeTests(unittest.TestCase):
    def test_clock_sign_unknown_and_leap(self):
        self.assertEqual(probes.clock('System time : 0.000457 seconds slow of NTP time\nLeap status : Normal'),
                         dict(offset_ms=-0.457, synced=True))
        self.assertEqual(probes.clock('System time : 0.2 seconds fast\nLeap status : Not synchronised'),
                         dict(offset_ms=200, synced=False))
        self.assertEqual(probes.clock(''), dict(offset_ms=None, synced=None))

    def test_service_allowlist_and_host(self):
        text = 'Id=readsb.service\nLoadState=loaded\nActiveState=active\n\nId=unknown.service\nLoadState=loaded\nActiveState=active\n\nId=wingbits.service\nLoadState=not-found\nActiveState=inactive'
        with patch('health_probes.command', return_value=text):
            self.assertEqual(probes.service_probe(), ({'readsb':'active'}, 'show'))
        with patch('health_probes.read_text', side_effect=['51200', 'MemTotal: 1000 kB\nMemAvailable: 600 kB', '123.9 20']), \
                patch('health_probes.shutil.disk_usage', side_effect=OSError):
            self.assertEqual(probes.host_stats('/'), dict(cpu_c=51.2, ram_pct=40, disk_pct=None, free_gib=None, uptime=123))

    def test_systemctl_joined_records_and_partial_nonzero_output(self):
        output = ('ActiveState=active\r\nId=readsb.service\r\nLoadState=loaded\r\n'
                  'ActiveState=inactive\r\nId=missing.service\r\nLoadState=not-found\r\n'
                  'ActiveState=failed\r\nId=adsbfi-mlat.service\r\nLoadState=loaded\r\n')
        with patch('health_probes.subprocess.run', return_value=subprocess.CompletedProcess(
                [], 4, output, 'unrelated missing unit')) as run:
            self.assertEqual(probes.service_probe(), ({'readsb':'active', 'adsbfi-mlat':'failed'}, 'show'))
            self.assertEqual(run.call_count, 1)
            self.assertEqual(set(run.call_args.kwargs['env']), {'PATH', 'LC_ALL'})

    def test_systemctl_list_fallback_only_exposes_supported_units_and_states(self):
        listing = ('  wingbits.service loaded active running Private text\n'
                   '  adsbexchange-mlat.service loaded failed failed Another client\n'
                   '  other.service loaded active running\n'
                   '  chrony.service not-found inactive dead\n'
                   '  readsb.service loaded arbitrary unknown\n')
        with patch('health_probes.subprocess.run', side_effect=[
                subprocess.CompletedProcess([], 1, '', 'Cannot show a missing unit'),
                subprocess.CompletedProcess([], 0, listing, '')]) as run:
            self.assertEqual(probes.service_probe(), (
                {'wingbits':'active','adsbexchange-mlat':'failed','readsb':'unknown'}, 'list-units'))
            self.assertIn('list-units', run.call_args.args[0])

    def test_systemctl_diagnostics_do_not_leak_errors(self):
        for result, reason in [
                (FileNotFoundError(), 'missing'), (PermissionError(), 'denied'),
                (subprocess.TimeoutExpired('systemctl', 3), 'timeout'),
                (subprocess.CompletedProcess([], 0, '', ''), 'no-units'),
                (subprocess.CompletedProcess([], 1, '', 'Failed to connect to bus: Permission denied'), 'denied'),
                (subprocess.CompletedProcess([], 1, '', 'System has not been booted with systemd'), 'no-systemd'),
                (subprocess.CompletedProcess([], 1, '', 'Failed to connect to bus: secret'), 'bus'),
                (subprocess.CompletedProcess([], 1, '', 'secret paths'), 'failed')]:
            with self.subTest(reason=reason), patch('health_probes.subprocess.run', side_effect=[result]*2):
                self.assertEqual(probes.service_probe(), ({}, reason))

    def test_helper_freshness_allowlist_mlat_and_direct_priority(self):
        snapshot = dict(now=NOW, units={'readsb':'active', 'other':'active','wingbits':'secret'},
                        mlat={'adsblol-mlat':dict(now=NOW, peer_count=5, bad_sync_timeout=0, extra='secret')})
        self.assertEqual(probes.exported_units(snapshot, NOW-1), ({},None))
        self.assertEqual(probes.exported_units(snapshot, NOW+150), ({'readsb':'active'}, NOW))
        def read(path):
            return snapshot if path == probes.HEALTH_EXPORT else {}
        with patch('health_probes.read_json', side_effect=read), patch('health_probes.command', return_value=''), \
                patch('health_probes.service_probe', return_value=({},'denied')) as check:
            p = probes.Probes('/')
            first = p.read(NOW+120)
            self.assertEqual(first['service_source'], 'helper')
            self.assertEqual(first['service_time'], NOW)
            self.assertEqual(first['services'][0]['status'], 'active')
            self.assertEqual(first['services'][1]['mlat']['peer_count'], 5)
            self.assertEqual(first['services'][1]['status'], 'unknown')
            self.assertNotIn('secret', json.dumps(first))
            self.assertEqual(p.read(NOW+150)['service_source'], 'helper')
            self.assertEqual(check.call_count, 1)
            expired = p.read(NOW+151)
            self.assertEqual(expired['service_source'], 'denied')
            self.assertEqual([u['name'] for u in expired['services']], ['adsblol-mlat'])
            self.assertEqual(p.read(NOW+1201)['services'], [])
            check.return_value = ({'readsb':'failed'}, 'show')
            self.assertEqual(p.read(NOW+30)['services'][0]['status'], 'failed')

    def test_restricted_helper_round_trip_and_legacy_mlat_format(self):
        event = dict(_SYSTEMD_UNIT='adsbexchange-mlat.service', __REALTIME_TIMESTAMP=str(NOW*1000000),
                     MESSAGE='private log entry peer_count: 7 bad_sync_timeout: 0')
        units = 'Id=adsbexchange-mlat.service\nLoadState=loaded\nActiveState=active\nDescription=private'
        with tempfile.TemporaryDirectory() as td, \
                patch.object(probes, 'HEALTH_EXPORT', Path(td)/'status.json'), \
                patch.object(probes, 'EXPORT', Path(td)/'mlat.json'):
            with patch.object(probes, 'command', side_effect=[json.dumps(event), units, json.dumps(event)]):
                probes.write_export(NOW, include_units=True)
                probes.write_export(NOW, include_units=False)
            self.assertNotIn('private', probes.HEALTH_EXPORT.read_text())
            self.assertEqual(probes.read_json(probes.HEALTH_EXPORT)['mlat'], probes.read_json(probes.EXPORT))
            probes.EXPORT.unlink()
            with patch.object(probes, 'service_probe', return_value=({}, 'denied')), \
                    patch.object(probes, 'command', return_value=''):
                data = probes.Probes(td).read(NOW+1)
            self.assertEqual(data['service_source'], 'helper')
            self.assertEqual(data['services'][0]['status'], 'active')
            self.assertEqual(data['services'][0]['mlat']['peer_count'], 7)

    def test_mlat_inputs_and_journal_privacy(self):
        event = dict(_SYSTEMD_UNIT='adsbfi-mlat.service', __REALTIME_TIMESTAMP=str(NOW*1000000),
                     MESSAGE='sensitive peer_count: 7 outlier_percent: 0.3 bad_sync_timeout: 0')
        with patch('health_probes.command', return_value='bad line\n'+json.dumps(event)):
            result = probes.journal_samples(NOW)
        self.assertNotIn('sensitive', json.dumps(result))
        row = result['adsbfi-mlat']
        self.assertEqual(probes.sync_state(row), 'synced')
        self.assertEqual(probes.sync_state(dict(row, bad_sync_timeout=5)), 'bad sync')
        self.assertEqual(probes.sync_state(dict(row, bad_sync_timeout=None)), 'peers only')
        self.assertIsNone(probes.mlat_sample(row, NOW+1201))
        with patch('health_probes.read_json', return_value=result), patch('health_probes.command', return_value=''):
            self.assertEqual(probes.mlat_status({}, NOW), result)
        with patch('health_probes.read_json', return_value={}), patch('health_probes.command', return_value=''):
            self.assertEqual(probes.mlat_status({'adsbfi-mlat':'active'}, NOW), {})


ENV = dict(SKYSCOPE_NTFY_URL='https://notify.example.invalid/sensitiveTopic',
           SKYSCOPE_NTFY_TOKEN='sensitiveToken', SKYSCOPE_TELEGRAM_TOKEN='100:sensitiveBot',
           SKYSCOPE_TELEGRAM_CHAT='-999', SKYSCOPE_HA_WEBHOOK='https://ha.example.invalid/api/webhook/sensitiveKey')


class DeliveryTests(unittest.TestCase):
    def test_explicit_destinations_and_scopes(self):
        self.assertFalse(Notifications({}).routes)
        self.assertFalse(permitted('http://example.invalid/plain'))
        self.assertFalse(permitted('https://user@example.invalid/path'))
        self.assertFalse(permitted('https://example.invalid/callback', True))
        self.assertTrue(permitted('http://127.0.0.1:8123/api/webhook/example', True))
        n = Notifications(ENV)
        event = dict(kind='favorite', title='Favorite', time=NOW, detail='DEMO42')
        n.publish(event)
        self.assertTrue(n.queue.empty())
        scoped = Notifications(dict(ENV, SKYSCOPE_NOTIFY_EVENTS='favorite, type'))
        scoped.publish(event)
        self.assertIn(b'Mictronics', scoped.request('ntfy', scoped.queue.get_nowait()).data)
        self.assertEqual(event['detail'], 'DEMO42')
        event['kind'] = 'fault'
        n.publish(event)
        self.assertEqual(n.queue.get_nowait(), event)
        self.assertEqual(set(n.routes), {'ntfy','Telegram','Home Assistant'})
        self.assertEqual(n.request('ntfy',event).get_header('Authorization'),'Bearer sensitiveToken')
        self.assertEqual(json.loads(n.request('Telegram',event).data)['chat_id'],'-999')
        self.assertEqual(json.loads(n.request('Home Assistant',event).data)['kind'],'fault')
        bad = Notifications({'SKYSCOPE_TELEGRAM_TOKEN':'not valid'})
        self.assertFalse(bad.routes)
        self.assertEqual(bad.status['Telegram'], 'Invalid configuration')

    def test_delivery_errors_are_redacted(self):
        n = Notifications(ENV)
        n.publish(dict(kind='fault', time=time.time(), title='Alert', detail='Test'))
        def fail(_):
            n.stop.set()
            raise ValueError('sensitive')
        with patch('notifications.send',side_effect=fail):
            n.run()
        self.assertEqual(set(n.status.values()), {'Delivery failed'})
        self.assertNotIn('sensitive', json.dumps(n.status))

    def test_http_isolation_summary_and_unavailable(self):
        server = ThreadingHTTPServer(('127.0.0.1',0), Handler)
        server.verbose = False
        worker = threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        def get(route):
            with urlopen(f'http://127.0.0.1:{server.server_port}/'+route, timeout=4) as response:
                self.assertEqual(response.headers['Cache-Control'],'no-store')
                return json.load(response)
        def error(route, status):
            with self.assertRaises(HTTPError) as ctx:
                get(route)
            self.assertEqual(ctx.exception.code, status)
        self.assertTrue(get('api/health?demo=1')['demo'])
        error('api/health',503)
        m = server.health = Monitor(env=ENV)
        tick(m, 0)
        error('api/health/summary',503)
        now = int(time.time())
        m.update((None,dict(now=now,aircraft=[]),{}),probe(now),now)
        response = get('api/health')
        self.assertNotIn('sensitive',json.dumps(response))
        self.assertEqual(len(response['channels']), 3)
        self.assertEqual(get('api/health/summary'),dict(active=0,pending=0))
        self.assertEqual(get('api/health?demo=1')['channels'],{})
        self.assertTrue(m.notify.queue.empty())
        error('api/health?demo=1&demo=0',400)
        for path in ('health.env','notifications.env','health.py','health_probes.py','analytics.sqlite3.health.json'):
            error(path,404)
