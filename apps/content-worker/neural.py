"""CPU-only, offline text detection and recognition. Models are verified before use.

Imports and model sessions are lazy: the supervisor never loads them, and a job
loads one set shared by its pages. Nothing in this module downloads a model.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import re

MANIFEST = json.loads(Path(__file__).with_name('models.json').read_text(encoding='utf-8'))
PIPELINE = MANIFEST['pipeline']
LANGUAGES = ['deu', 'eng', 'fra', 'ita', 'por', 'spa']
_runtime = None


def model_info():
    root = Path(os.environ.get('RUNLY_CONTENT_MODELS', '/opt/content-models'))
    result = {}
    for name, model in MANIFEST['models'].items():
        path = root / model['file']
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        if digest != model['sha256']:
            raise ValueError('OCR model integrity check failed: ' + name)
        result['onnx:' + name] = digest
    return result


def runtime():
    global _runtime
    if _runtime is None:
        model_info()
        import onnxruntime
        onnxruntime.disable_telemetry_events()
        from rapidocr_onnxruntime import RapidOCR
        root = Path(os.environ.get('RUNLY_CONTENT_MODELS', '/opt/content-models'))
        paths = {name: str(root / model['file']) for name, model in MANIFEST['models'].items()}
        _runtime = RapidOCR(det_model_path=paths['detector'], rec_model_path=paths['recognizer'],
                            cls_model_path=paths['orientation'], intra_op_num_threads=1,
                            inter_op_num_threads=1, rec_batch_num=1, cls_batch_num=1)
        _runtime.text_det.postprocess_op.box_thresh = 0.6
    return _runtime


def box_of(polygon):
    return [min(p[0] for p in polygon), min(p[1] for p in polygon),
            max(p[0] for p in polygon), max(p[1] for p in polygon)]


def overlap(a, b):
    intersection = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    area = lambda box: max(0, box[2] - box[0]) * max(0, box[3] - box[1])
    return intersection / max(1, min(area(a), area(b)))


def read_codes(image):
    import zxingcpp
    codes = []
    for code in zxingcpp.read_barcodes(image, try_rotate=True, try_downscale=True, text_mode=zxingcpp.TextMode.Plain):
        if not code.valid or not code.text or len(code.text) > 4096:
            continue
        points = [(getattr(code.position, corner).x, getattr(code.position, corner).y)
                  for corner in ('top_left', 'top_right', 'bottom_right', 'bottom_left')]
        points = [[max(0, min(image.width, float(x))), max(0, min(image.height, float(y)))] for x, y in points]
        left, top, right, bottom = box_of(points)
        codes.append({'value': code.text, 'format': str(code.format), 'x': left, 'y': top,
                      'width': right - left, 'height': bottom - top,
                      'polygon': [value for point in points for value in point]})
        if len(codes) >= 100:
            break
    return codes


def detect(engine, image, edge):
    import numpy as np
    from rapidocr_onnxruntime.ch_ppocr_det.text_detect import DetPreProcess
    detector = engine.text_det
    prepared = DetPreProcess(edge, 'max', detector.mean, detector.std)(image)
    if prepared is None:
        return []
    predictions = detector.infer(prepared)[0]
    boxes, scores = detector.postprocess_op(predictions, image.shape[:2])
    result = []
    for polygon, score in zip(boxes, scores):
        valid = detector.filter_tag_det_res(np.asarray([polygon]), image.shape[:2])
        if len(valid) and math.isfinite(float(score)):
            result.append((valid[0].astype('float32'), float(score)))
    return result


def crop_region(image, polygon):
    """Rectify a line and return the inverse homography, including quarter turns."""
    import cv2
    import numpy as np
    width = max(2, round(max(math.dist(polygon[0], polygon[1]), math.dist(polygon[2], polygon[3]))))
    height = max(2, round(max(math.dist(polygon[0], polygon[3]), math.dist(polygon[1], polygon[2]))))
    target = np.float32([[0, 0], [width, 0], [width, height], [0, height]])
    inverse = cv2.getPerspectiveTransform(target, np.float32(polygon))
    crop = cv2.warpPerspective(image, cv2.getPerspectiveTransform(np.float32(polygon), target),
                               (width, height), borderMode=cv2.BORDER_REPLICATE)
    if height / width >= 1.5:
        crop = np.rot90(crop).copy()
        inverse = inverse @ np.float64([[0, -1, width], [1, 0, 0], [0, 0, 1]])
    return crop, inverse


def foreground(crop):
    import cv2
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return binary


def confirm_graphic_reading(engine, crop, text):
    """Require photometric agreement for punctuation or solid-block graphics."""
    import cv2
    binary = foreground(crop)
    height, width = binary.shape
    suspect = not any(character.isalnum() for character in text)
    for mask in (binary, 255 - binary):
        _, _, stats, _ = cv2.connectedComponentsWithStats(mask)
        components = []
        for x, y, w, h, area in stats[1:]:
            if x == y == 0 and w == width and h == height:
                continue
            if area >= max(4, .003 * width * height):
                components.append((w, h, area))
        blocks = [(w, h, area) for w, h, area in components
                  if h >= .15 * height and .6 <= w / h <= 8 and area / (w * h) >= .85]
        if any(h >= .35 * height for _, h, _ in blocks) \
                and sum(area for _, _, area in blocks) >= .85 * sum(area for _, _, area in components):
            suspect = True
        # Dot-like transcription cannot be supported by a field of tall strokes.
        if text.strip() and all(c in '.,:;·… ' for c in text) and components \
                and sum(area for w, h, area in components if h > 2.2 * w) > .8 * sum(area for _, _, area in components):
            return False
    if not suspect:
        return True
    readings, _ = engine.text_rec([cv2.cvtColor(binary, cv2.COLOR_GRAY2BGR)])
    confirmed, score = readings[0][:2]
    key = lambda value: ' '.join(value.casefold().split())
    return math.isfinite(float(score)) and score >= .65 and key(text) == key(confirmed)


def read_region(engine, image, polygon, detection_score):
    import cv2
    import numpy as np
    crop, inverse = crop_region(image, polygon)
    crops, orientation, _ = engine.text_cls([crop])
    if orientation[0][0] == '180' and orientation[0][1] > engine.text_cls.cls_thresh:
        inverse = inverse @ np.float64([[-1, 0, crop.shape[1]], [0, -1, crop.shape[0]], [0, 0, 1]])
    crop = crops[0]
    readings, _ = engine.text_rec([crop], return_word_box=True)
    text, score = readings[0][:2]
    if not text.strip() or not math.isfinite(float(score)) or score < 0.65:
        return None
    if not confirm_graphic_reading(engine, crop, text):
        return None
    height, width = crop.shape[:2]
    local_quad = np.float32([[0, 0], [width, 0], [width, height], [0, height]])
    aligned = engine.cal_rec_boxes([crop], [local_quad], readings)[0]
    aligned_characters = [(char, box, confidence) for char, box, confidence in zip(aligned[3], aligned[2], aligned[4])
                          if not char.isspace()]
    characters = [item[0] for item in aligned_characters]
    boxes = [item[1] for item in aligned_characters]
    confidences = [item[2] for item in aligned_characters]
    # CTC alignment supplies real character positions, never equal-width guesses.
    # A mismatch falls back to a selectable whole line without inventing word boxes.
    # CTC may emit a padded-tail character beyond the actual crop width.
    # Such an alignment is not usable geometry, even when the text counts match.
    exact = ''.join(characters) == ''.join(text.split()) and len(boxes) == len(characters) \
        and all(0 <= point[0] <= width and 0 <= point[1] <= height for box in boxes for point in box)
    tokens = list(re.finditer(r'\S+', text)) if exact else [None]
    words, at = [], 0
    for token in tokens:
        value = token.group() if token is not None else ' '.join(text.split())
        count = len(value)
        if exact:
            points = [point for box in boxes[at:at + count] for point in box]
            left, top, right, bottom = box_of(points)
            points = [[left, top], [right, top], [right, bottom], [left, bottom]]
            confidence = sum(confidences[at:at + count]) / count
            at += count
        else:
            points, confidence = local_quad, float(score)
        mapped = cv2.perspectiveTransform(np.float32([points]), inverse)[0]
        mapped[:, 0] = np.clip(mapped[:, 0], 0, image.shape[1])
        mapped[:, 1] = np.clip(mapped[:, 1], 0, image.shape[0])
        left, top, right, bottom = box_of(mapped)
        if right <= left or bottom <= top:
            continue
        words.append({'text': value, 'x': float(left), 'y': float(top), 'width': float(right - left),
                      'height': float(bottom - top), 'confidence': min(100, max(0, float(confidence) * 100)),
                      'polygon': [round(float(v), 2) for point in mapped for v in point]})
    if not words:
        return None
    return {'text': ' '.join(word['text'] for word in words), 'words': words,
            'box': box_of(polygon), 'score': float(score), 'detectionScore': detection_score}


def select_regions(regions):
    """Choose a whole reading per location. Never union words from competing passes."""
    result = []
    for region in sorted((r for r in regions if r.get('primary', True)), key=lambda r: -(r['score'] * r['detectionScore'])):
        if not any(overlap(region['box'], other['box']) > 0.65 for other in result):
            result.append(region)
    for region in sorted((r for r in regions if not r.get('primary', True)), key=lambda r: -r['score']):
        previous = next((r for r in result if overlap(region['box'], r['box']) > 0.65), None)
        if previous:
            area = lambda r: (r['box'][2] - r['box'][0]) * (r['box'][3] - r['box'][1])
            # A confident fragment must never displace a complete serial or line.
            if area(region) >= .85 * area(previous) and len(''.join(region['text'].split())) >= .9 * len(''.join(previous['text'].split())) \
                    and region['score'] >= .9 and region['score'] > previous['score'] + .03 and region['detectionScore'] >= previous['detectionScore']:
                result[result.index(previous)] = region
        elif region.get('corroborated') and region['score'] >= .85 and region['detectionScore'] >= .7 \
                and any(character.isalnum() for character in region['text']):
            # A rescue pass cannot introduce punctuation-only islands. Primary
            # punctuation, single letters and single digits are still preserved.
            result.append(region)
    return reading_order(result)


def reading_order(regions):
    """Order lines in the predominant reading direction, retaining original geometry."""
    votes = [0, 0, 0, 0]
    for region in regions:
        polygon = next((word.get('polygon') for word in region.get('words', []) if word.get('polygon')), None)
        if polygon:
            angle = math.atan2(polygon[3] - polygon[1], polygon[2] - polygon[0])
            votes[round(angle / (math.pi / 2)) % 4] += min(100, len(region['text']))
    quarter = max(range(4), key=votes.__getitem__)
    dx, dy = [(1, 0), (0, 1), (-1, 0), (0, -1)][quarter]

    def position(region):
        left, top, right, bottom = region['box']
        corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
        return min(-dy * x + dx * y for x, y in corners), min(dx * x + dy * y for x, y in corners)

    return sorted(regions, key=position)


def confirmation_matches(reading, confirmed):
    # Agreement locates text; it never rewrites the selected transcription.
    # Spacing/punctuation differences are tolerable, changed identifier glyphs are not.
    key = lambda text: ''.join(character for character in text.casefold() if character.isalnum())
    expected = key(reading['text'])
    return bool(expected) and expected == key(confirmed['text']) and overlap(reading['box'], confirmed['box']) > .8


def recognize(image, policy, details):
    import cv2
    import numpy as np
    from PIL import ImageOps
    image = ImageOps.exif_transpose(image).convert('RGB')
    details.update(width=image.width, height=image.height, secondPasses=0, perspective='none', orientation=0)
    codes = read_codes(image)
    details['codes'] = codes
    source = np.asarray(image)[:, :, ::-1].copy()
    for code in codes:
        cv2.fillConvexPoly(source, np.int32(code['polygon']).reshape(4, 2), (255, 255, 255))
    engine = runtime()
    regions = [read_region(engine, source, polygon, score) for polygon, score in
               detect(engine, source, 960 if policy['quality'] == 'fast' else 1280)]
    regions = [region for region in regions if region]
    if policy['quality'] == 'accurate':
        # Only neighborhoods of small/uncertain detected text get another detection.
        # Recognition always samples original pixels; no global thresholded PSM pass.
        areas = []
        for region in sorted(regions, key=lambda r: r['score']):
            left, top, right, bottom = region['box']
            height = bottom - top
            if height >= 24 and region['score'] >= 0.85:
                continue
            pad = max(48, 6 * height)
            area = [max(0, int(left - pad)), max(0, int(top - pad)),
                    min(image.width, int(right + pad)), min(image.height, int(bottom + pad))]
            if any(overlap(area, other) > 0.7 for other in areas):
                continue
            areas.append(area)
            if len(areas) == 4:
                break
        for left, top, right, bottom in areas:
            crop = source[top:bottom, left:right]
            factor = min(3, 960 / max(crop.shape[:2]))
            enlarged = cv2.resize(crop, None, fx=factor, fy=factor, interpolation=cv2.INTER_CUBIC)
            extra = []
            for polygon, score in detect(engine, enlarged, 960):
                polygon[:, 0] = polygon[:, 0] / (enlarged.shape[1] / crop.shape[1]) + left
                polygon[:, 1] = polygon[:, 1] / (enlarged.shape[0] / crop.shape[0]) + top
                reading = read_region(engine, source, polygon, score)
                if reading:
                    reading['primary'] = False
                    extra.append(reading)
            details['secondPasses'] += 1
            novel = [r for r in extra if not any(overlap(r['box'], previous['box']) > .65 for previous in regions)]
            if novel:
                confirmation = cv2.resize(enlarged, None, fx=.75, fy=.75, interpolation=cv2.INTER_AREA)
                confirmations = []
                for polygon, score in detect(engine, confirmation, 960):
                    polygon[:, 0] = polygon[:, 0] / (confirmation.shape[1] / crop.shape[1]) + left
                    polygon[:, 1] = polygon[:, 1] / (confirmation.shape[0] / crop.shape[0]) + top
                    reading = read_region(engine, source, polygon, score)
                    if reading and reading['score'] >= .85:
                        confirmations.append(reading)
                for reading in novel:
                    reading['corroborated'] = any(confirmation_matches(reading, confirmed) for confirmed in confirmations)
                details['secondPasses'] += 1
            regions.extend(extra)
    regions = select_regions(regions)
    words, lines = [], []
    for line, region in enumerate(regions):
        lines.append(region['text'])
        words.extend({**word, 'line': line} for word in region['words'])
    details['backend'] = 'onnx'
    details['pipelineVersion'] = PIPELINE
    return '\n'.join(lines), words, None
