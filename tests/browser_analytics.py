"""Optional Chromium test for analytics, with an explicit synthetic decoder fixture."""
import os
from playwright.sync_api import sync_playwright

base=os.environ.get('SKYSCOPE_TEST_BASE','http://127.0.0.1:8089')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE'),
                             args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=browser.new_page(viewport={'width':1600,'height':1000},accept_downloads=True)
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('https://tile.openstreetmap.org/**',lambda route:route.abort())
    page.goto(base+'/?demo=1&grid=1')
    page.locator('#analyticsLink').click()
    page.wait_for_function("document.querySelector('#collectorStatus').textContent.includes('DEMO')")
    assert 'synthetic' in page.locator('#banner').inner_text().lower()
    assert page.locator('.history-chart').count()==8
    assert page.locator('#kpiGain').inner_text()!='—'
    assert page.locator('#heatEmpty').is_hidden()
    assert page.locator('#coverageBase').input_value()=='grid'
    page.locator('#range').select_option('1h')
    page.wait_for_function("!document.querySelector('#refresh').disabled")
    page.locator('#coverageSource').select_option('mlat')
    page.wait_for_function("document.querySelector('#polarSubtitle').textContent.includes('MLAT')")
    assert 'multilateration' in page.locator('#coverageNote').inner_text()
    page.locator('#coverageBand').select_option('high')
    page.wait_for_function("document.querySelector('#polarLegend').children.length===1")
    page.locator('#theme').click()
    assert page.locator('html').get_attribute('data-theme')=='light'
    page.locator('#units').click()
    assert 'km' in page.locator('#polarMax').inner_text()
    with page.expect_download() as downloaded:
        page.locator('#export').click()
    assert 'demo' in downloaded.value.suggested_filename
    page.screenshot(path='/tmp/skyscope-analytics-light.png', full_page=True)
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(350)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    page.locator('#liveLink').click()
    page.wait_for_function("document.querySelector('#total').textContent==='42'")
    assert '?demo=1' in page.url
    if os.environ.get('ANALYTICS_FIXTURE')=='1':
        page.set_viewport_size({'width':1600,'height':1000})
        page.goto(base+'/analytics.html?grid=1')
        page.wait_for_function("document.querySelector('#kpiRate').textContent.includes('100')")
        assert '38.6' in page.locator('#kpiGain').inner_text()
        assert 'Recording' in page.locator('#collectorStatus').inner_text()
        assert page.locator('#heatEmpty').is_hidden()
        page.locator('#theme').click()
        page.screenshot(path='/tmp/skyscope-analytics-live-fixture.png',full_page=True)
    assert not errors,errors
    print('Analytics browser smoke tests passed.')
    browser.close()
