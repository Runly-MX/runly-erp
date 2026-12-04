"""Run in the optional neural diagnostic environment; no model downloads."""
import unittest
from PIL import Image
from diagnose_photos import neural_run


class NeuralDiagnostics(unittest.TestCase):
    def test_detection_coordinates_map_back_and_rejected_regions_remain_measurable(self):
        import numpy as np

        class Engine:
            text_score = 0.5
            count = 0

            def __call__(self, frame, **options):
                self.asserted_size = frame.shape[:2]
                return [[[96, 192], [288, 192], [288, 384], [96, 384]],
                        [[480, 480], [576, 480], [576, 576], [480, 576]]], []

            def get_crop_img_list(self, frame, polygons):
                return [np.zeros((10, 10, 3), dtype=np.uint8)]

            def text_rec(self, crops):
                self.count += 1
                return [('X', .99) if self.count == 1 else ('noise', .1)], []

        engine = Engine()
        result = neural_run(Image.new('RGB', (100, 100)), engine, 'rapidocr', 960)
        self.assertEqual(engine.asserted_size, (960, 960))
        self.assertEqual(result['boxes'][0], [10, 20, 30, 40])
        self.assertEqual(len(result['boxes']), 2)
        self.assertEqual(len(result['acceptedBoxes']), 1)
        self.assertEqual(result['text'].strip(), 'X')
        self.assertEqual(result['rawRegionText'], ['X', 'noise'])

    def test_negative_without_detections_is_empty_without_a_default_score(self):
        class Engine:
            text_score = 0.5

            def __call__(self, frame, **options):
                return None, None

        result = neural_run(Image.new('RGB', (100, 100)), Engine(), 'rapidocr', 960)
        self.assertEqual(result['boxes'], [])
        self.assertEqual(result['acceptedBoxes'], [])
        self.assertEqual(result['text'], '')


if __name__ == '__main__':
    unittest.main()
