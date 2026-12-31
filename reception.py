"""Direction-specific comparisons over existing, committed ADS-B coverage."""
from statistics import median

HOUR = 3600
DAY = HOUR * 24


def window(now):
    # Allow for the two-minute write buffer. Use the previous completed hour
    # until at least 45 minutes of the current UTC hour have been recorded.
    stamp = int(now - 180)
    hour = stamp // HOUR * HOUR
    return hour if stamp - hour >= 2700 else hour - HOUR


def compare(analytics, station, now, limit):
    hour = window(now)
    site = f'{station[0]:.3f},{station[1]:.3f}'
    hours = [hour - i * DAY for i in range(8)]
    by_sector = [{} for _ in range(36)]
    with analytics.connect() as db:
        db.execute('PRAGMA query_only=ON')
        db.execute('BEGIN')
        minutes, latest = db.execute(
            'SELECT count(*),max(ts) FROM traffic WHERE ts>=? AND ts<?', (hour, hour+HOUR)).fetchone()
        for stamp, sector, hits, km in db.execute("""
            SELECT hour,sector,sum(hits),max(max_km) FROM coverage
            WHERE site=? AND source='adsb' AND band IN ('low','mid','high','unknown')
            AND hour IN (?,?,?,?,?,?,?,?) GROUP BY hour,sector""", (site, *hours)):
            if 0 <= sector < 36 and 0 < km <= 1000:
                by_sector[sector][stamp] = (hits, km)
    rows = []
    for index, values in enumerate(by_sector):
        previous = [values[t] for t in hours[1:] if t in values and values[t][0] >= 20]
        hits, km = values.get(hour, (0, None))
        reference = median(v[1] for v in previous) if len(previous) >= 3 else None
        change = None
        if minutes < 40:
            status = 'short'
        elif reference is None:
            status = 'learning'
        elif hits < max(20, median(v[0] for v in previous) * .4):
            status = 'quiet'
        else:
            change = round(100 * (km / reference - 1), 1)
            status = 'drop' if limit and change <= -limit else 'ok'
        rows.append(dict(start=index*10, status=status, days=len(previous), hits=hits,
                         current=round(km, 1) if km else None,
                         reference=round(reference, 1) if reference else None, change=change))
    return dict(status='ready', hour=hour, minutes=minutes, latest=latest, sectors=rows)


def example(now):
    rows = []
    for i in range(36):
        loss = i in (21, 22, 23, 24)
        quiet = i < 6
        base = 344.5 if loss else 225 + (i*37) % 80
        km = 220.4 if loss else base - (i*29) % 41 + 17
        rows.append(dict(start=10*i, status='quiet' if quiet else 'drop' if loss else 'ok',
                         days=6, hits=5 if quiet else 180, current=km, reference=base,
                         change=None if quiet else round(100*(km/base-1), 1)))
    hour = int(now//HOUR-1)*HOUR
    return dict(status='ready', hour=hour, minutes=60, latest=hour+3540, sectors=rows)
