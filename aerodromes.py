"""Public OurAirports bulk data. No provider requests while browsing the map."""
import argparse
from contextlib import closing
import math
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import time
from urllib.parse import parse_qs

from analytics import distance_bearing
from standing_data import AIRPORTS, DAY, MIB, connect_readonly, coordinates, download, records

RUNWAYS = AIRPORTS.rsplit('/',1)[0] + '/runways.csv'
SIZES = {'large_airport':3, 'medium_airport':2, 'small_airport':1}
CACHE_ID = 0x534B5941
LIMIT = 240


def cache_path(aircraft_db):
    path = Path(aircraft_db)
    return path.with_name(path.stem+'-airports.sqlite3')


def import_surfaces(db, airports, runways):
    with airports.open(encoding='utf-8-sig', newline='') as stream:
        fields = 'ident name latitude_deg longitude_deg type'
        for code, name, lat, lon, kind in records(stream, fields):
            loc = coordinates(lat, lon)
            if kind in SIZES and loc[0] is not None and re.fullmatch('[A-Z0-9-]{2,12}',code):
                db.execute('INSERT INTO fields VALUES(?,?,?,?,?)',(code,name,*loc,SIZES[kind]))
    fields = ('airport_ident closed le_ident le_latitude_deg le_longitude_deg '
              'he_ident he_latitude_deg he_longitude_deg')
    with runways.open(encoding='utf-8-sig', newline='') as stream:
        for code, closed, le, a, b, he, c, d in records(stream, fields):
            if closed!='0' or not all(re.fullmatch(r'(?:0?[1-9]|[12][0-9]|3[0-6])[LRC]?',v) for v in (le,he)):
                continue
            start, end = coordinates(a,b), coordinates(c,d)
            if None in start+end or not .1 <= distance_bearing(*start,*end)[0] <= 8:
                continue
            site = db.execute('SELECT lat,lon FROM fields WHERE code=?',(code,)).fetchone()
            if site and max(distance_bearing(*site,*p)[0] for p in (start,end)) <= 12:
                db.execute('INSERT OR IGNORE INTO strips VALUES(?,?,?,?,?,?,?)',(code,le,*start,he,*end))


def rebuild(aircraft_db, airports=None, runways=None):
    if (airports is None) != (runways is None):
        raise ValueError('Provide both airports.csv and runways.csv')
    path = cache_path(aircraft_db)
    path.parent.mkdir(parents=True, exist_ok=True)
    online = airports is None
    if path.exists():
        with closing(connect_readonly(path)) as old:
            if old.execute('PRAGMA application_id').fetchone()[0] != CACHE_ID:
                raise ValueError('Unexpected airport database')
    with tempfile.TemporaryDirectory(prefix='.airports-',dir=path.parent) as tmp:
        tmp = Path(tmp)
        if online:
            airports, runways = tmp/'airports.csv', tmp/'runways.csv'
            download(AIRPORTS, airports, 32*MIB)
            download(RUNWAYS, runways, 24*MIB)
        new = tmp/'data.sqlite3'
        with closing(sqlite3.connect(new)) as db:
            db.execute(f'PRAGMA application_id={CACHE_ID}')
            db.executescript("""
                PRAGMA journal_mode=MEMORY;
                CREATE TABLE fields(code TEXT PRIMARY KEY, name TEXT, lat REAL, lon REAL, size INTEGER) WITHOUT ROWID;
                CREATE TABLE strips(code TEXT, le TEXT, a REAL, b REAL, he TEXT, c REAL, d REAL,
                    PRIMARY KEY(code,le,he)) WITHOUT ROWID;
            """)
            import_surfaces(db,Path(airports),Path(runways))
            count = db.execute('SELECT count(*) FROM fields').fetchone()[0]
            strips = db.execute('SELECT count(*) FROM strips').fetchone()[0]
            if not count or online and (count<10000 or strips<5000):
                raise ValueError('Incomplete airport data')
            db.execute('CREATE INDEX latitudes ON fields(lat)')
            db.commit()
            if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise ValueError('Invalid airport cache')
        new.chmod(0o600)
        new.replace(path)
        return count,strips


def start_updates(aircraft_db):
    path = cache_path(aircraft_db)
    def worker():
        while True:
            try:
                age = time.time()-path.stat().st_mtime if path.exists() else 7*DAY
                if 0 <= age < 7*DAY:
                    time.sleep(max(1,7*DAY-age))
                    continue
                count, strips = rebuild(aircraft_db)
                print(f'SkyScope: {count} airports and {strips} runways ready.',flush=True)
            except Exception as exc:
                print(f'SkyScope: airport update failed ({type(exc).__name__}). Retrying in 6 hours.',flush=True)
                time.sleep(6*3600)
    threading.Thread(target=worker, name='airport-data', daemon=True).start()


def bounds(query):
    if len(query)>200:
        raise ValueError()
    args = parse_qs(query,strict_parsing=True,keep_blank_values=True,max_num_fields=5)
    keys = ('south','north','west','east','detail')
    if set(args)!=set(keys) or any(len(v)!=1 for v in args.values()):
        raise ValueError()
    south,north,west,east,detail = (float(args[k][0]) for k in keys)
    if not (-86<=south<north<=86 and -180<=west<=180 and -180<=east<=180
            and 0<(east-west)%360<=90 and north-south<=60 and detail in (0,1,2)):
        raise ValueError()
    return south,north,west,east,detail


def nearby(aircraft_db, box):
    if not aircraft_db:
        raise FileNotFoundError()
    s,n,w,e,detail = box
    path = cache_path(aircraft_db)
    modern = path.is_file()
    with closing(connect_readonly(path if modern else Path(aircraft_db))) as db:
        source = 'fields' if modern else "(SELECT code,name,lat,lon,2 AS size FROM airports WHERE icao!='')"
        lon_filter = 'lon BETWEEN ? AND ?' if w<e else '(lon>=? OR lon<=?)'
        midlat, midlon = (s+n)/2, (w+(e-w)%360/2+180)%360-180
        data = db.execute(f"""SELECT code,name,lat,lon,size FROM {source}
            WHERE lat BETWEEN ? AND ? AND {lon_filter} AND size>=?
            ORDER BY size DESC, abs(lat-?)+min(abs(lon-?),360-abs(lon-?))*?,code LIMIT ?""",
            (s,n,w,e,1 if detail else 2,midlat,midlon,midlon,math.cos(math.radians(midlat)),LIMIT+1)).fetchall()
        rows = [dict(row,runways=[]) for row in data[:LIMIT]]
        if modern and rows and detail==2:
            index = {r['code']:r for r in rows}
            marks = ','.join('?'*len(rows))
            for strip in db.execute(f'SELECT * FROM strips WHERE code IN ({marks})',tuple(index)):
                field = index[strip['code']]
                if len(field['runways'])<10:
                    field['runways'].append(list(strip)[1:])
    return dict(source='OurAirports' if modern else 'VRS',truncated=len(data)>LIMIT,airports=rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--intelligence-db',type=Path,required=True)
    parser.add_argument('--airports',type=Path)
    parser.add_argument('--runways',type=Path)
    args = parser.parse_args()
    print(rebuild(args.intelligence_db,args.airports,args.runways))
