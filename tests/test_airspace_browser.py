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
  el('setup').click();
  check(el('wheelSpeed').value==='100','default zoom speed');
  check(el('storageAction').hidden&&el('storageProfile').value==='balanced','storage preview');
  el('storageProfile').value='saver';
  el('storageProfile').dispatchEvent(new Event('change'));
  check(el('storageHint').textContent.includes('120 s'),'saver profile preview');
  check(el('settings').scrollWidth<=el('settings').clientWidth+1,'settings width');
  check(el('smartLabels').checked&&el('trailMode').value==='selected','airspace defaults');
  el('trailMode').value='off';
  el('trailMode').dispatchEvent(new Event('change'));
  check(el('trailMinutes').disabled,'duration off');
  el('trailMode').value='all';
  el('trailMode').dispatchEvent(new Event('change'));
  check(!el('trailMinutes').disabled,'duration enabled');
  el('trailMinutes').value='10';
  el('wheelSpeed').value='50';
  el('wheelSpeed').dispatchEvent(new Event('input'));
  check(el('wheelLabel').textContent==='50%','zoom label');
  el('save').click();
  check(JSON.parse(localStorage.getItem('skyscope1090.settings.v1')).wheelSpeed===50,'saved zoom speed');
  const settings=JSON.parse(localStorage.getItem('skyscope1090.settings.v1'));
  check(settings.trailMode==='all'&&settings.trailMinutes===10&&settings.smartLabels,'saved trails');
  el('openLayers').click();
  check(el('layerCenter').open&&el('layer-de').disabled,'reference files stay offline in demo');
  check(el('layerCenter').scrollWidth<=el('layerCenter').clientWidth+1,'layer center width');
  for(const key of ['tfr','sua','artcc'])check(el('layer-'+key).disabled,'FAA layers stay offline in demo');
  check(el('tfrStatus').hidden,'no TFR status in demo');
  const opacity=el('layer-de').closest('div').querySelector('input[type=range]');
  opacity.value='33';
  opacity.dispatchEvent(new Event('input'));
  opacity.dispatchEvent(new Event('change'));
  check(JSON.parse(localStorage.getItem('skyscope1090.settings.v1')).layers.de.opacity===33,'opacity saved');
  el('closeLayers').click();
  el('airports').click();
  check(!el('airportBar').hidden&&el('showAxes').checked,'airport controls');
  el('showStrips').click();
  check(el('showAxes').disabled,'axes follow runway setting');
  el('showStrips').click();
  el('measure').click();
  check(!el('measureBar').hidden&&el('mapCanvas').classList.contains('measuring'),'measure');
  check(document.documentElement.scrollWidth<=innerWidth+1,'tools width');
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
  check(el('measureBar').hidden,'end measurement');
  el('airports').click();
  el('openViews').click();
  check(el('bookmarks').open,'bookmarks dialog');
  el('viewName').value='Sky <view>';
  el('saveView').click();
  const views=()=>JSON.parse(localStorage.getItem('skyscope1090.settings.v1.bookmarks.demo'));
  const savedView=views()[0];
  check(savedView.name==='Sky <view>'&&Object.keys(savedView).length===4,'saved camera');
  check(!localStorage.getItem('skyscope1090.settings.v1.bookmarks.live'),'separate live views');
  check(el('viewList').querySelector('strong').textContent===savedView.name,'plain text');
  check(el('bookmarks').scrollWidth<=el('bookmarks').clientWidth+1,'bookmark width');
  el('closeViews').click();
  el('zoomIn').click();
  el('openViews').click();
  el('viewList').querySelector('.open-view').click();
  check(!el('bookmarks').open,'restore camera');
  el('openViews').click();
  el('viewName').value='Check';
  el('saveView').click();
  check(views()[0].zoom===savedView.zoom&&views().length===2,'restored zoom');
  const confirm=window.confirm;
  window.confirm=()=>true;
  el('viewList').querySelector('li button:last-child').click();
  window.confirm=confirm;
  check(views().length===1,'delete bookmark');
  el('closeViews').click();
  el('openIDs').click();
  check(el('flightIDs').open&&el('idResults').childElementCount>=46,'flight ID directory');
  el('idGroup').value='Balloons'; el('idGroup').dispatchEvent(new Event('change'));
  el('idSearch').value='HBAL042'; el('idSearch').dispatchEvent(new Event('input'));
  check(el('idResults').childElementCount===1&&el('idResults').textContent.includes('High-altitude'),'ID search');
  check(el('flightIDs').scrollWidth<=el('flightIDs').clientWidth+1,'guide width');
  el('closeIDs').click();
  const symbol=el('selectedSymbol');
  const filter=value=>{
    el('filter').value=value;
    el('filter').dispatchEvent(new Event('change'));
  };
  // The test fixture replaces one of the 42 aircraft with a fixed mast.
  check(el('total').textContent==='41','aircraft counter');
  filter('vehicles');
  check(el('rows').children.length===3,'airport vehicle filter');
  select('FIRE01');
  check(el('follow').hidden,'no vehicle follow');
  check(symbol.dataset.shape==='emergency'&&el('selectedModel').textContent==='Airport emergency vehicle','emergency');
  check(el('routeSection').hidden&&el('historyAircraft').hidden,'no aircraft features for vehicles');
  select('OPS02');
  check(symbol.dataset.shape==='service'&&el('selectedModel').textContent==='Airport service vehicle','category C2');
  select('RAMP03');
  check(symbol.dataset.shape==='vehicle'&&el('selectedModel').textContent==='Ground vehicle','database type');
  filter('aircraft');
  check(el('rows').children.length===41&&el('rows').textContent.includes('DEMO04'),'keep parked aircraft');
  select('DEMO04');
  check(symbol.dataset.shape==='a220'&&el('selectedModel').textContent==='BD-500-1A10','parked A220');
  check(el('selectedSpecs').textContent.includes('Airbus A220-100'),'recognizable family');
  filter('all');
  el('search').value='little wing';
  el('search').dispatchEvent(new Event('input'));
  check(el('rows').children.length===1,'UL nickname search');
  select('D-MABC');
  check(symbol.dataset.shape==='ultralight'&&el('selectedModel').textContent==='Ultralight aircraft','UL symbol');
  check(el('selectedSpecs').textContent.includes('Little Wing')&&el('selectedType').hidden,'UL report without type');
  el('search').value='';
  el('search').dispatchEvent(new Event('input'));
  select('CHX42');
  check(el('photoBox').hidden&&el('spotBadge').hidden,'no external photos or local log in demo');
  const follows=()=>el('follow').getAttribute('aria-pressed')==='true';
  el('follow').click();
  check(follows()&&!el('follow').hidden,'follow aircraft');
  el('zoomIn').click();
  check(follows(),'follow across zoom');
  el('map').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));
  check(!follows(),'stop following after manual pan');
  el('follow').click();
  filter('vehicles');
  check(!follows(),'filter ends follow');
  filter('all');
  select('CHX42');
  check(symbol.dataset.shape==='helicopter'&&symbol.clientWidth>=24,'rescue SVG');
  check(symbol.firstElementChild.getTotalLength()>0&&symbol.style.transform,'visible outline');
  check(el('selectedModel').textContent.includes('Rescue helicopter')&&el('selectedType').hidden,'no invented type');
  check(el('idMatch').textContent.includes('DRF Luftrettung')&&el('idMatch').textContent.includes('Usual station aircraft'),'station');
  check(el('selectedCard').scrollWidth<=el('selectedCard').clientWidth+1,'card width');
  el('idMatch').click();
  check(el('idResults').childElementCount===1&&el('idResults').textContent.includes('H145'),'station reference');
  el('closeIDs').click();
  const color=symbol.firstElementChild.getAttribute('fill');
  el('colorMode').value='altitude'; el('colorMode').dispatchEvent(new Event('change'));
  check(symbol.firstElementChild.getAttribute('fill')!==color,'altitude color');
  el('colorMode').value='source'; el('colorMode').dispatchEvent(new Event('change'));
  check(symbol.firstElementChild.getAttribute('fill')===color,'source color');
  select('CHXE5');
  check(symbol.dataset.shape==='rescueFive'&&el('selectedModel').textContent.includes('H145 (D-3)'),'five blades');
  check(el('selectedType').textContent==='EC45'&&!el('selectedType').hidden,'received type');
  select('HBAL042');
  check(symbol.dataset.shape==='balloon'&&symbol.style.transform==='rotate(0deg)','upright balloon');
  check(el('selectedModel').textContent==='Balloon'&&!el('idMatch').hidden,'balloon');
  el('idMatch').click();
  check(el('flightIDs').open&&el('idSearch').value==='HBAL','card link');
  el('closeIDs').click();
  select('RCH042');
  check(el('idMatch').textContent.includes('Mobility')&&el('selectedType').textContent==='C17','transport');
  select('FORTE42');
  check(el('idMatch').textContent.includes('Unverified'),'tentative ID');
  select('7777XCAN');
  check(symbol.dataset.shape==='mast','station SVG');
  check(el('idMatch').hidden,'clear ID');
  check(el('selectedModel').textContent==='ADS-B ground station','mast details');
  check(el('routeSection').hidden&&el('selectedType').textContent==='GROUND','no itinerary');
  select('DEMO08');
  check(el('selectedModel').textContent==='ATR 72-600','regional aircraft');
  select('DEMO17');
  check(el('selectedSpecs').textContent.includes('Military transport'),'transport');
  select('DEMO29');
  check(symbol.dataset.shape==='falconTrijet'&&symbol.firstElementChild.getTotalLength()>0,'trijet SVG');
  check(el('selectedModel').textContent==='Dassault Falcon 8X EASy III','Falcon avionics');
  check(el('selectedSpecs').textContent.includes('Business jet'),'business jet category');
  select('DEMO35');
  check(symbol.dataset.shape==='largeBusiness'&&el('selectedModel').textContent==='Dassault Falcon 6X','Falcon twin');
  select('DEMO03');
  check(symbol.dataset.shape==='stretch','airliner SVG');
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
            payload = payload.replace(b'const period=(seconds)', (
                b"aircraft[6].flight='7777XCAN';"
                b"Object.assign(aircraft[11],{flight:'',r:'D-MABC',t:'',category:'B4',reported_nickname:'Little Wing'});"
                b"const period=(seconds)"))
            payload = payload.replace(b'function demoDetails(a){',
                                      b'function demoDetails(a){if(a.reported_nickname)return {reported_nickname:a.reported_nickname};')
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
