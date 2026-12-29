"""Read-only SkyScope station summaries. Only a local administrator selects peers."""
import argparse
import http.client
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import threading
import time
from urllib.parse import urlsplit

from analytics import coords, number, obj, parse_aircraft, parse_stats

CONFIG = Path('/etc/skyscope1090/stations.json')
MAX_PEERS = 7
MAX_BYTES = 32768
SCHEMA = 'skyscope-station-v1'
HOUR = 3600
DAY = 24 * HOUR
HISTORY_KEYS = ('rate', 'aircraft', 'range_km', 'gain', 'strong_pct')
LIVE_KEYS = ('aircraft_at', 'stats_at', 'aircraft', 'positioned', 'adsb', 'mlat', 'mode_s',
             'range_km', 'rate', 'local_rate', 'gain', 'strong_pct', 'noise', 'signal',
             'alerts', 'cpu_c')


def station_name(value):
    if not isinstance(value, str) or not re.fullmatch(r'[\w][\w .()-]{0,47}', value.strip()):
        raise ValueError('Use a name of 1–48 letters, digits, spaces, dots, underscores, parentheses or hyphens.')
    return value.strip()


def origin(value):
    """Plain HTTP(S) origins only. No credentials, paths, query strings or redirects."""
    if not isinstance(value, str) or len(value) > 300 or not re.fullmatch(
            r'https?://(?:[a-zA-Z0-9][a-zA-Z0-9.-]*|\[[0-9A-Fa-f:]+\])(?::[0-9]{1,5})?/?', value):
        raise ValueError('Use only the SkyScope origin, such as http://receiver-b:8089')
    url = urlsplit(value)
    if not url.hostname or url.port == 0:
        raise ValueError('Invalid host or port')
    host = url.hostname.rstrip('.')
    if ':' in host:
        host = '[' + host + ']'
    port = url.port
    if port == (443 if url.scheme == 'https' else 80):
        port = None
    return url.scheme + '://' + host + (f':{port}' if port else '')


def configuration(raw):
    if not isinstance(raw, dict) or set(raw) - {'local', 'stations'}:
        raise ValueError('Expected local and stations')
    local = station_name(raw['local']) if 'local' in raw else None
    rows = raw.get('stations', [])
    if not isinstance(rows, list) or len(rows) > MAX_PEERS:
        raise ValueError(f'Use at most {MAX_PEERS} remote stations')
    names, urls, peers = {local.casefold()} if local else set(), set(), []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'name', 'url'}:
            raise ValueError('Each station needs a name and a URL')
        name, url = station_name(row['name']), origin(row['url'])
        if name.casefold() in names or url in urls:
            raise ValueError('Use a different name and URL for every station')
        names.add(name.casefold())
        urls.add(url)
        peers.append(dict(name=name, url=url))
    return dict(local=local, stations=peers)


def read_config(path):
    try:
        with path.open('rb') as stream:
            raw = stream.read(MAX_BYTES + 1)
    except FileNotFoundError:
        return configuration({})
    if len(raw) > MAX_BYTES:
        raise ValueError('Station configuration too large')
    return configuration(json.loads(raw))


def write_config(path, local, stations):
    data = configuration(dict(local=local, stations=[dict(name=n, url=u) for n, u in stations]))
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', dir=path.parent, encoding='utf-8', delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            json.dump(data, tmp, ensure_ascii=False, indent=2)
            tmp.write('\n')
            tmp.flush()
            # The systemd DynamicUser must be able to read this non-secret list.
            temp.chmod(0o644)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def recorded_day(analytics, site, end):
    """Read 24 closed UTC hours and 36 sectors, without loading heatmap cells or flights."""
    start = end - DAY
    rows = [dict.fromkeys(HISTORY_KEYS) for _ in range(24)]
    sectors = [None] * 36
    with analytics.connect() as db:
        stats = db.execute("""SELECT (ts-1-?)/3600, sum(messages) /
             nullif(sum(CASE WHEN messages IS NOT NULL THEN seconds END),0),
             avg(gain), 100.0*sum(CASE WHEN ratio_den IS NOT NULL THEN strong END)/nullif(sum(ratio_den),0)
             FROM receiver WHERE ts>? AND ts<=? GROUP BY 1""", (start, start, end))
        for index, rate, gain, pct in stats:
            rows[index].update(rate=rate, gain=gain, strong_pct=pct)
        traffic = db.execute("""SELECT (ts-?)/3600, 1.0*sum(total)/nullif(sum(samples),0), max(max_adsb)
             FROM traffic WHERE ts>=? AND ts<? GROUP BY 1""", (start, start, end))
        for index, total, distance in traffic:
            rows[index].update(aircraft=total, range_km=distance)
        if site:
            data = db.execute("""SELECT sector, max(max_km) FROM coverage
              WHERE site=? AND source='adsb' AND hour>=? AND hour<? GROUP BY sector""",
                              (site, start, end))
            for sector, distance in data:
                if 0 <= sector < 36:
                    sectors[sector] = distance
    return dict(start=start, hours=rows, sectors=sectors)


def summarize(snapshots, location, health, now):
    """Preserve zero measurements. Missing or expired intervals stay blank."""
    stats, aircraft, receiver = snapshots
    receiver = obj(receiver)
    rx = location or (receiver.get('lat'), receiver.get('lon'))
    rx = rx if coords(*rx) else None
    current = parse_stats(stats, now)
    traffic = parse_aircraft(aircraft, rx, now)
    live = dict.fromkeys(LIVE_KEYS)
    live.update(aircraft_at=number(obj(aircraft).get('now')),
                stats_at=number(obj(obj(stats).get('last1min')).get('end')))
    for key in ('aircraft_at', 'stats_at'):
        if live[key] is not None and live[key] < 0:
            live[key] = None
    if traffic:
        counts = traffic[1]
        live.update(aircraft=counts['total'], positioned=counts['positioned'], adsb=counts['adsb'],
                    mlat=counts['mlat'], mode_s=counts['mode_s'], range_km=counts['max_adsb'])
    if current:
        _, seconds, messages, accepted, strong, den, signal, noise, _, gain, _, _ = current
        live.update(rate=messages/seconds if messages is not None else None,
                    local_rate=accepted/seconds if accepted is not None else None,
                    gain=gain, strong_pct=100*strong/den if den else None, noise=noise, signal=signal)
    check = obj(health)
    checked = number(check.get('now'))
    if checked and -10 <= now-checked <= 60 and not check.get('demo'):
        live.update(alerts=len(check['active']) if isinstance(check.get('active'), list) else None,
                    cpu_c=number(obj(check.get('host')).get('cpu_c')))
    site = f'{rx[0]:.3f},{rx[1]:.3f}' if rx else None
    return dict(schema=SCHEMA, now=now, live=live, history=None), site


def clean_summary(payload):
    """Whitelist the wire format, including nested data. Never relay arbitrary peer content."""
    def clean(value):
        if value is None:
            return None
        if number(value) is None:
            raise ValueError('Invalid measurement')
        return round(value, 3)

    def fields(row, keys):
        if not isinstance(row, dict) or not row.keys() >= set(keys):
            raise ValueError('Incomplete measurements')
        return {key: clean(row[key]) for key in keys}

    if obj(payload).get('schema') != SCHEMA or number(payload.get('now')) is None:
        raise ValueError('Incompatible station')
    live = fields(payload.get('live'), LIVE_KEYS)
    if any(v is not None and v < 0 for key, v in live.items() if key not in ('noise', 'signal', 'cpu_c')):
        raise ValueError('Negative count')
    if (live['strong_pct'] or 0) > 100:
        raise ValueError('Invalid percentage')
    history = payload.get('history')
    if history is not None:
        start = number(obj(history).get('start'))
        if (start != int(payload['now']//HOUR)*HOUR-DAY or
                not isinstance(history.get('hours'), list) or len(history['hours']) != 24 or
                not isinstance(history.get('sectors'), list) or len(history['sectors']) != 36):
            raise ValueError('Invalid history')
        history = dict(start=start, hours=[fields(row, HISTORY_KEYS) for row in history['hours']],
                       sectors=[clean(v) for v in history['sectors']])
        if (any(v is not None and not 0 <= v <= 1000 for v in history['sectors']) or
                any(any(v is not None and v < 0 for v in row.values()) or
                    (row['strong_pct'] or 0) > 100 or (row['range_km'] or 0) > 1000
                    for row in history['hours'])):
            raise ValueError('Invalid historical values')
    return dict(schema=SCHEMA, now=payload['now'], live=live, history=history)


def request_station(url):
    # Origins come exclusively from the administrator's file. Fetch a fixed,
    # non-recursive endpoint, even if a station points back to this receiver.
    target = urlsplit(origin(url))
    client = http.client.HTTPSConnection if target.scheme == 'https' else http.client.HTTPConnection
    conn = client(target.hostname, target.port, timeout=3)
    try:
        conn.request('GET', '/api/station', headers={'Accept': 'application/json', 'Connection': 'close'})
        response = conn.getresponse()
        if response.status != 200:
            return ('upgrade' if response.status == 404 else 'http'), None
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            return 'invalid', None
        payload = clean_summary(json.loads(body))
        if abs(payload['now'] - time.time()) > 60:
            return 'clock', None
        return 'ok', payload
    except (OSError, http.client.HTTPException):
        return 'offline', None
    except (ValueError, TypeError, RecursionError, OverflowError):
        return 'invalid', None
    finally:
        conn.close()


class Peer:
    """One bounded, demand-driven poll per configured station, shared by viewers."""
    def __init__(self, url):
        self.url = url
        self.lock = threading.Lock()
        self.status = 'connecting'
        self.last_good = None
        self.received = None
        self.started = None
        self.busy = False

    def refresh(self):
        try:
            status, data = request_station(self.url)
        except Exception:
            status, data = 'offline', None
        with self.lock:
            self.busy = False
            self.status = status
            if data is not None:
                self.last_good = data
                self.received = time.monotonic()

    def sample(self):
        with self.lock:
            elapsed = time.monotonic() - self.started if self.started is not None else math.inf
            if not self.busy and elapsed >= 8:
                self.started = time.monotonic()
                self.busy = True
                elapsed = 0
                threading.Thread(target=self.refresh, daemon=True).start()
            status = self.status
            if self.busy and elapsed > 4:
                status = 'offline'
            if self.last_good and status == 'ok' and time.monotonic()-self.received > 25:
                status = 'connecting' if self.busy else 'offline'
            return dict(url=self.url, status=status, data=self.last_good, polling=self.busy and elapsed <= 4)


class Dashboard:
    def __init__(self, path, read, location=None):
        self.path = Path(path)
        self.read = read
        self.location = location
        self.peers = {}
        self.lock = threading.Lock()
        self.cache_key = self.history = None

    def local(self, server):
        snapshots = self.read()
        now = int(time.time())
        health = getattr(getattr(server, 'health', None), 'snapshot', None)
        result, site = summarize(snapshots, self.location, health, now)
        analytics = getattr(server, 'analytics', None)
        if analytics is not None:
            with self.lock:
                key = (now//60, site)
                if self.cache_key != key:
                    try:
                        self.history = recorded_day(analytics, site, now//HOUR*HOUR)
                    except (OSError, sqlite3.Error):
                        self.history = None
                    self.cache_key = key
                result['history'] = self.history
        return clean_summary(result)

    def overview(self, server):
        error = False
        try:
            config = read_config(self.path)
        except (ValueError, OSError, RecursionError):
            config, error = configuration({}), True
        with self.lock:
            old = self.peers
            self.peers = {r['url']: old.get(r['url']) or Peer(r['url']) for r in config['stations']}
            remotes = [dict(name=r['name'], **self.peers[r['url']].sample()) for r in config['stations']]
        local = dict(name=config['local'], url=None, status='ok', polling=False, data=self.local(server))
        return dict(now=int(time.time()), demo=False, config_error=error, stations=[local, *remotes])


def demo(now):
    """Independent synthetic examples. This path does not open databases or contact peers."""
    stations = []
    for index, name in enumerate(('North field', 'Island coast')):
        rate, aircraft, distance, gain, strong = ((744, 89, 373, 38.6, 3.8), (238, 24, 468, 32.8, 6.3))[index]
        live = dict(aircraft_at=now-1, stats_at=now-18, aircraft=aircraft, positioned=aircraft-2,
                    adsb=aircraft-4, mlat=3, mode_s=1, range_km=distance, rate=rate,
                    local_rate=rate-17, gain=gain, strong_pct=strong, noise=-34.7+index,
                    signal=-12.3+index, alerts=index, cpu_c=49.3+index*4)
        start = now//HOUR*HOUR-DAY
        hours = []
        for i in range(24):
            phase = (start//HOUR+i-index*2) % 24
            busy = .58+.33*math.sin((phase-7)*math.pi/12)+.08*math.sin(phase*1.63+index)
            hours.append(dict(rate=rate*busy, aircraft=aircraft*busy, range_km=distance*(.72+.37*busy),
                              gain=gain+1.5*math.cos(phase), strong_pct=strong*(.4+busy)))
        sectors = [distance*(.74+.17*math.sin(i*.35+index*2)+.1*math.cos(i*1.8)) for i in range(36)]
        data = clean_summary(dict(schema=SCHEMA, now=now, live=live,
                                  history=dict(start=start, hours=hours, sectors=sectors)))
        stations.append(dict(name=name, url=None, status='ok', polling=False, data=data))
    return dict(now=now, demo=True, config_error=False, stations=stations)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Replace the local SkyScope dashboard station list.')
    parser.add_argument('--file', type=Path, default=CONFIG)
    parser.add_argument('--local', required=True, help='Display name of this receiver')
    parser.add_argument('--station', action='append', nargs=2, default=[], metavar=('NAME', 'ORIGIN'))
    args = parser.parse_args()
    try:
        write_config(args.file, args.local, args.station)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print('Saved station list. Refresh Stations in SkyScope. No service restart required.')
