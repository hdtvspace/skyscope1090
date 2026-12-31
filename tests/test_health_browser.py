"""Verify the complete receiver health page in Chrome without contacting a provider."""
from http.server import ThreadingHTTPServer
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest

from health import demo_snapshot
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
  if(location.search.includes('demo=1')){
    check(!el('dashboard').hidden,'dashboard '+el('banner').textContent);
    check(el('summary').textContent.includes('1 active alert'),'active alert');
    check(el('services').textContent.includes('52 peers'),'MLAT sample');
    check(el('resources').textContent.includes('52.4'),'temperature');
    check(!el('storagePanel').hidden&&el('profileName').textContent==='Balanced','active storage profile');
    check(el('writeMetrics').textContent.includes('52 MiB')&&el('writeMetrics').textContent.includes('Demo disk'),'write metrics');
    check(el('storageStreams').textContent.includes('save 60 s')&&el('dbSizes').textContent.includes('Mictronics'),'recorder details');
    check(el('rangeRows').children.length===36&&el('rangePlot').querySelectorAll('path').length>=36,'directions');
    check(el('rangeSummary').textContent.includes('210')&&el('rangeFocus').textContent.includes('NM'),'directional range');
    el('rangeRows').closest('details').open=true;
    check(el('gainLink').href.includes('demo=1&grid=1'),'demo navigation');
    check(el('readings').textContent.includes('NM'),'aviation');
    check(fits(),'dashboard overflow');
    el('units').click();el('theme').click();
    check(el('readings').textContent.includes('412.8 km'),'metric');
    check(el('rangeFocus').textContent.includes('km')&&fits(),'sector units');
    check(document.documentElement.dataset.theme==='light','theme');
    el('filter').value='type';el('filter').dispatchEvent(new Event('change'));
    check(el('timeline').children.length===1&&el('timeline').textContent.includes('A400'),'event filter');
    el('configure').click();
    check(el('editor').open&&el('temp_c').value==='80','rules');
    check(el('editor').scrollWidth<=el('editor').clientWidth+1,'rule overflow');
    el('types').value='AT76=bad';el('download').click();
    check(!el('types').validity.valid,'invalid rule');
    el('types').value='at76,AT76 e295';el('types').dispatchEvent(new Event('input',{bubbles:true}));
    let file,blob;
    URL.createObjectURL=b=>{blob=b;return 'blob:test'};
    HTMLAnchorElement.prototype.click=function(){file=this.download};
    el('download').click();
    check(file==='health.env','env filename');
    const config=await blob.text();
    check(config.includes('SKYSCOPE_HEALTH_WRITES_MIB=512')&&config.includes('SKYSCOPE_HEALTH_TYPES=AT76,E295')&&!config.includes('TOKEN'),'env rules');
    el('close').click();
    check(fits(),'metric overflow');
  }else if(location.search.includes('probe=')){
    const helper=location.search.includes('probe=helper');
    const services=el('services').textContent;
    check(!el('dashboard').hidden&&fits(),'probe status at mobile width');
    if(helper){
      check(services.includes('local SkyScope helper')&&services.includes('52 peers'),'helper status');
    }else{
      check(services.includes('denied access')&&!services.includes('readsb'),'access error');
      check(el('services').querySelector('a').hash==='#services-and-mlat-troubleshooting','probe help');
      check(el('summary').textContent==='Partial data','missing service information');
    }
  }else{
    check(el('dashboard').hidden&&!el('banner').hidden,'no invented status');
    check(el('configure').disabled&&fits(),'unavailable state');
  }
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>"""


class BrowserHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/health.html'):
            payload=payload.replace(b'</body>', SCRIPT.encode()+b'</body>')
        return super().respond(code,payload,*args,**kwargs)


@unittest.skipUnless(CHROME, 'set CHROMIUM_EXECUTABLE or install Google Chrome')
class HealthBrowserTests(unittest.TestCase):
    def test_demo_and_unavailable(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),BrowserHandler)
        server.verbose=False
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        for width,mode in ((1600,'?demo=1&grid=1'),(390,'?demo=1&grid=1'),(390,''),
                           (390,'?probe=denied'),(390,'?probe=helper')):
            with self.subTest(width=width,mode=mode), tempfile.TemporaryDirectory() as profile:
                if mode.startswith('?probe='):
                    snapshot=demo_snapshot(int(time.time()))
                    snapshot.update(demo=False,active=[],service_source=mode.split('=')[1])
                    if snapshot['service_source']=='denied':
                        snapshot['services']=[]
                    server.health=SimpleNamespace(snapshot=snapshot)
                url=f'http://127.0.0.1:{server.server_port}/health.html{mode}'
                result=subprocess.run([CHROME,'--headless','--disable-gpu','--disable-background-networking',
                  '--no-first-run','--no-default-browser-check','--disable-extensions',f'--user-data-dir={profile}',
                  f'--window-size={width},950','--virtual-time-budget=12000','--dump-dom',url],
                  stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40,text=True)
                mark=re.search(r'<body[^>]*data-smoke="([^"]+)"',result.stdout)
                self.assertEqual(mark.group(1) if mark else None,'passed',
                                 f'{width}px: {mark} {result.stderr[-500:]} {result.stdout[900:2400]}')
