"""Build the local Aircraft Intelligence cache from public bulk files (MIT)."""
import argparse
import csv
from contextlib import closing
import io
from http.client import HTTPException
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import time
import urllib.request
import zipfile

VRS = 'https://codeload.github.com/vradarserver/standing-data/zip/refs/heads/main'
AIRPORTS = 'https://davidmegginson.github.io/ourairports-data/airports.csv'
MIB = 1024 * 1024
DAY = 86400
SCHEMA = """
CREATE TABLE metadata (updated INTEGER, airports_extra INTEGER);
CREATE TABLE aircraft (hex TEXT PRIMARY KEY, reg TEXT, type TEXT, maker TEXT,
                       model TEXT, year TEXT, airline TEXT) WITHOUT ROWID;
CREATE TABLE models (type TEXT, maker TEXT, model TEXT, engines TEXT, engine TEXT, species TEXT);
CREATE TABLE airlines (code TEXT PRIMARY KEY, name TEXT, icao TEXT, iata TEXT) WITHOUT ROWID;
CREATE TABLE airports (code TEXT PRIMARY KEY, name TEXT, icao TEXT, iata TEXT,
                       city TEXT, country TEXT, lat REAL, lon REAL) WITHOUT ROWID;
CREATE TABLE routes (call TEXT PRIMARY KEY, airline TEXT, stops TEXT) WITHOUT ROWID;
"""
# Only import the required public columns. No owner, operator, serial number or
# regular expression from the source is copied to the local lookup database.
FIELDS = {
    'aircraft': ('aircraft', 'ICAO Registration ModelICAO Manufacturer Model YearBuilt AirlineCode'),
    'model-type': ('models', 'ICAO Manufacturer Model Engines EngineTypeCode SpeciesCode IsActive'),
    'airlines': ('airlines', 'Code Name ICAO IATA'),
    'airports': ('airports', 'Code Name ICAO IATA Location CountryISO2 Latitude Longitude'),
    'routes': ('routes', 'Callsign AirlineCode AirportCodes'),
}
MINIMUM = {'aircraft': 100, 'models': 500, 'airlines': 100, 'airports': 1000, 'routes': 10000}


def download(url, target, limit):
    request = urllib.request.Request(url, headers={'User-Agent': 'SkyScope1090/0.7.0'})
    with urllib.request.urlopen(request, timeout=40) as response, target.open('wb') as out:
        if not response.geturl().startswith('https://'):
            raise ValueError('HTTPS required')
        while True:
            data = response.read(256 * 1024)
            if not data:
                break
            if out.tell() + len(data) > limit:
                raise ValueError('Bulk file too large')
            out.write(data)


def coordinates(lat, lon):
    try:
        lat, lon = float(lat), float(lon)
        if -90 <= lat <= 90 and -180 <= lon <= 180 and (lat or lon):
            return lat, lon
    except (ValueError, TypeError):
        pass
    return None, None


def records(stream, fields):
    rows = csv.reader(stream, strict=True)
    header = next(rows, [])
    indexes = [header.index(col) for col in fields.split()]
    for row in rows:
        if row:
            if len(row) <= max(indexes):
                raise ValueError('Incomplete data row')
            yield tuple(row[i].strip()[:160] for i in indexes)


def values(stream, table, fields):
    for row in records(stream, fields):
        if not row[0]:
            continue
        if table == 'models':
            if row[-1] == '1':
                yield row[:-1]
        elif table == 'airports':
            yield row[:-2] + coordinates(*row[-2:])
        elif table == 'routes':
            if re.fullmatch(r'[A-Z0-9]{3,4}(?:-[A-Z0-9]{3,4}){1,20}', row[-1]):
                yield row
        else:
            yield row


def import_vrs(db, path):
    if path.stat().st_size > 96 * MIB:
        raise ValueError('Standing data archive too large')
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if len(members) > 50000 or sum(item.file_size for item in members) > 512 * MIB:
            raise ValueError('Standing data exceeds import limits')
        # Only accept a published CC0 snapshot. No extraction or executable content.
        licenses = [item for item in members if re.fullmatch(r'[^/]+/LICENSE', item.filename)]
        if len(licenses) != 1 or licenses[0].file_size > MIB or b'CC0 1.0 Universal' not in archive.read(licenses[0]):
            raise ValueError('Expected the VRS CC0 license')
        root = licenses[0].filename.split('/')[0]
        for item in members:
            parts = item.filename.split('/')
            if (len(parts) < 4 or parts[0] != root or parts[1] not in FIELDS or
                    parts[2] != 'schema-01' or not item.filename.endswith('.csv')):
                continue
            table, fields = FIELDS[parts[1]]
            n = len(fields.split()) - int(table == 'models')
            sql = 'INSERT INTO ' + table + ' VALUES (' + ','.join('?' * n) + ')'
            if table == 'routes':
                # Conflicting assignments are unusable even if one is repeated later.
                sql += (' ON CONFLICT(call) DO UPDATE SET stops=NULL'
                        ' WHERE stops<>excluded.stops OR airline<>excluded.airline')
            with archive.open(item) as raw, io.TextIOWrapper(raw, encoding='utf-8-sig', newline='') as stream:
                db.executemany(sql, values(stream, table, fields))
    db.execute('CREATE INDEX types ON models(type)')
    db.execute('CREATE INDEX aliases ON airlines(iata)')


def enrich_airports(db, path):
    """Fill gaps only on an exact ICAO match. Never guess from a city or name."""
    fields = 'icao_code iata_code name municipality iso_country latitude_deg longitude_deg type'
    sql = """UPDATE airports SET
        iata=coalesce(nullif(iata,''),?), name=coalesce(nullif(name,''),?),
        city=coalesce(nullif(city,''),?), country=coalesce(nullif(country,''),?),
        lat=coalesce(lat,?), lon=coalesce(lon,?)
        WHERE code=? AND icao=? AND (iata='' OR name='' OR city='' OR country='' OR lat IS NULL)"""
    with path.open(encoding='utf-8-sig', newline='') as source:
        for icao, iata, name, city, country, lat, lon, kind in records(source, fields):
            if kind != 'closed' and re.fullmatch('[A-Z0-9]{4}', icao):
                db.execute(sql, (iata, name, city, country, *coordinates(lat, lon), icao, icao))


def counts(db):
    return {table: db.execute('SELECT count(*) FROM ' + table).fetchone()[0] for table in MINIMUM}


def connect_readonly(path):
    # The published file is immutable. A refresh installs a new inode by rename.
    db = sqlite3.connect(path.resolve().as_uri() + '?mode=ro&immutable=1', uri=True)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA trusted_schema=OFF')
    return db


def rebuild(output, archive=None, airports=None):
    """A failed refresh never modifies the previous database."""
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    minimum = MINIMUM.copy()
    if output.exists():
        with closing(connect_readonly(output)) as previous:
            # Refuse to overwrite e.g. analytics.sqlite3 or an unrelated file.
            previous.execute('SELECT updated,airports_extra FROM metadata').fetchone()
            for table, n in counts(previous).items():
                minimum[table] = max(minimum[table], int(n * .8))
    with tempfile.TemporaryDirectory(prefix='.standing-', dir=output.parent) as temp:
        tmp = Path(temp)
        online = archive is None
        if online:
            archive = tmp / 'vrs.zip'
            download(VRS, archive, 96 * MIB)
        new = tmp / 'lookup.sqlite3'
        with closing(sqlite3.connect(new)) as db:
            db.execute('PRAGMA journal_mode=MEMORY')  # Disposable staging file only
            db.execute('PRAGMA cache_size=-8192')
            db.executescript(SCHEMA)
            import_vrs(db, Path(archive))
            total = counts(db)
            if any(total[table] < n for table, n in minimum.items()):
                raise ValueError('Incomplete standing data')
            if online and airports is None:
                airports = tmp / 'airports.csv'
                try:
                    download(AIRPORTS, airports, 32 * MIB)
                    db.execute('SAVEPOINT supplemental')
                    try:
                        enrich_airports(db, airports)
                    except (ValueError, csv.Error, OSError):
                        db.execute('ROLLBACK TO supplemental')
                        raise
                    finally:
                        db.execute('RELEASE supplemental')
                except (OSError, HTTPException, ValueError, csv.Error):
                    airports = None
                    print('SkyScope: OurAirports unavailable, using VRS airports.', flush=True)
            elif airports:
                # The CLI should flag malformed files explicitly provided by the operator.
                enrich_airports(db, Path(airports))
            db.execute('INSERT INTO metadata VALUES (?,?)', (int(time.time()), int(bool(airports))))
            db.commit()
            if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise ValueError('Invalid lookup database')
        new.chmod(0o600)
        new.replace(output)
    return total


def start_updates(path):
    """Run at most one import at a time, independently of polling and analytics."""
    def worker():
        while True:
            try:
                if path.exists():
                    with closing(connect_readonly(path)) as db:
                        age = time.time() - db.execute('SELECT updated FROM metadata').fetchone()[0]
                    if 0 <= age < DAY:
                        time.sleep(max(1, DAY - age))
                        continue
                total = rebuild(path)
                print('SkyScope: Aircraft Intelligence ready,', total['routes'], 'routes.', flush=True)
                time.sleep(DAY)
            except Exception as exc:
                print(f'SkyScope: Aircraft Intelligence refresh failed ({type(exc).__name__}: {exc}). '
                      'Keeping existing data, retrying in 1 hour.', flush=True)
                time.sleep(3600)
    threading.Thread(target=worker, name='standing-data', daemon=True).start()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='Dedicated SQLite cache path')
    parser.add_argument('--archive', type=Path, help='Offline VRS GitHub ZIP instead of daily downloads')
    parser.add_argument('--airports', type=Path, help='Optional local OurAirports airports.csv')
    args = parser.parse_args()
    print(rebuild(args.output, args.archive, args.airports))
