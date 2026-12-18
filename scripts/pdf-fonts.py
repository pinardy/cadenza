#!/usr/bin/env python3
"""
PDF export: make the TrueType fonts jsPDF embeds in exported PDFs (src/render/pdfFonts/*.ttf.gz).

jsPDF reads only plain TrueType, while the app's fonts ship as WOFF2 (VexFlow's Bravura, Petaluma,
Academico and Petaluma Script as data URIs in its JS modules; EB Garamond and Instrument Sans as
variable fonts from @fontsource-variable). This script turns each into static TrueType files (one per
weight and style), drops the tables a PDF does not use (layout, hinting), and gzips them. The
results are committed, so building the app needs no Python.

These are Modified Versions under the SIL Open Font License 1.1, and several originals have a
Reserved Font Name (Bravura, Petaluma, Academico), so every converted font gets a neutral name
("Cadenza PDF Music", ...) in its name table. The copyright and licence strings are kept, the
description says what the font was derived from, and the licence files are copied next to them.

Run it again after updating vexflow or the @fontsource packages:

    python3 -m venv /tmp/fonts && /tmp/fonts/bin/pip install fonttools brotli
    /tmp/fonts/bin/python scripts/pdf-fonts.py
"""
import base64
import gzip
import io
import os
import re

from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import ttProgram
from fontTools.varLib import instancer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NM = os.path.join(ROOT, 'node_modules')
OUT = os.path.join(ROOT, 'src', 'render', 'pdfFonts')

VEXFLOW = os.path.join(NM, 'vexflow', 'build', 'esm', 'src', 'fonts')
GARAMOND = os.path.join(NM, '@fontsource-variable', 'eb-garamond', 'files')
SANS = os.path.join(NM, '@fontsource-variable', 'instrument-sans', 'files')

DROP = ['GSUB', 'GPOS', 'GDEF', 'FFTM', 'gasp', 'prep', 'fpgm', 'cvt ', 'STAT', 'HVAR', 'MVAR', 'avar',
        'DSIG', 'hdmx', 'LTSH', 'VDMX', 'kern']


def vexflow(name):
    text = open(os.path.join(VEXFLOW, name + '.js'), encoding='utf-8').read()
    return io.BytesIO(base64.b64decode(re.search(r'base64,([A-Za-z0-9+/=]+)', text).group(1)))


# (output file, source, wght for a variable font, original name, new family name, style)
FONTS = [
    ('Bravura', lambda: vexflow('bravura'), None, 'Bravura', 'Cadenza PDF Music', 'Regular'),
    ('Petaluma', lambda: vexflow('petaluma'), None, 'Petaluma', 'Cadenza PDF Music Hand', 'Regular'),
    ('Academico', lambda: vexflow('academico'), None, 'Academico', 'Cadenza PDF Text', 'Regular'),
    ('Academico-Bold', lambda: vexflow('academicobold'), None, 'Academico Bold', 'Cadenza PDF Text', 'Bold'),
    ('PetalumaScript', lambda: vexflow('petalumascript'), None, 'Petaluma Script', 'Cadenza PDF Text Hand', 'Regular'),
    ('EBGaramond', lambda: os.path.join(GARAMOND, 'eb-garamond-latin-wght-normal.woff2'), 400, 'EB Garamond', 'Cadenza PDF Serif', 'Regular'),
    ('EBGaramond-Bold', lambda: os.path.join(GARAMOND, 'eb-garamond-latin-wght-normal.woff2'), 700, 'EB Garamond', 'Cadenza PDF Serif', 'Bold'),
    ('EBGaramond-Italic', lambda: os.path.join(GARAMOND, 'eb-garamond-latin-wght-italic.woff2'), 400, 'EB Garamond Italic', 'Cadenza PDF Serif', 'Italic'),
    ('EBGaramond-BoldItalic', lambda: os.path.join(GARAMOND, 'eb-garamond-latin-wght-italic.woff2'), 700, 'EB Garamond Italic', 'Cadenza PDF Serif', 'Bold Italic'),
    ('InstrumentSans', lambda: os.path.join(SANS, 'instrument-sans-latin-wght-normal.woff2'), 400, 'Instrument Sans', 'Cadenza PDF Sans', 'Regular'),
    ('InstrumentSans-Bold', lambda: os.path.join(SANS, 'instrument-sans-latin-wght-normal.woff2'), 700, 'Instrument Sans', 'Cadenza PDF Sans', 'Bold'),
    ('InstrumentSans-Italic', lambda: os.path.join(SANS, 'instrument-sans-latin-wght-italic.woff2'), 400, 'Instrument Sans Italic', 'Cadenza PDF Sans', 'Italic'),
    ('InstrumentSans-BoldItalic', lambda: os.path.join(SANS, 'instrument-sans-latin-wght-italic.woff2'), 700, 'Instrument Sans Italic', 'Cadenza PDF Sans', 'Bold Italic'),
]

# The licence files that go next to the fonts.
LICENCES = {
    'OFL-Bravura.txt': os.path.join(NM, 'vexflow', 'licenses', 'Bravura.txt'),
    'OFL-Academico.txt': os.path.join(NM, 'vexflow', 'licenses', 'Academico.txt'),
    'OFL-Petaluma-and-Petaluma-Script.txt': os.path.join(NM, 'vexflow', 'licenses', 'Petaluma-and-Petaluma-Script.txt'),
    'OFL-EB-Garamond.txt': os.path.join(NM, '@fontsource-variable', 'eb-garamond', 'LICENSE'),
    'OFL-Instrument-Sans.txt': os.path.join(NM, '@fontsource-variable', 'instrument-sans', 'LICENSE'),
}


def rename(font, original, family, style):
    """Give the font a neutral name (no Reserved Font Name), keeping copyright and licence."""
    name = font['name']
    keep = {0, 7, 8, 9, 11, 12, 13, 14}
    name.names = [r for r in name.names if r.nameID in keep]
    ps = family.replace(' ', '') + '-' + style.replace(' ', '')
    rib = style in ('Regular', 'Bold', 'Italic', 'Bold Italic')
    values = {
        1: family if rib else f'{family} {style}',
        2: style if rib else 'Regular',
        3: f'Cadenza: {ps}',
        4: f'{family} {style}' if style != 'Regular' else family,
        5: 'Version 1.0',
        6: ps,
        10: f'Derived from {original} (SIL OFL 1.1) for PDF export in Cadenza: converted to TrueType, '
            f'layout and hinting tables removed, renamed as the licence asks.',
        16: family,
        17: style,
    }
    for nid, text in values.items():
        name.setName(text, nid, 3, 1, 0x409)
        name.setName(text, nid, 1, 0, 0)
    font['OS/2'].fsSelection = (font['OS/2'].fsSelection & ~0b1100001) | (
        (1 << 0 if 'Italic' in style else 0) | (1 << 5 if 'Bold' in style else 0) | (1 << 6 if style == 'Regular' else 0))
    font['head'].macStyle = (1 if 'Bold' in style else 0) | (2 if 'Italic' in style else 0)
    if 'post' in font:
        font['post'].formatType = 3.0  # glyph names drop out with the old names


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, source, wght, original, family, style in FONTS:
        font = TTFont(source())
        if wght is not None:
            font = instancer.instantiateVariableFont(font, {'wght': wght})
        for tag in DROP:
            if tag in font:
                del font[tag]
        # No hinting: PDF viewers do not need it.
        empty = ttProgram.Program()
        empty.fromBytecode(b'')
        for glyph in font['glyf'].glyphs.values():
            if hasattr(glyph, 'program'):
                glyph.program = empty
        rename(font, original, family, style)
        font.flavor = None
        buf = io.BytesIO()
        font.save(buf)
        path = os.path.join(OUT, name + '.ttf.gz')
        with open(path, 'wb') as f:
            # mtime=0: the same fonts give the same bytes.
            f.write(gzip.compress(buf.getvalue(), compresslevel=9, mtime=0))
        print(f'{path}: {os.path.getsize(path)} bytes')
    for out, src in LICENCES.items():
        with open(src, encoding='utf-8') as f, open(os.path.join(OUT, out), 'w', encoding='utf-8') as g:
            g.write(f.read())


if __name__ == '__main__':
    main()
