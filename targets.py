"""Ground targets shared by live lookups, receiver statistics and history."""


_VEHICLES = {'GND': 'Ground vehicle', 'EMER': 'Airport emergency vehicle',
             'SERV': 'Airport service vehicle'}
_CATEGORIES = {'C1': 'EMER', 'C2': 'SERV'}
_OBSTACLES = ('C3', 'C4', 'C5')


def _code(value):
    return str(value or '').strip().upper()


def fixed_station(target):
    return any(_code(target.get(field)) == '7777XCAN' for field in ('flight', 'r'))


def vehicle_name(target, resolved_type=''):
    """Prefer the ADS-B category, then the decoder or compatible database type."""
    if fixed_station(target):
        return ''
    category = _code(target.get('category'))
    if category in _OBSTACLES:
        return ''
    typ = _CATEGORIES.get(category) or _code(resolved_type or target.get('t'))
    return _VEHICLES.get(typ, '')


def non_aircraft(target):
    # A runway position or alt_baro="ground" is also normal for aircraft.
    category = _code(target.get('category'))
    return (fixed_station(target) or category in _CATEGORIES or category in _OBSTACLES
            or _code(target.get('t')) in _VEHICLES)
