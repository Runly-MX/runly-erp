"""Directed tests for the shipped offline CPU pipeline. Run in the worker image."""
import json
import math
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFont
from neural import crop_region, model_info, read_codes, select_regions
from worker import extract

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
POLICY = {'quality': 'balanced', 'languages': ['spa', 'eng'], 'allowOcr': True,
          'maxPixels': 16000000, 'maxPages': 5, 'maxFileBytes': 10485760, 'timeoutSeconds': 120}


class Neural(unittest.TestCase):
    def test_complete_reading_cannot_be_displaced_by_a_confident_fragment_or_duplicate(self):
        base = {'text': 'SERIAL 123456 00789', 'box': [0, 0, 180, 25], 'score': .90, 'detectionScore': .9}
        fragment = {'text': '00789', 'box': [110, 0, 180, 25], 'score': .99, 'detectionScore': .99, 'primary': False}
        duplicate = {**base, 'primary': False}
        result = select_regions([base, fragment, duplicate])
        self.assertEqual([r['text'] for r in result], [base['text']])
        short = {'text': '7', 'box': [200, 0, 220, 25], 'score': .99, 'detectionScore': .95}
        self.assertIn(short, select_regions([base, short]))

    def test_unconfirmed_new_region_does_not_accumulate_between_scales(self):
        region = {'text': 'N', 'box': [0, 0, 25, 25], 'score': .99, 'detectionScore': .99, 'primary': False}
        self.assertEqual(select_regions([region]), [])
        self.assertEqual(len(select_regions([{**region, 'corroborated': True}])), 1)

    def test_models_are_pinned_and_tampering_fails_closed(self):
        self.assertEqual(len(model_info()), 3)
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {'RUNLY_CONTENT_MODELS': directory}):
            manifest = json.loads(Path(__file__).with_name('models.json').read_text())
            for model in manifest['models'].values():
                (Path(directory) / model['file']).write_bytes(b'corrupt model')
            with self.assertRaisesRegex(ValueError, 'integrity'):
                model_info()

    def test_neural_words_and_copy_text_share_lines_and_exif_coordinates(self):
        image = Image.new('RGB', (1400, 650), 'white')
        draw = ImageDraw.Draw(image)
        font = ImageFont.truetype(FONT, 44)
        draw.text((80, 90), 'Inventario Ñandú', font=font, fill='black')
        draw.text((80, 190), 'Serie ABC123XYZ', font=font, fill='black')
        draw.text((80, 290), 'N: 7', font=font, fill='black')
        for orientation in (None, 6):
            with self.subTest(exif=orientation), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'image.jpg'
                if orientation:
                    exif = Image.Exif(); exif[274] = orientation
                    image.rotate(90, expand=True).save(path, exif=exif, quality=95)
                else:
                    image.save(path, quality=95)
                original = path.read_bytes()
                page = extract(path, 'image/jpeg', POLICY)['pages'][0]
                self.assertIn('ABC123XYZ', page['text'])
                self.assertIn('Inventario', page['text'])
                self.assertIn('andú', page['text'])
                self.assertIn('7', [word['text'] for word in page['words']])
                lines = {}
                for word in page['words']:
                    lines.setdefault(word['line'], []).append(word['text'])
                    self.assertGreater(word['width'], 0)
                    self.assertTrue(all(math.isfinite(v) for v in word['polygon']))
                    self.assertLessEqual(word['x'] + word['width'], image.width + .1)
                    self.assertLessEqual(word['y'] + word['height'], image.height + .1)
                self.assertEqual(page['text'], '\n'.join(' '.join(line) for line in lines.values()))
                self.assertEqual(page['engine']['canvas']['width'], image.width)
                self.assertIsNone(page['confidence'])
                self.assertEqual(path.read_bytes(), original)

    def test_blank_photo_is_empty_in_every_quality(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'empty.png'
            Image.new('RGB', (1100, 700), (157, 129, 92)).save(path)
            for quality in ('fast', 'balanced', 'accurate'):
                page = extract(path, 'image/png', {**POLICY, 'quality': quality})['pages'][0]
                self.assertEqual((page['text'], page['words'], page['codes']), ('', [], []))

    def test_qr_data_matrix_and_linear_codes_keep_exact_values_and_geometry(self):
        import numpy as np
        import zxingcpp
        value = 'A0O1I-B8/7'
        for format_ in (zxingcpp.BarcodeFormat.QRCode, zxingcpp.BarcodeFormat.DataMatrix, zxingcpp.BarcodeFormat.Code128):
            with self.subTest(format=str(format_)):
                barcode = zxingcpp.create_barcode(value, format_)
                encoded = Image.fromarray(np.asarray(barcode.to_image(scale=5))).convert('RGB')
                image = Image.new('RGB', (encoded.width + 100, encoded.height + 100), 'white')
                image.paste(encoded, (50, 50))
                codes = read_codes(image)
                self.assertEqual(len(codes), 1)
                self.assertEqual(codes[0]['value'], value)
                self.assertGreater(codes[0]['width'], 0)
                self.assertLessEqual(codes[0]['x'] + codes[0]['width'], image.width)
                with tempfile.TemporaryDirectory() as directory:
                    path = Path(directory) / 'code.png'; image.save(path)
                    page = extract(path, 'image/png', POLICY)['pages'][0]
                    self.assertEqual(page['codes'][0]['value'], value)
                    self.assertEqual(page['words'], [], 'Machine bars must not become invented OCR words')


if __name__ == '__main__':
    unittest.main()
