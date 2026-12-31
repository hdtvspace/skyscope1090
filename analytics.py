"""Local, bounded receiver analytics. No decoder writes, aircraft IDs or external requests."""
from contextlib import contextmanager
import math
from pathlib import Path
import sqlite3
import threading
import time
import sys
from targets import non_aircraft
from storage import WriteBuffer

PERIODS = {'1h': (3600, 60), '6h': (21600, 60), '24h': (86400, 60),
           '7d': (604800, 300), '30d': (2592000, 1800)}
SOURCES = {'adsb', 'mlat'}
BANDS = ('ground', 'low', 'mid', 'high', 'unknown')
MAX_CELLS = 250000
MAX_RETURN_CELLS = 12000
GRID = 0.1
SAMPLE_SECONDS = 15
MAX_RANGE_KM = 1000

def number(value):
    return value if type(value) in (int, float) and -1e15 <= value <= 1e15 and math.isfinite(value) else None

def nonnegative(value):
    value = number(value)
    return value if value is not None and value >= 0 else None

def obj(value):
    return value if isinstance(value, dict) else {}

def first_number(*values):
    return next((v for v in map(number, values) if v is not None), None)

def coords(lat, lon):
    return number(lat) is not None and number(lon) is not None and -90 <= lat <= 90 and -180 <= lon <= 180

def distance_bearing(lat, lon, a, b):
    p, q, d = math.radians(lat), math.radians(a), math.radians(b-lon)
    h = math.sin((q-p)/2)**2 + math.cos(p)*math.cos(q)*math.sin(d/2)**2
    distance = 6371.0088 * 2 * math.asin(math.sqrt(max(0, min(1, h))))
    bearing = math.degrees(math.atan2(math.sin(d)*math.cos(q),
        math.cos(p)*math.sin(q)-math.sin(p)*math.cos(q)*math.cos(d))) % 360
    return distance, bearing

def source(a):
    t = str(a.get('type') or '').lower()
    if t in ('mode_s', 'mode_ac'):
        return 'mode_s'
    if t == 'mlat' or (isinstance(a.get('mlat'), list) and any(k in a['mlat'] for k in ('lat','lon'))):
        return 'mlat'
    if t.startswith(('tisb','adsr')) or (isinstance(a.get('tisb'), list) and any(k in a['tisb'] for k in ('lat','lon'))):
        return 'other'
    if t.startswith('adsb'):
        return 'adsb'
    return 'other'

def altitude_band(a):
    alt = a.get('alt_baro')
    if alt == 'ground':
        return 'ground'
    alt = first_number(alt, a.get('alt_geom'))
    return 'unknown' if alt is None else 'low' if alt < 10000 else 'mid' if alt < 25000 else 'high'

def parse_stats(raw, now):
    """Only one real completed interval; no manufactured zeros or counter deltas."""
    raw = obj(raw)
    win = obj(raw.get('last1min'))
    start, end = number(win.get('start')), number(win.get('end'))
    if start is None or end is None or not 0 < end-start <= 120 or not -10 <= now-end <= 180:
        return None
    local, latest = obj(win.get('local')), obj(raw.get('latest'))
    ll = obj(latest.get('local'))
    accepted = local.get('accepted')
    accepted = sum(accepted) if isinstance(accepted, list) and accepted and all(nonnegative(x) is not None for x in accepted) else None
    strong = nonnegative(local.get('strong_signals'))
    # Only consistent pairs contribute to the ratio, but retain the raw count.
    denominator = accepted if accepted is not None and accepted > 0 and strong is not None and strong <= accepted else None
    gain = first_number(raw.get('gain_db'), ll.get('gain_db'), latest.get('gain_db'), local.get('gain_db'), win.get('gain_db'))
    ppm = first_number(raw.get('estimated_ppm'), ll.get('estimated_ppm'), latest.get('estimated_ppm'), local.get('estimated_ppm'), win.get('estimated_ppm'))
    return (int(end), end-start, nonnegative(win.get('messages')), accepted, strong,
            denominator, number(local.get('signal')), number(local.get('noise')),
            number(local.get('peak_signal')), gain if gain is not None and gain >= 0 else None,
            ppm, nonnegative(local.get('blocks_dropped')))

def parse_aircraft(raw, station, now):
    raw = obj(raw)
    stamp = number(raw.get('now'))
    if stamp is None or not -10 <= now-stamp <= 30 or not isinstance(raw.get('aircraft'), list):
        return None
    cells = {}
    counts = dict(total=0, positioned=0, adsb=0, mlat=0, mode_s=0, max_adsb=None, max_mlat=None)
    unique = set()
    for a in raw['aircraft']:
        if not isinstance(a, dict) or not isinstance(a.get('hex'), str) or not a['hex']:
            continue
        if non_aircraft(a):
            continue
        seen = number(a.get('seen'))
        if seen is not None and not 0 <= seen <= 60:
            continue
        hexid = a['hex'].upper()
        if hexid in unique:
            continue
        unique.add(hexid)
        counts['total'] += 1
        src = source(a)
        if src in ('adsb','mlat','mode_s'):
            counts[src] += 1
        pos_age = number(a.get('seen_pos'))
        lat, lon = a.get('lat'), a.get('lon')
        # Coverage requires an explicitly fresh position, not a stale extrapolation.
        if pos_age is None or not 0 <= pos_age <= SAMPLE_SECONDS or not coords(lat, lon):
            continue
        counts['positioned'] += 1
        if not station or src not in SOURCES:
            continue
        km, bearing = distance_bearing(station[0], station[1], lat, lon)
        if km > MAX_RANGE_KM:
            continue
        key = 'max_'+src
        counts[key] = max(counts[key] or 0, km)
        # 0.1-degree cells, ten-degree sectors. No ICAO identifiers persisted.
        ilat = min(899, math.floor(lat/GRID))
        ilon = math.floor(((lon+180) % 360-180)/GRID)
        k = (src, altitude_band(a), min(35, int(bearing/10)), ilat, ilon)
        n, maximum = cells.get(k, (0, 0))
        cells[k] = (n+1, max(maximum, km))
    return stamp, counts, cells

SCHEMA = """
CREATE TABLE IF NOT EXISTS receiver (
 ts INTEGER PRIMARY KEY, seconds REAL NOT NULL, messages REAL, accepted REAL,
 strong REAL, ratio_den REAL, signal REAL, noise REAL, peak REAL, gain REAL, ppm REAL, dropped REAL
);
CREATE TABLE IF NOT EXISTS traffic (
 ts INTEGER PRIMARY KEY, samples INTEGER NOT NULL, total INTEGER, positioned INTEGER,
 adsb INTEGER, mlat INTEGER, mode_s INTEGER, max_adsb REAL, max_mlat REAL, peak_total INTEGER
);
CREATE TABLE IF NOT EXISTS sites (
 id TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, last_seen REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS coverage (
 hour INTEGER, site TEXT, source TEXT, band TEXT, sector INTEGER, ilat INTEGER, ilon INTEGER,
 hits INTEGER NOT NULL, max_km REAL NOT NULL,
 PRIMARY KEY(hour,site,source,band,sector,ilat,ilon)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS coverage_site_hour ON coverage(site,hour,source,band);
CREATE TABLE IF NOT EXISTS weather (
  ts INTEGER, station TEXT, name TEXT, period INTEGER, temp REAL, humidity REAL,
  wind REAL, gust REAL, direction REAL, pressure REAL, rain REAL, PRIMARY KEY(ts,station)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value REAL);
"""

class Analytics:
    def __init__(self, path, days=30, coverage_days=7, station=None, profile='performance'):
        self.path = Path(path)
        self.days = max(1,min(90,int(days)))
        self.coverage_days = max(1,min(30,int(coverage_days)))
        self.station_override = station
        self.buffer = WriteBuffer(profile, SAMPLE_SECONDS, self._write_batch)
        self.last_data = None
        self.last_poll = None
        self.error = False
        self.last_prune = 0
        self.stop_event = threading.Event()
        self.thread = None

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(str(self.path), timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute('PRAGMA busy_timeout=5000')
            conn.execute('PRAGMA synchronous=NORMAL')
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with self.connect() as conn:
            conn.execute('PRAGMA journal_mode=WAL')
            conn.executescript(SCHEMA)

    def collect(self, stats, aircraft, receiver, now=None):
        now = time.time() if now is None else now
        receiver = obj(receiver)
        location = self.station_override or (receiver.get('lat'),receiver.get('lon'))
        station = tuple(round(v, 3) for v in location) if coords(*location) else None
        site = f'{station[0]:.3f},{station[1]:.3f}' if station else None
        st = parse_stats(stats, now)
        traffic = parse_aircraft(aircraft, station, now)
        self.last_poll = now
        if st or traffic:
            self.last_data = now
        self.buffer.add((now, station, site, st, traffic), len(traffic[2]) if traffic else 0)
        self.error = False

    def _write_batch(self, samples):
        last_prune = self.last_prune
        with self.connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            for now, station, site, st, traffic in samples:
                self._record(conn, station, site, st, traffic)
                if now-last_prune >= 3600:
                    self.prune(conn, now)
                    last_prune = now
        self.last_prune = last_prune

    @staticmethod
    def _record(conn, station, site, st, traffic):
        if st:
            conn.execute('INSERT OR IGNORE INTO receiver VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', st)
        if traffic:
            stamp, counts, cells = traffic
            last = conn.execute("SELECT value FROM meta WHERE key='aircraft_stamp'").fetchone()
            if not last or last[0] != stamp:
                conn.execute("INSERT INTO meta VALUES('aircraft_stamp',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(stamp,))
                minute = int(stamp//60)*60
                conn.execute("""INSERT INTO traffic VALUES(?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(ts) DO UPDATE SET samples=samples+1,total=total+excluded.total,
                    positioned=positioned+excluded.positioned,adsb=adsb+excluded.adsb,
                    mlat=mlat+excluded.mlat,mode_s=mode_s+excluded.mode_s,peak_total=max(peak_total,excluded.peak_total),
                    max_adsb=CASE WHEN excluded.max_adsb IS NULL THEN max_adsb WHEN max_adsb IS NULL THEN excluded.max_adsb ELSE max(max_adsb,excluded.max_adsb) END,
                    max_mlat=CASE WHEN excluded.max_mlat IS NULL THEN max_mlat WHEN max_mlat IS NULL THEN excluded.max_mlat ELSE max(max_mlat,excluded.max_mlat) END""",
                    (minute,1,counts['total'],counts['positioned'],counts['adsb'],counts['mlat'],counts['mode_s'],counts['max_adsb'],counts['max_mlat'],counts['total']))
                if station:
                    conn.execute('INSERT INTO sites VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET last_seen=excluded.last_seen',
                                 (site,*station,stamp))
                    hour = int(stamp//3600)*3600
                    conn.executemany("""INSERT INTO coverage VALUES(?,?,?,?,?,?,?,?,?)
                        ON CONFLICT(hour,site,source,band,sector,ilat,ilon) DO UPDATE SET
                        hits=hits+excluded.hits,max_km=max(max_km,excluded.max_km)""",
                        ((hour,site,*key,n,km) for key,(n,km) in cells.items()))

    def weather_observation(self, obs, now):
        # Deduplicate the source timestamp. Polls do not count as new measurements.
        ts = number(obs.get('time'))
        if ts is None or not -120 <= now-ts <= 5400 or obs.get('period') not in (10,60):
            return
        with self.connect() as conn:
            conn.execute('INSERT OR REPLACE INTO weather VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                         (int(ts),obs['id'],obs['name'],obs['period'],
                          *(number(obs.get(k)) for k in ('temp','humidity','wind','gust','direction','pressure','rain'))))

    def prune(self, conn, now):
        for table in ('receiver','traffic','weather'):
            conn.execute(f'DELETE FROM {table} WHERE ts<?', (int(now-self.days*86400),))
        conn.execute('DELETE FROM coverage WHERE hour<?',(int((now-self.coverage_days*86400)//3600)*3600,))
        # Hard cap, drop oldest full hours (including both position sources).
        count = conn.execute('SELECT count(*) FROM coverage').fetchone()[0]
        if count > MAX_CELLS:
            cutoff = conn.execute('SELECT hour FROM coverage ORDER BY hour LIMIT 1 OFFSET ?', (count-MAX_CELLS-1,)).fetchone()[0]
            conn.execute('DELETE FROM coverage WHERE hour<=?',(cutoff,))
        conn.execute('DELETE FROM sites WHERE last_seen<? AND id NOT IN (SELECT DISTINCT site FROM coverage)',
                     (int(now-self.coverage_days*86400),))

    def start(self, read_snapshots, interval=SAMPLE_SECONDS):
        self.initialize()
        def worker():
            while not self.stop_event.is_set():
                try:
                    self.collect(*read_snapshots())
                except Exception as exc:
                    if not self.error:
                        print('SkyScope analytics collector error:', type(exc).__name__, file=sys.stderr, flush=True)
                    self.error = True
                self.stop_event.wait(interval)
        self.thread = threading.Thread(target=worker, name='receiver-analytics', daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join()
        if not self.buffer.finish('analytics'):
            self.error = True

    def query(self, period='24h', src='adsb', band='all', now=None):
        if period not in PERIODS or src not in SOURCES or band not in ('all',*BANDS):
            raise ValueError('Invalid analytics filter')
        now = time.time() if now is None else now
        duration, bucket = PERIODS[period]
        # Align buckets; one displayed point may represent several real intervals.
        since = int(now-duration)
        # Stats use decoder interval timestamps, traffic uses sampled minute timestamps.
        with self.connect() as conn:
            rows = conn.execute("""SELECT (ts / ?) * ? AS time, count(*) AS samples,
              sum(messages)/nullif(sum(CASE WHEN messages IS NOT NULL THEN seconds END),0) AS rate,
              sum(accepted)/nullif(sum(CASE WHEN accepted IS NOT NULL THEN seconds END),0) AS local_rate,
              sum(strong)/nullif(sum(CASE WHEN strong IS NOT NULL THEN seconds END),0) AS strong_rate,
              100.0*sum(CASE WHEN ratio_den IS NOT NULL THEN strong END)/nullif(sum(ratio_den),0) AS strong_pct,
              sum(strong) AS strong_count,sum(accepted) AS accepted,
              avg(signal) AS signal,avg(noise) AS noise,max(peak) AS peak,
              avg(gain) AS gain,min(gain) AS gain_min,max(gain) AS gain_max,avg(ppm) AS ppm,
              sum(dropped) AS dropped
              FROM receiver WHERE ts>=? AND ts<=? GROUP BY time ORDER BY time""",(bucket,bucket,since,int(now+10))).fetchall()
            traffic = conn.execute("""SELECT (ts / ?) * ? AS time,sum(samples) AS samples,
              1.0*sum(total)/sum(samples) AS total,1.0*sum(positioned)/sum(samples) AS positioned,
              1.0*sum(adsb)/sum(samples) AS adsb,1.0*sum(mlat)/sum(samples) AS mlat,
              1.0*sum(mode_s)/sum(samples) AS mode_s,max(max_adsb) AS max_adsb,max(max_mlat) AS max_mlat,max(peak_total) AS peak_total
              FROM traffic WHERE ts>=? AND ts<=? GROUP BY time ORDER BY time""",(bucket,bucket,since,int(now+10))).fetchall()
            # Compare actual recorded gains, not downsampled chart averages. Include
            # the previous available observation to detect a transition at the boundary.
            changes = conn.execute("""SELECT ts AS time, gain AS new_gain, previous_gain,
              ts-previous_time AS observation_gap FROM (
              SELECT ts,gain,lag(gain) OVER(ORDER BY ts) AS previous_gain,
              lag(ts) OVER(ORDER BY ts) AS previous_time FROM receiver
              WHERE gain IS NOT NULL AND ts>=coalesce(
                (SELECT max(ts) FROM receiver WHERE gain IS NOT NULL AND ts<?),?)
              AND ts<=?
              ) WHERE ts>=? AND previous_gain IS NOT NULL AND previous_gain<>gain
              ORDER BY ts DESC LIMIT 50""",(since,since,int(now+10),since)).fetchall()
            site = conn.execute('SELECT * FROM sites ORDER BY last_seen DESC LIMIT 1').fetchone()
            cells, polar, coverage_count, coverage_start, truncated = [], [], 0, None, False
            cov_since = int(max(since, now-self.coverage_days*86400)//3600)*3600
            if site:
                where = 'WHERE site=? AND hour>=? AND hour<=? AND source=?'
                args = [site['id'],cov_since,int(now//3600)*3600,src]
                if band!='all':
                    where += ' AND band=?'; args.append(band)
                summary = conn.execute(f'SELECT sum(hits),min(hour) FROM coverage {where}',args).fetchone()
                coverage_count, coverage_start = summary[0] or 0, summary[1]
                data = conn.execute(f"""SELECT ilat,ilon,sum(hits) AS hits,max(max_km) AS max_km FROM coverage {where}
                  GROUP BY ilat,ilon ORDER BY hits DESC LIMIT ?""",(*args,MAX_RETURN_CELLS+1)).fetchall()
                truncated = len(data)>MAX_RETURN_CELLS
                cells = [dict(r) for r in data[:MAX_RETURN_CELLS]]
                polar = [dict(r) for r in conn.execute(f"""SELECT band,sector,max(max_km) AS max_km,sum(hits) AS hits
                  FROM coverage {where} GROUP BY band,sector ORDER BY band,sector""",args)]
            # Compare only the measured interval ending at each observation.
            # Separate aggregates avoid multiplying counts by joining two time series.
            weather = conn.execute("""SELECT w.ts AS time,w.station,w.name,w.period,w.temp,w.humidity,
                w.wind,w.gust,w.direction,w.pressure,w.rain,avg(r.signal) AS signal,avg(r.ppm) AS ppm,
                sum(r.messages)/nullif(sum(CASE WHEN r.messages IS NOT NULL THEN r.seconds END),0) AS rate,
                (SELECT max(t.max_adsb) FROM traffic t WHERE t.ts>=max(?,w.ts-w.period*60) AND t.ts<w.ts) AS range_km
                FROM weather w LEFT JOIN receiver r ON r.ts>max(?,w.ts-w.period*60) AND r.ts<=w.ts
                WHERE w.ts BETWEEN ? AND ? GROUP BY w.ts,w.station ORDER BY w.ts""",
                (since,since,since,int(now))).fetchall()
            last_stats = conn.execute('SELECT max(ts) FROM receiver').fetchone()[0]
            last_traffic = conn.execute('SELECT max(ts) FROM traffic').fetchone()[0]
        return dict(enabled=True, now=now, since=since, bucket=bucket, period=period,
                    retention_days=self.days, coverage_days=self.coverage_days, last_poll=self.last_poll,
                    collector_error=self.error, storage=self.buffer.status(), last_data=self.last_data,
                    last_stats=last_stats,last_traffic=last_traffic,
                    stats=[dict(r) for r in rows], traffic=[dict(r) for r in traffic],
                    weather=[dict(r) for r in weather],gain_changes=[dict(r) for r in changes],
                    station=dict(lat=site['lat'],lon=site['lon'],last_seen=site['last_seen']) if site else None,
                    coverage=dict(source=src,band=band,grid=GRID,sector_degrees=10,max_range_km=MAX_RANGE_KM,
                                  since=cov_since,first_hour=coverage_start,hits=coverage_count,
                                  cells=cells,polar=polar,truncated=truncated))
