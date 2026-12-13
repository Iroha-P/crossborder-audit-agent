"""Offline O2 development benchmark. Gold files enter scoring only."""
from collections import Counter
from datetime import date
from decimal import Decimal
import json
import re
from evidence_score import audit_evidence, evidence_matches, iou, norm
from prepare import DEV, RULES, LOCAL, check, rows, PIN

SUPPORTED = {'R010', 'R014', 'R041', 'R048'}


class MissingEvidence(ValueError):
    """An expected domain gap rather than a failed execution."""


def model(s):
    return norm(s).upper().replace(' ', '').replace('-', '')


def batch(s):
    if not re.fullmatch(r'[0-9]{8}-[0-9]{3}', s):
        return False
    try:
        date(int(s[:4]), int(s[4:6]), int(s[6:8]))
        return True
    except ValueError:
        return False


def grams(s):
    m = re.fullmatch(r'([+-]?[0-9]+(?:\.[0-9]+)?)\s*(kg|g|mg)', s, re.I)
    if not m:
        raise MissingEvidence('unreadable weight')
    return Decimal(m[1]) * {'kg': 1000, 'g': 1, 'mg': Decimal('0.001')}[m[2].lower()]


def weight(a, b):
    return min(a, b) > 0 and abs(a - b) * 100 <= max(a, b)


def validity(issued, start, end, review, withdrawn):
    if withdrawn < issued:
        raise MissingEvidence('withdrawal precedes issue')
    return start <= review <= end and review < withdrawn


def scan(unit, ocr):
    if not isinstance(unit.get('metadata'), dict):
        raise TypeError('Invalid unit metadata')
    context = unit['metadata'].get('material_context', {})
    result = []
    for m in unit['materials']:
        ctx = context.get(m['material_id'], {})
        # OCR is observation only. It cannot authorize a material binding.
        skus = {item['sku_id'] for item in (m, ctx) if item.get('sku_id')}
        matched = len(skus) == 1 and all(item.get('binding', 'MATCHED') == 'MATCHED' for item in (m, ctx))
        for line in ocr[m['relative_path']]:
            result.append(dict(line, material_id=m['material_id'], page_index=m['page_index'],
                               role=m['role'], face=ctx.get('face_id'),
                               sku_id=next(iter(skus)) if matched else None,
                               binding='MATCHED' if matched or unit['rule_id'] != 'R041' else 'UNVERIFIED'))
    return result


def confidence(line):
    # The scanner stores zoomConfidence only if the cropped reading is identical.
    return max(line['confidence'], line.get('zoomConfidence', 0))


def decide(unit, lines):
    code = unit['rule_id']
    meta = unit['metadata']
    evidence = []

    def field(name, face=None):
        role = 'certificate_pages' if code == 'R048' else 'package_photos'
        hits = [l for l in lines if l['role'] == role and (face is None or l['face'] == face)
                and norm(l['text']).partition(':')[0].strip() == name]
        evidence.extend(hits)
        if len(hits) != 1 or confidence(hits[0]) < 0.65:
            raise MissingEvidence('missing, uncertain or conflicting ' + name)
        value = norm(hits[0]['text']).partition(':')[2].strip()
        if not value:
            raise MissingEvidence('unreadable ' + name)
        return value

    if code not in SUPPORTED or unit['rule_version'] != '3.0':
        return None, [], 'unsupported'
    try:
        if code == 'R010':
            main = field('主型号')
            field('兼容型号')
            declared = meta['declared_model']
            if not declared or not model(declared):
                raise MissingEvidence('missing declaration')
            ok = model(main) == model(declared)
        elif code == 'R014':
            ok = batch(field('批次号'))
        elif code == 'R041':
            a, b = [grams(field('标称重量', side)) for side in ('front', 'back')]
            front, back = evidence
            sku = front.get('sku_id')
            if (not sku or sku != back.get('sku_id') or not front.get('material_id')
                    or not back.get('material_id') or front['material_id'] == back['material_id']
                    or any(e.get('binding', 'MATCHED') != 'MATCHED' for e in evidence)):
                raise MissingEvidence('unverified or conflicting product binding')
            ok = weight(a, b)
        else:
            values = [field(k) for k in ('签发日', '有效起始日', '有效截止日')]
            values.extend([unit['review_date'], meta['withdrawal_date']])
            ok = validity(*map(date.fromisoformat, values))
        return 'pass' if ok else 'reject', evidence, 'comparison'
    except MissingEvidence as exc:
        return 'ambiguous', evidence, str(exc)


def predict(inputs, ocr, rules):
    predictions = {}
    for unit in inputs:
        uid = unit['audit_unit_id']
        key = (unit['rule_id'], unit['rule_version'])
        if uid in predictions or key not in rules:
            raise ValueError((uid, key))
        try:
            lines = scan(unit, ocr) if key[0] in SUPPORTED and key[1] == '3.0' else []
            label, evidence, reason = decide(unit, lines)
            status = 'unsupported' if label is None else 'ok'
        except Exception as exc:
            # A unit's execution failure must be visible, never scored as an abstention.
            status, label, evidence, reason = 'error', None, [], type(exc).__name__
        predictions[uid] = dict(key='o2/' + '@'.join(key), execution_status=status, label=label, evidence=evidence, reason=reason)
    return predictions


def annotate(inputs, ocr):
    tasks = {i['audit_unit_id']: i for i in inputs}
    out = {}
    for target in rows(DEV / '标注样例/inputs/targets.jsonl'):
        name = next(n for n in ('材料编号', '型号') if n in target['target'])
        hits = [l for l in scan(tasks[target['audit_unit_id']], ocr)
                if l['material_id'] == target['material_id'] and l['page_index'] == target['page_index']
                and norm(l['text']).partition(':')[0].strip() == name]
        if len(hits) == 1:
            line = hits[0]
            text = norm(line['text'])
            value = text if text.partition(':')[2].strip() and confidence(line) >= .65 else None
            out[target['annotation_id']] = (value, line['bbox'])
    return out


def score(inputs, preds, annotations):
    labels = rows(DEV / 'references/audit_gold.jsonl')
    gold = {l['audit_unit_id']: l for l in labels}
    if len(inputs) != len(labels) or len(labels) != len(preds) or gold.keys() != preds.keys() or {i['audit_unit_id'] for i in inputs} != gold.keys():
        raise ValueError('Reference IDs do not match')
    counts = Counter(errors=0, structure_issues=0, content_issues=0)
    diagnostics = {}
    for i in inputs:
        uid = i['audit_unit_id']
        p, g = preds[uid], gold[uid]
        if any(i[k] != g[k] for k in ('sample_id','rule_id','rule_version')):
            raise ValueError(uid)
        if p['key'] != 'o2/' + i['rule_id'] + '@' + i['rule_version']:
            raise ValueError('Prediction version mismatch')
        if p['execution_status'] != 'ok' and (p['label'] is not None or p['evidence']):
            raise ValueError('Failed or unsupported predictions cannot carry a verdict or evidence')
        if p['execution_status'] == 'unsupported':
            if i['rule_id'] in SUPPORTED and i['rule_version'] == '3.0':
                raise ValueError('Implemented unit cannot be skipped')
            counts['unsupported'] += 1
            continue
        if p['execution_status'] == 'error':
            counts['errors'] += 1
        evidence = audit_evidence(i, p['evidence'], g)
        diagnostics[uid] = evidence
        counts['required_fields'] += evidence['required']
        counts['supported_fields'] += evidence['matches']
        for issue in ('structure_issues', 'content_issues'):
            counts[issue] += len(evidence[issue])
        if g['label'] != 'ambiguous':
            counts['definite_reference_cases'] += 1
            counts['sufficient_cases'] += int(evidence['sufficient'] and p['execution_status'] == 'ok')
        if p['execution_status'] == 'error':
            continue
        if p['execution_status'] != 'ok' or p['label'] not in ('pass','reject','ambiguous'):
            raise ValueError('Invalid status or label')
        counts['evaluated'] += 1
        counts['correct'] += int(p['label'] == g['label'])
        counts['definite'] += int(p['label'] != 'ambiguous')
        counts['evidence_lines'] += len(p['evidence'])
        counts['matched_lines'] += sum(evidence_matches(e, g) for e in p['evidence'])
        counts['incorrect_pass'] += int(p['label'] == 'pass' and g['label'] != 'pass')
    for a in rows(DEV / '标注样例/references/annotation_gold.jsonl'):
        counts['annotation_tasks'] += 1
        value, box = annotations.get(a['annotation_id'], (None, None))
        expected = a['expected_value']
        counts['annotation_matches'] += int(box is not None and value == (norm(expected) if expected else None)
                                            and iou(box, a['expected_bbox']) >= a['bbox_iou_min'])
    (LOCAL / 'evidence-diagnostics.json').write_text(json.dumps(diagnostics, ensure_ascii=False, indent=2))
    for metric, num, den in [('field_precision','supported_fields','evidence_lines'),
                             ('field_recall','supported_fields','required_fields'),
                             ('case_sufficiency','sufficient_cases','definite_reference_cases')]:
        counts[metric] = counts[num] / counts[den] if counts[den] else None
    return dict(counts, reference_labels=dict(Counter(l['label'] for l in labels)))


def main():
    check()
    inputs = rows(DEV / 'inputs/audit_inputs.jsonl')
    ocr = json.loads((LOCAL / 'ocr.json').read_text())
    paths = {m['relative_path'] for i in inputs for m in i['materials']}
    if len(inputs) != 64 or set(ocr) != paths:
        raise ValueError('OCR coverage mismatch')
    base = rows(RULES / '基础规则版本.jsonl')
    advanced = rows(RULES / '进阶规则60条.jsonl')
    rules = {(r['rule_id'], r['version']): r for r in base + advanced}
    if len(rules) != 62 or len(advanced) != 60:
        raise ValueError('Unexpected catalog')
    # Only the hash-verified teaching package guarantees one object per sample.
    # Never infer a real merchant SKU from co-occurrence in a request.
    for u in inputs:
        if u['rule_id'] == 'R041':
            for ctx in u['metadata']['material_context'].values():
                ctx.setdefault('sku_id', u['sample_id'])
                ctx.setdefault('binding', 'MATCHED')
    pred = predict(inputs, ocr, rules)
    annotations = annotate(inputs, ocr)
    (LOCAL / 'predictions.json').write_text(json.dumps([pred, annotations], ensure_ascii=False, indent=2))
    counts = Counter(p['key'] for p in pred.values())
    matrix = [dict(key='o2/'+'@'.join(k), title=r['title'], units=counts['o2/'+'@'.join(k)],
                   implemented=k[0] in SUPPORTED and k[1]=='3.0') for k, r in rules.items()]
    (LOCAL / 'coverage.json').write_text(json.dumps(matrix, ensure_ascii=False, indent=2))
    result = dict(manifest_sha256=PIN, units=len(inputs), pages=len(paths), rules=len(rules),
                  rules_with_examples=len(counts), implemented=sorted(SUPPORTED),
                  **score(inputs, pred, annotations))
    text = json.dumps(result, ensure_ascii=False, indent=2)
    (LOCAL / 'summary.json').write_text(text+'\n')
    print(text)


if __name__ == '__main__':
    main()
