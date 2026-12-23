import unittest
from fetch_maplibre import verified_files, VERSION

class MapLibreIntegrityTests(unittest.TestCase):
    def test_pinned_archive_integrity(self):
        self.assertRegex(VERSION, r'^5\.\d+\.\d+$')
        with self.assertRaisesRegex(ValueError, 'SHA-512'):
            verified_files(b'tampered package')
