"""Field support against independently supplied annotations, never called by prediction."""
from math import isfinite
from unicodedata import normalize

FIELDS = {
    'R010': [('主型号', None), ('兼容型号', None)],
    'R014': [('批次号', None)],
    'R041': [('标称重量', 'front'), ('标称重量', 'back')],
    'R048': [('签发日', None), ('有效起始日', None), ('有效截止日', None)]
}


def norm(s):
    return normalize('NFKC', s).strip()


def valid_box(b):
    return (isinstance(b, (tuple, list)) and len(b) == 4
            and all(type(n) in (int, float) and isfinite(n) and 0 <= n <= 1 for n in b)
            and b[0] < b[2] and b[1] < b[3])


def iou(a, b):
    if not valid_box(a) or not valid_box(b):
        return 0
    def area(box):
        x, y, X, Y = box
        return max(0, X - x) * max(0, Y - y)
    overlap = area([max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])])
    return overlap / (area(a) + area(b) - overlap)


def evidence_matches(e, gold):
    """Legacy location-only metric for backwards comparison."""
    if not isinstance(e, dict) or not isinstance(e.get('text'), str):
        return False
    return any(ref['material_id'] == e.get('material_id') and ref['page_index'] == e.get('page_index')
               and f.get('readable') and norm(f['text']) == norm(e.get('text', ''))
               and iou(e.get('bbox'), f['bbox']) >= .5
               for ref in gold['evidence'] for f in ref.get('visible_facts', []))


def audit_evidence(unit, lines, gold):
    rule = unit['rule_id']
    role = 'certificate_pages' if rule == 'R048' else 'package_photos'
    context = (unit.get('metadata') or {}).get('material_context') or {}
    pages = {(m['material_id'], m['page_index']): m for m in unit['materials']}
    structure, content = [], []
    if rule == 'R041':
        identities = {context.get(m['material_id'], {}).get('sku_id', m.get('sku_id'))
                      for m in unit['materials'] if m['role'] == role}
        if len(identities) != 1 or not all(identities):
            content.append([None, 'unverified_product_pair'])
    slots = set(FIELDS[rule])
    readable, seen = set(), set()
    for ref in gold['evidence']:
        key = ref['material_id'], ref['page_index']
        if key not in pages or pages[key]['role'] != role:
            continue
        face = context.get(key[0], {}).get('face_id') if rule == 'R041' else None
        for fact in ref.get('visible_facts', []):
            if fact.get('readable'):
                readable.add((norm(fact['text']).partition(':')[0].strip(), face))
    # No invented evidence for known unreadable regions. Definite gold requires all slots.
    required = slots & readable if gold['label'] == 'ambiguous' else slots
    for idx, e in enumerate(lines):
        if not isinstance(e, dict) or not isinstance(e.get('material_id'), str) or type(e.get('page_index')) is not int:
            structure.append([idx, 'invalid_reference'])
            continue
        key = e['material_id'], e['page_index']
        if key not in pages or e['page_index'] < 1 or not valid_box(e.get('bbox')):
            structure.append([idx, 'unknown_page_or_box'])
            continue
        meta = context.get(key[0], {})
        face = meta.get('face_id') if rule == 'R041' else None
        if pages[key]['role'] != role or e.get('role') != role or (face and e.get('face') != face):
            content.append([idx, 'wrong_role_or_face'])
            continue
        if (pages[key].get('binding', 'MATCHED') != 'MATCHED'
                or (pages[key].get('sku_id') and e.get('sku_id') != pages[key]['sku_id'])
                or meta.get('binding', 'MATCHED') != 'MATCHED' or e.get('binding','MATCHED') != 'MATCHED'
                or (meta.get('sku_id') and e.get('sku_id') != meta['sku_id'])):
            content.append([idx, 'unverified_binding'])
            continue
        text = norm(e['text']) if isinstance(e.get('text'), str) else ''
        name, _, value = text.partition(':')
        slot = name.strip(), face
        confidence = [e.get('confidence', 0), e.get('zoomConfidence', 0)]
        if slot not in required or not value.strip() or not all(
                type(v) in (int, float) and 0 <= v <= 1 for v in confidence) or max(confidence) < .65:
            content.append([idx, 'wrong_or_unreadable_field'])
        elif slot in seen:
            content.append([idx, 'duplicate'])
        elif not evidence_matches(e, gold):
            content.append([idx, 'unsupported_quote_or_region'])
        else:
            seen.add(slot)
    for slot in sorted(required - seen):
        content.append([None, 'missing:' + '/'.join(filter(None, slot))])
    return dict(structure_issues=structure, content_issues=content, matches=len(seen),
                required=len(required), submitted=len(lines),
                sufficient=bool(required) and not (content or structure) and seen == slots)
