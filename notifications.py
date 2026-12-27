"""Opt-in outbound alerts. No request parameter or decoder field selects a destination."""
import ipaddress
import json
import queue
import re
import threading
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def permitted(url, home=False):
    try:
        p = urlsplit(url)
        if (not p.hostname or p.username is not None or p.password is not None or p.fragment
                or p.query or p.port == 0 or not p.path.strip('/') or not url.isascii()
                or re.search(r'[\s\\\x00-\x1f]', url)):
            return False
        if home and not re.fullmatch(r'/api/webhook/[\w-]+', p.path):
            return False
        if p.scheme == 'https':
            return True
        # A local Home Assistant instance may not have a TLS endpoint.
        if home and p.scheme == 'http':
            address = ipaddress.ip_address(p.hostname)
            return any(address in ipaddress.ip_network(cidr) for cidr in
                       ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '::1/128', 'fc00::/7'))
    except ValueError:
        pass
    return False


def send(request):
    opener = build_opener(ProxyHandler({}), NoRedirect())
    with opener.open(request, timeout=6) as response:
        if not 200 <= response.status < 300:
            raise ValueError('Delivery failed')


class Notifications:
    def __init__(self, env):
        self.events = {e.strip() for e in env.get('SKYSCOPE_NOTIFY_EVENTS', 'fault,recovery').lower().split(',')}
        self.label = env.get('SKYSCOPE_NOTIFY_NAME', 'SkyScope 1090').strip()[:48] or 'SkyScope 1090'
        self.routes = {}
        self.status = {}
        self.queue = queue.Queue(32)
        self.stop = threading.Event()
        ntfy = env.get('SKYSCOPE_NTFY_URL', '')
        token = env.get('SKYSCOPE_NTFY_TOKEN', '')
        ha = env.get('SKYSCOPE_HA_WEBHOOK', '')
        bot = env.get('SKYSCOPE_TELEGRAM_TOKEN', '')
        chat = env.get('SKYSCOPE_TELEGRAM_CHAT', '')
        if ntfy or token:
            self.register('ntfy', permitted(ntfy) and not re.search(r'[\r\n]', token),
                          (ntfy, token))
        if ha:
            self.register('Home Assistant', permitted(ha, True), (ha, ''))
        if bot or chat:
            self.register('Telegram', re.fullmatch(r'[0-9]+:[\w-]+', bot) and
                          re.fullmatch(r'(?:-?[0-9]+|@[a-zA-Z0-9_]+)', chat),
                          ('https://api.telegram.org/bot'+bot+'/sendMessage', chat))

    def register(self, name, valid, route):
        self.status[name] = 'Ready' if valid else 'Invalid configuration'
        if valid:
            self.routes[name] = route

    def request(self, name, event):
        url, extra = self.routes[name]
        if event['kind'] in ('favorite','type'):
            event = dict(event, detail=event['detail']+'\nMay include VRS (CC0) and Mictronics Aircraft Database '
                         '(ODC-By 1.0) https://github.com/Mictronics/aircraft-database')
        text = f"{self.label} · {event['title']}\n{event['detail']}"
        headers = {'Content-Type': 'application/json'}
        if name == 'ntfy':
            body = text.encode('utf-8')
            headers['Content-Type'] = 'text/plain; charset=utf-8'
            if extra:
                headers['Authorization'] = 'Bearer '+extra
        elif name == 'Telegram':
            body = json.dumps(dict(chat_id=extra, text=text)).encode()
        else:
            body = json.dumps(dict(receiver=self.label, **event)).encode()
        return Request(url, data=body, headers=headers, method='POST')

    def publish(self, event):
        if not self.routes or event['kind'] not in self.events:
            return
        try:
            self.queue.put_nowait(event)
        except queue.Full:
            for name in self.routes:
                self.status[name] = 'Queue full'

    def run(self):
        while not self.stop.is_set():
            try:
                event = self.queue.get(timeout=1)
            except queue.Empty:
                continue
            if time.time()-event['time'] > 600:
                continue
            for name in self.routes:
                try:
                    send(self.request(name, event))
                    self.status[name] = 'Delivered'
                except Exception:
                    # Errors may contain the full URL including a secret.
                    self.status[name] = 'Delivery failed'
            self.stop.wait(2)
