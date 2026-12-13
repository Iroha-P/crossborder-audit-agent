"""Extract local text-only candidates, without product images or relevance judgements."""
import hashlib
import json
import re
import sys
from pathlib import Path

import duckdb

EXPECTED = "25124442d064d64b26f74082d6fa09438d679efc0c183cf28d19064a2b65a265"
SOURCE = "https://github.com/amazon-science/esci-data/tree/7916cdf6ab75a462e77f20ab40428a10923998d5"
FIBERS = r"(cotton|silk|linen|wool)"
TITLE = re.compile(r"\b100\s*%\s*" + FIBERS + r"\b", re.I)
GARMENT = re.compile(r"\b(?:t[- ]?shirts?|shirts?|tees?|hoodies?|sweatshirts?|sweaters?|cardigans?|pants|shorts|jeans|dresses|dress|skirts?|jackets?|socks?|underwear|briefs|boxers?|blouses?|tank tops?|leggings|pajamas|pjs|nightgowns?|robes?|pullovers?|jumpsuits?|polos?)\b", re.I)


def main(source, output):
    with source.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != EXPECTED:
            raise ValueError('Unexpected ESCI product file. Check release and download.')
    con = duckdb.connect(config={'threads': 2, 'memory_limit': '1GB'})
    con.read_parquet(str(source)).create_view('esci')
    total, us = con.sql("select count(*), count(*) filter(where product_locale='us') from esci").fetchall()[0]
    records = con.sql("""
        select product_id,product_title,product_bullet_point
        from esci where product_locale='us' and product_title like '%100%'
        and contains(product_title, '%') order by product_id,product_title,product_bullet_point
    """)
    counts = {'total_rows':total,'us_rows':us,'title_fiber':0,'garment_keyword':0}
    candidates = {}
    for product, title, bullets in records.fetchall():
        claims = TITLE.findall(title)
        if len(claims) != 1:
            continue
        counts['title_fiber'] += 1
        if not GARMENT.search(title):
            continue
        counts['garment_keyword'] += 1
        if not bullets or not product:
            continue
        lines = [line.strip() for line in bullets.splitlines() if '%' in line]
        if not lines:
            continue
        candidates.setdefault(product, dict(product_id=product, title=title, fiber=claims[0].lower(), lines=lines))
    counts['distinct_products_with_percent_bullet'] = len(candidates)
    doc = {'source':SOURCE,'file_sha256':EXPECTED,'counts':counts,'items':list(candidates.values())}
    output.write_text(json.dumps(doc,ensure_ascii=False,indent=2)+'\n', encoding='utf-8')
    print(counts)


if __name__ == '__main__':
    main(Path(sys.argv[1]),Path(sys.argv[2]))
