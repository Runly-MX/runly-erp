import unittest
from quality_metrics import detection_metrics, transcription_metrics


class QualityMetrics(unittest.TestCase):
    def test_texture_and_duplicate_are_false_positives_even_with_correct_serial(self):
        boxes = [[0, 0, 20, 10], [50, 50, 70, 60], [0, 0, 20, 10]]
        result = detection_metrics(boxes[:1], boxes)
        self.assertEqual(result['falsePositiveRegions'], 2)
        self.assertEqual(result['detectionRecall'], 1)
        self.assertAlmostEqual(result['detectionPrecision'], 1 / 3)
        self.assertEqual(transcription_metrics('A1', 'A1 noise noise')['extraTokens'], 2)

    def test_negatives_and_empty_positive_are_not_success_by_default(self):
        self.assertTrue(detection_metrics([], [])['negativeEmpty'])
        self.assertFalse(detection_metrics([], [[0, 0, 1, 1]])['negativeEmpty'])
        self.assertIsNone(detection_metrics([[0, 0, 1, 1]], [])['detectionPrecision'])
        self.assertEqual(detection_metrics([[0, 0, 1, 1]], [])['detectionRecall'], 0)
        self.assertFalse(transcription_metrics('', 'x')['negativeTextEmpty'])

    def test_short_codes_and_symbols_are_preserved(self):
        result = transcription_metrics('N: X 1 /', 'N: X 1 /')
        self.assertEqual(result['tokenPrecision'], 1)
        self.assertEqual(result['extraTokens'], 0)

    def test_matching_is_not_greedy_and_invalid_geometry_counts_as_false_positive(self):
        truth = [[0, 0, 10, 10], [5, 0, 15, 10]]
        actual = [[0, 0, 15, 10], [0, 0, 10, 10], [10, 10, 0, 0]]
        result = detection_metrics(truth, actual)
        self.assertEqual(result['truePositiveRegions'], 2)
        self.assertEqual(result['falsePositiveRegions'], 1)


if __name__ == '__main__':
    unittest.main()
