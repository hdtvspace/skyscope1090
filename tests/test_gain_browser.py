"""Exercise the demo and live hardware selectors with fresh Chrome profiles."""
from http.server import ThreadingHTTPServer
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import unittest

from analytics import Analytics
from server import Handler

CHROME = os.getenv('CHROMIUM_EXECUTABLE') or shutil.which('google-chrome')
START = """<script type="module">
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
"""
DEMO = """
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
  check(first.querySelector('.profile').value==='profile-demo0','demo baseline');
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
"""
LIVE = """
  const key='skyscope1090.hardware.v1';
  const [a,b]=el('slots').children;
  const left=a.querySelector('.profile'),right=b.querySelector('.profile');
  const choose=(select,id)=>{select.value=id;select.dispatchEvent(new Event('change'))};
  check(!localStorage.getItem(key)&&!left.value&&!right.value,'no auto-assigned setup');
  for(const select of [left,right]){
    check(select.querySelectorAll('optgroup[label="Hardware templates"] option').length>=7,'templates missing');
    check(!select.querySelector('option[value^="profile-"]'),'unexpected demo profiles');
  }
  const start=a.querySelector('.start');
  start.value=start.value.slice(0,-2)+'15';
  start.dispatchEvent(new Event('input'));
  const edited=start.value;
  choose(left,'template-rtl-sdr-blog-v3-uputronics');
  choose(right,'template-airspy-mini');
  check(start.value===edited&&a.querySelector('.components').textContent.includes('Uputronics'),'template reset');
  check(!localStorage.getItem(key)&&!el('savedWindows').children.length,'templates persisted');
  el('compare').click();await ready();
  check(!el('comparison').hidden&&el('legendB').textContent.includes('Airspy Mini'),'live comparison '+el('banner').textContent);
  check(el('caution').textContent.includes('missing')&&el('export').disabled,'no synthetic measurements');
  check(document.documentElement.scrollWidth<=innerWidth+1,'live overflow');
  a.querySelector('button').click();
  check(el('editor').open&&el('sdr').value==='RTL-SDR Blog V3'&&el('lna').value.includes('Uputronics'),'editor defaults');
  check(el('remove').hidden&&el('duplicate').hidden&&el('filter').list.options.length,'template editor');
  el('name').value='Roof test';el('antenna').value='Custom vertical';el('saveProfile').click();
  const saved=JSON.parse(localStorage.getItem(key));
  check(saved.length===1&&saved[0].id.startsWith('profile-')&&saved[0].antenna==='Custom vertical','saved copy');
  check(left.value===saved[0].id&&right.value==='template-airspy-mini','both selections retained');
  check(el('savedWindows').children.length===1&&!localStorage.getItem(key+'.demo'),'saved windows isolation');
  choose(left,'template-rtl-sdr-blog-v3-uputronics');
  check(left.value&&start.value===edited&&!a.querySelector('.components').textContent.includes('Custom vertical'),'template still available');
  choose(left,'');
  check(start.value===edited,'custom kept dates');
  start.value='';
  choose(left,saved[0].id);
  check(start.value===edited&&a.querySelector('.components').textContent.includes('Custom vertical'),'restore saved window');
"""
END = """
  document.body.dataset.smoke='passed';
}catch(error){document.body.dataset.smoke=String(error)}
</script>"""


class BrowserHandler(Handler):
    def respond(self, code, payload, *args, **kwargs):
        if self.path.startswith('/gain.html'):
            check=DEMO if 'demo=1' in self.path else LIVE
            payload=payload.replace(b'</body>', (START+check+END).encode()+b'</body>')
        return super().respond(code,payload,*args,**kwargs)


@unittest.skipUnless(CHROME, 'set CHROMIUM_EXECUTABLE or install Google Chrome')
class GainBrowserTests(unittest.TestCase):
    def test_gain_comparison_and_profiles(self):
        self.run_browser('?demo=1&grid=1')

    def test_live_hardware_templates(self):
        self.run_browser('#hardware')

    def run_browser(self, suffix):
        server=ThreadingHTTPServer(('127.0.0.1',0),BrowserHandler)
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        server.analytics=Analytics(Path(tmp.name)/'analytics.sqlite3')
        server.analytics.initialize()
        server.verbose=False
        worker=threading.Thread(target=server.serve_forever,daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        url=f'http://127.0.0.1:{server.server_port}/gain.html{suffix}'
        for width in (1600,390):
            with self.subTest(width=width), tempfile.TemporaryDirectory() as profile:
                result=subprocess.run([CHROME,'--headless','--disable-gpu','--disable-background-networking',
                  '--no-first-run','--no-default-browser-check','--disable-extensions',f'--user-data-dir={profile}',
                  f'--window-size={width},950','--virtual-time-budget=12000','--dump-dom',url],
                  stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=40,text=True)
                mark=re.search(r'<body[^>]*data-smoke="([^"]+)"',result.stdout)
                self.assertEqual(mark.group(1) if mark else None,'passed',
                                 f'{width}px: {mark} {result.stderr[-500:]} {result.stdout[900:2400]}')
