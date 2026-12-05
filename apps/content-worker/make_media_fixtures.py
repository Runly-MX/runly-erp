"""Regenerates the small synthetic HEIC/HEIF/AVIF fixtures in fixtures/ (committed; no real or personal photos).

The release image is decode-only and has no pip, so this runs once in a throwaway container with a test-only encoder:
  docker run --rm -v "$PWD/apps/content-worker:/w" -w /w python:3.11-slim-trixie sh -c \
    "apt-get update && apt-get install -y fonts-dejavu-core && \
     pip install --target /tmp/enc pillow==13.0.0 pillow-heif==1.9.0 numpy && PYTHONPATH=/tmp/enc python make_media_fixtures.py"
"""
import sys
from pathlib import Path

sys.path.insert(0, "/tmp/enc")  # the encoder build must win over the image's decode-only pillow_heif
import numpy
import pillow_heif
from PIL import Image, ImageDraw, ImageFont

TRUTH = "RUNLY INVENTARIO\nService Tag ABC123XYZ\nNumero de serie O0 I1 S5 B8 Z2\nFactura MXN 1250.50 Fecha 2026-11-25"
OUT = Path(__file__).with_name("fixtures")


def label():
    image = Image.new("RGB", (1800, 800), "white")
    ImageDraw.Draw(image).multiline_text((70, 110), TRUTH, fill="black", spacing=30,
                                         font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 50))
    return image


def main():
    OUT.mkdir(exist_ok=True)
    image = label()
    pillow_heif.from_pillow(image).save(OUT / "label.heic", quality=80)
    # Stored sideways with an EXIF orientation, like a phone held vertically: decoding must show it upright (1800x800).
    sideways = image.transpose(Image.Transpose.ROTATE_90)
    exif = Image.Exif()
    exif[0x0112] = 6
    pillow_heif.from_pillow(sideways).save(OUT / "label-rotated.heic", quality=80, exif=exif.tobytes())
    # 10-bit (HDR-capable) still: decoded to 8 bits for OCR.
    wide = (numpy.asarray(image, dtype=numpy.uint16) * 257).astype(numpy.uint16)
    pillow_heif.from_bytes("RGB;16", image.size, wide.tobytes()).save(OUT / "label-10bit.heic", quality=80)
    # Two images; the second is primary: only the primary one is read.
    blank = Image.new("RGB", (640, 320), "white")
    multi = pillow_heif.from_pillow(blank)
    multi.add_from_pillow(image)
    multi.save(OUT / "multi.heic", quality=70, primary_index=1)
    image.save(OUT / "label.avif", quality=70)
    for path in sorted(OUT.iterdir()):
        print(path.name, path.stat().st_size)


if __name__ == "__main__":
    main()
