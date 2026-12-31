"""Exercise the local photo endpoint without any external traffic."""
from email.message import Message
from http.server import ThreadingHTTPServer
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from photos import ENDPOINT, MAX_JSON, PhotoLookup, matches
from server import Handler


PHOTO = {'photographer':'Example', 'link':'https://www.planespotters.net/photo/1',
         'thumbnail':{'src':'https://t.plnspttrs.net/test.jpg','size':{}}, 'other':'discard'}


def response(data, content_type='application/json'):
    stream = io.BytesIO(data if isinstance(data,bytes) else json.dumps(data).encode())
    stream.headers = Message()
    stream.headers['Content-Type'] = content_type
    return stream


class PhotoTests(unittest.TestCase):
    def test_metadata_only_and_expiry(self):
        client = PhotoLookup()
        with patch.object(client.opener,'open',side_effect=lambda *a,**k:response({'photos':[PHOTO]})) as contact, \
                patch('photos.time.monotonic',side_effect=[0,5,601]):
            status, result = client.get('D-TEST','SkyScope1090/0.17.1')
            self.assertEqual(status,200)
            self.assertNotIn('discard',str(result))
            self.assertNotIn('size',str(result))
            self.assertEqual(client.get('D-TEST','SkyScope1090/0.17.1'),(status,result))
            self.assertEqual(contact.call_count,1)
            req = contact.call_args.args[0]
            self.assertEqual(req.full_url,ENDPOINT+'D-TEST')
            self.assertIn('github.com/hdtvspace/skyscope1090',req.get_header('User-agent'))
            for field in ['Cookie','Origin','Referer','Authorization','X-skyscope-photo']:
                self.assertIsNone(req.get_header(field))
            client.get('D-TEST','SkyScope1090/0.17.1')
            self.assertEqual(contact.call_count,2)

    def test_network_errors_and_missing_photos_are_distinct(self):
        for value,code,reason in [
            (response({'photos':[]}),404,'missing'),
            (response({'photos':[{'link':'no credit'}]}),502,'unexpected'),
            (response(b'<html>verification</html>','text/html'),502,'unexpected'),
            (response(b'{'*(MAX_JSON+1)),502,'unexpected'),
            (response(b'broken'),502,'unexpected'),
            (HTTPError(ENDPOINT,403,'denied',{},None),403,'denied'),
            (HTTPError(ENDPOINT,302,'redirect',{},None),502,'provider'),
            (TimeoutError(),504,'timeout'),(URLError('offline'),502,'network')]:
            client=PhotoLookup()
            with self.subTest(reason=reason),patch.object(client.opener,'open') as contact:
                if isinstance(value,Exception):
                    contact.side_effect=value
                else:
                    contact.return_value=value
                self.assertEqual(client.get('D-TEST','test'),(code,{'error':reason}))
                self.assertEqual(contact.call_count,1)
                self.assertFalse(client.cache)

    def test_provider_backoff(self):
        client=PhotoLookup()
        exc=HTTPError(ENDPOINT,429,'slow down',{'Retry-After':'120'},None)
        with patch.object(client.opener,'open',side_effect=exc) as contact, \
                patch('photos.time.monotonic',side_effect=[0,0,90]):
            self.assertEqual(client.get('D-TEST','test')[0],429)
            self.assertEqual(client.get('N123AB','test')[0],429)
            self.assertEqual(contact.call_count,1)

    def test_only_matching_aircraft(self):
        details = {'registration':'D-TEST'}
        self.assertTrue(matches('D-TEST',{},details,100,100))
        for reg,plane,extra,stamp in [
            ('D-TEST',{},dict(conflict=True),100),('D-TEST',{},dict(identity_warning='check'),100),
            ('D-TEST',dict(category='C2'),{},100),('D-TEST',{},dict(category='Ground vehicle'),100),
            ('D-TEST',{}, {},0),('D-TEST',dict(seen=90),{},100),('D-TEST',{}, {},None),
            ('../../bad',{},dict(registration='../../bad'),100),('N123AB',{}, {},100)]:
            self.assertFalse(matches(reg,plane,dict(details,**extra),stamp,100))

    def test_http_explicit_selection_and_no_background_requests(self):
        with tempfile.TemporaryDirectory() as d, ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
            server.verbose=False
            server.data_dir=Path(d)
            server.photo_lookup=PhotoLookup()
            server.data_dir.joinpath('aircraft.json').write_text(json.dumps({
                'now':time.time(),'aircraft':[{'hex':'ABCDEF','t':'A388','r':'D-TEST','seen':0}]}))
            base='http://127.0.0.1:%s/api/' % server.server_port
            route=base+'photo?hex=ABCDEF'
            headers={'X-SkyScope-Photo':'D-TEST'}
            worker=threading.Thread(target=server.serve_forever,daemon=True)
            worker.start()
            try:
                with patch.object(server.photo_lookup.opener,'open',return_value=response({'photos':[PHOTO]})) as contact:
                    with urlopen(base+'intelligence?hex=ABCDEF') as r:
                        self.assertEqual(r.status,200)
                    for req,status in [
                        (route,400),(Request(route,headers=headers,method='HEAD'),400),
                        (Request(route,headers={'X-SkyScope-Photo':'D-WRONG'}),409),
                        (Request(route+'&url=foo',headers=headers),400),
                        (Request(base+'photo?hex=AB1234',headers=headers),404)]:
                        with self.assertRaises(HTTPError) as err:
                            urlopen(req)
                        self.assertEqual(err.exception.code,status)
                    contact.assert_not_called()
                    with urlopen(Request(route,headers=headers)) as r:
                        self.assertEqual(r.headers['Cache-Control'],'no-store')
                        self.assertEqual(json.load(r)['photos'][0]['thumbnail']['src'],PHOTO['thumbnail']['src'])
                    self.assertEqual(contact.call_count,1)
            finally:
                server.shutdown()
                worker.join()
