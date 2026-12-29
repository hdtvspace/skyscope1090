"""Verify the complete station dashboard page in Chrome without contacting a provider."""
from http.server import ThreadingHTTPServer
import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
import unittest

from stations import Dashboard
from server import Handler

CHROME = os.getenv('CHROMIUM_EXECUTABLE') or shutil.which('google-chrome')
SCRIPT = """<script type="module">
const el=id=>document.getElementById(id);
function check(ok,msg){if(!ok)throw Error(msg)}
try{
  if(el('refresh').disabled)await new Promise(resolve=>{
    const observer=new MutationObserver(()=>{
      if(!el('refresh').disabled){observer.disconnect();resolve()}
    });
    observer.observe(el('refresh'),{attributes:true});
  });
  const fits=()=>document.documentElement.scrollWidth<=innerWidth+1;
  check(fits(),'overflow');
  if(location.search.includes('demo=1')){
    check(el('cards').children.length===2,'station count');
    check(el('configure').hidden,'safe demo');
    check(el('cards').textContent.includes('NM'),'aviation');
    check(el('trend').querySelectorAll('rect').length===48,'24 hours');
    check(el('bearings').querySelectorAll('path').length===72,'36 sectors');
    el('units').click(); el('theme').click();
    check(el('cards').textContent.includes('468 km'),'metric');
    check(document.documentElement.dataset.theme==='light','theme');
    el('metric').value='gain';
    el('metric').dispatchEvent(new Event('change'));
    check(el('trend').textContent.includes('dB'),'gain');
    el('first').selectedIndex=1;
    el('first').dispatchEvent(new Event('change'));
    check(el('second').selectedIndex===0,'distinct station pair');
    el('values').parentElement.open=true;
    el('values').parentElement.dispatchEvent(new Event('toggle'));
    check(el('values').textContent.includes('350–360°')&&fits(),'detail table');
  }else{
    check(el('cards').children.length===1&&!el('intro').hidden,'single station');
    check(el('cards').textContent.includes('No fresh traffic'),'missing data');
    el('configure').click();
    check(el('editor').open&&el('copy').disabled,'configuration');
    const inputs=el('peers').querySelectorAll('input');
    inputs[0].value='North';
    inputs[1].value='http://receiver-b:8089';
    inputs[1].dispatchEvent(new Event('input',{bubbles:true}));
    check(el('command').value.includes("--station 'North' 'http://receiver-b:8089'"),'command');
    check(el('editor').scrollWidth<=el('editor').clientWidth+1,'dialog overflow');
    el('peers').querySelector('button').click();
    check(!el('command').value.includes('--station'),'remove receiver');
    el('close').click();
  }
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>"""


class BrowserHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/stations.html'):
            payload=payload.replace(b'</body>', SCRIPT.encode()+b'</body>')
        return super().respond(code,payload,*args,**kwargs)


@unittest.skipUnless(CHROME, 'set CHROMIUM_EXECUTABLE or install Google Chrome')
class StationBrowserTests(unittest.TestCase):
    def test_demo_and_setup(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),BrowserHandler)
        server.verbose=False
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with tempfile.TemporaryDirectory() as folder:
            server.network=Dashboard(Path(folder)/'empty.json',lambda: (None,None,None))
            for width,mode in ((1600,'?demo=1&grid=1'),(390,'?demo=1&grid=1'),(390,'')):
                with self.subTest(width=width,mode=mode), tempfile.TemporaryDirectory() as profile:
                    url=f'http://127.0.0.1:{server.server_port}/stations.html{mode}'
                    result=subprocess.run([CHROME,'--headless','--disable-gpu','--disable-background-networking',
                      '--no-first-run','--no-default-browser-check','--disable-extensions',f'--user-data-dir={profile}',
                      f'--window-size={width},950','--virtual-time-budget=12000','--dump-dom',url],
                      stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40,text=True)
                    mark=re.search(r'<body[^>]*data-smoke="([^"]+)"',result.stdout)
                    self.assertEqual(mark.group(1) if mark else None,'passed',
                                     f'{width}px: {mark} {result.stderr[-500:]} {result.stdout[900:2400]}')
