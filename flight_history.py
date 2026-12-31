"""Private, bounded history of decoder observations -- not filed flight plans."""
from contextlib import contextmanager, closing
import os
from pathlib import Path
import re
import sqlite3
import threading
import time

from analytics import number, coords, distance_bearing, source, first_number
from targets import non_aircraft
from storage import WriteBuffer

PERIODS = {'1h': 3600, '6h': 21600, '24h': 86400, '7d': 604800, '30d': 2592000}
SOURCES = {'adsb': 1, 'mlat': 2, 'other': 4}
SESSION_GAP = 20 * 60
SESSION_LIMIT = 12 * 3600
DEFAULT_DAYS = 7
DEFAULT_INTERVAL = 15
DEFAULT_MAX_POINTS = 500_000
MAX_TARGETS = 2000
PAGE_SIZE = 50
APP_ID = 0x534B5948  # SKYH, never open an analytics or standing-data database
SCHEMA = """
CREATE TABLE sessions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, hex TEXT NOT NULL, flight TEXT NOT NULL,
 reg TEXT NOT NULL, type TEXT NOT NULL, description TEXT NOT NULL,
 first INTEGER NOT NULL, last INTEGER NOT NULL, sources INTEGER NOT NULL,
 samples INTEGER NOT NULL, max_alt_ft REAL, max_range_km REAL
);
CREATE INDEX session_latest ON sessions(last DESC,id DESC);
CREATE INDEX session_airframe ON sessions(hex,last DESC);
CREATE INDEX session_oldest ON sessions(first,id);
CREATE TABLE positions (
 session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 t INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
 alt_ft REAL, ground INTEGER NOT NULL, gs_kt REAL, track REAL, vr_fpm REAL,
 rssi_dbfs REAL, range_km REAL, source TEXT NOT NULL,
 PRIMARY KEY(session_id,t)
) WITHOUT ROWID;
CREATE TABLE history_meta (id INTEGER PRIMARY KEY CHECK(id=1), points INTEGER NOT NULL,
 last_snapshot REAL, limited INTEGER NOT NULL DEFAULT 0);
INSERT INTO history_meta(id,points) VALUES (1,0);
CREATE TRIGGER count_insert AFTER INSERT ON positions BEGIN
 UPDATE history_meta SET points=points+1 WHERE id=1;
END;
CREATE TRIGGER count_delete AFTER DELETE ON positions BEGIN
 UPDATE history_meta SET points=points-1 WHERE id=1;
END;
"""


def text_field(value, size):
    if not isinstance(value, str):
        return ''
    # Keep identifiers readable and bound untrusted decoder descriptions.
    return ''.join(ch for ch in value.strip() if ch.isprintable())[:size]


def bounded(value, lo, hi, decimals=0):
    value = number(value)
    return round(value, decimals) if value is not None and lo <= value <= hi else None


def observations(snapshot, station, now, interval):
    """Use only genuinely recent decoder positions; never interpolate."""
    if not isinstance(snapshot, dict):
        return None
    stamp = number(snapshot.get('now'))
    planes = snapshot.get('aircraft')
    if stamp is None or not -10 <= now-stamp <= 30 or not isinstance(planes, list):
        return None
    seen = set()
    points = []
    for a in planes:
        if len(points) >= MAX_TARGETS:
            break
        if not isinstance(a, dict):
            continue
        ident = text_field(a.get('hex'), 8).upper()
        if not re.fullmatch(r'~?[0-9A-F]{6}', ident) or ident in seen:
            continue
        flight, reg = (text_field(a.get(k), 16).upper() for k in ('flight','r'))
        if non_aircraft(a):
            continue
        kind = source(a)
        if kind == 'mode_s' or kind not in SOURCES:
            continue
        age = number(a.get('seen_pos'))
        message_age = number(a.get('seen'))
        lat, lon = a.get('lat'), a.get('lon')
        if (age is None or not 0 <= age <= min(interval, 15) or
                (message_age is not None and not 0 <= message_age <= 30) or not coords(lat,lon)):
            continue
        seen.add(ident)
        typ = text_field(a.get('t'), 5).upper()
        typ = typ if re.fullmatch('[A-Z0-9]{2,5}', typ) and typ not in ('ZZZZ','UNKN') else ''
        if reg in ('UNKNOWN','UNKN','N/A','-','?'):
            reg = ''
        desc = text_field(a.get('desc'), 100)
        # A decoder may supply a generic description and a separate model.
        if not desc or desc.upper() == typ or re.fullmatch(r'[LHA][1-8][JPT]', desc, re.I):
            desc = text_field(a.get('model'), 100) or desc
        ground = int(a.get('alt_baro') == 'ground')
        alt = None if ground else bounded(first_number(a.get('alt_baro'),a.get('alt_geom')), -2000, 100000)
        distance = round(distance_bearing(*station,lat,lon)[0],2) if station else None
        points.append(dict(hex=ident, flight=flight, reg=reg, type=typ, description=desc,
                           t=int(stamp-age), lat=round(lat,5), lon=round(lon,5), alt_ft=alt,
                           ground=ground, gs_kt=bounded(a.get('gs'),0,2500,1),
                           track=bounded(first_number(a.get('track'),a.get('true_heading')),0,360,1),
                           vr_fpm=bounded(first_number(a.get('baro_rate'),a.get('geom_rate')),-20000,20000),
                           rssi_dbfs=bounded(a.get('rssi'),-100,0,1),
                           range_km=distance, source=kind))
    return stamp, points


def peak(a, b):
    return b if a is None else a if b is None else max(a,b)


class FlightHistory:
    def __init__(self, path, days=DEFAULT_DAYS, interval=DEFAULT_INTERVAL, max_points=DEFAULT_MAX_POINTS,
                 profile='performance'):
        if not 1 <= days <= 30 or not 5 <= interval <= 60 or not 1 <= max_points <= 2_000_000:
            raise ValueError('History limits out of range')
        self.path = Path(path)
        self.days, self.interval, self.max_points = days, interval, max_points
        self.buffer = WriteBuffer(profile, interval, self._write_batch)
        self.last_observed = None
        self.type_lock = threading.Lock()
        self.type_cache = None
        self.stop_event = threading.Event()
        self.thread = None
        self.error = False
        self.initialize()

    @contextmanager
    def connect(self, write=False):
        # No implicit creation during query. New databases are initialized once.
        with closing(sqlite3.connect(self.path.resolve().as_uri()+'?mode=rw', uri=True, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('PRAGMA busy_timeout=5000')
            db.execute('PRAGMA trusted_schema=OFF')
            if write:
                db.execute('PRAGMA synchronous=NORMAL')
                db.execute('PRAGMA wal_autocheckpoint=256')
                db.execute('PRAGMA journal_size_limit=8388608')
                db.execute('BEGIN IMMEDIATE')
            else:
                db.execute('PRAGMA query_only=ON')
                db.execute('BEGIN')
            try:
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise

    def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
        except FileExistsError:
            pass
        with closing(sqlite3.connect(str(self.path), timeout=5)) as db:
            app = db.execute('PRAGMA application_id').fetchone()[0]
            tables = db.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            if app != APP_ID and (app != 0 or tables):
                raise ValueError('Not a SkyScope flight history database')
            if app == 0:
                db.execute('PRAGMA auto_vacuum=INCREMENTAL')
                db.executescript('BEGIN IMMEDIATE;\n'+SCHEMA+
                                 f'PRAGMA application_id={APP_ID}; PRAGMA user_version=1; COMMIT;')
            elif db.execute('PRAGMA user_version').fetchone()[0] != 1:
                raise ValueError('Unsupported history schema')
            db.execute('PRAGMA journal_mode=WAL')
        self.path.chmod(0o600)
        # Apply retention immediately, including when a receiver has no traffic.
        with self.connect(write=True) as db:
            self.prune(db, time.time())

    def prune(self, db, now):
        cutoff = int(now)-self.days*86400
        # Drop complete observation sessions to keep summaries and replay aligned.
        # A session cannot exceed 12h, so this may discard part of the oldest day.
        db.execute('DELETE FROM sessions WHERE first<?', (cutoff,))
        excess = db.execute('SELECT points FROM history_meta WHERE id=1').fetchone()[0]-self.max_points
        if excess > 0:
            db.execute('UPDATE history_meta SET limited=1 WHERE id=1')
            removed = 0
            ids = []
            for row in db.execute('SELECT id,samples FROM sessions ORDER BY first,id'):
                ids.append((row['id'],))
                removed += row['samples']
                if removed >= excess:
                    break
            db.executemany('DELETE FROM sessions WHERE id=?', ids)

    def collect(self, snapshot, station=None, now=None):
        now = time.time() if now is None else now
        station = station if station and len(station)==2 and coords(*station) else None
        parsed = observations(snapshot, station, now, self.interval)
        if parsed:
            self.last_observed = parsed[0]
        self.buffer.add((now, parsed), len(parsed[1]) if parsed else 0)
        return bool(parsed)

    def _write_batch(self, samples):
        with self.connect(write=True) as db:
            for now, parsed in samples:
                if parsed:
                    self._record(db, parsed)
                # Enforce retention per tick, including decoder outages.
                self.prune(db, now)

    def _record(self, db, parsed):
        stamp, points = parsed
        previous = db.execute('SELECT last_snapshot FROM history_meta WHERE id=1').fetchone()[0]
        if (previous is None or previous>stamp+60 or
                int(stamp//self.interval)>int(previous//self.interval)):
            recent = {}
            for row in db.execute('SELECT * FROM sessions WHERE last>=? AND last<=? ORDER BY last,id',
                                  (int(stamp)-SESSION_GAP-30,int(stamp))):
                recent[row['hex']] = row
            for p in points:
                row = recent.get(p['hex'])
                if row and p['t'] <= row['last']:
                    continue
                # Never merge a new callsign or conflicting identity into
                # an older session; blank fields can be filled later.
                same = row and p['t']-row['last'] <= SESSION_GAP and p['t']-row['first'] < SESSION_LIMIT
                if same:
                    same = all(not p[k] or not row[k] or p[k]==row[k] for k in ('flight','reg','type'))
                mask = SOURCES[p['source']]
                if same:
                    ident = row['id']
                    db.execute("""UPDATE sessions SET flight=?,reg=?,type=?,description=?,last=?,sources=?,
                        samples=samples+1,max_alt_ft=?,max_range_km=? WHERE id=?""",
                        (row['flight'] or p['flight'],row['reg'] or p['reg'],row['type'] or p['type'],
                         row['description'] or p['description'],p['t'],row['sources']|mask,
                         peak(row['max_alt_ft'],p['alt_ft']),peak(row['max_range_km'],p['range_km']),ident))
                else:
                    ident = db.execute("""INSERT INTO sessions
                        (hex,flight,reg,type,description,first,last,sources,samples,max_alt_ft,max_range_km)
                        VALUES (?,?,?,?,?,?,?,?,1,?,?)""",
                        (p['hex'],p['flight'],p['reg'],p['type'],p['description'],p['t'],p['t'],
                         mask,p['alt_ft'],p['range_km'])).lastrowid
                db.execute("""INSERT INTO positions VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (ident,p['t'],p['lat'],p['lon'],p['alt_ft'],p['ground'],p['gs_kt'],
                     p['track'],p['vr_fpm'],p['rssi_dbfs'],p['range_km'],p['source']))
            db.execute('UPDATE history_meta SET last_snapshot=? WHERE id=1',(stamp,))

    def start(self, read_snapshot):
        def worker():
            while not self.stop_event.is_set():
                try:
                    snapshot, station = read_snapshot()
                    self.collect(snapshot, station)
                    self.error = False
                except Exception as exc:
                    if not self.error:
                        print('SkyScope flight history collector error:', type(exc).__name__, flush=True)
                    self.error = True
                self.stop_event.wait(self.interval)
        self.thread = threading.Thread(target=worker, name='flight-history', daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread and self.thread.is_alive():
            self.thread.join()
        if not self.buffer.finish('flight_history'):
            self.error = True

    def discoveries(self, now=None):
        """One shared, bounded read of the retained log. Never persist a watchlist."""
        now = int(time.time() if now is None else now)
        with self.type_lock:
            if self.type_cache and 0 <= now-self.type_cache['now'] < 60:
                return self.type_cache
            with self.connect() as db:
                db.execute('PRAGMA temp_store=MEMORY')
                since = now - self.days*86400
                args = (since, now+10)
                valid = """last>=? AND first<=? AND type<>''
                    AND type NOT IN ('GND','EMER','SERV','ZZZZ','UNKN')
                    AND reg!='7777XCAN' AND flight!='7777XCAN'"""
                days = db.execute('SELECT count(DISTINCT first/86400) FROM sessions WHERE '+valid,args).fetchone()[0]
                rows = db.execute("""SELECT type,min(first) AS first,max(last) AS last,count(*) AS sessions
                    FROM sessions WHERE """+valid+""" GROUP BY type ORDER BY last DESC,type LIMIT 4097""",args).fetchall()
            items = [dict(row, rare=days>=3 and row['sessions']<=2, recent=row['first']>=now-86400)
                     for row in rows[:4096] if re.fullmatch('[A-Z0-9]{2,5}',row['type'])]
            self.type_cache = dict(now=now, days=days, types=items, truncated=len(rows)>4096)
            return self.type_cache

    def listing(self, period='24h', query='', kind='all', page=1, now=None):
        if period not in PERIODS or kind not in ('all', *SOURCES) or not 1 <= page <= 40000 or len(query)>40:
            raise ValueError('Invalid history filter')
        now = time.time() if now is None else now
        terms = ['last>=?', 'first<=?']
        args = [int(now)-PERIODS[period], int(now)+10]
        if re.fullmatch(r'TYPE:[0-9A-Z]{2,5}',query.strip().upper()):
            terms.append('type=?')
            args.append(query.strip().upper()[5:])
        elif query.strip():
            terms.append("(instr(hex,?)>0 OR instr(flight,?)>0 OR instr(reg,?)>0 OR instr(type,?)>0 OR instr(upper(description),?)>0)")
            args.extend([query.strip().upper()]*5)
        if kind != 'all':
            terms.append('(sources & ?) != 0')
            args.append(SOURCES[kind])
        where = ' AND '.join(terms)
        with self.connect() as db:
            totals = db.execute('SELECT count(*) AS total,count(DISTINCT hex) AS unique_aircraft FROM sessions WHERE '+where,args).fetchone()
            rows = db.execute('SELECT * FROM sessions WHERE '+where+' ORDER BY last DESC,id DESC LIMIT ? OFFSET ?',
                              (*args,PAGE_SIZE,(page-1)*PAGE_SIZE)).fetchall()
            meta = db.execute('SELECT * FROM history_meta WHERE id=1').fetchone()
            oldest = db.execute('SELECT min(first) FROM sessions').fetchone()[0]
        size = 0
        for path in (self.path, Path(str(self.path)+'-wal')):
            try:
                size += path.stat().st_size
            except FileNotFoundError:
                pass  # The WAL can disappear at a concurrent checkpoint.
        return dict(now=int(now), period=period, page=page, page_size=PAGE_SIZE,
                    total=totals['total'], unique_aircraft=totals['unique_aircraft'],
                    points=meta['points'], storage=self.buffer.status(), last_observed=self.last_observed,
                    last_snapshot=meta['last_snapshot'], oldest=oldest,
                    days=self.days, interval=self.interval, max_points=self.max_points,
                    capacity_limited=bool(meta['limited']), bytes=size, error=self.error,
                    sessions=[dict(row) for row in rows])

    def track(self, ident):
        with self.connect() as db:
            row = db.execute('SELECT * FROM sessions WHERE id=?',(ident,)).fetchone()
            if row is None:
                return None
            points = db.execute('SELECT t,lat,lon,alt_ft,ground,gs_kt,track,vr_fpm,rssi_dbfs,range_km,source FROM positions WHERE session_id=? ORDER BY t',(ident,)).fetchall()
        return dict(session=dict(row), points=[dict(p) for p in points], interval=self.interval)
