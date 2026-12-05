FROM python:3.11-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS native-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake pkg-config \
    libleptonica-dev libfontconfig-dev libfreetype6-dev libjpeg62-turbo-dev libopenjp2-7-dev \
    liblcms2-dev libpng-dev zlib1g-dev libboost-dev && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:445603ab1d0a63df552e193a600d9d5c4021aff36e144f3091af149e5efb381a https://github.com/tesseract-ocr/tesseract/archive/7e548e6eff172f38f97664afe7f7ce40db36c8d6.tar.gz /tmp/tesseract.tar.gz
ADD --checksum=sha256:41c32680160addf5a8dd7a830e4869c01e9f6bee1abb91e44fabd1ba9d7828fb https://poppler.freedesktop.org/poppler-26.11.0.tar.xz /tmp/poppler.tar.xz
RUN mkdir /src-tess /src-poppler && tar -xf /tmp/tesseract.tar.gz -C /src-tess --strip-components=1 \
    && tar -xf /tmp/poppler.tar.xz -C /src-poppler --strip-components=1 \
    && cmake -S /src-tess -B /build-tess -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/native \
      -DBUILD_TRAINING_TOOLS=OFF -DBUILD_TESTS=OFF -DDISABLE_ARCHIVE=ON -DDISABLE_CURL=ON \
    && cmake --build /build-tess -j2 && cmake --install /build-tess
RUN cmake -S /src-poppler -B /build-poppler -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/native \
      -DENABLE_GLIB=OFF -DENABLE_QT5=OFF -DENABLE_QT6=OFF -DENABLE_CPP=OFF \
      -DENABLE_NSS3=OFF -DENABLE_GPGME=OFF -DENABLE_LIBCURL=OFF -DENABLE_LIBTIFF=OFF -DENABLE_HARFBUZZ=OFF \
      -DBUILD_GTK_TESTS=OFF -DBUILD_QT5_TESTS=OFF -DBUILD_QT6_TESTS=OFF -DBUILD_CPP_TESTS=OFF -DBUILD_MANUAL_TESTS=OFF \
    && cmake --build /build-poppler -j2 && cmake --install /build-poppler
FROM python:3.11-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS python-deps
COPY apps/content-worker/requirements.txt /tmp/requirements.txt
# Complete hash lock: headless OpenCV provides cv2 without GUI libraries.
RUN python -m pip install --target /opt/python --no-cache-dir --no-deps --only-binary=:all: --require-hashes -r /tmp/requirements.txt \
    && mkdir /opt/content-models \
    && mv /opt/python/rapidocr_onnxruntime/models/ch_PP-OCRv4_det_infer.onnx /opt/content-models/ \
    && mv /opt/python/rapidocr_onnxruntime/models/ch_ppocr_mobile_v2.0_cls_infer.onnx /opt/content-models/ \
    && rm -rf /opt/python/rapidocr_onnxruntime/models

FROM python:3.11-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS expat-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:b842107833af970c7bf2a8b77648a69edc00610af83b9d27c25028009a178b4c https://github.com/libexpat/libexpat/archive/c878885fe8fbee8b63ab2d7068be70c83cd7f1b4.tar.gz /tmp/expat.tar.gz
ADD --checksum=sha256:732680597d14ccfa0589c637223c6ee9d1f0e0038b52dd36a28aa12241c56167 https://raw.githubusercontent.com/python/cpython/v3.11.18/Modules/pyexpat.c /tmp/pyexpat.c
ADD --checksum=sha256:85101449af31c3a9749bc596b3b10efd90398c5c3d9e4a587beaa20aadb44b5c https://raw.githubusercontent.com/python/cpython/v3.11.18/Modules/clinic/pyexpat.c.h /tmp/clinic/pyexpat.c.h
COPY infra/docker/build-content-expat.sh /tmp/build-content-expat.sh
RUN sh /tmp/build-content-expat.sh

FROM python:3.11-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS heif-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake pkg-config && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:554228bd17788c99a7e63b37ab5634722190e6e2bf60c1dcb01cef328e133905 https://github.com/strukturag/libde265/releases/download/v1.1.3/libde265-1.1.3.tar.gz /tmp/libde265.tar.gz
ADD --checksum=sha256:f7483e818503ea6224c8863e4a56ac02c7089021a98472c811c12aa19faf2475 https://github.com/strukturag/libheif/releases/download/v1.23.7/libheif-1.23.7.tar.gz /tmp/libheif.tar.gz
ADD --checksum=sha256:8a13d15106c9dbbd66a65966edee2ee0de3950c18dc3ea42912442cda803ea4c https://files.pythonhosted.org/packages/46/b8/bef426073bdb089d30e053bcc6b2800d2be756ff2cf93eea34fa68bc92f0/pillow_heif-1.9.0.tar.gz /tmp/pillow_heif.tar.gz
COPY apps/content-worker/requirements-build.txt /tmp/requirements-build.txt
COPY infra/docker/build-content-heif.sh /tmp/build-content-heif.sh
RUN sh /tmp/build-content-heif.sh

FROM python:3.11-slim-trixie@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34
COPY --from=expat-build /out/libexpat1.deb /tmp/libexpat1.deb
RUN dpkg -i /tmp/libexpat1.deb && rm /tmp/libexpat1.deb
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends \
    libleptonica6 libstdc++6 libgomp1 fontconfig libfreetype6 libjpeg62-turbo libopenjp2-7 liblcms2-2 \
    libpng16-16t64 ca-certificates fonts-dejavu-core libglib2.0-0t64 \
    && rm -rf /var/lib/apt/lists/* /usr/local/lib/python3.11/sqlite3 /usr/local/lib/python3.11/lib-dynload/_sqlite3* \
    && groupadd --gid 10001 content && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin content && fc-cache -f
COPY --from=native-build /opt/native/bin/tesseract /opt/native/bin/pdftotext /opt/native/bin/pdftoppm /opt/native/bin/pdfinfo /opt/native/bin/pdfseparate /opt/native/bin/pdfunite /usr/local/bin/
COPY --from=native-build /opt/native/lib/*.so* /usr/local/lib/
COPY --from=expat-build /out/pyexpat*.so /usr/local/lib/python3.11/lib-dynload/
COPY --from=expat-build /out/expat-provenance.txt /usr/share/doc/libexpat1/runly-provenance.txt
COPY --from=native-build /src-tess/LICENSE /usr/share/licenses/content/tesseract-LICENSE
COPY --from=native-build /src-poppler/COPYING /usr/share/licenses/content/poppler-COPYING
COPY --from=python-deps /opt/python /opt/python
COPY --from=heif-build /out/lib/ /usr/local/lib/
COPY --from=heif-build /out/python/ /opt/python/
COPY --from=heif-build /out/licenses/ /usr/share/licenses/content/
COPY --from=heif-build /out/heif-provenance.txt /usr/share/doc/content-heif-provenance.txt
COPY --from=python-deps /opt/content-models /opt/content-models
ADD --checksum=sha256:b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile.onnx /opt/content-models/latin_PP-OCRv5_rec_mobile.onnx
ENV PYTHONPATH=/opt/python:/app PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    OMP_THREAD_LIMIT=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 \
    MALLOC_ARENA_MAX=1 MALLOC_TRIM_THRESHOLD_=65536 MALLOC_MMAP_THRESHOLD_=131072 \
    TESSDATA_PREFIX=/opt/content-tessdata-fast RUNLY_CONTENT_OCR_BACKEND=onnx RUNLY_CONTENT_HEIC=on
RUN ldconfig && python -m pip uninstall -y pip setuptools wheel && dpkg-query -W > /opt/content-packages.txt && tesseract --version >> /opt/content-packages.txt
WORKDIR /app
LABEL io.runly.installer.contract="studio-realtime-1"
ADD --checksum=sha256:7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2 https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/eng.traineddata /opt/content-tessdata-fast/eng.traineddata
ADD --checksum=sha256:6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464 https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/spa.traineddata /opt/content-tessdata-fast/spa.traineddata
ADD --checksum=sha256:9cf5d576fcc47564f11265841e5ca839001e7e6f38ff7f7aacf46d15a96b00ff https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/65727574dfcd264acbb0c3e07860e4e9e9b22185/osd.traineddata /opt/content-tessdata-fast/osd.traineddata
ADD --checksum=sha256:8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/e2aad9b983032bb1beff9133104a67cdbb87ca4d/eng.traineddata /opt/content-tessdata-best/eng.traineddata
ADD --checksum=sha256:e2c1ffdad8b30f26c45d4017a9183d3a7f9aa69e59918be4f88b126fac99ab2c https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/e2aad9b983032bb1beff9133104a67cdbb87ca4d/spa.traineddata /opt/content-tessdata-best/spa.traineddata
RUN chmod 0755 /opt/content-tessdata-* && chmod 0444 /opt/content-tessdata-*/*.traineddata \
    && sha256sum /opt/content-tessdata-*/*.traineddata > /opt/content-models.sha256
COPY apps/content-worker/worker.py apps/content-worker/neural.py apps/content-worker/media.py apps/content-worker/models.json /app/
RUN chmod 0755 /opt/content-models && chmod 0444 /opt/content-models/*.onnx \
    && python -c "from neural import model_info; model_info()" \
    && python -c "import media; c = media.capabilities(); assert c['heif'] and c['avif'], c; print(c)" \
    && sha256sum /opt/content-models/*.onnx >> /opt/content-models.sha256
USER 10001:10001
CMD ["python3", "/app/worker.py"]
