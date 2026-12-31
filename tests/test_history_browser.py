"""Headless Chrome smoke test of the actual offline replay UI."""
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
CHECK = """<script type="module">
const el=id=>document.getElementById(id);
function check(ok,msg){if(!ok)throw Error(msg)}
try{
  check(el('rows').children.length===6,'demo logbook');
  el('discover').open=true;
  check(el('typeList').children.length===6&&el('typeCount').textContent.includes('6 first'),'recent types');
  el('typeMode').value='rare';el('typeMode').dispatchEvent(new Event('change'));
  check(el('typeList').textContent.includes('three UTC'),'minimum history');
  el('typeMode').value='all';el('typeMode').dispatchEvent(new Event('change'));
  check(document.documentElement.scrollWidth<=innerWidth+1,'discovery width');
  el('discover').open=false;
  check(el('flightTitle').textContent==='DEMO01','initial track');
  check(el('replayBadge').textContent.includes('SYNTHETIC'),'demo state');
  Array.from(el('rows').children).find(r=>r.textContent.includes('DEMO29')).click();
  check(el('flightModel').textContent.includes('Dassault Falcon 8X'),'business jet family');
  check(!el('flightModel').textContent.includes('EASy'),'no inferred avionics');
  const row=Array.from(el('rows').children).find(r=>r.textContent.includes('DEMO03'));
  row.click();
  check(el('flightTitle').textContent==='DEMO03','selection');
  check(el('flightModel').textContent.includes('Partenavia'),'model');
  const slider=el('timeline');
  slider.value=Number(slider.min)+800;
  slider.dispatchEvent(new Event('input'));
  check(el('observationNote').textContent.includes('Reception gap'),'gap');
  check(el('altitude').textContent==='—','no fictional altitude');
  el('nextSample').click();
  check(el('pointSource').textContent==='MLAT','next recorded fix');
  el('play').click();
  check(el('play').textContent.includes('Pause'),'play');
  el('play').click();
  check(el('play').textContent.includes('Play'),'pause');
  el('units').click();
  check(el('altHeader').textContent.includes('(m)'),'metric');
  el('theme').click();
  el('search').value='P68';
  el('filters').dispatchEvent(new Event('submit',{cancelable:true}));
  check(el('rows').children.length===1,'filter');
  check(!el('exportTrack').disabled&&!el('exportLog').disabled,'exports');
  check(document.documentElement.scrollWidth<=innerWidth+1,'horizontal overflow');
  document.body.dataset.smoke='passed';
}catch(e){document.body.dataset.smoke=String(e)}
</script>""".encode("utf-8")


class HistoryHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/history.html?demo=1'):
            payload=payload.replace(b'</body>',CHECK+b'</body>')
        return super().respond(code,payload,*args,**kwargs)


@unittest.skipUnless(CHROME,'set CHROMIUM_EXECUTABLE or install Google Chrome')
class HistoryBrowserTests(unittest.TestCase):
    def test_demo_replay(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),HistoryHandler)
        server.verbose=False
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url=f'http://127.0.0.1:{server.server_port}/history.html?demo=1&grid=1'
        for width in (1600,390):
            with self.subTest(width=width), tempfile.TemporaryDirectory() as profile:
                result=subprocess.run([CHROME,'--headless','--disable-gpu','--disable-background-networking',
                  '--no-first-run','--no-default-browser-check','--disable-extensions',f'--user-data-dir={profile}',
                  f'--window-size={width},950','--dump-dom',url],stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40,text=True)
                mark=re.search(r'<body[^>]*data-smoke="([^"]+)"',result.stdout)
                self.assertEqual(mark.group(1) if mark else None,'passed',f'{width}px: {mark} {result.stderr[-500:]}')
