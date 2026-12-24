"""Optional Chromium end-to-end terrain test; temporary synthetic receiver only."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from test_terrain import fixture
with tempfile.TemporaryDirectory() as d:
    directory = Path(d)
    source = directory / 'upintheair.json'
    source.write_text(json.dumps(fixture()))
    now = time.time()
    for name,payload in {
        'receiver.json': {'lat':50,'lon':8,'version':'Synthetic test receiver'},
        'aircraft.json': {'now':now,'aircraft':[{'hex':'AABBCC','type':'adsb_icao','lat':50.5,'lon':8,'seen':0,'seen_pos':1,'alt_baro':12000}]},
        'stats.json': {'gain_db':38.6,'last1min':{'start':now-60,'end':now,'messages':6000,'local':{'accepted':[5700,60],'strong_signals':100}}},
    }.items():
        (directory/name).write_text(json.dumps(payload))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    base=f'http://127.0.0.1:{port}'
    process = subprocess.Popen([sys.executable,str(ROOT/'server.py'),'--port',str(port),'--data-dir',d,
                                '--analytics-db',str(directory/'history.sqlite3'),'--terrain-file',str(source)],
                               stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    try:
        for i in range(60):
            try:
                with urlopen(base+'/upintheair.json', timeout=1) as r:
                    assert len(json.load(r)['rings'])==2
                break
            except OSError:
                if process.poll() is not None: raise RuntimeError(process.stderr.read())
                time.sleep(.1)
        else: raise RuntimeError('Test server not ready')
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),
                                        args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
            page = browser.new_page(viewport={'width':1600,'height':1000})
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.route('https://tiles.openfreemap.org/styles/**',lambda r:r.fulfill(json={'version':8,'sources':{},'layers':[{'id':'bg','type':'background','paint':{'background-color':'#263a4d'}}]},headers={'access-control-allow-origin':'*'}))
            page.route('https://tile.openstreetmap.org/**',lambda r:r.abort())
            page.add_init_script("""if(!localStorage.getItem('skyscope1090.settings.v1'))localStorage.setItem('skyscope1090.settings.v1',JSON.stringify({base:'grid'}));
            const original=CanvasRenderingContext2D.prototype.stroke;
            window.terrainStrokes=new Set();
            CanvasRenderingContext2D.prototype.stroke=function(...args){
                if(this.canvas.id==='mapCanvas')window.terrainStrokes.add(this.strokeStyle);
                return original.apply(this,args);
            };""")
            page.goto(base+'/')
            page.wait_for_function("document.querySelector('#terrainRange').options.length===4")
            page.wait_for_function("document.querySelector('#mapSubtitle').textContent.includes('50.000')")
            assert 'HeyWhatsThat' in page.locator('#terrainInfo').inner_text()
            assert '10,000 ft' in page.locator('#terrainInfo').inner_text()
            assert '40,000 ft' in page.locator('#terrainInfo').inner_text()
            page.wait_for_function("window.terrainStrokes.has('#d8a8ff') && window.terrainStrokes.has('#87c8ff')")
            page.locator('#terrainRange').select_option('3048')
            assert '40,000 ft' not in page.locator('#terrainInfo').inner_text()
            page.locator('#terrainFit').click()
            page.locator('#units').click()
            assert '3,048 m' in page.locator('#terrainInfo').inner_text()
            page.locator('#theme').click()
            page.wait_for_function("window.terrainStrokes.has('#7041ac')")
            page.locator('#terrainRange').select_option('off')
            assert page.locator('#terrainInfo').is_hidden()
            page.locator('#terrainRange').select_option('12192')
            page.locator('#base').select_option('openfree')
            page.wait_for_function("document.querySelector('#vectorMap').dataset.state === 'ready'",timeout=25000)
            page.wait_for_function("window.terrainStrokes.has('#2459a7')")
            page.locator('#analyticsLink').click()
            page.wait_for_function("document.querySelector('#terrainRange').value==='12192'")
            assert '12,192 m' in page.locator('#terrainInfo').inner_text()
            page.wait_for_function("window.terrainStrokes.has('#2459a7')")
            page.locator('#coverageBase').select_option('grid')
            page.locator('#terrainFit').click()
            page.set_viewport_size({'width':390,'height':844})
            page.wait_for_timeout(300)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            page.set_viewport_size({'width':1600,'height':1000})
            page.goto(base+'/?demo=1&grid=1')
            page.wait_for_function("document.querySelector('#terrainRange').options.length===6")
            assert 'Synthetic terrain example' in page.locator('#terrainInfo').inner_text()
            assert 'HeyWhatsThat' not in page.locator('#terrainInfo').inner_text()
            page.locator('#demoButton').click()
            page.wait_for_function("document.querySelector('#terrainRange').options.length===4")
            assert 'HeyWhatsThat' in page.locator('#terrainInfo').inner_text()
            wrong=fixture();wrong['lat']=45;source.write_text(json.dumps(wrong))
            page.reload()
            page.wait_for_function("document.querySelector('#terrainInfo').textContent.includes('Contour hidden')")
            assert page.locator('#terrainFit').is_hidden()
            source.unlink()
            page.reload()
            page.wait_for_function("document.querySelector('#terrainRange').textContent.includes('No file')")
            assert page.locator('#terrainRange').is_disabled()
            source.write_text('broken')
            page.reload()
            page.wait_for_function("document.querySelector('#terrainRange').textContent.includes('Invalid file')")
            assert page.locator('#terrainRange').is_disabled()
            assert not errors,errors
            print('Terrain browser tests passed (actual local JSON, canvas strokes, vector, units, theme, analytics, demo, missing and invalid files).')
            browser.close()
    finally:
        process.terminate()
        process.wait(timeout=5)
