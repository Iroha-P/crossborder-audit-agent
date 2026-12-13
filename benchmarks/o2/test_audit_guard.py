"""Small independent counterexamples. No dataset, network or OCR needed."""
import unittest
import evaluate as ev


def page(side, sku, amount):
    return dict(role='package_photos', face=side, sku_id=sku, material_id=side,
                page_index=1, text='标称重量：' + amount, confidence=.97, bbox=[0, 0, .6, .2])


UNIT = dict(rule_id='R041', rule_version='3.0', metadata={})
A = page('front', 'A', '1 kg')
B = page('back', 'A', '990g')


class Protected(unittest.TestCase):
    def test_one_percent(self):
        self.assertEqual(ev.decide(UNIT, [A, B])[0], 'pass')
        self.assertEqual(ev.decide(UNIT, [A, page('back', 'A', '989g')])[0], 'reject')

    def test_unreadable_is_not_failure(self):
        self.assertEqual(ev.decide(UNIT, [A])[0], 'ambiguous')
        self.assertEqual(ev.decide(UNIT, [A, dict(B, confidence=.3)])[0], 'ambiguous')


class Repair(unittest.TestCase):
    def test_binding_before_comparison(self):
        for wrong in [dict(B, sku_id='B'), dict(B, sku_id=None), dict(B, binding='CONFLICT'),
                      dict(B, binding='UNVERIFIED'), dict(B, material_id='front')]:
            with self.subTest(wrong=wrong):
                self.assertEqual(ev.decide(UNIT, [A, wrong])[0], 'ambiguous')

    def test_error_not_masked(self):
        u = dict(UNIT, audit_unit_id='u', materials=[dict(relative_path='missing')])
        pred = ev.predict([u], {}, {('R041', '3.0'): {}})['u']
        self.assertIsNone(pred['label'])
        self.assertEqual(pred['execution_status'], 'error')

    def test_semantic_evidence(self):
        from evidence_score import audit_evidence
        other = dict(A, text='仓库地址：A')
        gold = dict(label='pass', evidence=[
            dict(material_id='front', page_index=1, visible_facts=[dict(A, readable=True), dict(other, readable=True)]),
            dict(material_id='back', page_index=1, visible_facts=[dict(B, readable=True)])])
        self.assertTrue(ev.evidence_matches(other, gold))  # legacy localization only
        u = dict(UNIT, materials=[A,B], metadata={'material_context': {
            a['material_id']: {'face_id': a['face'], 'sku_id': 'A'} for a in [A,B]}})
        def score(lines):
            return audit_evidence(u, lines, gold)
        self.assertTrue(score([A, B])['sufficient'])
        for lines in [[other,B], [A,A], [A,B,A], [], [A,dict(B,sku_id='B')], [A,dict(B,confidence=.1)]]:
            self.assertFalse(score(lines)['sufficient'])
        self.assertEqual(score([A,A])['matches'], 1)
        self.assertEqual(score([])['required'], 2)
        self.assertTrue(score([other,B])['content_issues'])
        for change in [dict(page_index=2),dict(bbox=[0,0,0,1]),dict(bbox=[0,0,2,1]),dict(material_id='?')]:
            self.assertTrue(score([A,dict(B,**change)])['structure_issues'])

    def test_unbound_and_partial_groups(self):
        for k in ('sku_id', 'material_id'):
            first, second = A.copy(), B.copy()
            first.pop(k)
            second.pop(k)
            self.assertEqual(ev.decide(UNIT,[first,second])[0], 'ambiguous')

    def test_prediction_isolated_from_bad_input(self):
        rules = {('R014','3.0'): {}, ('B001','3.1'): {}}
        good = dict(audit_unit_id='good',rule_id='R014',rule_version='3.0',metadata={}, materials=[
            dict(material_id='m',role='package_photos',page_index=1,relative_path='ok')])
        inputs = [dict(good,audit_unit_id='broken', metadata=None), good,
                  dict(good, audit_unit_id='not-implemented', rule_id='B001',rule_version='3.1')]
        p = ev.predict(inputs, {'ok':[dict(text='批次号：20240229-123',confidence=1)]},rules)
        self.assertEqual([v['execution_status'] for v in p.values()], ['error','ok','unsupported'])
        self.assertEqual(p['good']['label'], 'pass')
        self.assertIsNone(p['broken']['label'])

    def test_ocr_cannot_grant_binding(self):
        unit = dict(UNIT, materials=[
            dict(material_id=x, relative_path=x, role='package_photos', page_index=1)
            for x in ['front','back']], metadata={'material_context':{
                x:{'face_id':x} for x in ['front','back']}})
        lines = ev.scan(unit, {'front':[A],'back':[B]})
        self.assertEqual(ev.decide(unit,lines)[0], 'ambiguous')
