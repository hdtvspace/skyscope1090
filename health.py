"""One local, read-only receiver monitor per server. No probes in request threads."""
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import time

import reception
from analytics import coords, nonnegative, number, obj, parse_aircraft, parse_stats
from health_probes import Probes
from intelligence import enrich_snapshot
from targets import non_aircraft
from notifications import Notifications

INTERVAL = 15
MAX_EVENTS = 200
RETENTION = 30 * 86400
# Default, minimum and maximum. Zero disables optional traffic thresholds.
LIMITS = {'temp_c': (80, 40, 110), 'ram_pct': (95, 50, 100), 'disk_pct': (90, 50, 100),
          'writes_mib': (512, 0, 1048576), 'clock_ms': (100, 1, 60000), 'strong_pct': (10, 0, 100),
          'min_rate': (0, 0, 10000), 'range_drop_pct': (30, 0, 100), 'record_km': (100, 0, 1000)}
TERMS = re.compile(r'[A-Z0-9-]{1,12}')


def rules_from(env):
    rules, invalid = {}, []
    for key, (default, low, high) in LIMITS.items():
        try:
            v = float(env.get('SKYSCOPE_HEALTH_'+key.upper(), default))
            if not low <= v <= high:
                raise ValueError()
            rules[key] = v
        except ValueError:
            invalid.append(key)
            rules[key] = default
    for key in ('types', 'favorites'):
        raw = env.get('SKYSCOPE_HEALTH_'+key.upper(), '')
        terms = sorted(set(re.split(r'[,\s]+', raw.upper()))-{''})
        if len(terms) > 50 or not all(TERMS.fullmatch(t) for t in terms):
            invalid.append(key)
            terms = []
        rules[key] = terms
    return rules, invalid


def fresh(stamp, now, max_age):
    return number(stamp) is not None and -10 <= now-stamp <= max_age


def valid_event(item):
    return (isinstance(item, dict) and number(item.get('time')) is not None
            and all(isinstance(item.get(k), str) for k in ('kind', 'title', 'detail')))


def receiver_data(stats, aircraft, station, now):
    current = parse_stats(stats, now)
    traffic = parse_aircraft(aircraft, station, now)
    stamp = number(obj(aircraft).get('now'))
    end = number(obj(obj(stats).get('last1min')).get('end'))
    counts = traffic[1] if traffic else {}
    result = dict(aircraft_ok=traffic is not None, stats_ok=current is not None,
                  age=round(now-stamp, 1) if stamp is not None else None,
                  stats_age=round(now-end, 1) if end is not None else None,
                  aircraft=counts.get('total'), mlat=counts.get('mlat'), range_km=counts.get('max_adsb'),
                  gain=None, rate=None, noise=None, strong_pct=None, dropped=None, accepted=None)
    if current:
        _, seconds, _, accepted, strong, den, _, noise, _, gain, _, dropped = current
        result.update(gain=gain, noise=noise, dropped=dropped, accepted=accepted,
                      rate=round(accepted/seconds, 2) if accepted is not None else None,
                      strong_pct=round(100*strong/den, 2) if den else None)
    return result


def code(value):
    text = str(value or '').strip().upper()
    return text if TERMS.fullmatch(text) else ''


class Monitor:
    def __init__(self, path=None, station=None, database=None, env=None):
        env = os.environ if env is None else env
        self.rules, self.invalid = rules_from(env)
        self.notify = Notifications(env)
        self.station = station
        self.database = database
        self.storage = None
        self.analytics = None
        self.range_cache = None
        self.range_candidates = set()
        self.history_unavailable = False
        self.path = Path(path) if path else None
        self.probes = Probes(self.path.parent if self.path else '/')
        self.persistent = self.path is not None
        self.events = []
        self.active = {}
        self.pending = {}
        self.seen = {}
        self.known_units = set()
        self.seen_stats = False
        self.record = None
        self.site = None
        self.last_record = 0
        self.last_notified_km = 0
        self.stop_event = threading.Event()
        self.thread = None
        self.snapshot = None
        self.dirty = False
        self.last_save = 0
        self.restore()

    def restore(self):
        if not self.path:
            return
        try:
            with self.path.open(encoding='utf-8') as f:
                saved = json.loads(f.read(512*1024))
            if not isinstance(saved, dict) or saved.get('version') != 1:
                return
            self.events = [e for e in saved['events'][:MAX_EVENTS] if valid_event(e)]
            self.active = {k: v for k, v in saved['active'].items() if valid_event(v)}
            self.site = saved['site']
            self.record = nonnegative(saved['record'])
            self.last_record = number(saved['last_record']) or 0
            self.last_notified_km = number(saved['last_notified_km']) or 0
            self.known_units = {unit for unit in saved['units'] if isinstance(unit, str)}
            self.seen_stats = bool(saved['seen_stats'])
            self.seen = {key: value for key, value in saved['seen'].items() if number(value) is not None}
        except FileNotFoundError:
            pass
        except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
            self.persistent = False

    def save(self, now):
        if self.seen and now-self.last_save >= 300:
            self.dirty = True
        if not self.path or not self.dirty:
            return
        tmp = None
        try:
            with tempfile.NamedTemporaryFile('w', dir=self.path.parent, delete=False) as f:
                tmp = Path(f.name)
                json.dump(dict(version=1, events=self.events, active=self.active, site=self.site,
                               record=self.record, last_record=self.last_record, seen=self.seen,
                               last_notified_km=self.last_notified_km, units=sorted(self.known_units),
                               seen_stats=self.seen_stats), f, allow_nan=False)
            tmp.replace(self.path)
            self.last_save = now
            self.persistent = True
            self.dirty = False
        except OSError:
            self.persistent = False
            if tmp:
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass

    def event(self, now, kind, title, detail):
        item = dict(time=now, kind=kind, title=title, detail=detail)
        self.events.insert(0, item)
        self.dirty = True
        self.notify.publish(item)
        return item

    def check(self, key, failed, title, detail, now, sample=None):
        """Two distinct readings to raise or clear. Missing data cannot confirm recovery."""
        if failed is None or failed == (key in self.active):
            self.pending.pop(key, None)
            return
        stamp = now if sample is None else sample
        previous = self.pending.get(key)
        if previous is None or stamp < previous:
            self.pending[key] = stamp
            return
        if stamp == previous:
            return
        self.pending.pop(key)
        if failed:
            self.active[key] = self.event(now, 'fault', title, detail)
        else:
            old = self.active.pop(key)
            self.event(now, 'recovery', 'Resolved · '+old['title'], 'Condition cleared on two readings.')

    def watch(self, aircraft, now):
        types, favorites = self.rules['types'], self.rules['favorites']
        if not types and not favorites:
            return
        for a in aircraft.get('aircraft', []):
            if not isinstance(a, dict) or nonnegative(a.get('seen')) is None or a['seen'] > 30:
                continue
            ident, reg, flight, typ = (code(a.get(k)) for k in ('hex','r','flight','t'))
            if not re.fullmatch('[A-F0-9]{6}', ident) or non_aircraft(a):
                continue
            favorite = any(x in favorites for x in (ident, reg, flight))
            if not favorite and typ not in types:
                continue
            previous = self.seen.get(ident)
            self.seen[ident] = now
            if previous is not None and 0 <= now-previous < 1800:
                continue
            label = ' · '.join(v for v in (flight, reg, typ, ident) if v)
            self.event(now, 'favorite' if favorite else 'type',
                       'Favorite detected' if favorite else 'Aircraft type detected', label)

    def range_check(self, km, station, now):
        if not station:
            return
        # The site is held only in the private state file. Never include it in alerts.
        site = [round(v, 3) for v in station]
        if site != self.site:
            self.active.pop('range_loss', None)
            self.pending.pop('range_loss', None)
            self.range_candidates.clear()
            self.range_cache = None
            self.site, self.record, self.last_record, self.last_notified_km = site, None, 0, 0
            self.dirty = True
        if km is None or (self.record is not None and km <= self.record):
            return
        previous = self.record
        self.record = km
        self.dirty = True
        if previous is None:
            self.last_notified_km = km
            return
        if (self.rules['record_km'] and km >= self.rules['record_km']
                and km >= self.last_notified_km+1 and now-self.last_record >= 900):
            self.event(now, 'range', 'New ADS-B range record',
                       f'{km:.1f} km · observed positions, possibly including network feeds.')
            self.last_record, self.last_notified_km = now, km

    def reception_check(self, station, live, now):
        """One cached comparison per five minutes. Confirm overlapping sectors only."""
        key = 'range_loss'
        limit = self.rules['range_drop_pct']
        if not limit:
            if self.active.pop(key, None):
                self.dirty = True
            self.pending.pop(key, None)
        if not self.analytics or not station or not live:
            self.pending.pop(key, None)
            self.range_cache = None
            return dict(status='disabled' if not self.analytics else 'site' if not station else 'stale')
        slot = (tuple(round(v, 3) for v in station), int((now-180)//300))
        if self.range_cache and slot == self.range_cache[0]:
            return self.range_cache[1]
        try:
            result = reception.compare(self.analytics, slot[0], now, limit)
        except (sqlite3.Error, OSError, ValueError):
            result = dict(status='unavailable')
        self.range_cache = slot, result
        if not limit:
            return result
        rows = result.get('sectors', [])
        measured = {r['start'] for r in rows if r['change'] is not None}
        drops = {r['start'] for r in rows if r['status'] == 'drop'}
        affected = set(self.active.get(key, {}).get('directions', []))
        if not measured:
            self.pending.pop(key, None)
            return result
        if drops and key not in self.active:
            common = drops & self.range_candidates
            if not common:
                self.pending.pop(key, None)
            self.range_candidates = common or drops
        loss = True if drops else False if affected <= measured else None
        if loss:
            confirmed = self.range_candidates & drops or drops
            worst = min((r for r in rows if r['start'] in confirmed), key=lambda r: r['change'])
            detail = (f"{worst['start']}–{worst['start']+10}° · {worst['current']} km vs "
                      f"{worst['reference']} km ({worst['change']:+g}%) · {worst['days']} comparison days. "
                      "Check traffic patterns and receiver conditions.")
        else:
            detail = ''
        self.check(key, loss, 'Reduced ADS-B range', detail, now, result['latest'])
        if key in self.active and drops and not affected:
            self.active[key]['directions'] = sorted(self.range_candidates)
        return result

    def update(self, snapshots, probe, now, collector_error=False):
        stats, aircraft, receiver = snapshots
        rx = obj(receiver)
        station = self.station or (rx.get('lat'), rx.get('lon'))
        station = station if coords(*station) else None
        # Use the same resolved types for range records and watch rules.
        if isinstance(aircraft, dict) and (self.database or self.rules['types'] or self.rules['favorites']):
            try:
                aircraft = enrich_snapshot(self.database, aircraft)
            except (OSError, ValueError, TypeError, sqlite3.Error):
                pass
        data = receiver_data(stats, aircraft, station, now)
        r = self.rules
        self.check('aircraft', not data['aircraft_ok'], 'Decoder feed unavailable',
                   'Check aircraft.json and the decoder clock. A fresh empty list is valid.', now)
        if data['stats_ok'] and not self.seen_stats:
            self.seen_stats = self.dirty = True
        self.check('stats', not data['stats_ok'] if self.seen_stats or stats is not None else None,
                   'Statistics unavailable', 'Check stats.json and the last completed one-minute interval.', now)
        self.check('analytics', collector_error, 'Analytics collector error',
                   'Check local storage and the SkyScope service journal.', now)
        storage = self.storage.read() if self.storage else None
        if storage:
            hour = storage['process_hour']
            limit = r['writes_mib']
            high = None
            if hour and hour['seconds'] >= 3600:
                high = hour['bytes'] >= limit * 2**20
            self.check('writes_mib', high if limit else False, 'High SkyScope write volume',
                       f'At least {limit:g} MiB in the last hour. Check imports and storage settings.', now)
            history = storage['recorders'].get('history')
            self.check('history', self.history_unavailable or bool(history and history['error']),
                       'Flight history collector error', 'Check available space and the service journal.', now)
        for key, title, unit in [('temp_c', 'High CPU temperature', '°C'), ('ram_pct', 'High RAM use', '%'),
                                 ('disk_pct', 'Low storage space', '% used')]:
            v = probe['host'].get('cpu_c' if key == 'temp_c' else key)
            self.check(key, v >= r[key] if v is not None else None, title,
                       f'{v} {unit} · threshold {r[key]:g} {unit}', now)
        c = probe['clock']
        offset = c['offset_ms']
        fault = True if c['synced'] is False else (
            abs(offset) >= r['clock_ms'] if offset is not None else None)
        self.check('clock', fault, 'Clock needs attention',
                   'Chrony reports no synchronization.' if c['synced'] is False else
                   f'Clock error {offset} ms · limit ±{r["clock_ms"]:g} ms.', now, probe['probe_time'])
        sample = number(obj(obj(stats).get('last1min')).get('end'))
        pct, rate, dropped = data['strong_pct'], data['rate'], data['dropped']
        strong = (pct >= r['strong_pct'] if pct is not None and data['accepted'] >= 1000 else None)
        self.check('strong_pct', strong if r['strong_pct'] else False, 'High strong-signal share',
                   f'{pct}% above −3 dBFS. Review gain and local noise.', now, sample)
        self.check('min_rate', (rate < r['min_rate'] if rate is not None else None) if r['min_rate'] else False,
                   'Low local message rate', f'{rate} msg/s. Check traffic levels and the antenna path.', now, sample)
        self.check('dropped', dropped > 0 if dropped is not None else None, 'Dropped SDR blocks',
                   f'{dropped} blocks in the last interval. Check USB and host load.', now, sample)
        names = {row['name'] for row in probe['services']}
        for key in list(self.pending):
            if key.startswith(('unit:', 'sync:')) and key.split(':', 1)[1] not in names:
                self.pending.pop(key)
        for row in probe['services']:
            name, status = row['name'], row['status']
            if status == 'active' and name not in self.known_units:
                self.known_units.add(name)
                self.dirty = True
            stopped = status == 'failed' or status == 'inactive' and name in self.known_units
            self.check('unit:'+name, stopped if stopped or status == 'active' else None,
                       name+' service stopped', 'Inspect the local systemd unit and its journal.',
                       now, probe.get('service_time', probe['probe_time']))
            if row['group'] == 'MLAT':
                m = row['mlat']
                bad = m['sync'] in ('bad sync', 'no peers') if m and m['sync'] != 'peers only' else None
                self.check('sync:'+name, bad, name+' synchronization lost',
                           'Check timing, the Beast input and MLAT peers.', now, m['now'] if m else None)
        if data['aircraft_ok']:
            self.watch(aircraft, now)
            self.range_check(data['range_km'], station, now)
        comparison = self.reception_check(station, data['aircraft_ok'] and not collector_error, now)
        self.seen = dict(sorted(((k,v) for k,v in self.seen.items() if 0 <= now-v < 1800),
                                key=lambda kv: kv[1])[-1000:])
        kept = [e for e in self.events if now-e['time'] <= RETENTION][:MAX_EVENTS]
        if len(kept) != len(self.events):
            self.events = kept
            self.dirty = True
        self.save(now)
        self.snapshot = dict(demo=False, reception=comparison, now=now, storage=storage, receiver=data, **probe, record_km=self.record if station else None,
                             active=list(self.active.values()), events=list(self.events), rules=r,
                             pending=[k for k in self.pending if k not in self.active], invalid=self.invalid,
                             persistent=self.persistent, channels=self.notify.status.copy())

    def start(self, read, analytics, unavailable=False):
        self.analytics = analytics
        def loop():
            while not self.stop_event.is_set():
                try:
                    now = int(time.time())
                    probe = self.probes.read(now)
                    self.update(read(), probe, int(time.time()), unavailable or bool(analytics and analytics.error))
                except Exception as exc:
                    print('SkyScope health collector:', type(exc).__name__, flush=True)
                self.stop_event.wait(INTERVAL)
        if self.notify.routes:
            threading.Thread(target=self.notify.run, name='alert-delivery', daemon=True).start()
        self.thread = threading.Thread(target=loop, name='receiver-health', daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        self.notify.stop.set()
        if self.thread:
            self.thread.join(timeout=2)


def demo_snapshot(now):
    """Static example, isolated from the collector, its storage and all deliveries."""
    rules, _ = rules_from({'SKYSCOPE_HEALTH_TYPES': 'A400,AT76', 'SKYSCOPE_HEALTH_FAVORITES': 'DEMO42'})
    events = [dict(time=now-age, kind=kind, title=title, detail=detail) for age, kind, title, detail in (
        (120, 'fault', 'High strong-signal share', '12.3% above −3 dBFS. Review gain and local noise.'),
        (840, 'favorite', 'Favorite detected', 'DEMO42 · AT76 · 000042'),
        (1860, 'range', 'New ADS-B range record', '412.8 km · observed positions, possibly including network feeds.'),
        (2580, 'type', 'Aircraft type detected', 'DEMO18 · A400 · 000018'),
        (3600, 'recovery', 'Resolved · Clock needs attention', 'Condition cleared on two readings.'),
        (3900, 'fault', 'Clock needs attention', 'Chrony reports no synchronization.'))]
    mlat = dict(now=now-70, peer_count=52, outlier_percent=0.3, bad_sync_timeout=0, sync='synced')
    services = [dict(name=name, group=group, status='active', mlat=mlat if group == 'MLAT' else None)
                for name, group in (('readsb', 'Decoder'), ('wingbits', 'Feeder'), ('piaware', 'Feeder'),
                                    ('adsbfi-mlat', 'MLAT'), ('chrony', 'Clock'))]
    mib = 2**20
    stream = dict(profile='balanced', sample_s=15, commit_s=60, pending=2, skipped=0,
                  last_commit=now-30, commits=2560, error=False)
    storage = dict(profile='balanced', recorders={'analytics':stream, 'history':stream},
                   process_hour=dict(seconds=3600, bytes=52*mib),
                   process_day=dict(seconds=86400, bytes=1228*mib), process_bytes=2130*mib,
                   device_hour=dict(seconds=3600, bytes=92*mib),
                   device_day=dict(seconds=86400, bytes=2130*mib), device_bytes=19710*mib,
                   device='Demo disk', growth=dict(seconds=3600, bytes=3*mib), free=17920*mib,
                   databases=dict(analytics=31*mib, history=44*mib, aircraft=95*mib, mictronics=39*mib))
    return dict(demo=True, reception=reception.example(now), now=now, storage=storage, probe_time=now-12, record_km=412.8, services=services,
                host=dict(cpu_c=52.4, ram_pct=36.8, disk_pct=41, free_gib=17.5, uptime=1003500),
                clock=dict(offset_ms=-0.42, synced=True), active=events[:1], events=events,
                receiver=dict(aircraft_ok=True, stats_ok=True, age=0.8, stats_age=12, aircraft=64, mlat=5,
                              range_km=328.2, gain=38.6, rate=620, noise=-34.7, strong_pct=12.3,
                              dropped=0, accepted=37200), rules=rules, invalid=[], pending=[],
                persistent=False, channels={})
