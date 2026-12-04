"""Directed checks against the actual packaged XML implementation."""
import ctypes
from pathlib import Path
import pyexpat
import unittest
import xml.etree.ElementTree as ET


class XmlRuntime(unittest.TestCase):
    def test_python_and_system_use_the_same_patched_expat(self):
        library = ctypes.CDLL('libexpat.so.1')
        library.XML_ExpatVersion.restype = ctypes.c_char_p
        self.assertEqual(library.XML_ExpatVersion().decode(), pyexpat.EXPAT_VERSION)
        self.assertGreaterEqual(pyexpat.version_info, (2, 11, 0))
        self.assertIn('libexpat.so.1', Path('/proc/self/maps').read_text())
        provenance = Path('/usr/share/doc/libexpat1/runly-provenance.txt').read_text()
        for advisory in ('117610', '118370', '137992', '141595', '141596'):
            self.assertIn('CVE-2026-' + advisory, provenance)
        self.assertEqual(ET.fromstring('<root><item>7</item></root>')[0].text, '7')

    def test_empty_external_entity_chunks_and_duplicate_attribute_declarations(self):
        parser = pyexpat.ParserCreate()
        external = parser.ExternalEntityParserCreate('entity')
        external.Parse(b'', False)
        external.Parse(b'', True)
        parser.Parse('<!DOCTYPE root [<!ATTLIST root a CDATA #IMPLIED>'
                     '<!ATTLIST root a CDATA #IMPLIED>]><root/>', True)
