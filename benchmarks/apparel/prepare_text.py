"""Prepare *candidate* groups, never labels. Writes private text only below ignored tmp/."""
from collections import Counter
from hashlib import sha256
from pathlib import Path
import json
import re
import sys
import unicodedata

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "tmp/acceptance"
sys.path.insert(0, str(ROOT / "packages/pi-audit-harness/scripts"))
from esci_fields import GARMENT, EXPECTED  # imports duckdb from the local benchmark environment
import duckdb

SEED = "egagent-v61-text-01"
SCOPE = re.compile(r"\b(?:lining|outer|shell|body|sleeves?|contrast|heather|except|solid|other colors?)\b", re.I)
FIBER = re.compile(r"\b(?:cotton|wool|silk|linen|polyester|viscose|nylon|spandex|elastane|rayon|modal)\b", re.I)
DROP = re.compile(r"\b(?:black|navy|heather|blue|grey|gray|red|small|medium|large|xl|xxl|white|pink|s|m|l|xs|green|brown|beige|yellow)\b|\d+")


def words(text):
    text = unicodedata.normalize("NFKC", text).lower()
    return " ".join(re.findall("[a-z]+", DROP.sub(" ", text)))


def signature(text):
    tokens = words(text).split()
    return set(zip(tokens, tokens[1:])) or set(tokens)


def overlap(a,b):
    return bool(a and b) and len(a & b) / min(len(a),len(b)) >= .8


def hashof(text):
    return sha256(text.encode()).hexdigest()


def main():
    src = DATA/"esci/products.parquet"
    import hashlib
    with src.open('rb') as f:
        assert hashlib.file_digest(f, 'sha256').hexdigest() == EXPECTED
    seen = json.loads((DATA/"esci/fields.json").read_text())
    assert seen["file_sha256"] == EXPECTED and len(seen["items"]) == 473
    ids, texts, prior = set(), set(), []
    def remember(sku, title, lines):
        ids.add(sku)
        texts.add(words(" ".join(lines)))
        prior.append((signature(title), signature(" ".join(lines))))
    for r in seen["items"]:
        remember(r["product_id"], r["title"], r["lines"])
    # ABO items are a separate inventory. Neither title similarity nor a shared
    # search term authorizes a cross-source join.
    abo = set()
    for line in (DATA/"abo/abo.jsonl").open():
        r = json.loads(line)
        if r.get("item_id"):
            abo.add(r["item_id"])
    con = duckdb.connect(config={"threads":2,"memory_limit":"1GB"})
    con.read_parquet(str(src)).create_view('products')
    result = con.execute("""SELECT product_id,product_title,product_bullet_point
        FROM products WHERE product_locale='us' AND product_id IS NOT NULL
        AND contains(product_bullet_point,'%') AND product_title IS NOT NULL
        ORDER BY sha256(? || product_id), product_title, product_bullet_point""", [SEED])
    counts = Counter()
    items, mapping = [], {}
    while len(items) < 30 and (row := result.fetchone()):
        sku, title, bullets = row
        counts["examined_in_seed_order"] += 1
        if sku in ids or sku in abo or not GARMENT.search(title):
            continue
        lines = [x.strip() for x in bullets.splitlines() if '%' in x and FIBER.search(x)]
        if not lines or not SCOPE.search(title+' '+' '.join(lines)):
            continue
        counts['scope_candidates_examined'] += 1
        text = ' '.join(lines)
        a,b = signature(title),signature(text)
        if not a or not b or words(text) in texts or any(overlap(a,x) or overlap(b,y) for x,y in prior):
            counts['removed_similar'] += 1
            continue
        remember(sku,title,lines)
        key = hashof(SEED + sku)[:16]
        items.append(dict(id=key,title=title,lines=lines))
        mapping[key] = sku
    con.close()
    out = ROOT / 'tmp/apparel-v61'
    out.mkdir(mode=0o700,exist_ok=True)
    def save(name, obj):
        path = out / name
        raw = (json.dumps(obj, ensure_ascii=False, indent=2)+'\n').encode()
        if path.exists() and path.read_bytes() != raw:
            raise ValueError('Refusing to replace a prior sample. Use a new version.')
        if not path.exists():
            with path.open('xb') as f:
                f.write(raw)
            path.chmod(0o600)
        return sha256(raw).hexdigest()
    summary = dict(seed=SEED, source=EXPECTED, existing_excluded=len(seen["items"]),
                   abo_distinct_ids_excluded=len(abo), **counts, candidates=len(items),
                   confirmed_blind=0, candidate_digest=save("candidates.json",items),
                   mapping_digest=save("mapping.json",mapping))
    save("manifest.json",summary)
    print(json.dumps(summary,indent=2))


if __name__ == '__main__':
    main()
