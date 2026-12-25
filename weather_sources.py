"""Public weather products used by SkyScope. All positions are public weather sites."""
import csv
from datetime import datetime, timezone
from html import unescape
import io
import json
import math
import re
import time
from urllib.parse import urljoin, urlsplit, urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError
import xml.etree.ElementTree as ET
import zipfile

DWD = 'https://opendata.dwd.de/weather/'
AEMET = 'https://opendata.aemet.es/opendata/api/'
AWC = 'https://aviationweather.gov/api/'
KEY_HOST = 'opendata.aemet.es'
USER_AGENT = 'SkyScope1090/0.7.0 (https://github.com/hdtvspace/skyscope1090)'
MIB = 1024 * 1024
AIRPORTS = {
    'north': [('EDDH', 'Hamburg', 53.6304, 9.9882), ('EDHI', 'Hamburg Finkenwerder', 53.5353, 9.8356),
              ('EDHL', 'Lübeck', 53.8054, 10.7192), ('EDDW', 'Bremen', 53.0475, 8.7867)],
    'canary': [('GCLP', 'Gran Canaria', 27.9319, -15.3866), ('GCTS', 'Tenerife South', 28.0445, -16.5725),
               ('GCXO', 'Tenerife North', 28.4827, -16.3415), ('GCFV', 'Fuerteventura', 28.4527, -13.8638),
               ('GCRR', 'Lanzarote', 28.9455, -13.6052), ('GCLA', 'La Palma', 28.6265, -17.7556),
               ('GCGM', 'La Gomera', 28.0296, -17.2146), ('GCHI', 'El Hierro', 27.8148, -17.8871)]
}


class SameHost(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        if dest.scheme != 'https' or dest.netloc != req.host:
            raise ValueError('Unexpected weather redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit=3*MIB, key=None):
    if urlsplit(url).scheme != 'https':
        raise ValueError('HTTPS required')
    req = Request(url, headers={'User-Agent': USER_AGENT})
    if key:
        if req.host != KEY_HOST:
            raise ValueError('Unexpected API host')
        req.add_unredirected_header('api_key', key)
    with build_opener(SameHost()).open(req, timeout=9) as r:
        body = r.read(limit + 1)
    if len(body) > limit:
        raise ValueError('Oversized weather response')
    return body


def decode(raw):
    try:
        return raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        return raw.decode('latin-1')


def num(v, low=-10000, high=100000):
    try:
        n = float(str(v).strip().replace(',', '.'))
        if low <= n <= high and math.isfinite(n):
            return round(n, 3)
    except (ValueError, TypeError):
        pass
    return None


def timestamp(v):
    n = num(v, 1, 1e13)
    if n:
        return int(n / 1000 if n > 1e11 else n)
    try:
        dt = datetime.fromisoformat(str(v).strip().replace('Z', '+00:00'))
        return int((dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp())
    except (ValueError, OverflowError):
        return None


def xml(raw):
    if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper() or b'\x00' in raw:
        raise ValueError('Unsupported XML')
    return ET.fromstring(raw)


def unpack(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        members = archive.infolist()
        if len(members) > 2500 or sum(m.file_size for m in members) > 32*MIB:
            raise ValueError('Weather archive too large')
        for member in members:
            if member.filename.lower().endswith(('.xml', '.kml', '.cap')):
                yield xml(archive.read(member))


def observation(site, label, when, lat, lon, temp, rh, wind, direction, gust, pressure, rain, period):
    obs = dict(id=site, name=label, time=timestamp(when), lat=lat, lon=lon,
               temp=num(temp, -85, 65), humidity=num(rh, 0, 100),
               wind=num(wind, 0, 350), direction=num(direction, 0, 360),
               gust=num(gust, 0, 450), pressure=num(pressure, 800, 1100),
               rain=num(rain, 0, 500), period=period)
    if not obs['time'] or not any(obs[k] is not None for k in ('temp', 'humidity', 'wind', 'pressure', 'rain')):
        raise ValueError('Incomplete observation')
    return obs


def dwd_observation():
    rows = list(csv.reader(io.StringIO(decode(fetch(DWD+'weather_reports/poi/10142-BEOB.csv'))), delimiter=';'))
    headers = [re.sub('[^a-z0-9]', '', h.lower()) for h in rows[0]]
    units = rows[1]
    for row in rows[2:]:
        if len(row) < 3:
            continue
        dt = None
        for fmt in ('%d.%m.%y %H:%M', '%d.%m.%Y %H:%M', '%Y-%m-%d %H:%M'):
            try:
                dt = datetime.strptime(row[0].strip()+' '+row[1].strip()[:5], fmt).replace(tzinfo=timezone.utc)
                break
            except ValueError:
                continue
        if not dt:
            continue

        def get(*names, speed=False):
            for name in names:
                for i, header in enumerate(headers):
                    if header.startswith(name) and i < len(row):
                        val = num(row[i])
                        if val is not None and speed:
                            unit = units[i].strip().lower()
                            return val * (3.6 if unit in ('m/s', 'ms-1') else 1.852 if unit in ('kn','kt') else 1)
                        return val
            return None
        try:
            return observation('10142', 'Itzehoe · DWD', dt.timestamp(), 53.99, 9.57,
                get('drybulbtemperatureat2m', 'airtemperatureat2m', 'temperatureat2m'),
                get('relativehumidity'), get('meanwindspeed', 'windspeed', speed=True),
                get('meanwinddirection', 'winddirection'), get('maximumwindspeedlasthour', 'maximumwindgust', 'maxwindgust', speed=True),
                get('pressuremeansealevel', 'pressurereduced', 'airpressure', 'pressureatstation'),
                get('precipitationamountlasthour', 'precipitationamountlast1h', 'totalprecipitationlast1h', 'precipitationlast1h'), 60)
        except ValueError:
            continue
    raise ValueError('Missing DWD observation')


def mosmix(now):
    url = DWD+'local_forecasts/mos/MOSMIX_L/single_stations/10142/kml/MOSMIX_L_LATEST_10142.kmz'
    doc = next(unpack(fetch(url)))
    dates = [timestamp(t.text) for t in doc.findall('.//{*}ForecastTimeSteps/{*}TimeStep')]
    columns = {}
    for item in doc.findall('.//{*}Forecast'):
        name = next((v for k, v in item.attrib.items() if k.endswith('elementName')), None)
        if name in ('TTT', 'FF', 'DD', 'RR1c'):
            columns[name] = (item.findtext('{*}value') or '').split()
    out = []
    for i, date in enumerate(dates):
        if date and now < date <= now+12*3600:
            def value(k, factor=1, delta=0):
                values = columns.get(k, [])
                n = num(values[i]) if i < len(values) else None
                return None if n is None else round(n*factor+delta, 1)
            out.append(dict(time=date, temp=value('TTT', 1, -273.15), wind=value('FF', 3.6),
                            direction=value('DD'), rain=value('RR1c')))
    if not out or all(p['temp'] is None for p in out):
        raise ValueError('Missing forecast')
    return dict(name='DWD MOSMIX · Itzehoe', rows=out)


def aemet(path, key):
    """Use the key only on the first request. Validate the short-lived data URL."""
    if not key:
        raise PermissionError('Missing local key')
    envelope = json.loads(decode(fetch(AEMET+path, 128*1024, key)))
    if str(envelope.get('estado')) in ('401', '403'):
        raise PermissionError('Check AEMET key')
    url = envelope.get('datos') or ''
    dest = urlsplit(url)
    if dest.scheme != 'https' or dest.netloc != KEY_HOST or not dest.path.startswith('/opendata/'):
        raise ValueError('Invalid AEMET data link')
    return fetch(url)


def aemet_observation(key, site='C689E'):
    rows = json.loads(decode(aemet('observacion/convencional/datos/estacion/'+site, key)))
    rows = [r for r in rows if r.get('idema') == site and timestamp(r.get('fint'))]
    for r in sorted(rows, key=lambda x: timestamp(x['fint']), reverse=True):
        def speed(k):
            n = num(r.get(k), 0, 130)
            return n * 3.6 if n is not None else None
        try:
            coast = site == 'C689E'
            return observation(site, 'Maspalomas · AEMET' if coast else 'Gran Canaria Airport · AEMET',
                r['fint'], 27.73583 if coast else 27.91778, -15.59583 if coast else -15.39528,
                r.get('ta'), r.get('hr'), speed('vv'), r.get('dv'), speed('vmax'),
                r.get('pres_nmar') or r.get('pres'), r.get('prec'), 10)
        except ValueError:
            continue
    raise ValueError('No valid observation')


def beach_forecast():
    # The municipality forecast is for a mountain village at 842 m.
    doc = xml(fetch('https://www.aemet.es/xml/playas/play_v2_3501901.xml'))
    rows = []
    for day in doc.findall('.//dia')[:3]:
        def desc(name):
            child = day.find(name)
            if child is None:
                return ''
            return ' / '.join(dict.fromkeys(str(v)[:55] for k,v in child.attrib.items()
                                             if 'descripcion' in k.lower() and v))
        date = day.get('fecha', '')
        if re.fullmatch(r'\d{8}', date):
            date = date[:4]+'-'+date[4:6]+'-'+date[6:]
        maximum = day.find('t_maxima')
        value = maximum.get('valor1') if maximum is not None else None
        high = num(value or day.findtext('t_maxima') or day.findtext('temperatura_maxima'), -30, 65)
        sky, wind = desc('estado_cielo'), desc('viento')
        if date and (sky or wind or high is not None):
            rows.append(dict(date=date, sky=sky, breeze=wind, high=high))
    if not rows:
        raise ValueError('Coastal forecast unavailable')
    return dict(name='AEMET · Playa de Maspalomas', rows=rows,
                issued=(doc.findtext('elaborado') or '')[:25])


def aviation(product, region):
    if product not in ('metar', 'taf', 'isigmet'):
        raise ValueError('Unknown aviation product')
    ids = ','.join(site[0] for site in AIRPORTS[region])
    params = ('ids='+ids+'&' if product != 'isigmet' else '')+'format=json'
    for prefix in ('site/', 'data/'):
        try:
            body = fetch(AWC+prefix+product+'?'+params)
            rows = json.loads(body) if body else []
            if isinstance(rows, list):
                return rows
        except HTTPError as exc:
            if exc.code not in (404,405,500,502,503,504) or prefix=='data/':
                raise
        except (OSError,ValueError):
            if prefix=='data/':
                raise
        time.sleep(1)
    raise ValueError('Unexpected aviation product')


def metars(region):
    result = {}
    for row in aviation('metar', region):
        code = row.get('icaoId')
        raw = str(row.get('rawOb') or '')[:700]
        when = timestamp(row.get('obsTime') or row.get('reportTime'))
        if not raw or not when or (code in result and when <= result[code]['time']):
            continue
        q = re.search(r'\bQ(\d{4})\b', raw)
        vis = re.search(r'\b(\d{4})\s*(?:NDV\b|(?=\s|$))', re.sub(r'\b\d{6}Z\b','',raw))
        miles = num(str(row.get('visib')).rstrip('+'), 0, 999)
        cavok = 'CAVOK' in raw
        metres = 10000 if cavok else int(vis[1]) if vis else round(miles*1609.344) if miles is not None else None
        at_least = cavok or metres == 9999 or str(row.get('visib')).endswith('+')
        ceiling = []
        layers = []
        for cloud in row.get('clouds') or []:
            cover, base = cloud.get('cover'), num(cloud.get('base'), 0, 90000)
            if cover in ('BKN','OVC','VV') and base is not None:
                ceiling.append(base)
            if cover:
                layers.append({'cover':str(cover)[:5], 'base':base})
        ceiling.extend(int(v)*100 for v in re.findall(r'\b(?:BKN|OVC|VV)(\d{3})',raw))
        category = str(row.get('fltCat') or '').upper()
        if category not in ('VFR','MVFR','IFR','LIFR'):
            category = 'VFR' if cavok else None
        result[code] = dict(time=when, raw=raw, temp=num(row.get('temp'),-90,65),
            dew=num(row.get('dewp'),-95,65), wind=num(row.get('wspd'),0,250),
            direction=num(row.get('wdir'),0,360), variable='VRB' in raw,
            gust=num(row.get('wgst'),0,300), pressure=num(q[1] if q else row.get('altim'),800,1100),
            visibility=10000 if metres==9999 else metres, minimum=at_least,
            ceiling=min(ceiling,default=None), clouds=layers[:8], cavok=cavok, category=category,
            conditions=str(row.get('wxString') or '')[:100])
    if not result:
        raise ValueError('No current METAR')
    return result


def tafs(region):
    result = {}
    for r in aviation('taf', region):
        code = r.get('icaoId')
        issued = timestamp(r.get('issueTime'))
        if issued and r.get('rawTAF') and issued > result.get(code,{}).get('time',0):
            result[code] = dict(time=issued, end=timestamp(r.get('validTimeTo')), raw=str(r['rawTAF'])[:3000])
    if not result:
        raise ValueError('No TAF available')
    return result


def sigmets(region, now):
    west,south,east,north = (6,52,13,56) if region=='north' else (-19,27,-13,30)
    warnings = []
    for r in aviation('isigmet', region):
        end = timestamp(r.get('validTimeTo'))
        points = [(num(p.get('lon'),-180,180),num(p.get('lat'),-90,90))
                  for p in r.get('coords') or [] if isinstance(p,dict)]
        points = [(x,y) for x,y in points if x is not None and y is not None]
        if not points or not end or end <= now:
            continue
        xs,ys = zip(*points)
        if max(xs)<west or min(xs)>east or max(ys)<south or min(ys)>north:
            continue
        warnings.append(dict(title='SIGMET · '+str(r.get('hazard') or 'AWC')[:48],
                        text=str(r.get('rawSigmet') or r.get('rawAirSigmet') or '')[:700], end=end,
                        polygon=[[y,x] for x,y in points[:150]]))
    return warnings[:25]


def dwd_warnings(now):
    name = 'Z_CAP_C_EDZW_LATEST_PVW_STATUS_PREMIUMCELLS_DISTRICT_DE.zip'
    blob = fetch(DWD+'alerts/cap/DISTRICT_CELLS_STAT/'+name, 8*MIB)
    alerts = []
    for doc in unpack(blob):
        if doc.findtext('{*}status') != 'Actual' or doc.findtext('{*}msgType') == 'Cancel':
            continue
        for info in doc.findall('{*}info'):
            if not info.findtext('{*}language','de').startswith('de'):
                continue
            end = timestamp(info.findtext('{*}expires'))
            if not end or end <= now:
                continue
            for area in info.findall('{*}area'):
                label = area.findtext('{*}areaDesc') or ''
                if 'Steinburg' not in label and '101061000' not in [v.text for v in area.findall('{*}geocode/{*}value')]:
                    continue
                points = []
                for item in (area.findtext('{*}polygon') or '').split():
                    pair = item.split(',')
                    if len(pair) == 2:
                        lat,lon = num(pair[0],-90,90), num(pair[1],-180,180)
                        if lat is not None and lon is not None:
                            points.append([lat,lon])
                alerts.append(dict(title=(info.findtext('{*}headline') or info.findtext('{*}event') or 'DWD')[:180],
                    text=(info.findtext('{*}description') or '')[:1000], severity=info.findtext('{*}severity'),
                    start=timestamp(info.findtext('{*}onset') or info.findtext('{*}effective')), end=end,
                    polygon=points if len(points)<=2000 else []))
                break
    return alerts[:25]


def aemet_feed():
    # Discover only the official RSS/Atom link for the south-coast warning zone.
    index = 'https://www.aemet.es/es/rss_info/avisos/coo'
    html = decode(fetch(index))
    for row in re.findall(r'<tr\b.*?</tr>',html,re.I | re.S):
        if '659004' not in row:
            continue
        for href in re.findall(r'href\s*=\s*["\'](.*?)["\']', row, re.I):
            url = urlsplit(urljoin(index, unescape(href)))
            if (url.netloc == 'www.aemet.es' and url.scheme == 'https' and
                    ('rss' in url.path or 'atom' in url.path or '.xml' in url.path)):
                return url.geturl()
    raise ValueError('AEMET zone feed unavailable')


def aemet_warnings():
    doc = xml(fetch(aemet_feed()))
    if doc.tag.split('}')[-1] not in ('rss','feed','RDF'):
        raise ValueError('Invalid warning feed')
    alerts = []
    for entry in doc.findall('.//{*}item')+doc.findall('.//{*}entry'):
        title = entry.findtext('{*}title','').strip()
        text = entry.findtext('{*}description') or entry.findtext('{*}summary') or ''
        link = entry.findtext('{*}link') or ''
        if (not title or re.search('completo|todos los avisos|sin avisos|no hay avisos|estado de avisos',title,re.I)
                or re.search(r'\.(zip|tar|gz)(\?|$)',link)):
            continue
        bulletin = dict(title=title[:200], text=re.sub('<[^>]*>',' ',unescape(text))[:900])
        published = entry.findtext('{*}pubDate') or entry.findtext('{*}updated')
        if published:
            bulletin['published'] = published[:45]
        if bulletin not in alerts:
            alerts.append(bulletin)
    return alerts[:25]


def radar_image(key):
    return image_data(aemet('red/radar/regional/ca',key))


def image_data(data):
    for magic, mime in ((b'\x89PNG\r\n\x1a\n','image/png'), (b'GIF8','image/gif'),(b'\xff\xd8\xff','image/jpeg')):
        if data.startswith(magic):
            return data, mime
    raise ValueError('Radar image unavailable')


def rain_frame():
    meta = json.loads(fetch('https://api.rainviewer.com/public/weather-maps.json', MIB))
    frame = meta['radar']['past'][-1]
    if not re.fullmatch(r'https://[a-z0-9-]+\.rainviewer\.com',meta['host']) or not re.fullmatch(
            r'/v2/radar/[0-9a-f]{9,64}',frame['path']):
        raise ValueError('Invalid radar frame')
    return int(frame['time']), meta['host']+frame['path']


def dwd_tile(z,x,y):
    # WMS 1.1.1, Web Mercator x/y in metres.
    edge = 20037508.342789244
    step = 2*edge/(2**z)
    bbox = (x*step-edge,edge-(y+1)*step,(x+1)*step-edge,edge-y*step)
    options = dict(service='WMS', version='1.1.1', request='GetMap', layers='dwd:Radar_wn-analysis_1x1km_ger',
                   styles='', srs='EPSG:3857', format='image/png', transparent='true',
                   width=256, height=256, bbox=','.join(f'{v:.4f}' for v in bbox))
    return 'https://maps.dwd.de/geoserver/wms?'+urlencode(options)
