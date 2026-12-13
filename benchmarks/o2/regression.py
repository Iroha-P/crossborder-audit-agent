"""Compare case-level outputs to the preserved pre-upgrade prediction hashes."""
import hashlib
import json
from prepare import LOCAL, PIN
from pathlib import Path


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def projection(record):
    rows = [{k: e.get(k) for k in ('material_id', 'page_index', 'text', 'bbox')}
            for e in record['evidence']]
    return digest([record['key'], record['label'], rows])


def verify():
    baseline = json.loads(Path(__file__).with_name('protected.json').read_text())
    if baseline['manifest_sha256'] != PIN:
        raise ValueError('Benchmark version changed')
    predictions, annotations = json.loads((LOCAL/'predictions.json').read_text())
    current = {digest(uid): projection(p) for uid, p in predictions.items()
               if p['execution_status'] == 'ok'}
    failed = [uid for uid, expected in baseline['protected'].items() if current.get(uid) != expected]
    if failed or set(current) != set(baseline['implemented']) or digest(annotations) != baseline['annotations']:
        raise ValueError(f'Protected regression, annotation or coverage change: {failed}')
    return len(baseline['protected']), len(current)


if __name__ == '__main__':
    print('Protected matches, evaluated:', *verify())
