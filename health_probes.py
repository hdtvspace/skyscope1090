"""Read-only, bounded host probes. Never return logs, paths or service arguments."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time

from analytics import number, nonnegative, obj

DECODERS = ('readsb', 'dump1090-fa')
FEEDERS = ('wingbits', 'piaware', 'fr24feed', 'rbfeeder', 'adsbexchange-feed',
           'adsbfi-feed', 'adsblol-feed', 'airplanes-feed', 'pfclient', 'opensky-feeder')
MLAT = ('adsbexchange-mlat', 'adsbfi-mlat', 'adsblol-mlat', 'airplanes-mlat', 'mlat-client')
UNITS = DECODERS + FEEDERS + MLAT + ('chrony', 'chronyd')
MAX_MLAT_AGE = 1200
EXPORT = Path('/run/skyscope1090-mlat.json')


def command(*args):
    try:
        # Never pass notification credentials or other server settings to helpers.
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=3, encoding='utf-8', errors='replace',
                                env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LC_ALL': 'C'})
        return result.stdout if result.returncode == 0 or args[0] == 'systemctl' else ''
    except (OSError, subprocess.SubprocessError):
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


def services():
    text = command('systemctl', 'show', '--no-pager', '--property=Id,LoadState,ActiveState',
                   *(u + '.service' for u in UNITS))
    result = {}
    for block in text.strip().split('\n\n'):
        fields = dict(line.split('=', 1) for line in block.splitlines() if '=' in line)
        name = fields.get('Id', '').removesuffix('.service')
        if name not in UNITS or fields.get('LoadState') != 'loaded':
            continue
        status = fields.get('ActiveState')
        result[name] = status if status in ('active', 'inactive', 'activating', 'deactivating',
                                            'failed', 'reloading') else 'unknown'
    return result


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


def mlat_status(units, now):
    result = {}
    exported = read_json(EXPORT)
    for name in MLAT:
        row = read_json(Path('/run')/name/'stats.json')
        samples = [mlat_sample(source, now) for source in (row, exported.get(name))]
        if any(samples):
            result[name] = max(filter(None, samples), key=lambda x: x['now'])
    if any(u in units and u not in result for u in MLAT):
        for name, row in journal_samples(now).items():
            if row['now'] > result.get(name, {}).get('now', 0):
                result[name] = row
    return result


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
        self.samples = {}
        self.chrony = clock('')

    def read(self, now):
        if self.last is None or not 0 <= now-self.last < 60:
            self.units = services()
            self.samples = mlat_status(self.units, now)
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
        return dict(host=host_stats(self.directory), services=rows, clock=self.chrony, probe_time=self.last)


if __name__ == '__main__':
    # Optional root cron helper for DynamicUser hosts. Never grant the web service
    # access to the whole journal. The fixed /run directory is owned by root.
    import sys
    import tempfile
    if sys.argv[1:] != ['--export-mlat'] or os.geteuid() != 0:
        sys.exit('Usage as root: python3 health_probes.py --export-mlat')
    with tempfile.NamedTemporaryFile('w', dir=EXPORT.parent, delete=False) as out:
        json.dump(journal_samples(int(time.time())), out, allow_nan=False)
    os.chmod(out.name, 0o644)
    os.replace(out.name, EXPORT)
