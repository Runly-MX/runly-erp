"""Acceptance reports must count failures and use transcribed query ownership."""
import unittest
from evaluate import summarize


class Evaluation(unittest.TestCase):
    def test_failed_identifiers_remain_in_the_denominator_and_true_text_is_not_a_false_search_hit(self):
        entries = [
            {'id': 'a', 'truth': 'Serial A7 Common 42', 'identifiers': ['A7']},
            {'id': 'b', 'truth': 'Common 42', 'identifiers': ['42']},
            {'id': 'c', 'truth': 'Serial B8', 'identifiers': ['B8']},
        ]
        manifest = {'synthetic': True, 'seed': 1, 'size': 'test', 'entries': entries}
        rows = [{**entry, 'quality': 'balanced', 'kind': 'image', 'difficulty': 'test',
                 'text': entry['truth'] if entry['id'] != 'c' else '', 'truthChars': len(entry['truth']),
                 'identifiers': 1, 'identifiersExact': int(entry['id'] != 'c'), 'seconds': .1,
                 'peakRssKiB': 1, 'secondPasses': 0, 'cer': 0, 'wer': 0, 'extraTokens': 0, 'missingTokens': 0,
                 **({'error': 'UNSUPPORTED'} if entry['id'] == 'c' else {})} for entry in entries]
        result = summarize(manifest, rows, ['balanced'])['summary']['balanced']
        self.assertEqual(result['errors'], 1)
        self.assertAlmostEqual(result['identifierExactAll'], 2 / 3)
        self.assertEqual(result['searchPrecision'], 1)
        self.assertEqual(result['searchRecall'], .75)


if __name__ == '__main__':
    unittest.main()
