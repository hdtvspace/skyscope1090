"""Read-only, bounded host probes. Never return logs, paths or service arguments."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

from analytics import number, nonnegative, obj

DECODERS = ('readsb', 'dump1090-fa')
FEEDERS = ('wingbits', 'piaware', 'fr24feed', 'rbfeeder', 'adsbexchange-feed',
           'adsbfi-feed', 'adsblol-feed', 'airplanes-feed', 'pfclient', 'opensky-feeder')
MLAT = ('adsbexchange-mlat', 'adsbfi-mlat', 'adsblol-mlat', 'airplanes-mlat', 'mlat-client')
UNITS = DECODERS + FEEDERS + MLAT + ('chrony', 'chronyd')
MAX_MLAT_AGE = 1200
EXPORT = Path('/run/skyscope1090-mlat.json')
HEALTH_EXPORT = Path('/run/skyscope1090-probes/status.json')
MAX_UNIT_AGE = 150
STATES = ('active', 'inactive', 'activating', 'deactivating', 'failed', 'reloading', 'refreshing')


def command(*args, errors=None):
    """Keep useful partial output. Only fixed diagnostic codes can leave this function."""
    try:
        # Never pass notification credentials or other server settings to helpers.
        result = subprocess.run(args, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE if errors is not None else subprocess.DEVNULL,
                                timeout=3, encoding='utf-8', errors='replace',
                                env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LC_ALL': 'C'})
        if errors is not None and result.returncode:
            message = (result.stderr or '').lower()
            if any(s in message for s in ('access denied', 'permission denied', 'not permitted')):
                errors.append('denied')
            elif 'not been booted with systemd' in message:
                errors.append('no-systemd')
            elif 'bus' in message:
                errors.append('bus')
            else:
                errors.append('failed')
        return result.stdout if result.returncode == 0 or args[0] == 'systemctl' else ''
    except FileNotFoundError:
        reason = 'missing'
    except PermissionError:
        reason = 'denied'
    except subprocess.TimeoutExpired:
        reason = 'timeout'
    except (OSError, subprocess.SubprocessError):
        reason = 'failed'
    if errors is not None:
        errors.append(reason)
    return ''


def read_text(path, size=65536):
    try:
        with Path(path).open(encoding='utf-8') as f:
            return f.read(size)
    except (OSError, UnicodeError):
        return ''


def host_stats(directory):
    data = dict(cpu_c=None, ram_pct=None, disk_pct=None, free_gib=None, uptime=None)
    try:
        t = int(read_text('/sys/class/thermal/thermal_zone0/temp')) / 1000
        if -40 <= t <= 150:
            data['cpu_c'] = round(t, 1)
    except (ValueError, OverflowError):
        pass
    mem = dict(re.findall(r'^(MemTotal|MemAvailable):\s+(\d+)', read_text('/proc/meminfo'), re.M))
    if int(mem.get('MemTotal', 0)) > 0 and 'MemAvailable' in mem:
        data['ram_pct'] = round(max(0, 100*(1-int(mem['MemAvailable'])/int(mem['MemTotal']))), 1)
    try:
        disk = shutil.disk_usage(directory)
        data['disk_pct'] = round(100*disk.used/(disk.used+disk.free), 1)
        data['free_gib'] = round(disk.free/2**30, 2)
    except (OSError, ZeroDivisionError):
        pass
    try:
        data['uptime'] = int(float(read_text('/proc/uptime').split()[0]))
    except (IndexError, ValueError, OverflowError):
        pass
    return data


def service_probe():
    """Query only supported unit names. Never assume a missing unit is stopped."""
    names = [name+'.service' for name in UNITS]
    errors = []
    text = command('systemctl', '--system', 'show', '--no-pager', '--property=Id',
                   '--property=LoadState', '--property=ActiveState', *names, errors=errors)
    result = {}
    def add(unit, load, status):
        if unit in names and load == 'loaded':
            result[unit.removesuffix('.service')] = status if status in STATES else 'unknown'

    fields = {}
    for line in text.splitlines() + ['']:
        key, _, value = line.strip().partition('=')
        # Some systemctl versions omit blank lines between property records.
        if not key or key in fields:
            add(fields.get('Id'), fields.get('LoadState'), fields.get('ActiveState'))
            fields = {}
        if key in ('Id', 'LoadState', 'ActiveState'):
            fields[key] = value
    if result:
        return result, 'show'
    if errors and errors[-1] in ('missing', 'no-systemd'):
        return {}, errors[-1]

    # A missing optional unit can break a batch show. list-units returns the
    # loaded subset in one call, with UNIT LOAD ACTIVE as its first columns.
    errors.clear()
    listing = command('systemctl', '--system', 'list-units', '--all', '--plain', '--full',
                      '--no-legend', '--no-pager', *names, errors=errors)
    for line in listing.splitlines():
        columns = line.split(None, 3)
        if len(columns) >= 3:
            add(*columns[:3])
    if result:
        return result, 'list-units'
    return {}, errors[-1] if errors else 'no-units'


def clock(text):
    """Signed system clock error relative to chrony's estimate, in milliseconds."""
    match = re.search(r'^System time\s*:\s*([\d.]+) seconds (fast|slow)', text, re.M)
    leap = re.search(r'^Leap status\s*:\s*(.+)$', text, re.M)
    offset = synced = None
    if match:
        try:
            offset = number(round(float(match[1]) * (1000 if match[2] == 'fast' else -1000), 3))
        except ValueError:
            pass
    if leap and leap[1].strip() in ('Normal', 'Insert second', 'Delete second', 'Not synchronised'):
        synced = leap[1].strip() != 'Not synchronised'
    return dict(offset_ms=offset, synced=synced)


def mlat_sample(row, now):
    row = obj(row)
    stamp = number(row.get('now'))
    if stamp is None or not -10 <= now-stamp <= MAX_MLAT_AGE:
        return None
    peers = nonnegative(row.get('peer_count'))
    bad = nonnegative(row.get('bad_sync_timeout'))
    outliers = nonnegative(row.get('outlier_percent'))
    if peers is None or int(peers) != peers or peers > 100000:
        return None
    return dict(now=int(stamp), peer_count=int(peers), bad_sync_timeout=bad,
                outlier_percent=outliers if outliers is not None and outliers <= 100 else None)


def journal_samples(now):
    flags = [x for unit in MLAT for x in ('-u', unit+'.service')]
    result = {}
    # Only the standard, numeric mlat-client statistics line is accepted.
    lines = command('journalctl', '-q', '--no-pager', '--since', '20 minutes ago', '-n', '120',
                    '-o', 'json', '--output-fields=_SYSTEMD_UNIT,MESSAGE', *flags)
    for line in lines.splitlines():
        try:
            raw = json.loads(line)
            name = raw['_SYSTEMD_UNIT'].removesuffix('.service')
            if name not in MLAT:
                continue
            fields = re.findall(r'\b(peer_count|outlier_percent|bad_sync_timeout):\s*(\d+(?:\.\d+)?)',
                                raw['MESSAGE'])
            sample = mlat_sample(dict({k: float(v) for k, v in fields},
                                      now=int(raw['__REALTIME_TIMESTAMP'])/1e6), now)
            if sample and sample['now'] >= result.get(name, {}).get('now', 0):
                result[name] = sample
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
            continue
    return result


def read_json(path):
    try:
        return obj(json.loads(read_text(path)))
    except (ValueError, RecursionError):
        return {}


def mlat_status(units, now, helper=None):
    result = {}
    exported = read_json(EXPORT)
    for name in MLAT:
        row = read_json(Path('/run')/name/'stats.json')
        samples = [mlat_sample(source, now) for source in (row, exported.get(name), obj(helper).get(name))]
        if any(samples):
            result[name] = max(filter(None, samples), key=lambda x: x['now'])
    if any(u in units and u not in result for u in MLAT):
        for name, row in journal_samples(now).items():
            if row['now'] > result.get(name, {}).get('now', 0):
                result[name] = row
    return result


def exported_units(snapshot, now):
    stamp = number(snapshot.get('now'))
    if stamp is None or not 0 <= now-stamp <= MAX_UNIT_AGE:
        return {}, None
    units = {name: status for name, status in obj(snapshot.get('units')).items()
             if name in UNITS and status in STATES}
    return units, stamp


def sync_state(row):
    if (row['bad_sync_timeout'] or 0) > 0:
        return 'bad sync'
    if row['peer_count'] == 0:
        return 'no peers'
    return 'synced' if row['bad_sync_timeout'] == 0 else 'peers only'


class Probes:
    def __init__(self, directory):
        self.directory = directory
        self.last = None
        self.units = {}
        self.source = None
        self.service_time = None
        self.samples = {}
        self.chrony = clock('')

    def read(self, now):
        expired = self.source == 'helper' and not 0 <= now-self.service_time <= MAX_UNIT_AGE
        if self.last is None or not 0 <= now-self.last < 60 or expired:
            self.units, self.source = service_probe()
            self.service_time = now
            snapshot = read_json(HEALTH_EXPORT)
            if not self.units:
                units, stamp = exported_units(snapshot, now)
                if units:
                    self.units, self.source, self.service_time = units, 'helper', stamp
            self.samples = mlat_status(self.units, now, snapshot.get('mlat'))
            self.chrony = clock(command('chronyc', '-n', 'tracking'))
            self.last = now
        rows = []
        for name in UNITS:
            sample = mlat_sample(self.samples.get(name), now)
            if name not in self.units and not sample:
                continue
            group = 'MLAT' if name in MLAT else 'Decoder' if name in DECODERS else (
                'Feeder' if name in FEEDERS else 'Clock')
            detail = dict(**sample, sync=sync_state(sample)) if sample else None
            rows.append(dict(name=name, group=group, status=self.units.get(name, 'unknown'), mlat=detail))
        return dict(host=host_stats(self.directory), services=rows, clock=self.chrony, probe_time=self.last,
                    service_source=self.source, service_time=self.service_time)


def write_export(now, include_units):
    """Write only fixed unit states and parsed MLAT numbers to a root-owned directory."""
    target, payload = EXPORT, journal_samples(now)
    if include_units:
        target = HEALTH_EXPORT
        payload = dict(now=now, units=service_probe()[0], mlat=payload)
    with tempfile.NamedTemporaryFile('w', dir=target.parent, delete=False) as out:
        json.dump(payload, out, allow_nan=False)
    os.chmod(out.name, 0o644)
    os.replace(out.name, target)


if __name__ == '__main__':
    import sys
    if sys.argv[1:] not in (['--export-mlat'], ['--export-health']) or os.geteuid() != 0:
        sys.exit('Usage as root: python3 health_probes.py --export-mlat or --export-health')
    write_export(int(time.time()), sys.argv[1] == '--export-health')
