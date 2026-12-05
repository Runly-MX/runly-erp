"""Media normalization for Content Intelligence: real-format detection and bounded, safe decoding to an OCR-ready image.

The original bytes are only ever read. Decoded pixels stay in memory (no intermediate JPEG); an optional bounded WebP preview
is produced only for formats browsers cannot show (HEIC/HEIF/TIFF). Every failure leaves as ProcessingError(code, cause)
where `code` keeps the historical public set and `cause` explains it.
"""
import io
import math
import os

from PIL import Image, ImageOps, features

MEDIA_VERSION = 'runly-media-1'
# Largest image that may be decoded at all. Bigger than the OCR budget (maxPixels) on purpose: a 48 MP phone photo is decoded
# once and reduced to the budget, instead of being rejected. Still far below what libheif/Pillow would accept.
DECODE_CEILING = 50_400_000
MAX_SIDE = 32768
PREVIEW_EDGE = 2560
PREVIEW_MAX_BYTES = 4_000_000
PILLOW_FORMATS = {'jpeg': 'JPEG', 'png': 'PNG', 'webp': 'WEBP', 'gif': 'GIF', 'bmp': 'BMP', 'tiff': 'TIFF', 'avif': 'AVIF'}
RASTER = set(PILLOW_FORMATS) | {'heic', 'heif'}
NEEDS_PREVIEW = {'heic', 'heif', 'tiff'}       # browsers cannot render these originals
FIRST_FRAME_ONLY = {'gif', 'webp', 'avif'}     # animation frames rarely carry distinct text; documents (TIFF) are pages
CAUSES = ('FORMAT_DISABLED', 'FORMAT_UNKNOWN', 'DECODER_UNAVAILABLE', 'CODEC_UNSUPPORTED', 'CORRUPT', 'MIME_MISMATCH',
          'DIMENSIONS', 'MEMORY', 'TIMEOUT', 'ENCRYPTED', 'POLICY')
HEVC_BRANDS = {b'heic', b'heix', b'heim', b'heis', b'hevc', b'hevx'}
HEIF_BRANDS = {b'mif1', b'msf1', b'mif2'}


class ProcessingError(Exception):
    def __init__(self, code, cause=None, media_format=None):
        super().__init__(code)
        self.code, self.cause, self.format = code, cause, media_format

    def detail(self):
        if not self.cause:
            return None
        return {k: v for k, v in {'cause': self.cause, 'format': self.format, 'mediaVersion': MEDIA_VERSION}.items() if v}


def sniff(data):
    """Real format from magic bytes / ISO-BMFF brands. Never trusts the declared MIME, extension or name."""
    head = data[:64]
    if head.startswith(b'\xff\xd8\xff'):
        return 'jpeg'
    if head.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png'
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'webp'
    if head[:6] in (b'GIF87a', b'GIF89a'):
        return 'gif'
    if head[:2] == b'BM' and len(head) >= 18 and int.from_bytes(head[14:18], 'little') in (12, 40, 52, 56, 64, 108, 124):
        return 'bmp'
    if head[:4] in (b'II*\x00', b'MM\x00*', b'II+\x00', b'MM\x00+'):
        return 'tiff'
    if head.startswith(b'%PDF-'):
        return 'pdf'
    if head.startswith(b'PK\x03\x04'):
        return 'zip'
    if len(data) >= 16 and data[4:8] == b'ftyp':
        size = int.from_bytes(data[:4], 'big')
        end = min(len(data), size if 16 <= size <= 512 else 64)
        brands = {data[8:12], *(data[i:i + 4] for i in range(16, end - 3, 4))}
        if brands & {b'avif', b'avis'}:
            return 'avif'
        if brands & HEVC_BRANDS:
            return 'heic'
        if brands & HEIF_BRANDS:
            return 'heif'   # generic HEIF: codec unknown until the container is read
    return None


def heif_enabled():
    return os.environ.get('RUNLY_CONTENT_HEIC', 'on').lower() != 'off'


def capabilities():
    """What this worker can really decode (reported in the heartbeat and checked at image build time)."""
    try:
        import pillow_heif
        # decoders = {id: description}, e.g. {'libde265': 'libde265 HEVC decoder, version 1.1.3'}
        heif = any('HEVC' in name for name in pillow_heif.libheif_info().get('decoders', {}).values())
        heif_version = pillow_heif.libheif_version()
    except Exception:
        heif, heif_version = False, None
    avif = bool(features.check('avif'))
    formats = ['jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff'] + (['avif'] if avif else []) + (['heic', 'heif'] if heif and heif_enabled() else [])
    return {'version': MEDIA_VERSION, 'formats': formats, 'heif': heif and heif_enabled(), 'heifInstalled': heif,
            'avif': avif, 'libheif': heif_version}


def check_dimensions(width, height, policy, media_format):
    ceiling = min(DECODE_CEILING, max(policy['maxPixels'] * 4, policy['maxPixels']))
    if width <= 0 or height <= 0 or width > MAX_SIDE or height > MAX_SIDE or width * height > ceiling:
        raise ProcessingError('LIMIT', 'DIMENSIONS', media_format)


def flatten(image):
    """8-bit RGB for OCR. Transparency is composited on white (dark text on a transparent background stays legible);
    16-bit grey is scaled, not clipped. This is an OCR representation: HDR/wide gamut of the original is not preserved."""
    if image.mode in ('I;16', 'I;16L', 'I;16B', 'I;16N', 'I'):
        image = image.convert('I').point(lambda value: value * (1 / 256)).convert('L')
    if image.mode in ('RGBA', 'LA', 'PA') or (image.mode == 'P' and 'transparency' in image.info):
        rgba = image.convert('RGBA')
        canvas = Image.new('RGB', rgba.size, 'white')
        canvas.paste(rgba, mask=rgba.getchannel('A'))
        return canvas
    return image.convert('RGB') if image.mode != 'RGB' else image


def fit_size(width, height, policy):
    """Target size within the OCR pixel budget, same aspect ratio (so the overlay stays aligned), and its scale."""
    pixels = width * height
    if pixels <= policy['maxPixels']:
        return (width, height), 1.0
    scale = math.sqrt(policy['maxPixels'] / pixels)
    return (max(1, int(width * scale)), max(1, int(height * scale))), scale


def fit(image, policy):
    """Reduce only when the decoded image exceeds the OCR pixel budget."""
    size, scale = fit_size(image.width, image.height, policy)
    if scale == 1.0:
        return image, 1.0
    return image.resize(size, Image.Resampling.LANCZOS, reducing_gap=3.0), scale


BAND_ROWS = 256


def resize_rows(data, mode, width, height, stride, size):
    """Lanczos downscale read straight from a decoder's row buffer, one band at a time, so a large photo never exists twice
    at full size (decoder buffer + Pillow copy). Each band carries the filter's context rows: the result matches a single
    resize of the whole image."""
    out = Image.new(mode, size)
    step = height / size[1]
    margin = math.ceil(3 * step) + 2  # Lanczos support (3 output pixels) in source rows
    view = memoryview(data)
    for top in range(0, size[1], BAND_ROWS):
        rows = min(BAND_ROWS, size[1] - top)
        y0, y1 = top * step, (top + rows) * step
        s0, s1 = max(0, math.floor(y0) - margin), min(height, math.ceil(y1) + margin)
        band = Image.frombuffer(mode, (width, s1 - s0), view[s0 * stride:s1 * stride], 'raw', mode, stride, 1)
        out.paste(band.resize((size[0], rows), Image.Resampling.LANCZOS, box=(0, y0 - s0, width, y1 - s0)), (0, top))
    return out


def classify_heif_error(error, media_format):
    message = str(error).lower()
    if 'security limit' in message:
        return ProcessingError('LIMIT', 'DIMENSIONS', media_format)
    if 'memory' in message:
        return ProcessingError('RESOURCES', 'MEMORY', media_format)
    if 'unsupported codec' in message or 'no decoding plugin' in message or 'decoder plugin' in message or 'unsupported feature' in message:
        return ProcessingError('UNSUPPORTED', 'CODEC_UNSUPPORTED', media_format)
    return ProcessingError('PARSER', 'CORRUPT', media_format)


def decode_heif(path, policy, media_format):
    """Primary image only, upright (libheif applies irot/imir), 8-bit RGB. Thumbnails, depth and auxiliary images are never
    decoded. Dimensions are checked on the container header, before any pixel is decoded."""
    if not heif_enabled():
        raise ProcessingError('UNSUPPORTED', 'FORMAT_DISABLED', media_format)
    try:
        import pillow_heif
    except ImportError:
        raise ProcessingError('UNSUPPORTED', 'DECODER_UNAVAILABLE', media_format) from None
    pillow_heif.options.DECODE_THREADS = 1
    pillow_heif.options.THUMBNAILS = pillow_heif.options.DEPTH_IMAGES = pillow_heif.options.AUX_IMAGES = False
    try:
        heif = pillow_heif.open_heif(str(path), convert_hdr_to_8bit=True)
        width, height = heif.size
        check_dimensions(width, height, policy, media_format)
        bit_depth = int(heif.info.get('bit_depth', 8) or 8)
        size, scale = fit_size(width, height, policy)
        if scale < 1.0 and heif.mode in ('RGB', 'RGBA'):
            image = resize_rows(heif.data, heif.mode, width, height, heif.stride, size)
        else:
            image = heif.to_pillow()
            scale = 1.0
        extra = max(0, len(heif) - 1)
        del heif  # frees libheif's full-size buffer before OCR starts
    except ProcessingError:
        raise
    except MemoryError:
        raise ProcessingError('RESOURCES', 'MEMORY', media_format) from None
    except (ValueError, SyntaxError, OSError, RuntimeError, EOFError) as error:
        raise classify_heif_error(error, media_format) from None
    # Orientation was applied by the decoder: an EXIF orientation left in the metadata must not rotate it a second time.
    image.info.pop('exif', None)
    image.info.pop('original_orientation', None)
    return flatten(image), extra, {'width': width, 'height': height, 'bitDepth': bit_depth, 'hdr': bit_depth > 8,
                                   'decoder': 'libheif-' + str(pillow_heif.libheif_version())}, scale


def open_raster(path, media_format, policy):
    """Pillow decoder restricted to the detected format. Returns (open image, original header size); the caller closes it."""
    if media_format == 'avif' and not features.check('avif'):
        raise ProcessingError('UNSUPPORTED', 'DECODER_UNAVAILABLE', media_format)
    try:
        image = Image.open(path, formats=[PILLOW_FORMATS[media_format]])
    except MemoryError:
        raise ProcessingError('RESOURCES', 'MEMORY', media_format) from None
    except (OSError, ValueError, SyntaxError, EOFError, RuntimeError):  # libavif reports malformed files as RuntimeError
        raise ProcessingError('PARSER', 'CORRUPT', media_format) from None
    try:
        check_dimensions(image.width, image.height, policy, media_format)
    except ProcessingError:
        image.close()
        raise
    size = image.size
    if media_format == 'jpeg' and image.width * image.height > policy['maxPixels']:
        # libjpeg decodes directly at 1/2, 1/4 or 1/8 scale: a large photo never needs a full-size bitmap for OCR. The 0.75
        # lets it take the next smaller scale while keeping at least 56% of the pixel budget (48 MP -> 12 MP, not 48 MP).
        factor = 0.75 * math.sqrt(policy['maxPixels'] / (image.width * image.height))
        image.draft('RGB', (math.ceil(image.width * factor), math.ceil(image.height * factor)))
    return image, size


def frame_limit(media_format, image, policy):
    frames = getattr(image, 'n_frames', 1)
    allowed = 1 if media_format in FIRST_FRAME_ONLY else policy['maxPages']
    return min(frames, allowed), frames > allowed


def preview_webp(image):
    """Display copy for formats a browser cannot show. Bounded size (long edge 2560 px); never the OCR source."""
    copy = image.copy()
    copy.thumbnail((PREVIEW_EDGE, PREVIEW_EDGE), Image.Resampling.LANCZOS)
    for quality in (88, 80, 70):
        out = io.BytesIO()
        copy.save(out, 'WEBP', quality=quality, method=4)
        if out.tell() <= PREVIEW_MAX_BYTES:
            return out.getvalue(), copy.size
    return None, copy.size


def oriented(image):
    """The canvas the OCR coordinates refer to (EXIF orientation applied), used for previews of non-HEIF formats."""
    return ImageOps.exif_transpose(image)


def unknown_cause(data, declared_mime):
    """Bytes that are not a known image: a wrong declaration (another real format) or unreadable content."""
    detected = sniff(data)
    if detected in ('pdf', 'zip') or (detected and not declared_mime.endswith(detected)):
        return ProcessingError('UNSUPPORTED', 'MIME_MISMATCH', detected)
    return ProcessingError('UNSUPPORTED', 'FORMAT_UNKNOWN', None)
