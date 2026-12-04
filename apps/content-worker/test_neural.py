"""Directed tests for the shipped offline CPU pipeline. Run in the worker image."""
import json
import math
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw, ImageFont
from neural import confirm_graphic_reading, confirmation_matches, crop_region, model_info, read_codes, read_region, select_regions
from worker import extract

FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
POLICY = {'quality': 'balanced', 'languages': ['spa', 'eng'], 'allowOcr': True,
          'maxPixels': 16000000, 'maxPages': 5, 'maxFileBytes': 10485760, 'timeoutSeconds': 120}


class Neural(unittest.TestCase):
    def test_graphic_confirmation_preserves_short_glyphs_and_supported_punctuation(self):
        import numpy as np
        from types import SimpleNamespace
        for text in ('L', 'I', '1', '7', '-', '=', '.', ':', '...'):
            image = Image.new('RGB', (180, 70), 'white')
            ImageDraw.Draw(image).text((10, 4), text, font=ImageFont.truetype(FONT, 44), fill='black')
            engine = SimpleNamespace(text_rec=lambda *_args, value=text, **_kwargs: ([(value, .99)], 0))
            with self.subTest(text=text):
                self.assertTrue(confirm_graphic_reading(engine, np.asarray(image), text))

    def test_graphic_confirmation_rejects_block_disagreement_and_dot_reading_over_strokes(self):
        import numpy as np
        from types import SimpleNamespace
        image = Image.new('RGB', (90, 65), 'white')
        draw = ImageDraw.Draw(image)
        draw.rectangle((20, 0, 89, 35), fill='black')
        draw.rectangle((0, 52, 89, 64), fill='black')
        low = SimpleNamespace(text_rec=lambda *_args, **_kwargs: ([('L', .48)], 0))
        self.assertFalse(confirm_graphic_reading(low, np.asarray(image), 'L'))
        strokes = Image.new('RGB', (150, 50), 'white')
        draw = ImageDraw.Draw(strokes)
        for x in range(8, 145, 16):
            draw.rectangle((x, 5, x + 4, 43), fill='black')
        confident = SimpleNamespace(text_rec=lambda *_args, **_kwargs: ([('...', .99)], 0))
        self.assertFalse(confirm_graphic_reading(confident, np.asarray(strokes), '...'))
        self.assertTrue(confirm_graphic_reading(confident, np.asarray(strokes), 'III'))

    def test_second_scale_confirms_location_without_rewriting_identifier_glyphs(self):
        reading = {'box': [0, 0, 120, 20], 'text': 'Part-0O1I'}
        self.assertTrue(confirmation_matches(reading, {**reading, 'text': 'Part 0O1I'}))
        self.assertFalse(confirmation_matches(reading, {**reading, 'text': 'Part OO1I'}))
        self.assertFalse(confirmation_matches({**reading, 'text': '.'}, {**reading, 'text': '.'}))
        self.assertEqual(reading['text'], 'Part-0O1I')

    def test_padded_ctc_alignment_preserves_text_without_extrapolating_word_boxes(self):
        import numpy as np
        from types import SimpleNamespace

        class Classifier:
            cls_thresh = .9

            def __call__(self, images):
                return images, [('0', 1)], 0

        boxes = [[[start, 0], [end, 0], [end, 20], [start, 20]] for start, end in ((0, 30), (30, 60), (60, 70), (100, 135))]
        engine = SimpleNamespace(text_cls=Classifier(), text_rec=lambda *_args, **_kwargs: ([('AB 7', .99, [])], 0),
                                 cal_rec_boxes=lambda *_args: [['AB 7', .99, boxes, list('AB 7'), [.99] * 4]])
        region = read_region(engine, np.zeros((100, 200, 3), dtype='uint8'),
                             np.float32([[10, 20], [110, 20], [110, 40], [10, 40]]), .9)
        self.assertEqual(region['text'], 'AB 7')
        self.assertEqual(len(region['words']), 1, 'Keep a selectable line when character geometry is invalid')
        self.assertAlmostEqual(region['words'][0]['x'], 10)
        self.assertLessEqual(region['words'][0]['x'] + region['words'][0]['width'], 110)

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
        punctuation = {**region, 'text': '...', 'corroborated': True}
        self.assertEqual(select_regions([punctuation]), [])
        self.assertEqual(len(select_regions([{**punctuation, 'primary': True}])), 1)
        uncertain = {'text': 'Serial A7', 'box': [0, 0, 100, 20], 'score': .75, 'detectionScore': .7}
        alternate = {**uncertain, 'text': 'Serial B8', 'score': .8, 'detectionScore': .9, 'primary': False}
        self.assertEqual(select_regions([uncertain, alternate])[0]['text'], 'Serial A7')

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

    def test_rotated_photographs_preserve_the_reading_order_of_lines(self):
        image = Image.new('RGB', (1200, 700), 'white')
        draw = ImageDraw.Draw(image)
        font = ImageFont.truetype(FONT, 44)
        for y, text in ((80, 'FIRST LINE'), (230, 'Serial ABC123XYZ'), (380, 'LAST LINE')):
            draw.text((80, y), text, font=font, fill='black')
        with tempfile.TemporaryDirectory() as directory:
            for angle in (0, 90, 180, 270):
                with self.subTest(angle=angle):
                    path = Path(directory) / 'rotated.png'; image.rotate(angle, expand=True).save(path)
                    page = extract(path, 'image/png', POLICY)['pages'][0]
                    self.assertLess(page['text'].index('FIRST'), page['text'].index('ABC123XYZ'))
                    self.assertLess(page['text'].index('ABC123XYZ'), page['text'].index('LAST'))

    def test_generated_negative_surfaces_do_not_create_text(self):
        """Procedural regression textures; these do not replace real negative photos."""
        import numpy as np
        random = np.random.default_rng(20261203)
        height, width = 600, 900
        y, x = np.mgrid[:height, :width]
        noise = random.normal(0, 3, (height, width))
        surfaces = {
            'cardboard': 150 + noise + 2 * np.sin(x / 3),
            'wood': 120 + noise + 10 * np.sin(x / 11 + 2 * np.sin(y / 90)),
            'metal': 145 + noise + 15 * x / width,
            'rough': 130 + random.normal(0, 12, (height, width)),
            'cables': 95 + noise,
            'industrial': 110 + noise + 10 * np.sin(x / 180) * np.sin(y / 160),
        }
        with tempfile.TemporaryDirectory() as directory:
            for name, pixels in surfaces.items():
                image = Image.fromarray(np.uint8(np.clip(pixels, 0, 255))).convert('RGB')
                if name == 'cables':
                    draw = ImageDraw.Draw(image)
                    for offset in (100, 260, 420):
                        draw.line([(0, offset), (250, offset + 35), (600, offset - 20), (900, offset + 65)], fill=(25, 25, 25), width=18)
                path = Path(directory) / f'{name}.png'; image.save(path)
                for quality in ('fast', 'balanced', 'accurate'):
                    with self.subTest(surface=name, quality=quality):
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
