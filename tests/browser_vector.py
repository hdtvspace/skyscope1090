"""Optional MapLibre/browser integration test. Run fetch_maplibre.py first."""
import os
from playwright.sync_api import sync_playwright

STYLE = {"version": 8, "sources": {}, "layers": [
    {"id": "background", "type": "background", "paint": {"background-color": "#192b3a"}}]}

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE"),
                              args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page = browser.new_page(viewport={'width': 1600, 'height': 1000})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    requested = []
    def style(route):
        requested.append(route.request.url)
        route.fulfill(json=STYLE, headers={'access-control-allow-origin': '*'})
    page.route('https://tiles.openfreemap.org/styles/**', style)
    page.route('https://example.test/styles/**', style)
    page.route('https://tile.openstreetmap.org/**', lambda route: route.abort())
    page.goto('http://127.0.0.1:8089/?demo=1')
    page.wait_for_function("document.querySelector('#vectorMap').dataset.state === 'ready'", timeout=25000)
    assert 'dark' in requested[-1]
    assert page.locator('#attribution').inner_text().startswith('OpenFreeMap')
    assert page.locator('#vectorMap canvas').count() == 1
    assert page.locator('.bottom').bounding_box()['y'] + page.locator('.bottom').bounding_box()['height'] <= 1001
    assert page.locator('.receiver-row').bounding_box()['y'] + page.locator('.receiver-row').bounding_box()['height'] <= 1001
    page.locator('#theme').click()
    page.wait_for_function("document.querySelector('#vectorMap').dataset.state === 'ready'")
    assert 'positron' in requested[-1]
    page.locator('#colorMode').select_option('altitude')
    assert 'Ground' in page.locator('#legendItems').inner_text()
    page.locator('.advanced-filters summary').click()
    page.locator('#filterType').fill('A388')
    assert page.locator('#rows tr').count() == 2
    assert all('A388' in row for row in page.locator('#rows tr').all_text_contents())
    page.locator('#clearFilters').click()
    assert page.locator('#rows tr').count() == 42
    page.locator('#toggleTraffic').click()
    assert not page.locator('#trafficPanel').is_visible()
    page.locator('#toggleTraffic').click()
    assert page.locator('#trafficPanel').is_visible()
    page.locator('#kiosk').click()
    assert page.locator('body').evaluate("(el)=>el.classList.contains('kiosk')")
    page.keyboard.press('Escape')
    assert not page.locator('body').evaluate("(el)=>el.classList.contains('kiosk')")
    page.locator('#setup').click()
    page.locator('#omtStyle').fill('https://example.test/styles/day.json')
    page.locator('#omtDark').fill('https://example.test/styles/dark.json')
    page.locator('#omtAttribution').fill('Test provider')
    page.locator('#iconSize').fill('125')
    page.locator('#save').click()
    page.locator('#base').select_option('openmaptiles')
    page.wait_for_function("document.querySelector('#vectorMap').dataset.state === 'ready'")
    assert requested[-1].endswith('/day.json')
    assert 'Test provider' in page.locator('#attribution').inner_text()
    page.locator('#base').select_option('grid')
    assert page.locator('#vectorMap').get_attribute('data-state') == 'inactive'
    page.unroute('https://tiles.openfreemap.org/styles/**')
    page.route('https://tiles.openfreemap.org/styles/**', lambda route: route.abort())
    page.locator('#base').select_option('openfree')
    page.wait_for_function("document.querySelector('#vectorMap').dataset.state === 'failed'", timeout=25000)
    assert 'OSM fallback' in page.locator('#mapProviderStatus').inner_text()
    assert page.locator('#retryMap').is_visible()
    assert page.locator('#rows tr').count() == 42
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(300)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    assert not errors, errors
    print('MapLibre browser integration passed (theme, custom style, filters, kiosk, fallback).')
    browser.close()
