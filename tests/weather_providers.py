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
    if any(obs[k] is None for k in ('temp','humidity','wind','rain','pressure')):
        fields = wx.decode(wx.fetch(wx.DWD+'weather_reports/poi/10142-BEOB.csv')).splitlines()
        print('DWD field specification', fields[:2])
    return obs


def radar():
    try:
        return wx.image_data(wx.fetch(wx.dwd_tile(7,67,41)))[1]
    except ValueError:
        raw = wx.fetch('https://maps.dwd.de/geoserver/wms?service=WMS&request=GetCapabilities', 8*wx.MIB)
        names = wx.re.findall(r'<Name>(.*?[Rr]adar.*?)</Name>',wx.decode(raw))
        print('DWD available radar layers', [v[:80] for v in names][:25])
        raise


def coastal():
    result = wx.beach_forecast()
    return result['rows'][:1]


def airports(region):
    products = wx.metars(region)
    return {code:[k for k,v in row.items() if v is not None] for code,row in list(products.items())[:1]}


if __name__ == '__main__':
    check('Itzehoe', station)
    check('MOSMIX', lambda: wx.mosmix(time.time())['rows'][0])
    check('DWD CAP', lambda: len(wx.dwd_warnings(time.time())))
    check('DWD radar', radar)
    check('AEMET coastal forecast', coastal)
    check('AEMET zone warnings', lambda: [r['title'] for r in wx.aemet_warnings()])
    check('RainViewer', lambda: wx.rain_frame()[0])
    for area in wx.AIRPORTS:
        check('METAR '+area, lambda: airports(area))
        time.sleep(1)
        check('TAF '+area, lambda: list(wx.tafs(area)))
        time.sleep(1)
    check('SIGMET', lambda: len(wx.sigmets('north',time.time())))
