#!/bin/sh
set -eu
mkdir /src-expat /out
tar -xf /tmp/expat.tar.gz -C /src-expat --strip-components=1
cd /src-expat
cmake -S expat -B /build-expat -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=/usr -DEXPAT_BUILD_TESTS=ON -DEXPAT_BUILD_TOOLS=OFF \
  -DEXPAT_BUILD_EXAMPLES=OFF -DEXPAT_BUILD_DOCS=OFF -DEXPAT_SHARED_LIBS=ON
cmake --build /build-expat -j2
ctest --test-dir /build-expat --output-on-failure
DESTDIR=/expat-install cmake --install /build-expat
triplet=$(gcc -dumpmachine)
mkdir -p /package/DEBIAN "/package/usr/lib/$triplet" /package/usr/share/doc/libexpat1
find /expat-install/usr -name 'libexpat.so.*' -exec cp -a '{}' "/package/usr/lib/$triplet/" \;
cp expat/COPYING /package/usr/share/doc/libexpat1/copyright
cat > /package/DEBIAN/control <<EOF
Package: libexpat1
Source: expat
Version: 2.11.0+git20261202.c878885+runly.1
Architecture: $(dpkg --print-architecture)
Maintainer: Runly Packaging <packaging@example.com>
Depends: libc6 (>= 2.38)
Section: libs
Priority: optional
Description: Expat 2.11.0 with upstream ATTLIST and CDATA security fixes
EOF
dpkg-deb --build /package /out/libexpat1.deb
# The base Python statically embeds the older Expat. Replace its extension too.
cc -shared -fPIC $(python3-config --includes) -I/usr/local/include/python3.11/internal \
  -I/src-expat/expat/lib -I/build-expat /tmp/pyexpat.c \
  -L/build-expat -lexpat -o "/out/pyexpat$(python3-config --extension-suffix)"
printf '%s\n' 'Expat 2.11.0 upstream snapshot c878885fe8fbee8b63ab2d7068be70c83cd7f1b4' \
  'CVE-2026-117610 and CVE-2026-118370: upstream 2.11.0' \
  'CVE-2026-137992: upstream accaab524822d6191bc2ddbeeb7f01e0a56c37fc' \
  'CVE-2026-141595: upstream 8c34d95953889670ac0e43e15a5e7f924e70bd2d + tests 9f447ecd39a35f0255b571af82bd298feea072d7' \
  'CVE-2026-141596: upstream c30aaa27adb664881d8bb1175c3dcdafa9559265 + tests 855096f91d9754f5ec6f2a556329c8aa2a56d88d' > /out/expat-provenance.txt
sha256sum /tmp/expat.tar.gz /tmp/pyexpat.c /tmp/clinic/pyexpat.c.h /out/libexpat1.deb /out/pyexpat*.so >> /out/expat-provenance.txt
