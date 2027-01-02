"""Read-only, on-device aircraft and callsign lookups. No network access."""
from contextlib import closing, nullcontext
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
from standing_data import connect_readonly
from mictronics_data import cache_path, optional_cache, metadata
from targets import non_aircraft, vehicle_name


def code(value):
    return str(value or '').strip().upper()


# Shared with the map and replay. Type designators describe families, never an
# individual airframe. Keep the supplement separate from replaceable VRS caches.
with (Path(__file__).resolve().parent / 'web' / 'aircraft-types.json').open(encoding='utf-8') as stream:
    FAMILIES = {key: row for row in json.load(stream) for key in row['codes'].split()}

# A tracking label on a disputed transponder is not a verified registration.
# Do not propagate this association into history, watch lists or type statistics.
DISPUTED = {'3D55A8': 'D-FERO'}
# Static reference only. Never feed an ID match into resolve_identity or enrichment.
with (Path(__file__).resolve().parent / 'web' / 'flight-ids.json').open(encoding='utf-8') as stream:
    FLIGHT_IDS = json.load(stream)

ID_RULES = [(re.compile(re.escape(row['id']).replace(r'\-', '-?') +
                        FLIGHT_IDS['patterns'][row['match']]), row)
            for row in sorted(FLIGHT_IDS['entries'], key=lambda item: item['match'] != 'exact')]


def flight_id_reference(flight, reg, typ, description, category):
    """Match the whole ID. Radio names are for reference only."""
    flight = code(flight)
    if flight == 'HBAL AERO':
        flight = 'HBALAERO'
    if len(flight) > 8:
        return None
    # Some decoders supply a balloon registration without a flight ID.
    value = flight or reg
    for pattern, row in ID_RULES:
        if not pattern.fullmatch(value):
            continue
        if typ and row.get('types') and typ not in row['types']:
            return None
        if row['source'] in ('de', 'fi', 'ch'):
            if reg and not pattern.fullmatch(reg):
                return None
            # A bare word like DOVER is too weak to imply a D-O registration.
            if row['id'] == 'D-O' and '-' not in value and not reg and typ != 'BALL' and category != 'B2':
                return None
        elif not flight or flight == reg.replace('-', ''):
            return None
        if row['group'] == 'Balloons':
            if category not in ('', 'A0', 'B0', 'B2', 'C0') and typ != 'BALL':
                return None
            if description and not typ and not re.search(r'\b(BALL|BALLOON|UNKNOWN|UNKN|N/A)\b', description, re.I):
                return None
        elif row['group'] == 'Helicopters':
            # CHX is a service callsign. A station can dispatch a substitute.
            if typ and FAMILIES.get(typ, {}).get('role') != 'Helicopter':
                return None
            if not typ and category not in ('', 'A0', 'B0', 'C0', 'A7'):
                return None
            if not typ and re.fullmatch(r'[LAGST][1-8][JPT]', description):
                return None
        elif row['group'] == 'Drones':
            if not typ and category not in ('', 'A0', 'B0', 'B6', 'C0'):
                return None
            if row['source'] == 'reported' and (reg or code(description) not in
                    ('', 'UNKNOWN', 'AIRCRAFT TYPE UNKNOWN', 'N/A', typ)):
                return None
        return row
    return None


# Community-reported individual airframes. Exact ICAO24 only (never a callsign).
# User-supplied identity details and individually verified address associations.
# Provenance and maintenance rules: THIRD_PARTY_NOTICES.md.
REFERENCE = {
    '3D1A9F': ('D-EIIH', 'C172', 'Reims-Cessna', 'F172M Skyhawk', None, None, '1'),
    '394C6C': ('F-GTDM', 'C206', 'Cessna', 'U206F Stationair', '1974', 'U206-02340', '1'),
    '3472CA': ('EC-NUV', 'P208', 'Tecnam', 'P2008JC MkII', '2021', '1223', '1'),
    '34334A': ('EC-GHS', 'P68', 'Partenavia', 'P.68 Observer', '1985', '329-20/OB', '2'),
    '398268': ('F-HATI', 'PIVI', 'Pipistrel', 'Explorer (Virus SW 121A)', '2022', 'VSW121A0128', '1'),
}

# The callsigns in the reports are illustrative only; aircraft assignments change.
PASSENGER_REFERENCE = {
    '4AC9EB': ('SE-ROK', 'A20N', 'Airbus', 'A320-251N', '2019', '09451', '2'),
    '4ACA07': ('SE-RPG', 'B738', 'Boeing', '737-8JP', '2016', '42077', '2'),
}

# Community reports without a verified model. A German UL registration does
# not establish the narrower ICAO ULAC designator, engine or manufacturer.
UL_REPORTS = {
    '3FFD71': ('D-MMLW', 'Meine Liebe Wa Wa!'),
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


def resolve_identity(db, plane, secondary=None):
    """Decoder first, compatible VRS and local references, then Mictronics gap-fill."""
    ident = code(plane.get('hex'))
    typ, reg = type_code(plane.get('t')), registration(plane.get('r'))
    if ident in DISPUTED:
        return typ, reg, {}, False, True
    if not re.fullmatch('[A-F0-9]{6}', ident):
        return typ, reg, {}, False, False
    row = db.execute('SELECT * FROM aircraft WHERE hex=?', (ident,)).fetchone() if db else None
    aircraft = dict(row) if row else {}
    if conflict(typ, reg, aircraft):
        return typ, reg, {}, False, True
    typ, reg = typ or type_code(aircraft.get('type')), reg or registration(aircraft.get('reg'))
    entry = REFERENCE.get(ident) or PASSENGER_REFERENCE.get(ident)
    reference = False
    if entry:
        fallback = dict(zip(('reg', 'type', 'maker', 'model', 'year', 'serial', 'engines'), entry))
        if not conflict(typ, reg, fallback):
            aircraft['identity_reference'] = not (typ and reg)
            # Do not mix the serial or model of a different receiver target.
            for field, value in fallback.items():
                if value and not aircraft.get(field):
                    aircraft[field] = value
                    reference = True
            typ, reg = typ or fallback['type'], reg or fallback['reg']
    if secondary:
        try:
            row = secondary.execute('SELECT reg,type,description FROM aircraft WHERE hex=?', (ident,)).fetchone()
        except sqlite3.Error:
            row = None
        if row and not conflict(typ, reg, dict(row)):
            found = dict(row)
            new_type, new_reg = type_code(found['type']), registration(found['reg'])
            if (not typ and new_type) or (not reg and new_reg):
                aircraft['identity_mictronics'] = True
                aircraft['mictronics'] = True
                typ, reg = typ or new_type, reg or new_reg
            if (new_type and typ == new_type and found['description']
                    and not aircraft.get('model')):
                aircraft['model'] = found['description']
                aircraft['mictronics'] = True
    # Apply reports last, after both databases. Do not mix a nickname with
    # another registration or silently assign a type to the logbook.
    report = UL_REPORTS.get(ident)
    if (report and not non_aircraft(plane) and typ in ('', 'ULAC')
            and code(plane.get('category')) in ('', 'A0', 'A1', 'B0', 'B4', 'C0')
            and not any(re.fullmatch(r'[HAGST][1-8][JPT]|L[2-8][JPT]|L1J', code(label))
                        for label in (plane.get('desc'), plane.get('model'), aircraft.get('model')))):
        reported_reg, nickname = report
        compact = reported_reg.replace('-', '')
        flight = code(plane.get('flight'))
        different_reg = re.fullmatch(r'D-?M[A-Z]{3}', flight) and flight.replace('-', '') != compact
        if not different_reg and reg in ('', reported_reg, compact):
            if not reg:
                reg = reported_reg
                aircraft['identity_reference'] = True
            aircraft['reported_nickname'] = nickname
    return typ, reg, aircraft, reference, False


def enrich_snapshot(path, snapshot):
    """An enriched UI copy; never rewrite or replace the raw decoder endpoint."""
    planes = snapshot.get('aircraft')
    if not isinstance(planes, list):
        raise ValueError('Missing aircraft list')

    def enrich(db, secondary):
        result = []
        for plane in planes:
            if isinstance(plane, dict) and code(plane.get('hex')) in DISPUTED:
                result.append(dict(plane, disputed_label=DISPUTED[code(plane['hex'])]))
                continue
            if not isinstance(plane, dict) or (type_code(plane.get('t')) and registration(plane.get('r'))
                                               and code(plane.get('hex')) not in UL_REPORTS):
                result.append(plane)
                continue
            typ, reg, identity, _, mismatch = resolve_identity(db, plane, secondary)
            if mismatch:
                result.append(plane)
                continue
            additions = {}
            if typ and not type_code(plane.get('t')):
                additions['t'] = typ
            if reg and not registration(plane.get('r')):
                additions['r'] = reg
            if additions:
                additions['identity_source'] = ('mictronics' if identity.get('identity_mictronics') else
                                                'reference' if identity.get('identity_reference') else 'vrs')
            if identity.get('reported_nickname'):
                additions['reported_nickname'] = identity['reported_nickname']
            result.append(dict(plane, **additions) if additions else plane)
        return dict(snapshot, aircraft=result)

    with optional_cache(cache_path(path) if path else None) as secondary:
        if path and path.is_file():
            try:
                with closing(connect_readonly(path)) as db:
                    return enrich(db, secondary)
            except (OSError, sqlite3.Error):
                # Live traffic and supplemental data remain usable.
                pass
        return enrich(None, secondary)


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


def lookup(path, plane, *, secondary_path=None):
    ident, flight = code(plane.get('hex')), code(plane.get('flight'))
    extra = secondary_path or (cache_path(path) if path else None)
    with (closing(connect_readonly(path)) if path and path.is_file() else nullcontext(None)) as db, optional_cache(extra) as secondary:
        data = {'hex': ident, 'flight': flight}
        if db:
            meta = db.execute('SELECT updated,airports_extra FROM metadata').fetchone()
            data.update(updated=meta['updated'], extra=bool(meta['airports_extra']))
        typ, reg, aircraft, reference, mismatch = resolve_identity(db, plane, secondary)
        if mismatch:
            data['conflict'] = True
        if ident in DISPUTED:
            label = DISPUTED[ident]
            data['identity_warning'] = (f'{ident} · reported as {label} · possible transponder error. '
                                        'The aircraft identity is unverified.')
            if flight in ('DEIIH', 'D-EIIH'):
                data['identity_warning'] += ' DEIIH resembles D-EIIH (3D1A9F), a different address.'
        if ident == '3D1A9F' and not mismatch and (typ, reg) == ('C172', 'D-EIIH'):
            data['club'] = 'Itzehoer Luftsportverein · Itzehoe (EDHF)'
        family = FAMILIES.get(typ)
        if family:
            data['family'] = family['name']
            if family['role']:
                data['category'] = family['role']
        if aircraft.get('mictronics'):
            data.update(mictronics=True, mictronics_updated=metadata(secondary))
        vehicle = vehicle_name(plane, typ)
        if vehicle:
            data.update(type=typ, registration=reg, family=vehicle, category='Ground vehicle',
                        model=vehicle, route={'status': 'ground'})
            return data
        models = db.execute('SELECT * FROM models WHERE type=?', (typ,)).fetchall() if db and typ else []
        # A type designator can cover multiple variants. Never pick an arbitrary one.
        maker = aircraft.get('maker') or consensus(models, 'maker')
        model = aircraft.get('model') or consensus(models, 'model')
        # A type-table label like "31" is not an individual airframe record.
        if model and not aircraft.get('model'):
            data['model_from_type'] = True
        year = aircraft.get('year')
        if not year or not year.isdigit() or len(year) != 4 or not 1900 <= int(year) <= datetime.now(timezone.utc).year:
            year = None
        engine = consensus(models, 'engine')
        engine_name = {'P': 'Piston', 'J': 'Jet', 'T': 'Turboprop', 'E': 'Electric', 'R': 'Rocket'}.get(engine)
        if engine == 'T' and consensus(models, 'species') == 'H':
            engine_name = 'Turboshaft'
        engines = consensus(models, 'engines')
        if reference:
            data.update(reference=True, serial=aircraft.get('serial'),
                        category='General aviation' if ident in REFERENCE else 'Passenger')
            engines, engine_name = engines or aircraft.get('engines'), engine_name or ('Piston' if ident in REFERENCE else 'Jet')
        if aircraft.get('reported_nickname'):
            data.update(reported_nickname=aircraft['reported_nickname'], category='Ultralight',
                        family='Ultralight aircraft')
        # These individual GA aircraft have no verified scheduled route. A
        # school, registration or reused callsign is not evidence of a destination.
        if ident in DISPUTED:
            route = {'status': 'disputed'}
        elif (reference and ident in REFERENCE) or aircraft.get('reported_nickname'):
            route = {'status': 'general-aviation'}
        else:
            route = route_info(db, flight, reg) if db else {'status': 'unknown'}
            if not mismatch and route['status'] == 'unknown':
                description = plane.get('desc') or plane.get('model') or aircraft.get('model')
                entry = flight_id_reference(flight, reg, typ, code(description), code(plane.get('category')))
                if entry and not ((route.get('airline') or aircraft.get('airline')) and entry['source'] not in ('faa', 'drf')):
                    data['flight_id'] = entry['id']
                    if entry['source'] == 'reported':
                        data['callsign_hint'] = entry['label'] + ' · Unverified callsign match.'
        data.update(type=typ, registration=reg, maker=maker, model=model, year=year,
                    engines=engines, engine=engine_name, route=route)
        if db and aircraft.get('airline'):
            airline = db.execute('SELECT name FROM airlines WHERE code=?', (aircraft['airline'],)).fetchone()
            if airline:
                data['operator'] = airline['name']
        return data
