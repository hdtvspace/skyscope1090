"""Non-blocking regional weather cache and bounded map overlay cache (MIT)."""
from collections import OrderedDict
import json
import re
import threading
import time
from urllib.error import HTTPError

import weather_sources as wx

INTERVAL = 600


def profile(location):
    if location:
        lat, lon = location
        if isinstance(lat, (float, int)) and isinstance(lon, (float, int)):
            if 53.55 <= lat <= 54.25 and 8.95 <= lon <= 10.1:
                return 'north'
            if 27.65 <= lat <= 27.96 and -15.85 <= lon <= -15.36:
                return 'canary'
    return None


def airport_observation(airport):
    report = airport['metar']
    if not report:
        return None
    def speed(k):
        return None if report[k] is None else report[k]*1.852
    return wx.observation(airport['id'],airport['name']+' · METAR',report['time'],
                          airport['lat'],airport['lon'],report['temp'],None,speed('wind'),
                          report['direction'],speed('gust'),report['pressure'],None,60)


class Weather:
    def __init__(self, mode, key=None, analytics=None):
        self.mode = mode
        self.key = key
        self.analytics = analytics
        self.region = None
        self.products = {}
        self.errors = {}
        self.updated = None
        self.stop_event = threading.Event()
        self.lock = threading.Lock()
        self.radar = Radar()

    def start(self, locate):
        def loop():
            while not self.stop_event.is_set():
                try:
                    region = self.mode if self.mode != 'auto' else profile(locate())
                    if region:
                        self.refresh(region)
                    elif self.region:
                        self.clear(None)
                except Exception as exc:
                    # Provider exception text can include sensitive URLs. Never log it.
                    print('SkyScope weather unavailable:', type(exc).__name__, flush=True)
                self.stop_event.wait(INTERVAL if self.region else 60)
        threading.Thread(target=loop, name='weather', daemon=True).start()

    def clear(self, region):
        with self.lock:
            self.region = region
            self.updated = None
            self.products.clear()
            self.errors.clear()

    def refresh(self, region, now=None):
        now = int(time.time() if now is None else now)
        if region != self.region:
            self.clear(region)
        jobs = [('metar',lambda: wx.metars(region))]
        if region == 'north':
            jobs += [('station',wx.dwd_observation), ('alerts',lambda: wx.dwd_warnings(now)),
                     ('forecast',lambda: wx.mosmix(now))]
        else:
            if self.key:
                jobs += [('station',lambda: wx.aemet_observation(self.key)),
                         ('airportStation',lambda: wx.aemet_observation(self.key,'C649I'))]
            jobs += [('alerts',wx.aemet_warnings), ('forecast',wx.beach_forecast)]
        jobs += [('taf',lambda: wx.tafs(region)), ('sigmets',lambda: wx.sigmets(region,now))]
        for name, get in jobs:
            if self.stop_event.is_set():
                return
            try:
                payload = get()
                with self.lock:
                    self.products[name] = (now,payload)
                    self.errors.pop(name, None)
            except Exception as exc:
                auth = isinstance(exc,PermissionError) or isinstance(exc,HTTPError) and exc.code in (401,403)
                with self.lock:
                    self.errors[name] = 'Check AEMET key' if auth and name in ('station','airportStation') else 'Unavailable'
        self.updated = now
        if self.analytics:
            obs = self.snapshot(now).get('observation')
            if obs and -120 <= now-obs['time'] <= 5400:
                self.analytics.weather_observation(obs, now)

    def snapshot(self, now=None):
        now = int(time.time() if now is None else now)
        with self.lock:
            region, products, errors, updated = self.region, self.products.copy(), self.errors.copy(), self.updated
        if not region:
            return dict(status='off' if self.mode=='off' else 'unconfigured', airports=[])
        def recent(name, default=None, ttl=7200):
            fetched, value = products.get(name, (0,default))
            return value if now-fetched <= ttl else default
        reports, forecasts = recent('metar',{}), recent('taf',{},21600)
        airports = []
        for code, name, lat, lon in wx.AIRPORTS[region]:
            report, forecast = reports.get(code), forecasts.get(code)
            if forecast and (forecast.get('end') or forecast['time']+86400) <= now:
                forecast = None
            airports.append(dict(id=code, name=name, lat=lat, lon=lon, metar=report, taf=forecast))
        obs = recent('station')
        if not obs or now-obs['time']>5400:
            alternative = recent('airportStation')
            if not alternative or now-alternative['time']>5400:
                try:
                    alternative = airport_observation(airports[0])
                except ValueError:
                    alternative = None
            if alternative and (not obs or alternative['time']>obs['time']):
                obs = alternative
        warnings = []
        for k in ('alerts','sigmets'):
            rows = recent(k,[],1800)
            warnings.extend(dict(r,source=k) for r in rows if not r.get('end') or r['end']>now)
        # Discard expired forecast intervals also when the last refresh failed.
        outlook = recent('forecast',None,21600)
        if outlook:
            today = time.strftime('%Y-%m-%d',time.gmtime(now))
            rows = [r for r in outlook['rows'] if r.get('time',now+1)>now and r.get('date',today)>=today]
            outlook = dict(outlook,rows=rows) if rows else None
        return dict(status='ready' if updated else 'loading', region=region, updated=updated,
                    keyConfigured=bool(self.key) if region=='canary' else None,
                    observation=obs, airportStation=recent('airportStation'), airports=airports,
                    forecast=outlook, alerts=warnings, errors=errors,
                    alertTime=products.get('alerts',(None,))[0],
                    sigmetTime=products.get('sigmets',(None,))[0])


class Radar:
    """Fixed upstream resources only. Never accept provider URLs or credentials from HTTP."""
    def __init__(self):
        self.lock = threading.Lock()
        self.frame_lock = threading.Lock()
        self.tiles = OrderedDict()
        self.parallel = threading.BoundedSemaphore(4)
        self.frames = {}
        self.frame_locks = {s: threading.Lock() for s in wx.FRAME_LIMITS}
        self.next_frame = {}
        self.tile_bytes = 0
        self.tile_locks = [threading.Lock() for _ in range(32)]
        self.image = None
        self.last_image = 0

    def series(self, source):
        if source not in wx.FRAME_LIMITS:
            raise ValueError('Unknown product')
        with self.frame_locks[source]:
            now = int(time.time())
            if now >= self.next_frame.get(source, 0):
                self.next_frame[source] = now+60
                self.frames[source] = wx.frame_index(source, now)
                self.next_frame[source] = now+(600 if source == 'satellite' else 300)
            frames = self.frames.get(source)
            if not frames or now-max(frames)>wx.FRAME_LIMITS[source][0]:
                raise ValueError('No fresh weather frames')
            return {'source':source, 'times':sorted(frames)}

    def frame(self):
        return {'time':self.series('rain')['times'][-1]}

    def native(self,key):
        with self.frame_lock:
            if time.time()-self.last_image >= INTERVAL:
                self.image = wx.radar_image(key)
                self.last_image = time.time()
            return self.image

    def tile(self, source, stamp, z, x, y):
        if not 2 <= z <= 7 or not 0 <= x < (1<<z) or not 0 <= y < (1<<z):
            raise ValueError('Invalid tile')
        now = time.time()
        frames = self.frames.get(source, {})
        if stamp in frames and -120 <= now-stamp <= wx.FRAME_LIMITS[source][1]:
            url = wx.weather_tile(source,stamp,z,x,y,frames[stamp])
        elif source == 'dwd' and int(now//INTERVAL)-1 <= stamp <= int(now//INTERVAL):
            # Legacy single-image clients use a ten-minute bucket, never epoch seconds.
            url = wx.dwd_tile(z,x,y)
        else:
            raise ValueError('Unknown or expired weather frame')
        key = (source,stamp,z,x,y)
        # Concurrent viewers share a fetch. No disk cache or provider-side URLs from clients.
        with self.tile_locks[hash(key)%len(self.tile_locks)]:
            with self.lock:
                hit = self.tiles.get(key)
                if hit:
                    self.tiles.move_to_end(key)
                    return hit
            with self.parallel:
                tile = wx.image_data(wx.fetch(url,256*1024))
            with self.lock:
                self.tiles[key] = tile
                self.tile_bytes += len(tile[0])
                while len(self.tiles)>192 or self.tile_bytes>12*wx.MIB:
                    self.tile_bytes -= len(self.tiles.popitem(last=False)[1][0])
            return tile


def serve(handler, path):
    weather = getattr(handler.server,'weather',None)
    if path == '/api/weather':
        state = weather.snapshot() if weather else {'status':'off','airports':[]}
        return handler.respond(200,json.dumps(state, allow_nan=False).encode())
    if not weather:
        return handler.error_json(503,'Weather disabled')
    try:
        if path.startswith('/api/radar/frames/'):
            source = path.removeprefix('/api/radar/frames/')
            if source not in wx.FRAME_LIMITS:
                return handler.error_json(404,'Unknown weather product')
            return handler.respond(200,json.dumps(weather.radar.series(source)).encode())
        if path == '/api/radar/frame':
            return handler.respond(200,json.dumps(weather.radar.frame()).encode())
        if path == '/api/radar/canary':
            if weather.region!='canary' or not weather.key:
                return handler.error_json(503,'AEMET key required')
            image = weather.radar.native(weather.key)
        else:
            match = re.fullmatch(r'/api/radar/(rain|dwd|satellite|noaa|nexrad)/(\d{1,11})/([2-7])/(\d{1,3})/(\d{1,3})\.png',path)
            if not match:
                return handler.error_json(404,'Unknown radar resource')
            image = weather.radar.tile(match[1], *map(int,match.groups()[1:]))
        return handler.respond(200,*image,cache='private, max-age=300')
    except Exception:
        return handler.error_json(503,'Weather layer unavailable')
