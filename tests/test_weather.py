"""Deterministic weather fixtures. Network access is confined to weather_providers.py."""
from contextlib import ExitStack
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from analytics import Analytics, parse_aircraft
import weather
import weather_sources as wx

NOW = 1700000100


def archive(data):
    buf = BytesIO()
    with ZipFile(buf, 'w') as z:
        z.writestr('forecast.kml',data)
    return buf.getvalue()


class Sources(unittest.TestCase):
    def test_dwd_observation(self):
        csv = ('time;UTC;dry_bulb_temperature_at_2_meter_above_ground;mean_wind_speed;'
               'relative_humidity;maximum_wind_speed_last_hour;precipitation_amount_last_hour\n'
               ';;C;km/h;%;km/h;mm\nDatum;Zeit;;;;;\n25.12.26;08:00;8,9;4;100;6;0,2')
        with patch.object(wx,'fetch',return_value=csv.encode()):
            obs = wx.dwd_observation()
        self.assertEqual(obs['time'], wx.timestamp('2026-12-25T09:00:00+01:00'))
        self.assertEqual((obs['temp'],obs['wind'],obs['gust'],obs['rain']),(8.9,4,6,.2))
        self.assertIsNone(obs['pressure'])

    def test_mosmix_and_dwd_cap(self):
        data = f"""<doc xmlns="urn:dwd"><ForecastTimeSteps><TimeStep>{NOW}</TimeStep>
            <TimeStep>{NOW+3600}</TimeStep></ForecastTimeSteps>
            <Forecast elementName="TTT"><value>0 283.15</value></Forecast>
            <Forecast elementName="FF"><value>10 5</value></Forecast>
            <Forecast elementName="RR1c"><value>2 -</value></Forecast></doc>"""
        with patch.object(wx,'fetch',return_value=archive(data)):
            rows = wx.mosmix(NOW)['rows']
        self.assertEqual(len(rows),1)
        self.assertEqual((rows[0]['temp'],rows[0]['wind'],rows[0]['rain']),(10,18,None))
        cap = f"""<alert><status>Actual</status><info><event>Rain</event>
           <expires>{NOW+100}</expires><area><areaDesc>Kreis Steinburg</areaDesc>
           <polygon>54,10 55,9 54,9</polygon></area></info></alert>"""
        with patch.object(wx,'fetch',return_value=archive(cap)):
            self.assertEqual(wx.dwd_warnings(NOW)[0]['polygon'][0],[54,10])
            self.assertFalse(wx.dwd_warnings(NOW+101))

    def test_aemet_api_and_station_filter(self):
        response = json.dumps({'datos':'https://opendata.aemet.es/opendata/sh/abc'}).encode()
        reports = [{'idema':'C689E','fint':NOW-1000,'ta':16},
                   {'idema':'C649I','fint':NOW+1,'ta':22},
                   {'idema':'C689E','fint':NOW,'ta':20,'vv':4,'dv':110,'hr':70,'prec':0}]
        with patch.object(wx,'fetch',side_effect=[response,json.dumps(reports).encode()]) as get:
            obs = wx.aemet_observation('test-only')
        self.assertEqual((obs['temp'],obs['wind'],obs['rain'],obs['period']),(20,14.4,0,10))
        self.assertEqual(get.call_args_list[0].args[-1],'test-only')
        self.assertNotIn('test-only',get.call_args_list[0].args[0])
        self.assertEqual(len(get.call_args_list[1].args),1)
        with patch.object(wx,'fetch',return_value=b'{"datos":"https://wrong.example/opendata/foo"}') as get:
            with self.assertRaises(ValueError):
                wx.aemet_observation('test-only')
            get.assert_called_once()
        with self.assertRaises(ValueError):
            wx.fetch('https://wrong.example',key='test-only')
        with self.assertRaises(PermissionError):
            wx.aemet_observation('')

    def test_coastal_products(self):
        xml = b'<root><dia fecha="20261225"><estado_cielo descripcion1="sol"/><viento descripcion1="flojo"/><t_maxima valor1="24"/></dia></root>'
        with patch.object(wx,'fetch',return_value=xml):
            day = wx.beach_forecast()['rows'][0]
            self.assertEqual((day['date'],day['high']),('2026-12-25',24))
        feed = b'<rss><channel><item><title>Sin avisos</title></item><item><title>Calima</title></item></channel></rss>'
        with patch.object(wx,'fetch',side_effect=[b'<tr>659004<a href="/rss/zone.xml"></a></tr>',feed]):
            self.assertEqual(wx.aemet_warnings(),[dict(title='Calima',text='')])
        with self.assertRaises(ValueError):
            wx.xml(b'<!DOCTYPE test><x/>')

    def test_aviation_reports(self):
        rows = [dict(icaoId='GCLP',obsTime=NOW,wspd=8,wgst=15,fltCat='IFR',
                     rawOb='GCLP 230900Z VRB08G15KT 2000 BKN007 17/11 Q1014',
                     clouds=[dict(cover='BKN',base=700)]),
                dict(icaoId='GCLP',obsTime=NOW-30,rawOb='GCLP CAVOK'),
                dict(icaoId='GCTS',obsTime=NOW,rawOb='GCTS 24008KT CAVOK Q1024')]
        with patch.object(wx,'aviation',return_value=rows):
            m = wx.metars('canary')
        self.assertEqual((m['GCLP']['ceiling'],m['GCLP']['visibility'],m['GCLP']['pressure']),(700,2000,1014))
        self.assertTrue(m['GCLP']['variable'])
        self.assertTrue(m['GCTS']['minimum'])
        self.assertEqual(m['GCTS']['category'],'VFR')
        row = dict(coords=[dict(lat=28,lon=-15),dict(lat=29,lon=-15),dict(lat=28,lon=-16)],
                   validTimeTo=NOW+10,hazard='TURB')
        with patch.object(wx,'aviation',return_value=[row]):
            self.assertEqual(len(wx.sigmets('canary',NOW)),1)
            self.assertFalse(wx.sigmets('canary',NOW+20))
            self.assertFalse(wx.sigmets('north',NOW))

    def test_radar_allowlist_and_tile_cache(self):
        image = b'\x89PNG\r\n\x1a\nradar'
        meta = {'host':'https://tilecache.rainviewer.com',
                'radar':{'past':[dict(time=NOW,path='/v2/radar/abc123abc123')]}}
        radar = weather.Radar()
        with patch('weather.time.time',return_value=NOW),patch.object(wx,'fetch',side_effect=[json.dumps(meta).encode(),image]) as get:
            self.assertEqual(radar.frame(),{'time':NOW})
            for i in range(2):
                self.assertEqual(radar.tile('rain',NOW,7,67,41),(image,'image/png'))
            for params in [('rain',NOW,7,128,41),('rain',NOW-60,4,2,3),('other',1,3,1,1)]:
                with self.assertRaises(ValueError):
                    radar.tile(*params)
            self.assertEqual(get.call_count,2)
        with self.assertRaises(ValueError):
            wx.image_data(b'<html>provider error</html>')


class ReceiverWeather(unittest.TestCase):
    def test_profile_and_keyless_fallback(self):
        self.assertEqual(weather.profile((53.8,9.6)),'north')
        self.assertEqual(weather.profile((27.8,-15.6)),'canary')
        self.assertIsNone(weather.profile((0,0)))
        self.assertIsNone(weather.profile((None,None)))
        reports = {'GCLP':dict(temp=21,wind=10,gust=None,direction=40,pressure=1020,time=NOW)}
        receiver = weather.Weather('canary')
        with ExitStack() as stack:
            for name in ('tafs','sigmets','aemet_warnings','beach_forecast'):
                stack.enter_context(patch.object(wx,name,side_effect=ValueError('hidden')))
            api = stack.enter_context(patch.object(wx,'aemet_observation'))
            with patch.object(wx,'metars',return_value=reports):
                receiver.refresh('canary',NOW)
            api.assert_not_called()
            self.assertAlmostEqual(receiver.snapshot(NOW)['observation']['wind'],18.52)
            receiver.key='private-test-value'
            api.side_effect=PermissionError(receiver.key)
            with patch.object(wx,'metars',side_effect=ValueError('hidden')):
                receiver.refresh('canary',NOW+600)
        snap=receiver.snapshot(NOW+600)
        self.assertEqual(snap['observation']['id'],'GCLP')
        self.assertNotIn(receiver.key,json.dumps(snap))
        self.assertNotIn('hidden',json.dumps(snap))
        self.assertEqual(snap['errors']['station'],'Check AEMET key')
        self.assertIsNone(receiver.snapshot(NOW+8000)['observation'])

    def test_station_excluded_from_traffic_and_weather_history_is_aligned(self):
        raw = dict(now=NOW-30,aircraft=[dict(hex='abcdef',flight=' 7777xcan ',type='adsb_icao',
                                            lat=28.5,lon=-16,seen_pos=1)])
        _,counts,cells=parse_aircraft(raw,(28,-16),NOW-30)
        self.assertEqual(counts['total'],0)
        self.assertFalse(cells)
        raw['aircraft'].append(dict(hex='abcdee',type='adsb_icao',lat=28.1,lon=-16,seen_pos=1))
        with tempfile.TemporaryDirectory() as folder:
            a = Analytics(Path(folder)/'receiver.sqlite3')
            a.initialize()
            for end,rate in [(NOW-600,80),(NOW,30),(NOW+60,70)]:
                st=dict(estimated_ppm=3.2,last1min=dict(start=end-60,end=end,messages=rate*60,local={'signal':-18}))
                a.collect(st,None,None,end)
            a.collect(None,raw,dict(lat=28,lon=-16),NOW-30)
            obs=dict(id='C689E',name='Maspalomas',time=NOW,period=10,temp=26,rain=0)
            a.weather_observation(obs,NOW)
            a.weather_observation(obs,NOW+360)
            a.weather_observation(dict(obs,time=NOW-5900),NOW)
            rows = a.query(now=NOW+600)['weather']
            self.assertEqual(len(rows),1)
            self.assertEqual(rows[0]['rate'],30)
            self.assertEqual(rows[0]['ppm'],3.2)
            self.assertIsNone(rows[0]['humidity'])
            self.assertAlmostEqual(rows[0]['range_km'],11.12,places=1)
            a.stop()



class TimedWeatherTests(unittest.TestCase):
    def test_wms_catalog_selects_only_requested_layer_and_past_images(self):
        raw = b"""<WMS_Capabilities xmlns="http://www.opengis.net/wms"><Capability><Layer>
          <Layer><Name>other</Name><Dimension name="time">2023-11-14T22:15:00Z</Dimension></Layer>
          <Layer><Name>satellite:global_longwave_imagery_mosaic</Name>
          <Dimension name="time">2023-11-14T22:00:00.000Z,2023-11-14T21:00:00.000Z,2023-11-14T23:00:00.000Z</Dimension>
          </Layer></Layer></Capability></WMS_Capabilities>"""
        with patch.object(wx,'fetch',return_value=raw):
            self.assertEqual(list(wx.frame_index('satellite',NOW)),[NOW-4500,NOW-900])
            with self.assertRaises(ValueError):
                wx.frame_index('noaa',NOW)
            with self.assertRaises(ValueError):
                wx.frame_index('satellite',NOW+36000)
        with self.assertRaises(ValueError):
            wx.wms_times(b'<!DOCTYPE wms><wms/>','wms',NOW)

    def test_interval_catalog_and_fixed_tile_urls(self):
        from urllib.parse import urlsplit, parse_qs
        raw=b"""<doc><Layer><Name>Radar_wn-analysis_1x1km_ger</Name>
        <Dimension name="time">2023-11-13T21:15:00Z/2023-11-14T23:00:00Z/PT5M</Dimension>
        </Layer></doc>"""
        with patch.object(wx,'fetch',return_value=raw):
            self.assertEqual(list(wx.frame_index('dwd',NOW)),list(range(NOW-2700,NOW+1,300)))
        for source in ('satellite','dwd','noaa'):
            url = urlsplit(wx.weather_tile(source,NOW,7,67,41))
            self.assertIn(url.hostname,('nowcoast.noaa.gov','maps.dwd.de'))
            query = parse_qs(url.query)
            self.assertEqual(query['time'],['2023-11-14T22:15:00Z'])
            self.assertEqual(query['layers'],[wx.WMS_LAYERS[source][1]])
            self.assertEqual(query['crs'],['EPSG:3857'])
        slots=list(wx.frame_index('nexrad',NOW+27))
        self.assertEqual(slots[-1],NOW-600)
        self.assertTrue(wx.weather_tile('nexrad',slots[-1],6,16,23).endswith(
            'ridge::USCOMP-N0Q-202311142205/6/16/23.png'))

    def test_timeline_cache_expiry_and_unadvertised_images(self):
        radar=weather.Radar()
        with patch('weather.time.time',return_value=NOW),patch.object(wx,'frame_index',return_value={NOW:None}) as catalog:
            for _ in range(2):
                self.assertEqual(radar.series('satellite'),{'source':'satellite','times':[NOW]})
            self.assertEqual(catalog.call_count,1)
            with patch.object(wx,'fetch',side_effect=AssertionError('unexpected network')):
                for args in [('satellite',NOW+1,7,67,41), ('noaa',NOW,7,67,41), ('satellite',NOW,7,67,128)]:
                    with self.assertRaises(ValueError):
                        radar.tile(*args)
        with patch('weather.time.time',return_value=NOW+36000):
            with self.assertRaises(ValueError):
                radar.tile('satellite',NOW,7,67,41)

    def test_rain_timeline_is_private_and_ignores_forecast(self):
        radar=weather.Radar()
        host='https://tilecache.rainviewer.com'
        meta=dict(host=host,radar=dict(past=[dict(time=NOW-i*600,path='/v2/radar/abc123abc123') for i in [1,0]],
                                       nowcast=[dict(time=NOW+600,path='/v2/radar/abc123abc123')]))
        with patch('weather.time.time',return_value=NOW),patch.object(wx,'fetch',return_value=json.dumps(meta).encode()):
            self.assertEqual(radar.series('rain'),dict(source='rain',times=[NOW-600,NOW]))
        for bad in ['https://rainviewer.com.example.org','http://tilecache.rainviewer.com','https://foo.rainviewer.com/path']:
            with patch.object(wx,'fetch',return_value=json.dumps(dict(meta,host=bad)).encode()):
                with self.assertRaises(ValueError):
                    wx.frame_index('rain',NOW)

    def test_shared_cache_is_bounded_by_bytes_and_count(self):
        for size,count in ((256*1024,48),(128,192)):
            radar=weather.Radar()
            radar.frames['noaa']={NOW:None}
            data=b'\x89PNG\r\n\x1a\n'+bytes(size-8)
            with patch('weather.time.time',return_value=NOW),patch.object(wx,'fetch',return_value=data):
                for i in range(count+3):
                    radar.tile('noaa',NOW,7,i%128,i//128)
            self.assertEqual(len(radar.tiles),count)
            self.assertEqual(radar.tile_bytes,size*count)
            self.assertLessEqual(radar.tile_bytes,12*wx.MIB)
