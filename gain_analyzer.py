"""Read-only gain and hardware analysis over completed Receiver Analytics intervals."""
from collections import defaultdict
import math
import re
from urllib.parse import parse_qs

from analytics import PERIODS

MIN_PAIRED = 30 * 60
MIN_PER_HOUR = 180
MIN_MATCHED = 15 * 60
DAY = 86400


class Summary:
    """Independent denominators keep missing metrics out of averages."""
    def __init__(self):
        self.count = self.seconds = self.accepted = self.timed = 0
        self.strong = self.denominator = self.paired = 0
        self.sums = defaultdict(float)
        self.weights = defaultdict(float)
        self.peak = None
        self.hours = defaultdict(lambda: [0, 0, 0])

    def add(self, r):
        sec = r['seconds']
        self.count += 1
        self.seconds += sec
        if r['accepted'] is not None:
            self.timed += sec
            self.accepted += r['accepted']
        if (r['ratio_den'] is not None and r['ratio_den'] == r['accepted']
                and r['strong'] is not None and 0 <= r['strong'] <= r['ratio_den']
                and r['ratio_den'] > 0):
            self.strong += r['strong']
            self.denominator += r['ratio_den']
            self.paired += sec
            # Assign the entire sample to its last included second.
            hour = self.hours[(r['ts'] - 1) // 3600]
            hour[0] += sec
            hour[1] += r['accepted']
            hour[2] += r['strong']
        for field in ('signal', 'noise', 'gain'):
            if r[field] is not None:
                self.sums[field] += r[field] * sec
                self.weights[field] += sec
        if r['peak'] is not None and (self.peak is None or r['peak'] > self.peak):
            self.peak = r['peak']

    def values(self):
        return dict(samples=self.count, seconds=self.seconds, paired=self.paired,
                    accepted=self.accepted if self.timed else None,
                    rate=self.accepted / self.timed if self.timed else None,
                    strong_pct=100 * self.strong / self.denominator if self.denominator else None,
                    peak=self.peak, **{k: self.sums[k] / self.weights[k] if self.weights[k] else None
                                      for k in ('gain', 'signal', 'noise')})


def recommend(groups, limit):
    """Compare equally weighted, shared hours. Never change the SDR."""
    candidates = {g: s for g, s in groups.items() if s.paired >= MIN_PAIRED and
                  100 * s.strong <= limit * s.denominator}
    result = dict(gain=None, status='insufficient', hours=0, eligible=len(candidates),
                  limit=limit, minimum=MIN_PAIRED, matched={})
    if len(candidates) < 2:
        return result
    common = set.intersection(*({h for h, row in s.hours.items() if row[0] >= MIN_PER_HOUR}
                                for s in candidates.values()))
    result.update(hours=len(common), status='unmatched')
    if len(common) < 2:
        return result
    if any(sum(s.hours[h][0] for h in common) < MIN_MATCHED for s in candidates.values()):
        return result
    for gain, s in candidates.items():
        rows = [s.hours[h] for h in sorted(common)]
        duration = sum(x[0] for x in rows)
        share = 100 * sum(x[2] for x in rows) / sum(x[1] for x in rows)
        result['matched'][gain] = dict(seconds=duration, strong_pct=share,
                                      rate=sum(x[1] / x[0] for x in rows) / len(rows))
    choices = [(round(item['rate'], 1), gain) for gain, item in result['matched'].items()
               if item['strong_pct'] <= limit]
    if len(choices) < 2:
        result.update(status='insufficient')
    else:
        choices.sort(reverse=True)
        if choices[0][0] == choices[1][0]:
            result.update(status='tie')
        else:
            result.update(status='candidate', gain=choices[0][1], rate=choices[0][0])
    return result


def summarize(rows, start, end, limit):
    """Input sorted by end time, with up to 240 s of lookback for stability."""
    overall = Summary()
    groups = {}
    last_gain = last_time = steady_since = None
    used = stable_used = start
    seen = skipped = changing = missing = 0
    for r in rows:
        t, sec, gain = r['ts'], r['seconds'], r['gain']
        if t > end:
            break
        if not 0 < sec <= 120:
            continue
        if gain is not None and (not math.isfinite(gain) or gain < 0):
            gain = None
        if (gain is None or gain != last_gain or last_time is None or
                t - last_time > min(122, max(30, sec + 2))):
            steady_since = t
        last_gain, last_time = gain, t
        left = t - sec
        if left < start:
            continue
        seen += 1
        # The hardware totals also work without any gain reporting.
        if left >= used:
            overall.add(r)
            used = t
        if gain is None:
            missing += 1
            continue
        if gain not in groups:
            groups[gain] = Summary()
        group = groups[gain]
        if left < steady_since:
            changing += 1
        elif left < stable_used:
            skipped += 1
        else:
            group.add(r)
            stable_used = t
    suggestion = recommend(groups, limit)
    matched = suggestion.pop('matched')
    gains = []
    for gain, summary in sorted(groups.items()):
        row = summary.values()
        row.update(gain=gain, matched=matched.get(gain))
        gains.append(row)
    return dict(start=start, end=end, total=overall.values(), gains=gains, suggestion=suggestion,
                seen=seen, unstable=changing, overlap=skipped, missing=missing,
                stable=sum(x['seconds'] for x in gains), last=last_time if seen else None)


def coverage(conn, start, end, cutoff):
    # Hourly coverage cannot be divided across a hardware change.
    first = max(((start + 3599) // 3600) * 3600, cutoff)
    stop = end // 3600 * 3600
    rows = conn.execute("""SELECT site,sector,max(max_km) AS km,sum(hits) AS hits
        FROM coverage WHERE hour>=? AND hour<? AND source='adsb'
        GROUP BY site,sector ORDER BY site,sector""", (first, stop)).fetchall()
    sites = {r['site'] for r in rows}
    hours = conn.execute("""SELECT count(DISTINCT hour) FROM coverage
        WHERE hour>=? AND hour<? AND source='adsb'""", (first, stop)).fetchone()[0]
    sectors = [] if len(sites) != 1 else [dict(sector=r['sector'], km=r['km'], hits=r['hits']) for r in rows]
    return (next(iter(sites), None),
            dict(hours=hours, mixed=len(sites) > 1, sectors=sectors))


def synthetic(start, end):
    """Deterministic example only. Never open a station file in demo mode."""
    levels = (20.7, 25.4, 28.0, 29.7, 32.8, 36.4, 38.6, 40.2, 43.4, 44.5)
    for t in range((start // 60 - 3) * 60, end + 1, 60):
        hour = (t - 1) // 3600
        i = ((t - 1) % 3600) // 360
        traffic = 1 + .26 * math.cos((hour - 15) * math.pi / 12)
        scale = 1 + (hour // 24 % 3) * .035
        count = round((79, 106, 127, 141, 160, 174, 191, 186, 168, 147)[i] * traffic * scale * 60)
        strong = round(count * (.002, .004, .008, .012, .018, .027, .039, .057, .092, .139)[i])
        yield dict(ts=t, seconds=60, gain=levels[i], accepted=count, strong=strong, ratio_den=count,
                   signal=-23 + 1.3*i, noise=-42 + 1.15*i, peak=-6 + .6*i)


def example_coverage(start, end):
    hours = max(0, end // 3600 - (start + 3599) // 3600)
    sectors = []
    if hours:
        for i in range(36):
            angle = (i + .5) * math.pi / 18
            km = 265 + 85 * math.sin(angle - 1.1) + 32 * math.cos(angle * 4)
            km += 22 * math.sin(angle * 7 + start / DAY) + 18 * (start // DAY % 3)
            sectors.append(dict(sector=i, km=km, hits=hours * (i + 27)))
    return dict(hours=hours, mixed=False, sectors=sectors)


def filters(query, now):
    if len(query) > 200:
        raise ValueError('Invalid gain filters')
    args = parse_qs(query, keep_blank_values=True, strict_parsing=True, max_num_fields=7)
    if any(len(v) != 1 for v in args.values()):
        raise ValueError('Duplicate gain filter')
    params = {k: v[0] for k, v in args.items()}
    demo = params.pop('demo', '0')
    ceiling = params.pop('limit', '5')
    if (demo not in ('0', '1') or not re.fullmatch(r'[0-9]{1,3}(?:\.[0-9])?', ceiling)
            or not 0 <= float(ceiling) <= 100):
        raise ValueError('Invalid gain filter')
    if not params or set(params) == {'period'}:
        period = params.get('period', '24h')
        if period not in PERIODS:
            raise ValueError('Invalid period')
        windows = [(now - PERIODS[period][0], now)]
    else:
        if set(params) not in ({'start', 'end'}, {'start', 'end', 'startB', 'endB'}):
            raise ValueError('Invalid measurement windows')
        if not all(re.fullmatch('[0-9]{1,10}', v) for v in params.values()):
            raise ValueError('Invalid timestamp')
        windows = [(int(params['start'+suffix]), int(params['end'+suffix]))
                   for suffix in (('', 'B') if 'startB' in params else ('',))]
        for start, end in windows:
            if not (0 < end - start <= 30 * DAY and end <= now + 60):
                raise ValueError('Choose a past window of up to 30 days')
        if len(windows) == 2 and max(a for a, _ in windows) < min(b for _, b in windows):
            raise ValueError('Measurement windows overlap')
    return demo == '1', float(ceiling), windows


def analyze(analytics, demo, limit, windows, now):
    results = []
    sites = set()
    if demo:
        for start, end in windows:
            item = summarize(synthetic(start, end), start, end, limit)
            item['coverage'] = example_coverage(start, end)
            results.append(item)
    else:
        with analytics.connect() as conn:
            conn.execute('PRAGMA query_only=ON')
            conn.execute('BEGIN')
            for start, end in windows:
                rows = conn.execute("""SELECT ts,seconds,gain,accepted,strong,ratio_den,signal,noise,peak
                    FROM receiver WHERE ts BETWEEN ? AND ? ORDER BY ts""", (start-240, end))
                item = summarize(rows, start, end, limit)
                site, item['coverage'] = coverage(conn, start, end, int(now - analytics.coverage_days * DAY))
                if site:
                    sites.add(site)
                results.append(item)
    return dict(demo=demo, now=now, windows=results, different_sites=len(sites) > 1,
                retention=30 if demo else analytics.days, coverage_days=30 if demo else analytics.coverage_days,
                collector_error=False if demo else analytics.error)
