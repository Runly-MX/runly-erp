"""Offline photo OCR diagnostics; never imports photos into the ERP or its search index.

python diagnose_photos.py private-manifest.json private-output --quality accurate
Manifest: {"entries": [{"id": "photo-1", "file": "photo.jpeg",
  "truth": "complete transcription", "identifiers": ["A1"],
  "regions": [[10, 20, 100, 40]], "annotationsComplete": true}]}
`regions` must annotate WORDS for Tesseract or LINES for a neural detector.
Use an empty truth/regions for an independently verified negative photo.
Outputs contain private recognized text and images: keep outside tracked files.
"""
import argparse
import hashlib
from importlib import metadata
import json
import resource
import tempfile
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps
from quality_metrics import detection_metrics, transcription_metrics


def overlay(image, boxes, target):
    rendered = image.convert('RGB')
    draw = ImageDraw.Draw(rendered)
    for box in boxes:
        draw.rectangle(box, outline='red', width=max(1, rendered.width // 600))
    rendered.thumbnail((1400, 1400))
    rendered.save(target)


def word_box(word):
    return [word['x'], word['y'], word['x'] + word['width'], word['y'] + word['height']]


def tesseract_run(image, folder, quality, record):
    import worker
    original = worker.tesseract

    def traced(frame, directory, languages, psm, timeout, mode):
        started = time.monotonic()
        result = original(frame, directory, languages, psm, timeout, mode)
        number = len(record) + 1
        overlay(frame, [word_box(w) for w in result[1]], folder / f'pass-{number}.jpg')
        record.append({'psm': psm, 'canvas': frame.size, 'coordinateSpace': 'pass-local',
                       'text': result[0], 'words': result[1], 'recognizerScore': result[2],
                       'selectionScore': worker.recognition_score(result), 'seconds': time.monotonic() - started})
        return result

    worker.tesseract = traced
    try:
        details = {}
        with tempfile.TemporaryDirectory() as directory:
            result = worker.recognize_tesseract(image, directory, {'quality': quality, 'languages': ['spa', 'eng'],
                                      'maxPixels': 16000000, 'timeoutSeconds': 120}, details)
        return {'text': result[0], 'words': result[1], 'boxes': [word_box(w) for w in result[1]],
                'recognizerScore': result[2], 'analysis': details, 'granularity': 'word'}
    finally:
        worker.tesseract = original


def neural_run(image, engine, backend, limit):
    import cv2
    import numpy as np
    rgb = np.asarray(image.convert('RGB'))
    hybrid = backend.startswith('hybrid-')
    paddle = backend.endswith('paddle')
    # Both neural and hybrid use the SAME detector output, including low-confidence
    # recognition regions. Otherwise full recognition filtering would bias detection precision.
    ratio = limit / max(image.size)
    detection_image = cv2.resize(rgb[:, :, ::-1], (round(image.width * ratio), round(image.height * ratio)))
    boxes, _ = engine.text_detector(detection_image) if paddle else engine(detection_image, use_rec=False, use_cls=False)
    regions, lines, raw_lines, scores, accepted = [], [], [], [], []
    cutoff = engine.drop_score if paddle else engine.text_score
    for polygon in ([] if boxes is None else boxes):
        polygon = np.asarray(polygon, dtype=np.float32)
        polygon[:, 0] *= image.width / detection_image.shape[1]
        polygon[:, 1] *= image.height / detection_image.shape[0]
        if paddle:
            from paddleocr.tools.infer.utility import get_rotate_crop_image
            crop = get_rotate_crop_image(rgb[:, :, ::-1].copy(), polygon)
        else:
            crop = engine.get_crop_img_list(rgb[:, :, ::-1].copy(), [polygon])[0]
        if hybrid:
            import worker
            line_image = Image.fromarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
            zoom = min(4, max(1, 48 / line_image.height))
            line_image = line_image.resize((round(line_image.width * zoom), round(line_image.height * zoom)), Image.Resampling.LANCZOS)
            line_image = ImageOps.expand(line_image, border=8, fill='white')
            with tempfile.TemporaryDirectory() as directory:
                result = worker.tesseract(line_image, directory, 'spa+eng', 7, 45, 'balanced')
            text, score = result[0], result[2] / 100
        else:
            readings, _ = engine.text_recognizer([crop]) if paddle else engine.text_rec([crop])
            text, score = readings[0]
        regions.append([float(min(p[0] for p in polygon)), float(min(p[1] for p in polygon)),
                        float(max(p[0] for p in polygon)), float(max(p[1] for p in polygon))])
        # RapidOCR's default recognition cutoff; detection metrics still include
        # rejected regions. Tesseract's scores have a different scale/calibration.
        keep = bool(text.strip()) and (hybrid or score >= cutoff)
        raw_lines.append(text)
        lines.append(text if keep else '')
        scores.append(float(score))
        accepted.append(keep)
    return {'text': '\n'.join(lines), 'boxes': regions, 'recognizerScores': scores,
            'rawRegionText': raw_lines,
            'acceptedBoxes': [box for box, keep in zip(regions, accepted) if keep],
            'recognitionThreshold': None if hybrid else cutoff,
            'granularity': 'line', 'detectorLimit': limit}


def production_run(image, quality):
    """Exercise the shipped pipeline, retaining selected line regions for IoU."""
    import neural
    selected = []
    primary = []
    original = neural.select_regions

    def capture(regions):
        primary.extend([float(v) for v in region['box']] for region in regions if region.get('primary', True))
        result = original(regions)
        selected.extend(result)
        return result

    neural.select_regions = capture
    try:
        details = {}
        text, words, score = neural.recognize(image, {'quality': quality}, details)
        return {'text': text, 'words': words, 'codes': details['codes'],
                'boxes': [[float(v) for v in region['box']] for region in selected], 'primaryBoxes': primary,
                'regions': [{**{key: region[key] for key in ('text', 'score', 'detectionScore')},
                             'box': [float(v) for v in region['box']]} for region in selected],
                'recognizerScore': score, 'analysis': details, 'granularity': 'line',
                'pipelineVersion': neural.PIPELINE, 'models': neural.model_info()}
    finally:
        neural.select_regions = original


def run(args):
    manifest_path = Path(args.manifest)
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    engine = None
    if args.backend.endswith('paddle'):
        from paddleocr import PaddleOCR
        engine = PaddleOCR(use_angle_cls=False, lang='en', use_gpu=False, cpu_threads=1,
                           enable_mkldnn=False, show_log=False, det_limit_side_len=args.detector_limit,
                           det_limit_type='max', ocr_version='PP-OCRv4')
    elif args.backend not in ('tesseract', 'runly'):
        from rapidocr_onnxruntime import RapidOCR
        engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
    rows = []
    for index, entry in enumerate(manifest['entries'], 1):
        folder = out / str(index)
        folder.mkdir(exist_ok=True)
        source = manifest_path.parent / entry['file']
        row = {'id': entry['id'], 'sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
               'backend': args.backend, 'quality': args.quality if engine is None else None, 'passes': []}
        started = time.monotonic()
        cpu_started = time.process_time()
        try:
            with Image.open(source) as raw:
                image = ImageOps.exif_transpose(raw).convert('RGB')
                if image.width * image.height > 16000000:
                    raise ValueError('Image exceeds production pixel budget')
                row['canvas'] = image.size
                row['coordinateSpace'] = 'exif-oriented-image'
                row.update(production_run(image, args.quality) if args.backend == 'runly' else
                           tesseract_run(image, folder, args.quality, row['passes']) if engine is None else
                           neural_run(image, engine, args.backend, args.detector_limit))
                overlay(image, row['boxes'], folder / 'final.jpg')
                if 'acceptedBoxes' in row:
                    overlay(image, row['acceptedBoxes'], folder / 'recognized.jpg')
            row['identifiersExact'] = sum(identifier in row['text'] for identifier in entry.get('identifiers', []))
            row['identifierCount'] = len(entry.get('identifiers', []))
            row['identifiersWithoutWhitespace'] = sum(''.join(identifier.split()) in ''.join(row['text'].split())
                                                     for identifier in entry.get('identifiers', []))
            if entry.get('annotationsComplete'):
                if entry.get('granularity') != row['granularity']:
                    raise ValueError('Annotation and detector granularity differ')
                row['metrics'] = {**detection_metrics(entry['regions'], row['boxes']),
                                  **transcription_metrics(entry['truth'], row['text'])}
                from evaluate import distance
                truth, actual = (' '.join(value.split()) for value in (entry['truth'], row['text']))
                row['metrics'].update(cer=distance(truth, actual) / len(truth) if truth else None,
                                      wer=distance(truth.split(), actual.split()) / len(truth.split()) if truth else None)
            else:
                row['metrics'] = None  # Missing annotations never become an acceptance PASS.
        except Exception as error:
            row['error'] = type(error).__name__ + ': ' + str(error)
        row['seconds'] = time.monotonic() - started
        row['cpuSeconds'] = time.process_time() - cpu_started
        row['processPeakRssKiB'] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        rows.append(row)
        (folder / 'result.json').write_text(json.dumps(row, ensure_ascii=False, indent=2), encoding='utf-8')
        print(entry['id'], len(row.get('boxes', [])), row.get('error', ''), flush=True)
    # ru_maxrss is a lifetime process high-water mark, NOT simultaneous process-tree RSS.
    # For the acceptance memory gate also record cgroup memory.peak from a fresh container.
    versions = {}
    for package in ('pillow', 'rapidocr-onnxruntime', 'onnxruntime', 'opencv-python-headless', 'paddleocr', 'paddlepaddle'):
        try:
            versions[package] = metadata.version(package)
        except metadata.PackageNotFoundError:
            pass
    report = {'rows': rows, 'packages': versions, 'processPeakRssKiB': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
              'childrenPeakRssKiB': resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss}
    (out / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    return int(any('error' in row for row in rows))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest'); parser.add_argument('out')
    parser.add_argument('--quality', choices=['fast', 'balanced', 'accurate'], default='accurate')
    parser.add_argument('--backend', choices=['tesseract', 'runly', 'rapidocr', 'hybrid-rapidocr', 'paddle', 'hybrid-paddle'], default='tesseract')
    parser.add_argument('--detector-limit', type=int, choices=[960, 1600], default=960)
    raise SystemExit(run(parser.parse_args()))
