#!/usr/bin/env python3
"""Bundle a standalone, offline-only synthetic HTML preview for local viewing."""
from pathlib import Path
import argparse
import re

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', nargs='?', default='SkyScope1090-Preview.html')
args = parser.parse_args()
web = root / 'web'
html = (web/'index.html').read_text()
html = html.replace('href="LICENSE"', 'href="https://github.com/hdtvspace/skyscope1090/blob/main/LICENSE"')
html = html.replace('href="THIRD_PARTY_NOTICES.md"', 'href="https://github.com/hdtvspace/skyscope1090/blob/main/THIRD_PARTY_NOTICES.md"')
html = html.replace('<head>', '<head>\n<!--\n'+(root/'LICENSE').read_text()+'-->')
css = (web/'style.css').read_text() + (web/'weather.css').read_text()
html = html.replace('<link rel="stylesheet" href="weather.css">','')
modules = ['const aircraftFamilies = '+(web/'aircraft-types.json').read_text()+';']
modules.append('const flightIDs = '+(web/'flight-ids.json').read_text()+';')
for name in ('core','flight-ids','vector','aircraft','intelligence','weather','airspace','timeline','us-layers','layers','spotting','navigation','map','demo','terrain','app'):
    source=(web/(name+'.mjs')).read_text()
    source=re.sub(r'^import .*?;\n', '', source, flags=re.M)
    source=re.sub(r'^export ', '', source, flags=re.M)
    modules.append(source)
js='\n'.join(modules)
assert '</script' not in js.lower()
html=html.replace('<html lang="en" data-theme="dark">','<html lang="en" data-theme="dark" data-standalone="1">')
html=html.replace('<link rel="stylesheet" href="style.css">','<style>\n'+css+'\n</style>')
html=html.replace('<script type="module" src="app.mjs"></script>', '<script type="module">\n'+js+'\n</script>')
Path(args.output).write_text(html)
print(args.output)
