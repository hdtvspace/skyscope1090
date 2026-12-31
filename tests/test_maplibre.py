import unittest
from fetch_maplibre import verified_files, VERSION

class MapLibreIntegrityTests(unittest.TestCase):
    def test_pinned_archive_integrity(self):
        self.assertRegex(VERSION, r'^5\.\d+\.\d+$')
        with self.assertRaisesRegex(ValueError, 'SHA-512'):
            verified_files(b'tampered package')

    def test_existing_install_without_source_map_is_completed_once(self):
        import io
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import fetch_maplibre as lib
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            (root/'.maplibre-version').write_text(VERSION+'\n')
            for n in ('maplibre-gl.js','maplibre-gl.css','maplibre-LICENSE.txt'):
                (root/n).write_bytes(b'old')
            self.assertEqual(lib.FILES['package/dist/maplibre-gl.js.map'],'maplibre-gl.js.map')
            files={name:b'verified' for name in lib.FILES.values()}
            with patch('sys.argv',['fetch_maplibre.py','--dest',d]),patch('builtins.print'), \
                    patch.object(lib.urllib.request,'urlopen',return_value=io.BytesIO(b'package')) as download, \
                    patch.object(lib,'verified_files',return_value=files) as verify:
                lib.main()
                self.assertEqual((root/'maplibre-gl.js.map').read_bytes(),b'verified')
                lib.main()
                self.assertEqual(download.call_count,1)
                verify.assert_called_once_with(b'package')
