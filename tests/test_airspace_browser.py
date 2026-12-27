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
  el('openIDs').click();
  check(el('flightIDs').open&&el('idResults').childElementCount>=43,'flight ID directory');
  el('idGroup').value='Balloons'; el('idGroup').dispatchEvent(new Event('change'));
  el('idSearch').value='HBAL042'; el('idSearch').dispatchEvent(new Event('input'));
  check(el('idResults').childElementCount===1&&el('idResults').textContent.includes('High-altitude'),'ID search');
  check(el('flightIDs').scrollWidth<=el('flightIDs').clientWidth+1,'guide width');
  el('closeIDs').click();
  select('HBAL042');
  check(el('selectedModel').textContent==='Balloon'&&!el('idMatch').hidden,'balloon');
  el('idMatch').click();
  check(el('flightIDs').open&&el('idSearch').value==='HBAL','card link');
  el('closeIDs').click();
  select('RCH042');
  check(el('idMatch').textContent.includes('Mobility')&&el('selectedType').textContent==='C17','transport');
  select('FORTE42');
  check(el('idMatch').textContent.includes('Unverified'),'tentative ID');
  select('7777XCAN');
  check(el('idMatch').hidden,'clear ID');
  check(el('selectedModel').textContent==='ADS-B ground station','mast details');
  check(el('routeSection').hidden&&el('selectedType').textContent==='GROUND','no itinerary');
  select('DEMO08');
  check(el('selectedModel').textContent==='ATR 72-600','regional aircraft');
  select('DEMO17');
  check(el('selectedSpecs').textContent.includes('Military transport'),'transport');
  select('DEMO03');
  check(!el('routeSection').hidden,'restore route');
  check(!el('selectedCard').hidden,'card');
  check(el('selectedModel').textContent==='Airbus A321neo','model');
  check(el('itinerary').textContent.includes('HAM')&&el('itinerary').textContent.includes('GCLP'),'airports');
  check(el('remaining').textContent.includes('NM')&&el('eta').textContent.includes('UTC'),'aviation');
  el('moreFlight').open=true;
  el('units').click();
  check(el('remaining').textContent.includes('km')&&el('moreFlight').open,'units');
  el('wxOpen').click();
  check(el('wxDialog').open&&el('wxRaw').textContent.includes('DEMO'),'weather');
  check(el('wxFlightValues').textContent.includes('km/h'),'weather units');
  check(el('wxAirfield').length===4&&el('wxCategory').textContent==='VFR','airports');
  el('wxAirfield').selectedIndex=2;
  el('wxAirfield').dispatchEvent(new Event('change'));
  check(el('wxCategory').textContent==='IFR','airport change');
  check(el('wxDialog').scrollWidth<=el('wxDialog').clientWidth+1,'weather overflow');
  el('wxClose').click();
  el('wxAlerts').click();
  check(el('wxCount').hidden&&el('wxNotices').hidden,'alerts off');
  el('wxAlerts').click();
  check(!el('wxCount').hidden&&!el('wxNotices').hidden,'alerts on');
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


HISTORY_CHECK = b"""<script type="module">
const el=id=>document.getElementById(id);
try{
  if(el('wxHistoryStation').value!=='DEMO')throw Error('history');
  for(const opt of el('wxPair').options){
    el('wxPair').value=opt.value;
    el('wxPair').dispatchEvent(new Event('change'));
    if(!parseInt(el('wxSamples').textContent)||!el('wxReadout').textContent)throw Error('plot '+opt.value);
  }
  el('units').click();el('theme').click();
  if(document.documentElement.scrollWidth>innerWidth+1)throw Error('history overflow');
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>"""


class DemoHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/?demo=1'):
            payload = payload.replace(b'</body>', CHECK+b'</body>')
        elif self.path.startswith('/analytics.html?demo=1'):
            payload = payload.replace(b'</body>', HISTORY_CHECK+b'</body>')
        elif self.path == '/demo.mjs':
            payload = payload.replace(b'const period=(seconds)', b"aircraft[6].flight='7777XCAN';const period=(seconds)")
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
        for width, page in ((1600,''),(390,''),(1600,'analytics.html'),(390,'analytics.html')):
            url = f'http://127.0.0.1:{server.server_port}/{page}?demo=1&grid=1'
            with self.subTest(width=width, page=page), tempfile.TemporaryDirectory() as profile:
                result = subprocess.run(
                    [CHROME, '--headless', '--disable-gpu', '--disable-background-networking',
                     '--no-first-run', '--no-default-browser-check', '--disable-extensions',
                     f'--user-data-dir={profile}', f'--window-size={width},950', '--dump-dom', url],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=40, text=True)
                mark = re.search(r'<body[^>]*data-smoke="([^"]+)"', result.stdout)
                self.assertEqual(mark.group(1) if mark else None, 'passed',
                                 f'{width}px: {mark} {result.stderr[-500:]}')
        print('Airspace browser checks passed at desktop and mobile widths.')
