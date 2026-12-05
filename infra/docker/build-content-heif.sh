#!/bin/sh
# Decode-only HEIF chain for the Content Worker, built from checksum-pinned upstream sources:
#   libde265 1.1.3 (HEVC decoder) -> libheif 1.23.7 (container, no encoders, no plugins) -> pillow-heif 1.9.0 (binding).
# Replaces the pillow-heif binary wheel, which bundled x265 (GPL encoder) and could not be inspected by scanners.
# Output: /out/lib (shared libraries), /out/python (pillow_heif package), /out/licenses, /out/heif-provenance.txt.
set -eu
mkdir -p /src /out/lib /out/python /out/licenses
tar -xzf /tmp/libde265.tar.gz -C /src
tar -xzf /tmp/libheif.tar.gz -C /src
tar -xzf /tmp/pillow_heif.tar.gz -C /src

# libde265: library only (no dec265/sherlock/encoder tools); AVX-512 kernels off (newest, least exercised code path).
cmake -S /src/libde265-1.1.3 -B /build/de265 -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/heif \
  -DENABLE_SDL=OFF -DENABLE_DECODER=OFF -DENABLE_ENCODER=OFF -DENABLE_SHERLOCK265=OFF -DENABLE_AVX512=OFF -DWITH_FUZZERS=OFF
cmake --build /build/de265 -j2 && cmake --install /build/de265

# libheif: HEVC decoding through the built-in libde265 backend only. Every encoder, other codec, plugin loading,
# tool and the parallel tile decoder (GHSA-35mc-3887-rr37 class) are disabled.
cmake -S /src/libheif-1.23.7 -B /build/heif -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/heif \
  -DCMAKE_PREFIX_PATH=/opt/heif -DENABLE_PLUGIN_LOADING=OFF \
  -DWITH_LIBDE265=ON -DWITH_LIBDE265_PLUGIN=OFF \
  -DWITH_X265=OFF -DWITH_KVAZAAR=OFF -DWITH_UVG266=OFF -DWITH_VVDEC=OFF -DWITH_VVENC=OFF -DWITH_X264=OFF \
  -DWITH_OpenH264_DECODER=OFF -DWITH_DAV1D=OFF -DWITH_AOM_DECODER=OFF -DWITH_AOM_ENCODER=OFF -DWITH_SvtEnc=OFF \
  -DWITH_RAV1E=OFF -DWITH_JPEG_DECODER=OFF -DWITH_JPEG_ENCODER=OFF -DWITH_OpenJPEG_ENCODER=OFF -DWITH_OpenJPEG_DECODER=OFF \
  -DWITH_FFMPEG_DECODER=OFF -DWITH_OPENJPH_ENCODER=OFF -DWITH_UNCOMPRESSED_CODEC=OFF -DWITH_WEBCODECS=OFF \
  -DWITH_LIBSHARPYUV=OFF -DWITH_EXAMPLES=OFF -DWITH_GDK_PIXBUF=OFF -DBUILD_TESTING=OFF -DBUILD_DOCUMENTATION=OFF \
  -DWITH_FUZZERS=OFF -DENABLE_PARALLEL_TILE_DECODING=OFF
cmake --build /build/heif -j2 && cmake --install /build/heif

# pillow-heif from its pinned sdist, against the libheif above; build backend pinned by hash, no build isolation.
python -m pip install --no-cache-dir --no-deps --only-binary=:all: --require-hashes --target /tmp/build-deps -r /tmp/requirements-build.txt
PYTHONPATH=/tmp/build-deps PKG_CONFIG_PATH=/opt/heif/lib/pkgconfig LDFLAGS="-Wl,-rpath,/usr/local/lib" \
  python -m pip wheel --no-cache-dir --no-deps --no-build-isolation --wheel-dir /tmp/wheel /src/pillow_heif-1.9.0
python -m pip install --no-cache-dir --no-deps --target /out/python /tmp/wheel/pillow_heif-1.9.0-*.whl

cp -a /opt/heif/lib/libde265.so* /opt/heif/lib/libheif.so* /out/lib/
cp /src/libde265-1.1.3/COPYING /out/licenses/libde265-COPYING
cp /src/libheif-1.23.7/COPYING /out/licenses/libheif-COPYING
cp /src/pillow_heif-1.9.0/LICENSE.txt /out/licenses/pillow-heif-LICENSE 2>/dev/null || cp /src/pillow_heif-1.9.0/LICENSE /out/licenses/pillow-heif-LICENSE
# The binding's extension module (its location inside the wheel varies by release): exactly one is required.
BINDING=$(find /out/python -name '_pillow_heif*.so')
[ -n "$BINDING" ] && [ "$(echo "$BINDING" | wc -l)" -eq 1 ] || { echo "pillow-heif extension module not found" >&2; exit 1; }
LD_LIBRARY_PATH=/opt/heif/lib ldd /out/lib/libheif.so.1 "$BINDING" > /tmp/ldd.txt
grep -q 'libheif.so' /tmp/ldd.txt || { echo "pillow-heif is not linked against the built libheif" >&2; exit 1; }
# Fail the build if anything links an encoder or an unexpected codec library.
if grep -E 'x265|x264|aom|dav1d|kvazaar|openh264|svt|rav1e|ffmpeg|avcodec|jpeg|openjp' /tmp/ldd.txt; then
  echo "unexpected codec linked into the HEIF chain" >&2; exit 1
fi
{
  echo "libde265 1.1.3 sha256:554228bd17788c99a7e63b37ab5634722190e6e2bf60c1dcb01cef328e133905 (decoder only)"
  echo "libheif 1.23.7 sha256:f7483e818503ea6224c8863e4a56ac02c7089021a98472c811c12aa19faf2475 (no encoders, no plugins, sequential tiles)"
  echo "pillow-heif 1.9.0 sdist sha256:8a13d15106c9dbbd66a65966edee2ee0de3950c18dc3ea42912442cda803ea4c"
  sha256sum /out/lib/libde265.so.* /out/lib/libheif.so.* "$BINDING"
} > /out/heif-provenance.txt
