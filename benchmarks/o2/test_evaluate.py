from datetime import date
import unittest
from evaluate import model, batch, grams, weight, validity, decide, evidence_matches


class BusinessRules(unittest.TestCase):
    def test_model(self):
        self.assertEqual(model('Ab - 85'), model('AB85'))
        self.assertNotEqual(model('FOO1'), model('F001'))

    def test_batch(self):
        self.assertTrue(batch('20240229-123'))
        for value in ['20230229-123', '20240331-12', '20240431-123']:
            self.assertFalse(batch(value))

    def test_weight(self):
        self.assertTrue(weight(grams('990g'), grams('1kg')))
        self.assertFalse(weight(grams('989999mg'), grams('1 kg')))
        self.assertFalse(weight(0, 0))

    def test_withdrawal(self):
        d = [date(2026, 2, day) for day in range(1, 6)]
        self.assertTrue(validity(d[0], d[1], d[3], d[3], d[4]))
        self.assertFalse(validity(d[0], d[1], d[3], d[3], d[3]))
        with self.assertRaises(ValueError):
            validity(d[1], d[1], d[3], d[3], d[0])

    def test_guard(self):
        unit = dict(rule_id='R014', rule_version='3.0', metadata={})
        line = dict(role='package_photos', text='批次号：20240229-123', confidence=.5)
        self.assertEqual(decide(unit, [line])[0], 'ambiguous')
        line['zoomConfidence'] = .9
        self.assertEqual(decide(unit, [line])[0], 'pass')
        self.assertEqual(decide(unit, [line, line])[0], 'ambiguous')
        self.assertIsNone(decide(dict(unit, rule_version='4.0'), [line])[0])
        self.assertIsNone(decide(dict(unit, rule_id='B001'), [line])[0])

    def test_evidence(self):
        e = dict(material_id='x', page_index=1, text='AB', bbox=[0,0,1,1])
        gold = dict(evidence=[dict(material_id='x',page_index=1,visible_facts=[dict(e,readable=True)])])
        self.assertTrue(evidence_matches(e, gold))
        for change in [dict(page_index=2), dict(material_id='y'), dict(text='AC'),dict(bbox=[0,0,.1,.1])]:
            self.assertFalse(evidence_matches(dict(e,**change), gold))
