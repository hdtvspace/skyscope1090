"""Run both gain views, real demo API, and local profile editor in Chrome."""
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
function ready(){
  return new Promise(resolve=>{
    if(!el('refresh').disabled)return resolve();
    const observer=new MutationObserver(()=>{
      if(!el('refresh').disabled){observer.disconnect();resolve()}
    });
    observer.observe(el('refresh'),{attributes:true});
  });
}
try{
  await ready();
  check(!el('gainView').hidden,'gain view '+el('banner').textContent);
  check(el('levels').children.length===10,'ten levels');
  check(el('candidate').textContent.includes('38.6'),'expected demo candidate');
  check(el('response').width>0,'gain bars');
  check(document.documentElement.scrollWidth<=innerWidth+1,'gain overflow');
  el('metric').value='noise';el('metric').dispatchEvent(new Event('change'));
  check(el('lineKey').textContent.includes('Noise'),'noise metric');
  el('limit').value='1';el('limit').dispatchEvent(new Event('change'));
  await ready();
  check(el('candidate').textContent.includes('28.0'),'adjusted ceiling');
  history.replaceState(null,'','#hardware');window.dispatchEvent(new Event('hashchange'));
  await ready();
  check(!el('comparison').hidden,'comparison '+el('banner').textContent);
  check(el('sectors').children.length===36,'bearing rows');
  check(el('differences').children.length===9,'summary rows');
  check(el('rangeUnit').textContent.includes('NM'),'nautical miles');
  el('units').click();el('theme').click();
  check(el('rangeUnit').textContent.includes('km'),'metric range');
  check(document.documentElement.scrollWidth<=innerWidth+1,'hardware overflow');
  const first=el('slots').firstElementChild;
  first.querySelector('button').click();
  check(el('editor').open,'profile dialog');
  el('name').value='Rig C';el('sdr').value='Test SDR';el('duplicate').click();
  check(!el('editor').open,'saved '+el('formError').textContent);
  check(JSON.parse(localStorage.getItem('skyscope1090.hardware.v1.demo'))[0].sdr==='Test SDR','persistence');
  check(!localStorage.getItem('skyscope1090.hardware.v1'),'demo isolation');
  check(el('comparison').hidden&&el('export').disabled,'stale results cleared');
  el('compare').click();await ready();
  check(!el('comparison').hidden&&el('legendA').textContent.includes('Rig C'),'saved window');
  const end=first.querySelector('.end');
  end.value=el('slots').lastElementChild.querySelector('.end').value;
  end.dispatchEvent(new Event('input'));
  el('compare').click();
  check(el('banner').textContent.includes('overlap')&&el('export').disabled,'overlap');
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>""".encode()


class DemoHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/gain.html?demo=1'):
            payload=payload.replace(b'</body>', CHECK+b'</body>')
        return super().respond(code,payload,*args,**kwargs)


@unittest.skipUnless(CHROME, 'set CHROMIUM_EXECUTABLE or install Google Chrome')
class GainBrowserTests(unittest.TestCase):
    def test_gain_comparison_and_profiles(self):
        server=ThreadingHTTPServer(('127.0.0.1',0),DemoHandler)
        server.verbose=False
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url=f'http://127.0.0.1:{server.server_port}/gain.html?demo=1&grid=1'
        for width in (1600,390):
            with self.subTest(width=width), tempfile.TemporaryDirectory() as profile:
                result=subprocess.run([CHROME,'--headless','--disable-gpu','--disable-background-networking',
                  '--no-first-run','--no-default-browser-check','--disable-extensions',f'--user-data-dir={profile}',
                  f'--window-size={width},950','--virtual-time-budget=12000','--dump-dom',url],
                  stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40,text=True)
                mark=re.search(r'<body[^>]*data-smoke="([^"]+)"',result.stdout)
                self.assertEqual(mark.group(1) if mark else None,'passed',
                                 f'{width}px: {mark} {result.stderr[-500:]} {result.stdout[900:2400]}')
