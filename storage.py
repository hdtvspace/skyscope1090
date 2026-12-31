"""Bounded recorder batches and passive storage measurements for SkyScope."""
from collections import deque
import os
from pathlib import Path
import shutil
import sys
import time

# Target time between commits. Performance commits every sample.
PROFILES = {'performance': 0, 'balanced': 60, 'saver': 120}
DEFAULT_PROFILE = 'balanced'
MAX_BUFFERED_ROWS = 16000  # flush dense traffic earlier on low-memory receivers


class WriteBuffer:
    """One collector owns each queue. No open SQL transaction between polls."""
    def __init__(self, profile, interval, write):
        self.profile = profile
        self.interval = interval
        self.batch = max(1, PROFILES[profile] // interval)
        self.seconds = self.batch * interval
        self.write = write
        self.items = []
        self.started = None
        self.rows = 0
        self.dropped = 0
        self.commits = 0
        self.last_commit = None

    def add(self, sample, rows=0):
        now = time.monotonic()
        if not self.items:
            self.started = now
        # A persistent disk fault must not consume unbounded RAM. During
        # retries keep the oldest observations and report any skipped polls.
        if len(self.items) < 2 * self.batch and self.rows < MAX_BUFFERED_ROWS:
            self.items.append(sample)
            self.rows += rows
        else:
            if not self.dropped:
                print('SkyScope: storage queue full, skipping observations.', file=sys.stderr, flush=True)
            self.dropped += 1
        if len(self.items) >= self.batch or self.rows >= MAX_BUFFERED_ROWS or now-self.started >= self.seconds:
            self.flush()

    def flush(self):
        if self.items:
            # On rollback the entire queue remains available for retry.
            self.write(self.items)
            self.items.clear()
            self.rows = 0
            self.last_commit = int(time.time())
            self.commits += 1

    def finish(self, name):
        try:
            self.flush()
        except Exception as exc:
            print(f'SkyScope: {name} shutdown write failed ({type(exc).__name__}), '
                  f'{len(self.items)} unsaved samples.', file=sys.stderr, flush=True)
            return False
        return True

    def status(self):
        return dict(profile=self.profile, sample_s=self.interval, commit_s=self.seconds,
                    pending=len(self.items), skipped=self.dropped,
                    commits=self.commits, last_commit=self.last_commit)


def process_writes(path=Path('/proc/self/io')):
    """Linux process I/O accounting, not HTTP bytes or physical NAND wear."""
    try:
        for line in path.read_text().splitlines():
            if line.startswith('write_bytes:'):
                value = int(line.split(':', 1)[1])
                return value if value >= 0 else None
    except (OSError, ValueError):
        pass
    return None


def device_writes(directory, sysfs=Path('/sys/dev/block')):
    """Use one backing block device only. Never sum partitions and disks."""
    try:
        dev = directory.stat().st_dev
        node = (sysfs / f'{os.major(dev)}:{os.minor(dev)}').resolve(strict=True)
        if (node / 'partition').exists():
            node = node.parent
        sectors = int((node / 'stat').read_text().split()[6])
        if sectors >= 0:
            return node.name, sectors * 512
    except (OSError, RuntimeError, IndexError, ValueError, AttributeError):
        pass
    return None, None


def database_bytes(path):
    if path is None:
        return None
    try:
        size = path.stat().st_size
        try:
            size += Path(str(path)+'-wal').stat().st_size
        except FileNotFoundError:
            pass
        return size
    except OSError:
        return None


class Window:
    """Rolling counter deltas. Short windows report actual duration, never projections."""
    def __init__(self):
        self.samples = deque(maxlen=6000)  # health polls at most once per 15 s

    def add(self, now, value, counter=True):
        q = self.samples
        if value is None:
            q.clear()
            return
        if q and (now < q[-1][0] or now-q[-1][0] > 120 or (counter and value < q[-1][1])):
            q.clear()
        q.append((now, value))
        while len(q) > 1 and q[1][0] <= now-86400:
            q.popleft()

    def delta(self, seconds):
        if len(self.samples) < 2:
            return None
        now, current = self.samples[-1]
        for start, old in reversed(self.samples):
            if now-start >= seconds:
                break
        return dict(seconds=int(now-start), bytes=current-old)


class StorageMonitor:
    """Sampled from the existing Health worker. No files or counters are persisted."""
    def __init__(self, profile, analytics, history, aircraft=None, mictronics=None, airports=None):
        self.profile = profile
        self.recorders = {'analytics': analytics, 'history': history}
        self.paths = {k: v.path for k, v in self.recorders.items() if v}
        if aircraft:
            self.paths.update(aircraft=aircraft, mictronics=mictronics)
        if airports:
            self.paths['airports'] = airports
        self.directory = next(iter(self.paths.values())).parent if self.paths else None
        self.process, self.device, self.growth = Window(), Window(), Window()
        self.device_name = None
        self.available = None

    def settings(self):
        return dict(profile=self.profile, recorders={
            key: dict(rec.buffer.status(), error=rec.error)
            for key, rec in self.recorders.items() if rec})

    def read(self):
        now = time.monotonic()
        current = process_writes()
        self.process.add(now, current)
        name, total = device_writes(self.directory) if self.directory else (None, None)
        if name != self.device_name:
            self.device = Window()
            self.device_name = name
        self.device.add(now, total)
        sizes = {k: database_bytes(p) for k, p in self.paths.items()}
        available = {k for k, v in sizes.items() if v is not None}
        if available != self.available:
            self.growth = Window()
            self.available = available
        self.growth.add(now, sum(sizes[k] for k in available) if available else None, counter=False)
        try:
            free = shutil.disk_usage(self.directory).free if self.directory else None
        except OSError:
            free = None
        return dict(**self.settings(), databases=sizes, free=free, growth=self.growth.delta(3600),
                    process_bytes=current, device=name, device_bytes=total,
                    process_hour=self.process.delta(3600), process_day=self.process.delta(86400),
                    device_hour=self.device.delta(3600), device_day=self.device.delta(86400))
