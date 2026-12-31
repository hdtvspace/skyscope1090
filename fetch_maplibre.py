#!/usr/bin/env python3
"""Install the optional, verified local MapLibre GL JS bundle (no npm needed)."""
import argparse
import base64
import hashlib
import io
import os
from pathlib import Path
import tarfile
import urllib.request

VERSION = '5.24.2'
URL = f'https://registry.npmjs.org/maplibre-gl/-/maplibre-gl-{VERSION}.tgz'
INTEGRITY = 'DDk/s+91kHQ7FTz967meLpVdb1+H0g8Sn6izPaT7Mlm2LUcOk+VqcMjiTxoMuWsnvTnrkcIEgDSx7hIVAcqWWQ=='
FILES = {'package/dist/maplibre-gl.js': 'maplibre-gl.js',
         'package/dist/maplibre-gl.js.map': 'maplibre-gl.js.map',
         'package/dist/maplibre-gl.css': 'maplibre-gl.css',
         'package/LICENSE.txt': 'maplibre-LICENSE.txt'}
LIMIT = 32 * 1024 * 1024

def verified_files(data):
    if base64.b64encode(hashlib.sha512(data).digest()).decode() != INTEGRITY:
        raise ValueError('MapLibre npm archive SHA-512 does not match the pinned integrity')
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        files = {}
        for source, dest in FILES.items():
            member = archive.getmember(source)
            if not member.isfile() or member.size > LIMIT:
                raise ValueError('Invalid MapLibre package member')
            files[dest] = archive.extractfile(member).read()
    return files

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dest', type=Path, default=Path(__file__).resolve().parent/'web'/'vendor')
    args = parser.parse_args()
    args.dest.mkdir(parents=True, exist_ok=True)
    # The stamp is written only after all verified files are installed.
    stamp = args.dest / '.maplibre-version'
    if stamp.is_file() and stamp.read_text().strip() == VERSION and all((args.dest/name).is_file() for name in FILES.values()):
        print(f'MapLibre {VERSION} already installed locally.')
        return
    with urllib.request.urlopen(URL, timeout=20) as response:
        payload = response.read(LIMIT+1)
    if len(payload) > LIMIT:
        raise ValueError('MapLibre download exceeds the size limit')
    for name, content in verified_files(payload).items():
        tmp = args.dest / (name + '.tmp')
        tmp.write_bytes(content)
        os.chmod(tmp, 0o644)
        tmp.replace(args.dest/name)
    stamp.write_text(VERSION+'\n')
    print(f'MapLibre {VERSION} installed locally (BSD-3-Clause).')

if __name__ == '__main__':
    main()
