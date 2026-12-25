"""Small-memory, offline aircraft identity cache from Mictronics (ODC-By 1.0)."""
import argparse
from contextlib import closing, contextmanager
import json
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import time
import zipfile

from standing_data import connect_readonly, download, MIB, DAY

URL = 'https://raw.githubusercontent.com/Mictronics/aircraft-database/main/aircraft_db.zip'
MIN_ROWS = 100000
INTERVAL = 7 * DAY
APP_ID = 0x534B594D  # Dedicated SKYM database, never replace another cache.
SCHEMA = """
CREATE TABLE metadata (updated INTEGER NOT NULL);
CREATE TABLE aircraft (hex TEXT PRIMARY KEY, reg TEXT, type TEXT, description TEXT) WITHOUT ROWID;
"""


def cache_path(primary):
    return primary.with_name(primary.stem + '-mictronics.sqlite3')


def metadata(db):
    if db.execute('PRAGMA application_id').fetchone()[0] != APP_ID:
        raise ValueError('Not a Mictronics cache')
    result = db.execute('SELECT updated FROM metadata').fetchone()
    if not result:
        raise ValueError('Missing Mictronics metadata')
    return result[0]


@contextmanager
def optional_cache(path):
    db = None
    if path and path.is_file():
        try:
            db = connect_readonly(path)
            metadata(db)
            db.execute('SELECT hex,reg,type,description FROM aircraft LIMIT 1').fetchone()
        except (OSError, sqlite3.Error, ValueError):
            if db is not None:
                db.close()
            db = None
    try:
        yield db
    finally:
        if db is not None:
            db.close()


def clean(value, maximum):
    if not isinstance(value, str):
        raise ValueError('Unexpected aircraft field')
    return value.strip()[:maximum]


def aircraft_rows(path):
    if path.stat().st_size > 32 * MIB:
        raise ValueError('Aircraft archive too large')
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if 'Open Data Commons Attribution License' not in archive.comment.decode('utf-8', errors='replace'):
            raise ValueError('Missing Mictronics attribution licence marker')
        if len(members) > 4096 or sum(i.file_size for i in members) > 128 * MIB:
            raise ValueError('Aircraft archive exceeds import limits')
        license_info = archive.getinfo('LICENSE')
        if license_info.file_size > 64 * 1024 or b'ODC Attribution License' not in archive.read(license_info):
            raise ValueError('Unexpected Mictronics license')
        for member in members:
            if member.filename == 'LICENSE':
                continue
            if not re.fullmatch(r'[0-9A-Fa-f]{1,5}\.json', member.filename) or member.file_size > 4 * MIB:
                raise ValueError('Unexpected aircraft block')
            prefix = member.filename[:-5]
            # One small prefix block at a time; no ZIP extraction.
            block = json.loads(archive.read(member))
            if not isinstance(block, dict):
                raise ValueError('Unexpected aircraft block format')
            for suffix, row in block.items():
                if suffix == 'children':
                    continue
                ident = (prefix + suffix).upper()
                if not re.fullmatch(r'[0-9A-F]{6}', ident) or not isinstance(row, dict):
                    raise ValueError('Unexpected aircraft identity')
                reg = clean(row['r'], 32).upper()
                typ = clean(row['t'], 5).upper()
                desc = clean(row['desc'], 160)
                # Retain only public descriptive fields, not flags or owners.
                if not re.fullmatch(r'[A-Z0-9]{2,5}', typ) or typ in ('ZZZZ', 'UNKN'):
                    typ = ''
                if reg in ('UNKNOWN', 'UNKN', 'N/A', '-', '?'):
                    reg = ''
                if reg or typ:
                    yield ident, reg, typ, desc


def rebuild(output, archive=None):
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    minimum = MIN_ROWS
    if output.exists():
        with closing(connect_readonly(output)) as previous:
            metadata(previous)
            minimum = max(minimum, int(previous.execute('SELECT count(*) FROM aircraft').fetchone()[0] * .8))
    with tempfile.TemporaryDirectory(prefix='.mictronics-', dir=output.parent) as temp:
        tmp = Path(temp)
        if archive is None:
            archive = tmp / 'aircraft_db.zip'
            download(URL, archive, 32 * MIB)
        new = tmp / 'aircraft.sqlite3'
        with closing(sqlite3.connect(new)) as db:
            db.execute('PRAGMA journal_mode=MEMORY')
            db.execute('PRAGMA cache_size=-8192')
            db.execute(f'PRAGMA application_id={APP_ID}')
            db.executescript(SCHEMA)
            db.executemany('INSERT INTO aircraft VALUES (?,?,?,?)', aircraft_rows(Path(archive)))
            count = db.execute('SELECT count(*) FROM aircraft').fetchone()[0]
            if count < minimum:
                raise ValueError('Incomplete Mictronics aircraft data')
            db.execute('INSERT INTO metadata VALUES (?)', (int(time.time()),))
            db.commit()
            if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
                raise ValueError('Invalid Mictronics cache')
        new.chmod(0o600)
        new.replace(output)
    return count


def start_updates(primary):
    path = cache_path(primary)

    def worker():
        while True:
            try:
                if path.exists():
                    with closing(connect_readonly(path)) as db:
                        age = time.time() - metadata(db)
                    if 0 <= age < INTERVAL:
                        time.sleep(max(1, INTERVAL - age))
                        continue
                count = rebuild(path)
                print(f'SkyScope: Mictronics aircraft cache ready, {count} identities (ODC-By 1.0).', flush=True)
                time.sleep(INTERVAL)
            except Exception as exc:
                print(f'SkyScope: Mictronics refresh failed ({type(exc).__name__}: {exc}). '
                      'Keeping existing data, retrying in 1 hour.', flush=True)
                time.sleep(3600)

    threading.Thread(target=worker, name='mictronics-data', daemon=True).start()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='Dedicated supplemental SQLite cache')
    parser.add_argument('--archive', type=Path, help='Offline original Mictronics aircraft_db.zip')
    args = parser.parse_args()
    print(rebuild(args.output, args.archive))
