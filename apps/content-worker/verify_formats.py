"""Small offline acceptance set; also emits the exact same inputs for the joint API test.
Uses the existing extractor and PDF fixture writer. No network, Office automation or new dependencies.
"""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import tempfile
import time
import zipfile

from PIL import Image, ImageDraw
from corpus import font, pdf
from worker import extract

COMMON = 'ALCANCEFORMATOS'
POLICY = {'quality': 'balanced', 'languages': ['spa', 'eng'], 'allowOcr': True,
          'digitalExtraction': True, 'imageOcr': True, 'pdfOcr': True,
          'maxPixels': 16000000, 'maxPages': 10, 'maxFileBytes': 10485760, 'timeoutSeconds': 120}
OFFICE = 'application/vnd.openxmlformats-officedocument.'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'


def label(term):
    image = Image.new('RGB', (1500, 500), 'white')
    ImageDraw.Draw(image).multiline_text((60, 60), f'{COMMON}\nSerie {term}\nDocumento sintetico', font=font(48), fill='black', spacing=25)
    return image


def image_bytes(term, fmt='PNG'):
    out = io.BytesIO()
    label(term).save(out, fmt)
    return out.getvalue()


def relationships(rows):
    return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(
        f'<Relationship Id="{rid}" Type="{REL}{kind}" Target="{target}"/>' for rid, kind, target in rows) + '</Relationships>'


def package(main, entries, types):
    # Real OOXML package boundaries, including image relationships; embedded pixels are never copied into XML text.
    entries = {**entries, '_rels/.rels': relationships([('rId1', 'officeDocument', main)])}
    entries['[Content_Types].xml'] = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' + (
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>') + ''.join(
        f'<Override PartName="/{part}" ContentType="{OFFICE}{kind}"/>' for part, kind in types.items()) + '</Types>'
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return out.getvalue()


def word():
    paragraph = lambda text: f'<w:p><w:r><w:t>{text}</w:t></w:r></w:p>'
    picture = f'''<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="6000000" cy="2000000"/><wp:docPr id="1" name="Imagen"/><a:graphic xmlns:a="{A}"><a:graphicData uri="{A}/picture"><pic:pic xmlns:pic="{A}/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Imagen"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'''
    entries = {
        'word/document.xml': f'<w:document xmlns:w="{W}" xmlns:r="{REL[:-1]}"><w:body>' + paragraph(f'{COMMON} WORDPAR222') + paragraph('WORDSECOND333') + '<w:tbl><w:tr><w:tc>' + paragraph('WORDTABLE444') + '</w:tc><w:tc>' + paragraph('TABLERIGHT555') + '</w:tc></w:tr></w:tbl>' + picture + '<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/></w:sectPr></w:body></w:document>',
        'word/header1.xml': f'<w:hdr xmlns:w="{W}">{paragraph("WORDHEADER666")}</w:hdr>',
        'word/footer1.xml': f'<w:ftr xmlns:w="{W}">{paragraph("WORDFOOTER777")}</w:ftr>',
        'word/_rels/document.xml.rels': relationships([('rId1', 'header', 'header1.xml'), ('rId2', 'footer', 'footer1.xml'), ('rId3', 'image', 'media/image1.png')]),
        'word/media/image1.png': image_bytes('WORDPIXELS888'),
    }
    return package('word/document.xml', entries, {'word/document.xml': 'wordprocessingml.document.main+xml', 'word/header1.xml': 'wordprocessingml.header+xml', 'word/footer1.xml': 'wordprocessingml.footer+xml'})


def excel():
    drawing = f'''<xdr:wsDr xmlns:xdr="{A}/spreadsheetDrawing" xmlns:a="{A}" xmlns:r="{REL[:-1]}"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="6000000" cy="2000000"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Imagen"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>'''
    entries = {
        'xl/workbook.xml': f'<workbook xmlns="{S}" xmlns:r="{REL[:-1]}"><sheets><sheet name="Equipos" sheetId="1" r:id="rId1"/><sheet name="Almacen" sheetId="2" r:id="rId2"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': relationships([('rId1', 'worksheet', 'worksheets/sheet1.xml'), ('rId2', 'worksheet', 'worksheets/sheet2.xml'), ('rId3', 'sharedStrings', 'sharedStrings.xml')]),
        'xl/sharedStrings.xml': f'<sst xmlns="{S}" count="1" uniqueCount="1"><si><t>{COMMON} EXCELSHARED222</t></si></sst>',
        'xl/worksheets/sheet1.xml': f'<worksheet xmlns="{S}" xmlns:r="{REL[:-1]}"><sheetData><row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2"><v>1250.5</v></c><c r="D2" t="b"><v>1</v></c><c r="E2"><f>600+23</f><v>623</v></c><c r="F2"><f>NOTCALCULATED999()</f></c><c r="G2" t="e"><v>#DIV/0!</v></c></row></sheetData><drawing r:id="rId1"/></worksheet>',
        'xl/worksheets/sheet2.xml': f'<worksheet xmlns="{S}"><sheetData><row r="3"><c r="A3" t="inlineStr"><is><t>EXCELSECOND333</t></is></c></row></sheetData></worksheet>',
        'xl/worksheets/_rels/sheet1.xml.rels': relationships([('rId1', 'drawing', '../drawings/drawing1.xml')]),
        'xl/drawings/drawing1.xml': drawing,
        'xl/drawings/_rels/drawing1.xml.rels': relationships([('rId1', 'image', '../media/image1.png')]),
        'xl/media/image1.png': image_bytes('EXCELPIXELS888'),
    }
    return package('xl/workbook.xml', entries, {'xl/workbook.xml': 'spreadsheetml.sheet.main+xml', 'xl/sharedStrings.xml': 'spreadsheetml.sharedStrings+xml', 'xl/worksheets/sheet1.xml': 'spreadsheetml.worksheet+xml', 'xl/worksheets/sheet2.xml': 'spreadsheetml.worksheet+xml', 'xl/drawings/drawing1.xml': 'drawing+xml'})


def powerpoint():
    entries = {'ppt/presentation.xml': f'<p:presentation xmlns:p="{P}" xmlns:r="{REL[:-1]}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
               'ppt/_rels/presentation.xml.rels': relationships([('rId1', 'slide', 'slides/slide1.xml'), ('rId2', 'slide', 'slides/slide2.xml')]),
               'ppt/media/image1.png': image_bytes('SLIDEPIXELS888')}
    for i, term in enumerate(['SLIDEFIRST222', 'SLIDESECOND333'], 1):
        text = f'{COMMON} {term}'
        entries[f'ppt/slides/slide{i}.xml'] = f'''<p:sld xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{REL[:-1]}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Texto"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:nvPicPr><p:cNvPr id="3" name="Imagen"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="1000000"/><a:ext cx="6000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'''
        entries[f'ppt/slides/_rels/slide{i}.xml.rels'] = relationships([('rId1', 'image', '../media/image1.png')])
    return package('ppt/presentation.xml', entries, {'ppt/presentation.xml': 'presentationml.presentation.main+xml', **{f'ppt/slides/slide{i}.xml': 'presentationml.slide+xml' for i in [1, 2]}})


def fixtures(directory):
    cases = []
    def add(kind, extension, mime, data, terms, sources, absent=(), references=None):
        name = f'case-{len(cases) + 1:02d}.{extension}'  # search markers never occur in filenames
        cases.append(dict(kind=kind, name=name, mime=mime, data=data, terms=list(terms), sources=sources,
                          absent=list(absent), references=references, sha256=hashlib.sha256(data).hexdigest()))
    for kind, fmt, extension, mime, term in [('JPEG', 'JPEG', 'jpg', 'image/jpeg', 'JPEGCERT222'), ('PNG', 'PNG', 'png', 'image/png', 'PNGCERT333'), ('WebP', 'WEBP', 'webp', 'image/webp', 'WEBPCERT444')]:
        add(kind, extension, mime, image_bytes(term, fmt), [COMMON, term], ['ocr'], references=['Imagen 1'])
    tiff = io.BytesIO()
    label('TIFFFIRST555').save(tiff, 'TIFF', compression='tiff_deflate', save_all=True, append_images=[label('TIFFSECOND666')])
    add('TIFF', 'tiff', 'image/tiff', tiff.getvalue(), [COMMON, 'TIFFFIRST555', 'TIFFSECOND666'], ['ocr', 'ocr'], references=['Imagen 1', 'Imagen 2'])
    for kind, pages, terms, sources, absent in [
        ('PDF digital', [(f'{COMMON} PDFDIGITAL222', None), ('PDFSECOND333', None)], [COMMON, 'PDFDIGITAL222', 'PDFSECOND333'], ['digital', 'digital'], []),
        ('PDF escaneado', [(None, label('PDFSCAN444')), (None, label('PDFSCAN555'))], [COMMON, 'PDFSCAN444', 'PDFSCAN555'], ['ocr', 'ocr'], []),
        ('PDF híbrido', [(f'{COMMON} PDFHYBRID666', None), (None, label('PDFHYBRID777')), ('PDFMIXED888', label('PDFPIXELS999'))], [COMMON, 'PDFHYBRID666', 'PDFHYBRID777', 'PDFMIXED888'], ['digital', 'ocr', 'digital'], ['PDFPIXELS999'])]:
        path = Path(directory) / 'fixture.pdf'
        pdf(path, pages)
        add(kind, 'pdf', 'application/pdf', path.read_bytes(), terms, sources, absent, [f'Página {i+1}' for i in range(len(pages))])
    add('DOCX', 'docx', OFFICE + 'wordprocessingml.document', word(), [COMMON, 'WORDPAR222', 'WORDSECOND333', 'WORDTABLE444', 'TABLERIGHT555', 'WORDHEADER666', 'WORDFOOTER777'], ['digital'] * 3, ['WORDPIXELS888'], ['Documento', 'Encabezado', 'Pie de página'])
    add('XLSX', 'xlsx', OFFICE + 'spreadsheetml.sheet', excel(), [COMMON, 'B2: ALCANCEFORMATOS EXCELSHARED222', 'C2: 1250.5', 'D2: VERDADERO', 'E2: 623', 'A3: EXCELSECOND333'], ['digital'] * 2, ['EXCELPIXELS888', 'NOTCALCULATED999', '#DIV/0!'], ['Equipos', 'Almacen'])
    add('PPTX', 'pptx', OFFICE + 'presentationml.presentation', powerpoint(), [COMMON, 'SLIDEFIRST222', 'SLIDESECOND333'], ['digital'] * 2, ['SLIDEPIXELS888'], ['Diapositiva 1', 'Diapositiva 2'])
    for kind, extension, mime, text, term in [
        ('TXT', 'txt', 'text/plain', f'{COMMON}\nTXTCERT222', 'TXTCERT222'),
        ('CSV', 'csv', 'text/csv', f'etiqueta,serie\n{COMMON},CSVCERT333\n', 'CSVCERT333'),
        ('Markdown', 'md', 'text/markdown', f'# {COMMON}\n**MDCERT444**\n', 'MDCERT444'),
        ('JSON', 'json', 'application/json', json.dumps({'scope': COMMON, 'serial': 'JSONCERT555'}), 'JSONCERT555'),
        ('XML', 'xml', 'application/xml', f'<document><scope>{COMMON}</scope><serial>XMLCERT666</serial></document>', 'XMLCERT666'),
        ('SVG', 'svg', 'image/svg+xml', f'<svg xmlns="http://www.w3.org/2000/svg"><text>{COMMON}</text><text>SVGCERT777</text><image href="data:image/png;base64,{base64.b64encode(image_bytes("SVGPIXELS888")).decode()}"/></svg>', 'SVGCERT777')]:
        add(kind, extension, mime, text.encode(), [COMMON, term], ['digital'], ['SVGPIXELS888'] if kind == 'SVG' else [], ['Documento'])
    assert len(cases) == 16 and sum(len(c['data']) for c in cases) < 5 * 1024 * 1024
    return cases


def verify(cases, directory):
    rows = []
    for case in cases:
        path = Path(directory) / case['name']
        path.write_bytes(case['data'])
        started = time.perf_counter()
        try:
            result = extract(path, case['mime'], POLICY)
            elapsed = time.perf_counter() - started
            pages = result['pages']
            text = '\n'.join(p['text'] for p in pages)
            missing = [term for term in case['terms'] if term not in text]
            unexpected = [term for term in case['absent'] if term in text]
            sources = [p['source'] for p in pages]
            references = [p['reference'] for p in pages]
            correct_units = [p['unit'] for p in pages] == list(range(1, len(pages) + 1))
            geometry = all(bool(p['words']) and bool(p['engine'].get('canvas')) if p['source'] == 'ocr' else not p['words'] for p in pages)
            ok = not missing and not unexpected and sources == case['sources'] and references == case['references'] and correct_units and geometry and not result['partial']
            rows.append(dict(kind=case['kind'], mime=case['mime'], bytes=len(case['data']), sha256=case['sha256'], ok=ok, seconds=round(elapsed, 4), sources=sources, references=references,
                             units=[{'unit': p['unit'], 'reference': p['reference'], 'source': p['source'], 'text': p['text'], 'words': len(p['words']), 'canvas': p['engine'].get('canvas')} for p in pages],
                             missing=missing, unexpected=unexpected, confirmed_absent=[t for t in case['absent'] if t not in text], partial=result['partial']))
        except Exception as error:
            rows.append(dict(kind=case['kind'], ok=False, seconds=round(time.perf_counter() - started, 4), error=getattr(error, 'code', type(error).__name__)))
        finally:
            path.unlink(missing_ok=True)
        assert path.exists() is False
    return rows


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--emit-fixtures', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='runly-formats-') as directory:
        cases = fixtures(directory)
        if args.emit_fixtures:
            print(json.dumps([{**c, 'data': base64.b64encode(c['data']).decode()} for c in cases]))
        else:
            rows = verify(cases, directory)
            print(json.dumps({'scope': 'offline-only', 'workerSha256': hashlib.sha256(Path('worker.py').read_bytes()).hexdigest(), 'commonTerm': COMMON, 'fixtureBytes': sum(len(c['data']) for c in cases), 'rows': rows}, ensure_ascii=False))
            raise SystemExit(0 if all(r['ok'] for r in rows) else 1)
