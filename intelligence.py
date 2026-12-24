"""Read-only, on-device aircraft and callsign lookups. No network access."""
from contextlib import closing
from datetime import datetime, timezone
import re
from standing_data import connect_readonly


def code(value):
    return str(value or '').strip().upper()


def normalize_call(flight):
    """Split a VRS schema-01 callsign, retaining significant zeros and suffixes."""
    match = re.fullmatch(r'([A-Z]{2,3}|[A-Z][0-9]|[0-9][A-Z])([0-9]+)([A-Z]{0,2})', code(flight))
    if not match:
        return None
    prefix, digits, suffix = match.groups()
    number = (digits.lstrip('0') or '0') + suffix
    return (prefix, number) if len(number) <= 4 else None


def route_info(db, flight, reg):
    unknown = {'status': 'unknown'}
    parts = normalize_call(flight)
    if not parts or (reg and code(flight) == re.sub('[^A-Z0-9]', '', reg)):
        return unknown
    prefix, number = parts
    if len(prefix) == 2:
        # IATA airline codes may be shared. US registrations can also resemble one.
        if re.fullmatch('N[0-9]{1,5}[A-Z]{0,2}', code(flight)):
            return unknown
        aliases = db.execute('SELECT code FROM airlines WHERE iata=?', (prefix,)).fetchall()
        if len(aliases) > 1:
            return {'status': 'ambiguous'}
        if not aliases:
            return unknown
        prefix = aliases[0]['code']
    call = prefix + number
    route = db.execute('SELECT airline,stops FROM routes WHERE call=?', (call,)).fetchone()
    airline = db.execute('SELECT name FROM airlines WHERE code=?',
                         (route['airline'] if route else prefix,)).fetchone()
    result = {'status': 'unknown', 'airline': airline['name'] if airline else None, 'call': call}
    if not route:
        return result
    if not route['stops']:
        return {'status': 'ambiguous'}
    stops = []
    for key in route['stops'].split('-'):
        airport = db.execute('SELECT * FROM airports WHERE code=?', (key,)).fetchone()
        stops.append(dict(airport) if airport else {'code': key})
    return dict(result, status='probable', stops=stops)


def consensus(rows, field):
    values = {row[field] for row in rows}
    return values.pop() if len(values) == 1 else ''


def lookup(path, plane):
    ident, flight = code(plane.get('hex')), code(plane.get('flight'))
    typ, reg = code(plane.get('t')), code(plane.get('r'))
    with closing(connect_readonly(path)) as db:
        meta = db.execute('SELECT updated,airports_extra FROM metadata').fetchone()
        data = {'hex': ident, 'flight': flight, 'updated': meta['updated'],
                'extra': bool(meta['airports_extra'])}
        aircraft = None
        if re.fullmatch('[A-F0-9]{6}', ident):
            aircraft = db.execute('SELECT * FROM aircraft WHERE hex=?', (ident,)).fetchone()
        if aircraft:
            if ((typ and aircraft['type'] and typ != aircraft['type']) or
                    (reg and aircraft['reg'] and reg != code(aircraft['reg']))):
                aircraft = None
                data['conflict'] = True
            else:
                typ, reg = typ or aircraft['type'], reg or aircraft['reg']
        models = db.execute('SELECT * FROM models WHERE type=?', (typ,)).fetchall() if typ else []
        # A type designator can cover multiple variants. Never pick an arbitrary one.
        maker = (aircraft and aircraft['maker']) or consensus(models, 'maker')
        model = (aircraft and aircraft['model']) or consensus(models, 'model')
        year = aircraft and aircraft['year']
        if not year or not year.isdigit() or len(year) != 4 or not 1900 <= int(year) <= datetime.now(timezone.utc).year:
            year = None
        engine = consensus(models, 'engine')
        engine_name = {'P': 'Piston', 'J': 'Jet', 'T': 'Turboprop', 'E': 'Electric', 'R': 'Rocket'}.get(engine)
        if engine == 'T' and consensus(models, 'species') == 'H':
            engine_name = 'Turboshaft'
        data.update(type=typ, registration=reg, maker=maker, model=model, year=year,
                    engines=consensus(models, 'engines'), engine=engine_name,
                    route=route_info(db, flight, reg))
        if aircraft and aircraft['airline']:
            airline = db.execute('SELECT name FROM airlines WHERE code=?', (aircraft['airline'],)).fetchone()
            if airline:
                data['operator'] = airline['name']
        return data
