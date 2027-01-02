"""Opt-in upstream contract checks. Public sites only. No credentials or receiver data."""
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import weather_sources as wx


def check(product, get):
    try:
        print(product, get())
    except Exception as exc:
        print(f'::warning::{product} unavailable: {type(exc).__name__} {str(exc)[:110]}')


def station():
    obs = wx.dwd_observation()
    print('DWD fields', [k for k,v in obs.items() if v is not None])
    if obs['temp'] is None or obs['wind'] is None:
        fields = wx.decode(wx.fetch(wx.DWD+'weather_reports/poi/10142-BEOB.csv')).splitlines()
        print('DWD field specification', fields[:2])
    return obs


def radar():
    try:
        tile=wx.fetch(wx.dwd_tile(7,67,41))
        if tile.startswith(b'<'):
            print('DWD radar response',wx.decode(tile)[:420])
        return wx.image_data(tile)[1]
    except ValueError:
        raw = wx.fetch('https://maps.dwd.de/geoserver/wms?service=WMS&request=GetCapabilities', 8*wx.MIB)
        names = wx.re.findall(r'<Name>(.*?[Rr]adar.*?)</Name>',wx.decode(raw))
        print('DWD available radar layers', [v[:80] for v in names][:25])
        raise


def coastal():
    result = wx.beach_forecast()
    if result['rows'][0].get('high') is None:
        doc = wx.xml(wx.fetch('https://www.aemet.es/xml/playas/play_v2_3501901.xml'))
        day = doc.find('.//dia')
        print('AEMET forecast fields', [(c.tag,list(c.attrib)) for c in day])
    return result['rows'][:1]


def rainviewer():
    stamp,path=wx.rain_frame()
    tile=wx.fetch(path+'/256/7/67/41/2/1_1.png',256*1024)
    return stamp,wx.image_data(tile)[1]


def timed_image(source):
    from weather import Radar
    radar=Radar()
    times=radar.series(source)['times']
    x,y=(32,46) if source in ('nexrad','noaa') else (67,41)
    tile,mime=radar.tile(source,times[-1],7,x,y)
    return len(times), 'frames', mime, len(tile), 'bytes'


def airports(region):
    products = wx.metars(region)
    return {code:m['category'] for code,m in products.items()}


if __name__ == '__main__':
    check('Itzehoe', station)
    check('MOSMIX', lambda: wx.mosmix(time.time())['rows'][0])
    check('DWD CAP', lambda: len(wx.dwd_warnings(time.time())))
    check('DWD radar', radar)
    check('AEMET coastal forecast', coastal)
    check('AEMET zone warnings', lambda: [r['title'] for r in wx.aemet_warnings()])
    check('RainViewer', rainviewer)
    for source in ('satellite','noaa','nexrad','dwd'):
        check('Timed imagery '+source,lambda:timed_image(source))
    for area in wx.AIRPORTS:
        check('METAR '+area, lambda: airports(area))
        time.sleep(1)
        check('TAF '+area, lambda: list(wx.tafs(area)))
        time.sleep(1)
    check('SIGMET', lambda: len(wx.sigmets('north',time.time())))
