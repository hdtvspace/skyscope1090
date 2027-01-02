"""Synthetic fixtures only. No external service, receiver or database required."""
from contextlib import closing
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen
import zipfile

from intelligence import lookup, normalize_call, enrich_snapshot, REFERENCE
from server import Handler
import standing_data as sd


SOURCES = {
    'LICENSE': 'CC0 1.0 Universal',
    'aircraft/schema-01/A/AB/ABC.csv': (
        'ICAO,Registration,ModelICAO,Manufacturer,Model,YearBuilt,AirlineCode,Operator,SerialNumber\n'
        'ABCDEF,X-DEMO,TEST,Test,Jet 42,2019,XYZ,Private Person,1234\n'),
    'airports/schema-01/T/TE.csv': (
        'Code,Name,ICAO,IATA,Location,CountryISO2,Latitude,Longitude\n'
        'TEST,"Airport, One",TEST,AAA,Town,DE,52,10\n'
        'TEST2,Unused,TEST2,XXX,,ZZ,0,0\n'
        'TWOX,Airport Two,TWOX,,,ES,99,-12\n'),
    'airlines/schema-01/airlines.csv': (
        'Code,Name,ICAO,IATA\nXYZ,Example Air,XYZ,X1\nOTH,Other,OTH,AB\n'
        'ABC,Example Two,ABC,AB\n'),
    'model-type/schema-01/T.csv': (
        'ICAO,Manufacturer,Model,Engines,EngineTypeCode,SpeciesCode,IsActive\n'
        'TEST,Test,Jet 4,2,J,L,1\nTEST,Test,Jet 42,2,J,L,1\n'
        'TEST,Test,Old,4,P,L,0\nHELI,Example,Helicopter,1,T,H,1\n'),
    'routes/schema-01/X/XYZ-all.csv': (
        'Callsign,AirlineCode,AirportCodes\nXYZ1,XYZ,TEST-TWOX\n'
        'XYZ2,XYZ,TWOX-TEST-TWOX\nXYZ0AB,XYZ,TEST-TWOX\n'
        'XYZ4,XYZ,TEST-TWOX\nXYZ4,XYZ,TWOX-TEST\nXYZ4,XYZ,TEST-TWOX\n')
}
AIRPORTS = ('icao_code,iata_code,name,municipality,iso_country,latitude_deg,longitude_deg,type\n'
            'TEST,XXX,Other,Other,XX,1,1,large_airport\n'
            'TWOX,BBB,Backup,Second,ES,24,-14,medium_airport\n')


def archive(path, sources):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, value in sources.items():
            z.writestr('standing-data-main/' + name,
                       value.encode('utf-8-sig' if name.endswith('.csv') else 'utf-8'))


class StandingDataTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / 'aircraft.sqlite3'
        self.archive = self.root / 'snapshot.zip'
        self.extra = self.root / 'airports.csv'
        self.extra.write_text(AIRPORTS)
        archive(self.archive, SOURCES)
        limits = patch.dict(sd.MINIMUM, {name: 1 for name in sd.MINIMUM})
        limits.start()
        self.addCleanup(limits.stop)
        with patch('standing_data.download', side_effect=AssertionError('offline import')):
            sd.rebuild(self.db, self.archive, self.extra)

    def test_normalization(self):
        for value, expected in [(' xyz0001 ', ('XYZ', '1')), ('XYZ0000', ('XYZ', '0')),
                                ('XYZ00AB', ('XYZ', '0AB')), ('X11234', ('X1', '1234')),
                                ('XYZ12345', None), ('XYZ000ABZ', None), ('DEMO', None),
                                ('XYZ1!', None), ('X-123', None), (None, None)]:
            self.assertEqual(normalize_call(value), expected, value)

    def test_exact_target_and_route(self):
        data = lookup(self.db, {'hex': 'abcdef', 'flight': 'x10001  '})
        self.assertEqual((data['registration'], data['type'], data['model'], data['year']),
                         ('X-DEMO', 'TEST', 'Jet 42', '2019'))
        self.assertEqual((data['engines'], data['engine']), ('2', 'Jet'))
        route = data['route']
        self.assertEqual((route['call'], route['airline']), ('XYZ1', 'Example Air'))
        first, last = route['stops']
        self.assertEqual((first['name'], first['iata'], first['lat']), ('Airport, One', 'AAA', 52))
        self.assertEqual((last['name'], last['iata'], last['lat']), ('Airport Two', 'BBB', 24))
        self.assertNotIn('Private Person', json.dumps(data))
        self.assertNotIn('Private Person'.encode(), self.db.read_bytes())
        self.assertEqual(self.db.stat().st_mode & 0o777, 0o600)

    def test_ambiguity_and_conflicts(self):
        for flight, status in [('XYZ4', 'ambiguous'), ('AB1', 'ambiguous'), ('X-DEMO', 'unknown'),
                               ('N1234', 'unknown'), ('INVALID!', 'unknown'), ('XYZ2', 'probable')]:
            route = lookup(self.db, {'flight': flight})['route']
            self.assertEqual(route['status'], status)
            if status == 'probable':
                self.assertEqual([a['code'] for a in route['stops']], ['TWOX', 'TEST', 'TWOX'])
            else:
                self.assertNotIn('stops', route)
        self.assertEqual(lookup(self.db, {'r': 'X-YZ1', 'flight': 'XYZ1'})['route']['status'], 'unknown')
        data = lookup(self.db, {'hex': '~abcdef', 't': 'TEST'})
        self.assertFalse(data['registration'])
        self.assertFalse(data['model'])
        self.assertEqual(data['engine'], 'Jet')
        data = lookup(self.db, {'hex': 'ABCDEF', 'r': 'X-NEW', 't': 'HELI'})
        self.assertTrue(data['conflict'])
        self.assertEqual((data['registration'], data['model'], data['engine']), ('X-NEW', 'Helicopter', 'Turboshaft'))
        self.assertIsNone(data['year'])

    def test_general_aviation_exact_icao24_offline_and_with_cache(self):
        for hex_id, (reg, typ, maker, model, year, serial, engines) in REFERENCE.items():
            for path in (None, self.db):
                with self.subTest(hex=hex_id, path=path):
                    data = lookup(path, {'hex': hex_id.lower(), 'flight': 'XYZ1', 't': 'ZZZZ'})
                    self.assertEqual((data['registration'], data['type'], data['maker'], data['model']),
                                     (reg, typ, maker, model))
                    self.assertEqual((data['year'], data['serial'], data['engines'], data['engine']),
                                     (year, serial, engines, 'Piston'))
                    self.assertTrue(data['reference'])
                    self.assertEqual(data['category'], 'General aviation')
                    self.assertEqual(data['route'], {'status': 'general-aviation'})
            for plane in ({'hex': '~'+hex_id}, {'hex': hex_id, 'r': 'F-OTHER'},
                          {'hex': hex_id, 't': 'B738'}, {'hex': '000001', 'flight': reg}):
                data = lookup(None, plane)
                self.assertFalse(data.get('reference'), plane)
                self.assertNotIn('serial', data)
        # Later registration/type evidence in standing data supersedes the
        # curated gap-fill. A same-address different aircraft is never merged.
        import sqlite3
        with sqlite3.connect(self.db) as db:
            db.execute("INSERT INTO aircraft VALUES ('394C6C','F-NEW','C172','Cessna','172','2015','')")
        data = lookup(self.db, {'hex': '394C6C'})
        self.assertEqual((data['type'], data['registration']), ('C172', 'F-NEW'))
        self.assertFalse(data.get('reference'))
        self.assertNotIn('serial', data)

    def test_ultralight_registration_only_report(self):
        for path in (None, self.db):
            raw = {'hex': '3ffd71', 'flight': 'XYZ1', 'category': 'B4', 't': 'ZZZZ'}
            data = lookup(path, raw)
            self.assertEqual((data['registration'], data['reported_nickname']),
                             ('D-MMLW', 'Meine Liebe Wa Wa!'))
            self.assertEqual(data['category'], 'Ultralight')
            self.assertEqual(data['route'], {'status': 'general-aviation'})
            for key in ('type', 'model', 'maker', 'engine', 'engines', 'year', 'serial'):
                self.assertFalse(data.get(key), key)
            row, = enrich_snapshot(path, {'aircraft': [raw]})['aircraft']
            self.assertEqual(row, dict(raw, r='D-MMLW', identity_source='reference',
                                       reported_nickname='Meine Liebe Wa Wa!'))
            self.assertNotIn('r', raw)
            confirmed = dict(hex='3FFD71', t='ULAC', r='DMMLW')
            row, = enrich_snapshot(path, {'aircraft': [confirmed]})['aircraft']
            self.assertEqual(row, dict(confirmed, reported_nickname='Meine Liebe Wa Wa!'))
            self.assertEqual(lookup(path, confirmed)['type'], 'ULAC')

    def test_ultralight_conflicts_and_callsigns_never_supply_identity(self):
        for delta in [dict(hex='~3FFD71'), dict(hex='3FFD710'), dict(hex='123456', flight='DMMLW'),
                      dict(flight='D-MABC'), dict(r='D-MABC'), dict(t='B738'), dict(desc='L2J'),
                      dict(category='A7'), dict(category='C2'), dict(flight='7777XCAN')]:
            plane = {'hex': '3FFD71', **delta}
            data = lookup(None, plane)
            self.assertNotIn('reported_nickname', data, delta)
            self.assertEqual(data['registration'], plane.get('r',''))
            self.assertEqual(enrich_snapshot(None, {'aircraft':[plane]})['aircraft'], [plane])
        import sqlite3
        with sqlite3.connect(self.db) as db:
            db.execute("INSERT INTO aircraft VALUES ('3FFD71','D-MNEW','C42','Ikarus','C42','','')")
        data = lookup(self.db, {'hex':'3FFD71'})
        self.assertEqual((data['registration'], data['type']), ('D-MNEW','C42'))
        self.assertNotIn('reported_nickname', data)

    def test_itz_reference_and_disputed_address_stay_separate(self):
        import sqlite3
        with sqlite3.connect(self.db) as db:
            db.execute("INSERT INTO aircraft VALUES ('3D55A8','D-FERO','C208','Cessna','Caravan','2018','XYZ')")
        for path in (None, self.db):
            for flight in ('DEIIH', 'D-EIIH', 'XYZ1'):
                data = lookup(path, {'hex':'3d55a8', 'flight':flight})
                self.assertEqual((data['type'], data['registration']), ('',''))
                self.assertIn('D-FERO', data['identity_warning'])
                self.assertEqual('3D1A9F' in data['identity_warning'], flight != 'XYZ1')
                self.assertNotIn('club', data)
                self.assertNotIn('operator', data)
                self.assertEqual(data['route'], {'status':'disputed'})
            data = lookup(path, {'hex':'3D1A9F', 'flight':'DEIIH'})
            self.assertEqual((data['registration'],data['type'],data['model']), ('D-EIIH','C172','F172M Skyhawk'))
            self.assertIn('EDHF', data['club'])
            self.assertNotIn('club', lookup(path, {'hex':'3D1A9F','r':'D-OTHER'}))
            self.assertFalse(lookup(path, {'hex':'A00001','flight':'DEIIH'})['type'])
            planes = [{'hex':'3d55a8','flight':'DEIIH'}, {'hex':'3D1A9F','flight':'DEIIH'},
                      {'hex':'3d55a8','t':'P06T','r':'D-OTHER'}]
            copy = enrich_snapshot(path, {'aircraft':planes})['aircraft']
            self.assertEqual(copy[0],dict(planes[0],disputed_label='D-FERO'))
            self.assertEqual((copy[1]['r'], copy[1]['t']), ('D-EIIH','C172'))
            self.assertEqual(copy[2],dict(planes[2],disputed_label='D-FERO'))
            self.assertNotIn('disputed_label', planes[0])

    def test_callsign_hints_never_become_aircraft_identity(self):
        for flight, hint in [('FORTE10','RQ-4'),('FORTE11','RQ-4'),('FORTE12','RQ-4'),
                             ('MAGMA10','Phoenix'),('TROY1','MQ-9'),
                             ('COMET12','MQ-9'),('PHONX22','MQ-9')]:
            plane = {'hex':'A00001','flight':flight.lower()+' '}
            data = lookup(self.db, plane)
            self.assertIn(hint, data['callsign_hint'])
            self.assertEqual((data['type'], data['registration'], data['model']), ('','',''))
            self.assertNotIn('category', data)
            self.assertNotIn('operator', data)
            self.assertEqual(enrich_snapshot(self.db, {'aircraft':[plane]})['aircraft'][0], plane)
        for plane in ({'flight':'NATO5','t':'E3TF'}, {'flight':'COMET9','t':'A332'},
                      {'flight':'RFR12','r':'G-ABCD'}, {'flight':'NATO5','desc':'Sentry'},
                      {'flight':'FORTE99','t':'Q4','desc':'MQ-4 Triton'}, {'flight':'NOTFORTE'},
                      {'flight':'FORTE1X'}, {'flight':'MAGMA1234'}, {'flight':'COMETARY'}):
            self.assertNotIn('callsign_hint', lookup(None,dict(plane,hex='A00001')))
        self.assertNotIn('callsign_hint',lookup(self.db,{'hex':'ABCDEF','flight':'FORTE12'}))

    def test_flight_ids_preserve_airframe_and_route_evidence(self):
        for flight, prefix in [('RCH42','RCH'), ('RRR012A','RRR'), ('AME14','AME'), ('NAF3','NAF'),
                               ('NATO01','NATO'), ('RFR15','RFR'), ('QID92','QID'), ('MMF01','MMF')]:
            plane = dict(hex='A00001', flight=flight.lower()+' ', t='C17', r='EX-123')
            row = lookup(self.db, plane)
            self.assertEqual(row.get('flight_id'), prefix)
            self.assertNotIn('callsign_hint', row)
            self.assertNotIn('operator', row)
            self.assertNotIn('stops', row['route'])
            self.assertEqual((row['type'],row['registration']), ('C17','EX-123'))
        self.assertEqual(lookup(None,dict(flight='NATO1',t='E3TF'))['family'], 'Boeing E-3 Sentry (AWACS)')
        self.assertEqual(lookup(None,dict(flight='MAG12',t='RQ4D'))['flight_id'], 'MAG')
        for flight in ('RCH', 'GAFABC', 'FOORTE1', 'FORTE1X', 'MAGMA1234', 'RCH12345', 'RCH12AA',
                       'NATO', 'RFR', 'NOU!', 'MMF/21', 'TXT RCH1', 'HBAL', 'HBALE', 'DOVER', 'HBA123'):
            self.assertNotIn('flight_id',lookup(None,dict(flight=flight)),flight)
        for plane in (dict(flight='RCH22',hex='3D55A8'), dict(flight='FORTE1',t='A320'),
                      dict(flight='FORTE1',t='Q4',desc='Triton'), dict(flight='TROY1',r='D-ABCD'),
                      dict(flight='PHONX2',category='A3'),dict(flight='MAG22',t='E3TF'),
                      dict(flight='HBAL1',t='B738'),dict(flight='HBAL2',category='A1'),
                      dict(flight='HBAL3',desc='Airbus'),dict(flight='OHFIN',r='OH-ABC'),
                      dict(flight='RCH12',r='R-CH12'),dict(flight='GAF2',hex='ABCDEF',t='C5')):
            self.assertNotIn('flight_id',lookup(self.db,plane),plane)
        with patch('intelligence.route_info',return_value={'status':'probable','stops':['AAA','BBB']}):
            self.assertNotIn('flight_id',lookup(self.db,dict(flight='RCH12')))
        with patch('intelligence.route_info',return_value={'status':'unknown','airline':'Example Air'}):
            self.assertNotIn('flight_id',lookup(self.db,dict(flight='FORTE12')))

    def test_rescue_callsign_is_a_station_reference_and_never_an_airframe(self):
        for path in (None, self.db):
            for flight, expected in [(' chx42 ', 'CHX42'), ('chxe5', 'CHXE5'),
                                     ('CHX14', 'CHX'), ('CHX421', 'CHX')]:
                plane = dict(hex='A00002', flight=flight)
                result = lookup(path, plane)
                self.assertEqual(result['flight_id'], expected)
                self.assertFalse(result['type'] or result['model'] or result['registration'])
                self.assertNotIn('operator', result)
                self.assertNotIn('stops', result['route'])
                self.assertEqual(enrich_snapshot(path, {'aircraft':[plane]})['aircraft'], [plane])
        # The airline cache may already carry the common CHX operator label.
        with patch('intelligence.route_info',return_value={'status':'unknown','airline':'DRF Luftrettung'}):
            backup = lookup(self.db, dict(flight='CHX42', t='EC35', r='D-TEST'))
            self.assertEqual((backup['flight_id'],backup['type'],backup['registration']), ('CHX42','EC35','D-TEST'))
            self.assertIn('H135',backup['family'])
            self.assertNotIn('H145',backup['family'])
        for fields in [dict(t='A320'), dict(category='A3'), dict(desc='L2J'), dict(hex='3D55A8'),
                       dict(r='CH-X42'), dict(hex='ABCDEF'), dict(t='BALL')]:
            self.assertNotIn('flight_id',lookup(self.db,dict(flight='CHX42', **fields)))
        for flight in ('CHX', 'CHX42A', 'XCHX42', 'CHX-42', 'CHXE55'):
            self.assertNotIn('flight_id',lookup(self.db,dict(flight=flight)))

    def test_helicopter_families_work_with_or_without_the_optional_databases(self):
        for path in (None,self.db):
            for typ, name in [('EC45','H145'),('EC35','H135'),('A139','AW139'),('R44','R44'),
                              ('H145','Airbus H145'),('H60','Black Hawk'),('H47','Chinook')]:
                result=lookup(path,dict(t=typ.lower()))
                self.assertEqual(result['category'],'Helicopter')
                self.assertIn(name,result['family'])
                self.assertEqual(result['type'],typ)

    def test_balloon_flight_ids_registration_and_type_are_separate(self):
        for flight, prefix in [('hbal042 ','HBAL'),('HBAL AERO','HBALAERO'), ('HBALAERO','HBALAERO'),
                               ('D-OABC','D-O'),('HBQIK','HB-QIK'),('OH-FIN','OH-FIN')]:
            plane = dict(flight=flight,hex='A00001')
            row = lookup(None,plane)
            self.assertEqual(row.get('flight_id'),prefix)
            self.assertEqual((row['type'],row['registration']),('',''))
            self.assertEqual(enrich_snapshot(None,{'aircraft':[plane]})['aircraft'],[plane])
        self.assertEqual(lookup(None,dict(r='D-OABC'))['flight_id'],'D-O')
        self.assertEqual(lookup(None,dict(flight='DOABC',category='B2'))['flight_id'],'D-O')
        self.assertEqual(lookup(None,dict(flight='HBAL11',t='BALL'))['family'],'Balloon')
        self.assertNotIn('family',lookup(None,dict(flight='TEST',category='B2')))

    def test_local_type_families_require_no_import(self):
        for path in (None, self.db):
            for typ, name in [('P06T','Tecnam P2006T'),('DA62','Diamond DA62'),
                              ('P28A','Piper PA-28 family'), ('EUFI','Eurofighter Typhoon'),
                              ('U2','Lockheed U-2 Dragon Lady / ER-2 family'),
                              ('U2S','Lockheed U-2S Dragon Lady'), ('ER2','Lockheed ER-2'),
                              ('FA50','Dassault Falcon 50'), ('RQ4D','Northrop Grumman RQ-4D Phoenix')]:
                data = lookup(path,{'hex':'A00001','t':typ.lower()})
                self.assertEqual(data['family'], name)
                self.assertEqual(data['type'], typ)
                self.assertFalse(data['registration'])
            self.assertNotIn('family',lookup(path,{'hex':'A00001','t':'SU54'}))

    def test_business_jet_families_and_model_provenance(self):
        for path in (None, self.db):
            for typ, name in [('FA8X', 'Dassault Falcon 8X'), ('FA6X', 'Dassault Falcon 6X'),
                              ('GA8C', 'Gulfstream G800'), ('HDJT', 'Honda HA-420 HondaJet')]:
                row = lookup(path, dict(t=typ.lower()))
                self.assertEqual((row['category'], row['family']), ('Business jet', name))
            self.assertEqual(lookup(path, dict(t='G200'))['category'], 'General aviation')
            self.assertEqual(lookup(path, dict(t='GALX'))['category'], 'Business jet')
        self.assertNotIn('family', lookup(None, dict(flight='FA8X')))
        self.assertTrue(lookup(self.db, dict(t='HELI'))['model_from_type'])
        self.assertNotIn('model_from_type', lookup(self.db, dict(hex='ABCDEF')))

    def test_snapshot_enrichment_keeps_decoder_fields_and_falls_back(self):
        snapshot = {'now': 1234, 'aircraft': [
            {'hex': '394c6c', 'flight': 'FGTDM5', 't': 'ZZZZ', 'r': 'unknown', 'lat': 10, 'rssi': -15},
            {'hex': '34334A', 't': 'B738'},
            {'hex': 'ABCDEF'},
            {'hex': '~398268'},
            {'hex': '398268', 'r': 'F-HATI', 't': 'PIVI'},
            {'hex': '000001', 'type': 'mlat'}]}
        before = json.dumps(snapshot)
        result = enrich_snapshot(self.db, snapshot)
        first = result['aircraft'][0]
        self.assertEqual((first['t'], first['r'], first['identity_source']), ('C206','F-GTDM','reference'))
        self.assertEqual((first['lat'], first['rssi'], result['now']), (10, -15, 1234))
        self.assertEqual(result['aircraft'][2]['t'], 'TEST')
        self.assertEqual(result['aircraft'][2]['identity_source'], 'vrs')
        for i in (1, 3, 4, 5):
            self.assertEqual(result['aircraft'][i], snapshot['aircraft'][i])
        self.assertEqual(json.dumps(snapshot), before)
        self.db.write_bytes(b'broken')
        for path in (self.db, None):
            result = enrich_snapshot(path, snapshot)
            self.assertEqual(result['aircraft'][0]['t'], 'C206')
            self.assertNotIn('t', result['aircraft'][2])

    def test_failed_import_keeps_previous_cache(self):
        before = self.db.read_bytes()
        for bad in [dict(SOURCES, LICENSE='Other terms'),
                    {k:v for k,v in SOURCES.items() if not k.startswith('routes/')},
                    {k:v.replace('ICAO,Registration', 'Bad,Registration') for k,v in SOURCES.items()}]:
            archive(self.archive, bad)
            with self.assertRaises(ValueError):
                sd.rebuild(self.db, self.archive)
            self.assertEqual(self.db.read_bytes(), before)
        self.assertFalse(list(self.root.glob('.standing-*')))

    def test_refresh_uses_bulk_only_and_keeps_old_readers(self):
        def bulk(url, target, limit):
            if url == sd.VRS:
                archive(target, {k:v.replace('Jet 42', 'Jet 43') for k,v in SOURCES.items()})
            elif url == sd.AIRPORTS:
                target.write_text(AIRPORTS)
            else:
                self.fail('unexpected URL')
        with closing(sd.connect_readonly(self.db)) as reader, patch('standing_data.download', side_effect=bulk):
            sd.rebuild(self.db)
            self.assertEqual(reader.execute('SELECT model FROM aircraft').fetchone()[0], 'Jet 42')
            self.assertEqual(lookup(self.db, {'hex':'ABCDEF'})['model'], 'Jet 43')

    def test_invalid_optional_airports_reverts_partial_enrichment(self):
        def bulk(url, target, limit):
            if url == sd.VRS:
                archive(target, SOURCES)
            else:
                target.write_text(AIRPORTS + 'incomplete,row')
        with patch('standing_data.download', side_effect=bulk), patch('builtins.print'):
            sd.rebuild(self.db)
        data = lookup(self.db, {'flight': 'XYZ1'})
        self.assertFalse(data['extra'])
        self.assertEqual(data['route']['stops'][-1]['iata'], '')
        self.assertIsNone(data['route']['stops'][-1]['lat'])

    def test_receiver_http_only(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        server.data_dir = self.root
        server.verbose = False
        path = self.root / 'aircraft.json'
        path.write_text(json.dumps({'aircraft': [{'hex': 'abcdef', 'flight': 'XYZ1'}]}))
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}/'
        endpoint = base + 'api/intelligence?hex='
        with urlopen(endpoint+'abcdef') as response:
            self.assertEqual(json.load(response)['status'], 'disabled')
        original = json.dumps({'aircraft': [{'hex': 'abcdef', 'flight': 'XYZ1'},
                                             {'hex': '3472CA', 'flight': 'CNA10'},
                                             {'hex': 'A00001', 'flight': 'RCH123'},
                                             {'hex': 'A00002', 'flight': 'CHX42', 'category': 'A7'},
                                             {'hex': '3ffd71'}]})
        path.write_text(original)
        with urlopen(endpoint+'A00002') as response:
            result = json.load(response)
            self.assertEqual(result['flight_id'],'CHX42')
            self.assertFalse(result['type'])
        with urlopen(endpoint+'3472CA') as response:
            data = json.load(response)
            self.assertEqual(data['type'], 'P208')
            self.assertTrue(data['reference'])
            self.assertEqual(data['route']['status'], 'general-aviation')
        with urlopen(base+'api/aircraft') as response:
            aircraft = json.load(response)['aircraft']
            self.assertEqual(aircraft[1]['r'], 'EC-NUV')
            self.assertEqual(aircraft[-1]['r'], 'D-MMLW')
            self.assertNotIn('t', aircraft[-1])
        with urlopen(endpoint+'3FFD71') as response:
            data = json.load(response)
            self.assertEqual(data['reported_nickname'], aircraft[-1]['reported_nickname'])
            self.assertEqual(data['registration'], 'D-MMLW')
        with urlopen(base+'data/aircraft.json') as response:
            self.assertEqual(response.read(), original.encode())
        server.intelligence_db = self.db
        with patch('standing_data.download', side_effect=AssertionError('network on click')):
            with urlopen(endpoint+'ABCDEF') as response:
                self.assertEqual(json.load(response)['route']['status'], 'probable')
                self.assertEqual(response.headers['Cache-Control'], 'no-store')
        for key, status in [('012345', 404), ('xyz', 400), ('abcdef&hex=123456', 400), ('abcdef&sql=x', 400)]:
            with self.assertRaises(HTTPError) as err:
                urlopen(endpoint+key)
            err.exception.close()
            self.assertEqual(err.exception.code, status)
        for key in ['intelligence.py', 'standing_data.py', 'aircraft.sqlite3', 'data/aircraft.sqlite3']:
            with self.assertRaises(HTTPError) as err:
                urlopen(base+key)
            err.exception.close()
            self.assertEqual(err.exception.code, 404)
        with urlopen(base+'aircraft-types.json') as response:
            self.assertEqual(response.headers.get_content_type(), 'application/json')
            self.assertTrue(any(row['codes'] == 'P06T' for row in json.load(response)))
        with urlopen(base+'flight-ids.json') as response:
            self.assertEqual(response.headers.get_content_type(), 'application/json')
            self.assertIn('HBAL', {r['id'] for r in json.load(response)['entries']})
        for key in ['flight-ids.mjs', 'intelligence.mjs', 'LICENSE', 'THIRD_PARTY_NOTICES.md']:
            with urlopen(base+key) as response:
                self.assertTrue(response.read())
        self.db.write_bytes(b'bad cache')
        with urlopen(endpoint+'3ffd71') as response:
            self.assertEqual(json.load(response)['registration'], 'D-MMLW')
        with urlopen(endpoint+'A00001') as response:
            self.assertEqual(json.load(response)['flight_id'], 'RCH')
        with urlopen(endpoint+'3472CA') as response:
            self.assertEqual(json.load(response)['type'], 'P208')
        with urlopen(base+'api/aircraft') as response:
            self.assertEqual(json.load(response)['aircraft'][1]['t'], 'P208')
        with self.assertRaises(HTTPError) as err:
            urlopen(endpoint+'abcdef')
        err.exception.close()
        self.assertEqual(err.exception.code, 503)
        with urlopen(base+'data/aircraft.json') as response:
            self.assertEqual(json.load(response)['aircraft'][0]['hex'], 'abcdef')
