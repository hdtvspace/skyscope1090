"""Read-only, on-device aircraft and callsign lookups. No network access."""
from contextlib import closing, nullcontext
from datetime import datetime, timezone
import re
import sqlite3
from standing_data import connect_readonly


def code(value):
    return str(value or '').strip().upper()


# Community-reported individual airframes. Exact ICAO24 only (never a callsign).
# User-supplied identity details and individually verified address associations.
# Provenance and maintenance rules: THIRD_PARTY_NOTICES.md.
REFERENCE = {
    '394C6C': ('F-GTDM', 'C206', 'Cessna', 'U206F Stationair', '1974', 'U206-02340', '1'),
    '3472CA': ('EC-NUV', 'P208', 'Tecnam', 'P2008JC MkII', '2021', '1223', '1'),
    '34334A': ('EC-GHS', 'P68', 'Partenavia', 'P.68 Observer', '1985', '329-20/OB', '2'),
    '398268': ('F-HATI', 'PIVI', 'Pipistrel', 'Explorer (Virus SW 121A)', '2022', 'VSW121A0128', '1'),
}


def type_code(value):
    value = code(value)
    return value if re.fullmatch('[A-Z0-9]{2,5}', value) and value not in ('ZZZZ', 'UNKN') else ''


def registration(value):
    value = code(value)
    return value if value not in ('UNKNOWN', 'UNKN', 'N/A', '-', '?') else ''


def conflict(typ, reg, row):
    other_type, other_reg = type_code(row.get('type')), registration(row.get('reg'))
    return bool((typ and other_type and typ != other_type) or
                (reg and other_reg and reg != other_reg))


def resolve_identity(db, plane):
    """Decoder first, compatible VRS row second, curated gap-fill last."""
    ident = code(plane.get('hex'))
    typ, reg = type_code(plane.get('t')), registration(plane.get('r'))
    if not re.fullmatch('[A-F0-9]{6}', ident):
        return typ, reg, {}, False, False
    row = db.execute('SELECT * FROM aircraft WHERE hex=?', (ident,)).fetchone() if db else None
    aircraft = dict(row) if row else {}
    if conflict(typ, reg, aircraft):
        return typ, reg, {}, False, True
    typ, reg = typ or type_code(aircraft.get('type')), reg or registration(aircraft.get('reg'))
    entry = REFERENCE.get(ident)
    reference = False
    if entry:
        fallback = dict(zip(('reg', 'type', 'maker', 'model', 'year', 'serial', 'engines'), entry))
        if not conflict(typ, reg, fallback):
            aircraft['identity_reference'] = not (typ and reg)
            # Do not mix the serial or model of a different receiver target.
            for field, value in fallback.items():
                if not aircraft.get(field):
                    aircraft[field] = value
                    reference = True
            typ, reg = typ or fallback['type'], reg or fallback['reg']
    return typ, reg, aircraft, reference, False


def enrich_snapshot(path, snapshot):
    """An enriched UI copy; never rewrite or replace the raw decoder endpoint."""
    planes = snapshot.get('aircraft')
    if not isinstance(planes, list):
        raise ValueError('Missing aircraft list')

    def enrich(db):
        result = []
        for plane in planes:
            if not isinstance(plane, dict) or (type_code(plane.get('t')) and registration(plane.get('r'))):
                result.append(plane)
                continue
            typ, reg, identity, _, mismatch = resolve_identity(db, plane)
            if mismatch:
                result.append(plane)
                continue
            additions = {}
            if typ and not type_code(plane.get('t')):
                additions['t'] = typ
            if reg and not registration(plane.get('r')):
                additions['r'] = reg
            if additions:
                additions['identity_source'] = 'reference' if identity.get('identity_reference') else 'vrs'
            result.append(dict(plane, **additions) if additions else plane)
        return dict(snapshot, aircraft=result)

    if path and path.is_file():
        try:
            with closing(connect_readonly(path)) as db:
                return enrich(db)
        except (OSError, sqlite3.Error):
            # Live traffic and the shipped reference remain usable while a bulk
            # cache is absent, updating or damaged.
            pass
    return enrich(None)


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
    with (closing(connect_readonly(path)) if path else nullcontext(None)) as db:
        data = {'hex': ident, 'flight': flight}
        if db:
            meta = db.execute('SELECT updated,airports_extra FROM metadata').fetchone()
            data.update(updated=meta['updated'], extra=bool(meta['airports_extra']))
        typ, reg, aircraft, reference, mismatch = resolve_identity(db, plane)
        if mismatch:
            data['conflict'] = True
        models = db.execute('SELECT * FROM models WHERE type=?', (typ,)).fetchall() if db and typ else []
        # A type designator can cover multiple variants. Never pick an arbitrary one.
        maker = aircraft.get('maker') or consensus(models, 'maker')
        model = aircraft.get('model') or consensus(models, 'model')
        year = aircraft.get('year')
        if not year or not year.isdigit() or len(year) != 4 or not 1900 <= int(year) <= datetime.now(timezone.utc).year:
            year = None
        engine = consensus(models, 'engine')
        engine_name = {'P': 'Piston', 'J': 'Jet', 'T': 'Turboprop', 'E': 'Electric', 'R': 'Rocket'}.get(engine)
        if engine == 'T' and consensus(models, 'species') == 'H':
            engine_name = 'Turboshaft'
        engines = consensus(models, 'engines')
        if reference:
            data.update(reference=True, serial=aircraft.get('serial'), category='General aviation')
            engines, engine_name = engines or aircraft.get('engines'), engine_name or 'Piston'
        # These individual GA aircraft have no verified scheduled route. A
        # school, registration or reused callsign is not evidence of a destination.
        route = {'status': 'general-aviation'} if reference else route_info(db, flight, reg) if db else {'status': 'unknown'}
        data.update(type=typ, registration=reg, maker=maker, model=model, year=year,
                    engines=engines, engine=engine_name, route=route)
        if db and aircraft.get('airline'):
            airline = db.execute('SELECT name FROM airlines WHERE code=?', (aircraft['airline'],)).fetchone()
            if airline:
                data['operator'] = airline['name']
        return data
