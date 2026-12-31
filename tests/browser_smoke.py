"""Optional UI smoke tests against a local test server, using synthetic data and offline grid."""
import os
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE"))
    page = browser.new_page(viewport={'width': 1600, 'height': 1000}, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto('http://127.0.0.1:8089/?demo=1&grid=1')
    page.wait_for_function("document.querySelector('#total').textContent === '42'")
    assert page.locator('#gain').inner_text().startswith('38.6')
    assert page.locator('#strongPercent').inner_text().startswith('1.88')
    assert page.locator('#rows tr').count() == 45
    page.locator('#filter').select_option('vehicles')
    assert page.locator('#rows tr').count() == 3
    assert page.locator('#total').inner_text() == '42'
    page.locator('#filter').select_option('MLAT')
    assert page.locator('#rows tr').count() == 6
    page.locator('#rows tr').first.click()
    assert page.locator('#selectedCard').is_visible()
    page.locator('#clear').click()
    assert not page.locator('#selectedCard').is_visible()
    page.locator('#units').click()
    assert '(km/h)' in page.locator('#columns').inner_text()
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--adsb').trim()") == '#49e0c1'
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--mlat').trim()") == '#f3b85c'
    page.locator('#theme').click()
    assert page.locator('html').get_attribute('data-theme') == 'light'
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--adsb').trim()") == '#006b63'
    assert page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--mlat').trim()") == '#9a4304'
    page.locator('#setup').click()
    assert page.locator('#settings').is_visible()
    assert page.locator('#adsbAuto').is_checked()
    assert page.locator('#adsbColor').input_value() == '#006b63'
    assert page.locator('#mlatAuto').is_checked()
    assert page.locator('#mlatColor').input_value() == '#9a4304'
    symbols = page.locator('#symbolPreview canvas')
    assert symbols.count() == 6
    def icon_pixels():
        return symbols.evaluate_all('''canvases => canvases.map(canvas => {
            const {width:w, height:h} = canvas;
            const rgba=canvas.getContext('2d').getImageData(0,0,w,h).data;
            return rgba.filter((value,i)=>i%4===3 && value>0).length;
        })''')
    before = icon_pixels()
    assert min(before) > 0 and before[-1] > before[0]
    page.locator('#iconSize').fill('160')
    assert all(larger > old for larger, old in zip(icon_pixels(), before))
    assert page.locator('#iconSizeLabel').inner_text() == '160%'
    page.locator('#iconSize').fill('100')
    page.locator('#fontSize').fill('15')
    page.locator('#save').click()
    assert not page.locator('#settings').is_visible()
    with page.expect_download() as dl:
        page.locator('#export').click()
    assert 'demo' in dl.value.suggested_filename
    page.locator('#filter').select_option('all')
    page.locator('#search').fill('DEMO01')
    assert page.locator('#rows tr').count() == 1
    page.locator('#search').fill('')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(350)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    assert not errors, errors
    print('Browser smoke tests passed.')
    browser.close()
