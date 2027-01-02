"""Optional FAA reference layers. All provider requests are fixed, public and on demand."""
from datetime import datetime, timezone
import json
import re
import threading
import time
from urllib.parse import urlencode

from weather_sources import MIB, fetch, timestamp, xml

FAA = 'https://tfr.faa.gov/'
TFR_MAP = (FAA+'geoserver/TFR/ows?service=WFS&version=1.0.0&request=GetFeature'
           '&typeName=TFR:V_TFR_LOC&outputFormat=application%2Fjson&srsName=EPSG:4326')
GIS = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/'
DATASETS = {
    'sua': ('Special_Use_Airspace', '1=1', 'OBJECTID,NAME,TYPE_CODE'),
    'artcc': ('Boundary_Airspace', "TYPE_CODE='ARTCC'", 'OBJECTID,NAME,TYPE_CODE,IDENT,LEVEL_'),
}
# FAA TFR list and chart data have different refresh requirements.
PERIODS = {'tfr': 300, 'artcc': 86400, 'sua': 86400}
NOTAM = re.compile(r'[0-9]/[0-9]{4}')


def clean(text, limit=90):
    return ' '.join(text.split())[:limit] if isinstance(text, str) else ''


def features(doc):
    rows = doc.get('features')
    if doc.get('type') != 'FeatureCollection' or not isinstance(rows, list):
        raise ValueError('Missing FAA features')
    for key in ('numberMatched', 'numberReturned', 'totalFeatures'):
        if key in doc and str(doc[key]) != str(len(rows)):
            raise ValueError('Incomplete FAA response')
    return rows


def polygon(row, label, code):
    geometry = row.get('geometry')
    if (not geometry or geometry.get('type') not in ('Polygon', 'MultiPolygon')
            or not isinstance(geometry.get('coordinates'), list) or not geometry['coordinates']):
        raise ValueError('Missing airspace polygon')
    return dict(type='Feature', properties=dict(name=label, code=code),
                geometry=dict(type=geometry['type'], coordinates=geometry['coordinates']))


def chart(source):
    dataset, where, fields = DATASETS[source]
    endpoint = GIS+dataset+'/FeatureServer/0/query?'
    result, seen = [], set()
    for _ in range(5):
        query = dict(where=where, outFields=fields, orderByFields='OBJECTID', outSR=4326,
                     geometryPrecision=5, maxAllowableOffset='0.001', f='geojson',
                     resultRecordCount=1000, resultOffset=len(result))
        doc = json.loads(fetch(endpoint+urlencode(query), 6*MIB))
        rows = features(doc)
        for row in rows:
            props = row['properties']
            ident = props['OBJECTID']
            if not isinstance(ident, int) or ident in seen:
                raise ValueError('Overlapping chart pages')
            seen.add(ident)
            name = clean(props.get('NAME'))
            code = clean(props['TYPE_CODE'])
            if source == 'artcc':
                level, center = props.get('LEVEL_'), clean(props.get('IDENT'))
                if code != 'ARTCC' or level not in ('U', 'L') or not center:
                    raise ValueError('Unexpected center record')
                label, code = center+' · '+name.title(), level
            else:
                label = name or code
            result.append(polygon(row, label, code))
        more = doc.get('exceededTransferLimit') or doc.get('properties', {}).get('exceededTransferLimit')
        if not more and len(rows) < 1000:
            break
        if not rows:
            raise ValueError('Missing chart page')
    else:
        raise ValueError('Chart is too large')
    if not result:
        raise ValueError('Empty FAA chart')
    return dict(features=result)


def restrictions(now):
    doc = json.loads(fetch(TFR_MAP, 6*MIB))
    generated = timestamp(doc.get('timeStamp'))
    if not generated or not -120 <= now-generated <= 600:
        raise ValueError('Stale TFR response')
    listing = json.loads(fetch(FAA+'tfrapi/getTfrList', 2*MIB))
    if not isinstance(listing, list) or len(listing) > 2000:
        raise ValueError('Missing FAA list')
    notices = {}
    for item in listing:
        ident = clean(item.get('notam_id'))
        if not NOTAM.fullmatch(ident) or ident in notices:
            raise ValueError('Invalid NOTAM number')
        notices[ident] = dict(id=ident, title=clean(item.get('description'), 230),
                              kind=clean(item.get('type'), 32), state=clean(item.get('state'), 16))
    result = []
    for row in features(doc):
        ident = clean(row['properties']['NOTAM_KEY']).split('-')[0]
        if not NOTAM.fullmatch(ident):
            raise ValueError('Invalid TFR identifier')
        # A notice can have many polygons, or none. Remove withdrawn IDs even
        # if the map service still has a shape. Never infer activity from a title.
        if ident in notices and row.get('geometry'):
            result.append(polygon(row, 'TFR '+ident, ident))
    if doc['features'] and not notices:
        raise ValueError('Empty FAA list conflicts with the map')
    return dict(features=result, notices=list(notices.values()), generated=generated)


def notice_period(raw, ident):
    # Only the notice-wide bounds. Individual areas may have separate schedules.
    root = xml(raw)
    node = root.find('./Group/Add/Not')
    if node is None or node.findtext('NotUid/txtNameAcctFac') != 'FDC':
        raise ValueError('Not an FDC notice')
    year, number = ident.split('/')
    if (node.findtext('NotUid/dateIndexYear','')[-1:] != year
            or node.findtext('NotUid/noSeqNo') != number):
        raise ValueError('NOTAM ID changed')

    def date(tag):
        text = node.findtext(tag)
        if not text:
            return None
        dt = datetime.fromisoformat(text.strip().replace('Z','+00:00'))
        return int((dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp())

    start, end = date('dateEffective'), date('dateExpire')
    if start and end and end <= start:
        raise ValueError('Invalid notice bounds')
    return dict(id=ident, start=start, end=end)


def remaining(data, now):
    if not data or now < data['fetched']:
        return 0
    expires = data['fetched'] + PERIODS[data['source']]
    if data['source'] == 'tfr':
        expires = min(expires, data['generated'] + 600)
    return max(0, expires-now)


class Airspace:
    """One bounded, in-memory cache per receiver. No background polling."""
    def __init__(self):
        self.locks = {key: threading.Lock() for key in PERIODS}
        self.cache = {}
        self.retry = {}
        self.details = {}
        self.detail_lock = threading.Lock()

    def layer(self, key):
        with self.locks[key]:
            now = int(time.time())
            data = self.cache.get(key)
            ttl = remaining(data, now)
            if ttl:
                return dict(data, refreshIn=ttl)
            if now < self.retry.get(key, 0):
                raise ValueError('Source temporarily unavailable')
            self.retry[key] = now+60
            result = restrictions(now) if key == 'tfr' else chart(key)
            data = dict(result, source=key, fetched=int(time.time()), type='FeatureCollection')
            ttl = remaining(data, data['fetched'])
            if not ttl:
                raise ValueError('Expired FAA response')
            self.cache[key] = data
            self.retry.pop(key, None)
            return dict(data, refreshIn=ttl)

    def period(self, ident):
        with self.detail_lock:
            data = self.cache.get('tfr')
            now = int(time.time())
            if (not remaining(data, now)
                    or not NOTAM.fullmatch(ident)
                    or not any(item['id'] == ident for item in data['notices'])):
                raise ValueError('Unknown or expired notice')
            if self.details.get('fetched') != data['fetched']:
                self.details = {'fetched': data['fetched']}
            if ident not in self.details:
                name = ident.replace('/', '_')
                raw = fetch(FAA+'download/detail_'+name+'.xml', 2*MIB)
                self.details[ident] = notice_period(raw, ident)
            if self.cache.get('tfr') is not data or not remaining(data, int(time.time())):
                raise ValueError('Notice expired during download')
            return self.details[ident]


def serve(handler, resource):
    cache = getattr(handler.server, 'us_airspace', None)
    if cache is None:
        return handler.error_json(503, 'Airspace unavailable')
    detail = re.fullmatch(r'notam/([0-9]_[0-9]{4})', resource)
    try:
        if resource in PERIODS:
            result = cache.layer(resource)
        elif detail:
            result = cache.period(detail[1].replace('_', '/'))
        else:
            return handler.error_json(404, 'Unknown airspace resource')
        payload = json.dumps(result, separators=(',',':'), allow_nan=False).encode()
    except Exception:
        return handler.error_json(503, 'FAA reference unavailable')
    return handler.respond(200, payload)
