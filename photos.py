"""On-demand Planespotters metadata. The browser loads the thumbnail directly."""
from collections import OrderedDict
from http.client import HTTPException
import json
import re
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, HTTPRedirectHandler, Request

from analytics import number
from targets import non_aircraft

ENDPOINT = 'https://api.planespotters.net/pub/photos/reg/'
MAX_JSON = 64 * 1024


def matches(reg, aircraft, details, stamp, now):
    """Only share the same registration that the viewer explicitly selected."""
    seen = number(aircraft.get('seen', 0))
    return bool(reg and re.fullmatch(r'(?=.*[A-Z])[A-Z0-9]{1,5}-?[A-Z0-9]{2,6}', reg)
                and reg not in {'UNKNOWN','UNKN','NONE','BLOCKED','NIL','TEST','PRIVATE'}
                and reg == details.get('registration')
                and number(stamp) is not None and -10 <= now-stamp <= 60
                and seen is not None and 0 <= seen <= 60
                and not (non_aircraft(aircraft) or aircraft.get('disputed_label') or
                         details.get('conflict') or details.get('identity_warning') or
                         details.get('category') == 'Ground vehicle'))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class PhotoLookup:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.lock = threading.Lock()
        self.cache = OrderedDict()
        self.resume = 0

    def get(self, reg, version):
        # Serialize cache misses, limit memory usage and respect provider backoff.
        if not self.lock.acquire(blocking=False):
            return 429, {'error':'busy'}
        try:
            now = time.monotonic()
            while self.cache and next(iter(self.cache.values()))[0] <= now:
                self.cache.popitem(last=False)
            if reg in self.cache:
                return 200, self.cache[reg][1]
            if now < self.resume:
                return 429, {'error':'limited'}
            self.resume = now + 1
            request = Request(ENDPOINT + reg, headers={
                'User-Agent': version+' (+https://github.com/hdtvspace/skyscope1090)',
                'Accept': 'application/json'})
            try:
                with self.opener.open(request,timeout=6) as response:
                    if response.headers.get_content_type() != 'application/json':
                        return 502, {'error':'unexpected'}
                    payload = response.read(MAX_JSON+1)
                    if len(payload) > MAX_JSON:
                        return 502, {'error':'unexpected'}
                    data = json.loads(payload)
            except HTTPError as exc:
                with exc:
                    if exc.code == 429:
                        wait = exc.headers.get('Retry-After','')
                        self.resume = time.monotonic() + (max(1,int(wait)) if re.fullmatch('[0-9]{1,8}',wait) else 60)
                        return 429, {'error':'limited'}
                    if exc.code == 403:
                        return 403, {'error':'denied'}
                    if exc.code == 404:
                        return 404, {'error':'missing'}
                    return 502, {'error':'provider'}
            except TimeoutError:
                return 504, {'error':'timeout'}
            except (OSError,URLError,HTTPException):
                return 502, {'error':'network'}
            except (ValueError,RecursionError):
                return 502, {'error':'unexpected'}
            photos = data.get('photos') if isinstance(data,dict) else None
            if photos == []:
                return 404, {'error':'missing'}
            if not isinstance(photos,list) or not isinstance(photos[0],dict):
                return 502, {'error':'unexpected'}
            # Never forward a provider page, headers, cookies or arbitrary metadata.
            item = photos[0]
            photo = {k:item[k] for k in ('link','photographer') if isinstance(item.get(k),str)}
            for name in ('thumbnail','thumbnail_large'):
                nested = item.get(name)
                if isinstance(nested,dict) and isinstance(nested.get('src'),str):
                    photo[name] = {'src':nested['src']}
            if len(photo)<3 or not photo.get('link') or not photo.get('photographer'):
                return 502, {'error':'unexpected'}
            result = {'photos':[photo]}
            self.cache[reg] = (now+600,result)
            if len(self.cache) > 128:
                self.cache.popitem(last=False)
            return 200, result
        finally:
            self.lock.release()
