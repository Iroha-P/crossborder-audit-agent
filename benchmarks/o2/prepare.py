"""Import the pinned O2 community archive into the project's evaluation workspace."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile
import sys

ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / 'local'
DATA = LOCAL / 'data'
DEV = DATA / '03_公开开发集'
RULES = DATA / '01_规则包'
MANIFEST = '文件SHA256.json'
PIN = 'bd5241b86961868c58abd7255cfc0a315511b10f3f0634e7dcf22e3d579127cb'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def manifest(data):
    if digest(data) != PIN:
        raise ValueError('Unexpected dataset version or manifest')
    return json.loads(data)


def prepare(archive):
    with ZipFile(archive) as z:
        top, = [p.removesuffix(MANIFEST) for p in z.namelist() if p.endswith('/' + MANIFEST)]
        raw = z.read(top + MANIFEST)
        files = manifest(raw)
        for name, expected in files.items():
            if digest(z.read(top + name)) != expected:
                raise ValueError(name)
        # Only materialize files in the pinned manifest. No third-party code is executed.
        for name in files:
            target = DATA / name
            target.resolve().relative_to(DATA.resolve())
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(z.read(top + name))
        (DATA / MANIFEST).write_bytes(raw)
    print('Verified files', len(files))


def check():
    for name, expected in manifest((DATA / MANIFEST).read_bytes()).items():
        if digest((DATA / name).read_bytes()) != expected:
            raise ValueError(name)


def rows(path):
    return [json.loads(line) for line in path.read_text(encoding='utf8').splitlines() if line]


if __name__ == '__main__':
    prepare(sys.argv[1])
    check()
