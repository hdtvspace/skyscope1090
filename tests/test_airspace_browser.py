"""Headless Chrome smoke test when installed, including on hosted Linux CI runners."""
from http.server import ThreadingHTTPServer
import os
import re
import shutil
import subprocess
import tempfile
import threading
import unittest

from server import Handler


CHROME = os.getenv('CHROMIUM_EXECUTABLE') or shutil.which('google-chrome')
# Run after the production module has initialized. The server and fixture are
# local to this test. Never inject test code into the installed application.
CHECK = b"""<script type="module">
const el=id=>document.getElementById(id);
function check(ok,msg){if(!ok)throw new Error(msg)}
try{
  const select=name=>{
    const row=Array.from(el('rows').children).find(r=>r.textContent.includes(name));
    check(row,'missing '+name);
    row.click();
  };
  select('DEMO03');
  check(!el('selectedCard').hidden,'card');
  check(el('selectedModel').textContent==='Airbus A321neo','model');
  check(el('itinerary').textContent.includes('HAM')&&el('itinerary').textContent.includes('GCLP'),'airports');
  check(el('remaining').textContent.includes('NM')&&el('eta').textContent.includes('UTC'),'aviation');
  el('moreFlight').open=true;
  el('units').click();
  check(el('remaining').textContent.includes('km')&&el('moreFlight').open,'units');
  el('theme').click();
  check(!el('fitLeg').hidden,'direct line');
  el('fitLeg').click();
  check(el('flightBody').hidden,'collapse');
  el('collapseCard').click();
  check(!el('flightBody').hidden,'expand');
  select('DEMO01');
  check(el('itinerary').textContent.includes('FUE')&&el('legMetrics').hidden,'intermediate stops');
  select('DEMO02');
  check(el('itinerary').textContent.includes('No known')&&el('fitLeg').hidden,'unknown');
  el('closeCard').click();
  check(el('selectedCard').hidden,'deselect');
  check(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow');
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>"""


class DemoHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/?demo=1'):
            payload = payload.replace(b'</body>', CHECK+b'</body>')
        return super().respond(code, payload, *args, **kwargs)


@unittest.skipUnless(CHROME, 'set CHROMIUM_EXECUTABLE or install Google Chrome')
class AirspaceBrowserTests(unittest.TestCase):
    def test_selection_on_offline_grid(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), DemoHandler)
        server.verbose = False
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url = f'http://127.0.0.1:{server.server_port}/?demo=1&grid=1'
        for width in (1600, 390):
            with self.subTest(width=width), tempfile.TemporaryDirectory() as profile:
                result = subprocess.run(
                    [CHROME, '--headless', '--disable-gpu', '--disable-background-networking',
                     '--no-first-run', '--no-default-browser-check', '--disable-extensions',
                     f'--user-data-dir={profile}', f'--window-size={width},950', '--dump-dom', url],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=40, text=True)
                mark = re.search(r'<body[^>]*data-smoke="([^"]+)"', result.stdout)
                self.assertEqual(mark.group(1) if mark else None, 'passed',
                                 f'{width}px: {mark} {result.stderr[-500:]}')
        print('Airspace browser checks passed at desktop and mobile widths.')
