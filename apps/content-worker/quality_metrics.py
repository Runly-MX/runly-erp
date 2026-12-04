"""Annotation-based OCR metrics, independent of identifier recall and recognizer scores.

Boxes are [left, top, right, bottom] in the EXIF-oriented original image.
Use complete word annotations for transcription, and complete text-region annotations
at the same granularity as the detector output for detection. No length filtering.
"""
from collections import Counter
import math
import unicodedata


def iou(a, b):
    if len(a) != 4 or len(b) != 4 or not all(math.isfinite(v) for v in (*a, *b)):
        return 0
    if a[2] <= a[0] or a[3] <= a[1] or b[2] <= b[0] or b[3] <= b[1]:
        return 0
    intersection = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    return intersection / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - intersection)


def detection_metrics(expected, actual, threshold=0.5):
    """Maximum one-to-one matching: duplicates and boxes on textures count as FP."""
    if not 0 < threshold <= 1:
        raise ValueError('IoU threshold must be in (0, 1]')
    edges = [[j for j, truth in enumerate(expected) if iou(box, truth) >= threshold] for box in actual]
    owners = {}

    def match(index, visited):
        for truth in edges[index]:
            if truth in visited:
                continue
            visited.add(truth)
            if truth not in owners or match(owners[truth], visited):
                owners[truth] = index
                return True
        return False

    tp = sum(match(index, set()) for index in range(len(actual)))
    return {'truePositiveRegions': tp, 'falsePositiveRegions': len(actual) - tp,
            'missedRegions': len(expected) - tp,
            'detectionPrecision': tp / len(actual) if actual else None,
            'detectionRecall': tp / len(expected) if expected else None,
            'negativeEmpty': not actual if not expected else None}


def transcription_metrics(truth, text):
    # Only Unicode composition and whitespace normalization; preserve case, punctuation,
    # short codes and every identifier character. Repeated hallucinations count repeatedly.
    tokens = lambda value: Counter(unicodedata.normalize('NFC', value).split())
    expected, actual = tokens(truth), tokens(text)
    correct = sum((expected & actual).values())
    return {'extraTokens': sum((actual - expected).values()),
            'missingTokens': sum((expected - actual).values()),
            'tokenPrecision': correct / sum(actual.values()) if actual else None,
            'negativeTextEmpty': not text.strip() if not truth.strip() else None}
