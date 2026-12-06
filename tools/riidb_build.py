#!/usr/bin/env python3
"""Build the embedded refractiveindex.info database for Polartrace.

Usage: python3 tools/riidb_build.py <path to refractiveindex.info-database clone> [commit]

Reads database/catalog-nk.yml and every data file it references, and writes

  data/riidb-index.bin   raw-deflate of a UTF-8 JSON index (shelves, books,
                         pages, references, comments, conditions, formulas)
  data/riidb-num.bin     raw-deflate of the tabulated numbers

Tabulated numbers are stored losslessly: each value is the exact decimal
mantissa m and exponent e of the source text (m·10^e, trailing zeros removed),
column by column, as zigzag varints: first the column's exponents (as
differences from the previous value), then its mantissas (as differences
from the previous mantissa when the exponent is unchanged, else as is). Every decoder rebuilds the value by parsing the string "<m>e<e>",
which is exactly the decimal written in the source, so the double is the one
any correctly rounded parser gets from the original file. Formula coefficients
and wavelength ranges are kept as their source strings for the same reason.

Tables are stored sorted by wavelength (stable); the count of tables that had
to be sorted and of repeated wavelengths is recorded in the index.
"""
import sys, os, json, zlib, yaml
from decimal import Decimal

if len(sys.argv) < 2:
    sys.exit('usage: python3 tools/riidb_build.py <refractiveindex.info checkout> [commit]')
ROOT = sys.argv[1]
COMMIT = sys.argv[2] if len(sys.argv) > 2 else ''
DB = os.path.join(ROOT, 'database')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')


def zz(x):
    return (x << 1) if x >= 0 else ((-x << 1) - 1)


def varint(x, out):
    x = zz(x)
    while True:
        b = x & 127
        x >>= 7
        if x:
            out.append(b | 128)
        else:
            out.append(b)
            return


def dec(s):
    x = Decimal(s).normalize()
    sg, dg, ex = x.as_tuple()
    if not isinstance(ex, int):
        raise ValueError('not finite: %r' % s)
    m = int(''.join(map(str, dg)) or '0')
    return (-m if sg else m), ex


def text(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return repr(v) if isinstance(v, float) else str(v)
    return str(v)


def main():
    cat = yaml.safe_load(open(os.path.join(DB, 'catalog-nk.yml'), encoding='utf-8'))
    files, file_ix, shelves = [], {}, []
    stats = {'pages': 0, 'tables': 0, 'formulas': 0, 'values': 0, 'sorted_tables': 0, 'repeated_wavelengths': 0, 'max_mantissa_digits': 0}
    num = bytearray()
    ids = {}

    def load_file(path):
        if path in file_ix:
            return file_ix[path]
        d = yaml.safe_load(open(os.path.join(DB, 'data', path), encoding='utf-8'))
        blocks = []
        for b in d.get('DATA', []):
            ty = b['type'].strip()
            if ty.startswith('formula'):
                stats['formulas'] += 1
                blk = {'type': ty, 'coeffs': text(b.get('coefficients')).strip()}
                if b.get('wavelength_range') is not None:
                    blk['range'] = text(b['wavelength_range']).strip()
                blocks.append(blk)
            elif ty.startswith('tabulated'):
                rows = [l.split() for l in str(b['data']).strip().split('\n') if l.strip()]
                nc = {'tabulated nk': 3, 'tabulated n': 2, 'tabulated k': 2}[ty]
                rows = [r[:nc] + ['0'] * (nc - len(r)) for r in rows if len(r) >= 2]
                wl = [float(r[0]) for r in rows]
                order = sorted(range(len(rows)), key=lambda i: wl[i])
                if order != list(range(len(rows))):
                    stats['sorted_tables'] += 1
                    rows = [rows[i] for i in order]
                    wl = [wl[i] for i in order]
                stats['repeated_wavelengths'] += sum(1 for i in range(1, len(wl)) if wl[i] == wl[i - 1])
                off = len(num)
                for c in range(nc):
                    pe = pm = 0
                    es, ms = bytearray(), bytearray()
                    for r in rows:
                        m, e = dec(r[c])
                        stats['max_mantissa_digits'] = max(stats['max_mantissa_digits'], len(str(abs(m))))
                        if m == 0:
                            e = pe
                        varint(e - pe, es)
                        varint(m - pm if e == pe else m, ms)
                        pe, pm = e, m
                    num.extend(es)
                    num.extend(ms)
                stats['tables'] += 1
                stats['values'] += nc * len(rows)
                blocks.append({'type': ty, 'rows': len(rows), 'off': off, 'len': len(num) - off, 'range': [wl[0], wl[-1]]})
            else:
                raise ValueError('%s: unknown DATA type %r' % (path, ty))
        f = {'path': path, 'blocks': blocks}
        for k, kk in (('REFERENCES', 'refs'), ('COMMENTS', 'comments')):
            if d.get(k):
                f[kk] = str(d[k]).strip()
        for k, kk in (('CONDITIONS', 'conditions'), ('PROPERTIES', 'properties')):
            if d.get(k):
                f[kk] = d[k]
        file_ix[path] = len(files)
        files.append(f)
        return file_ix[path]

    def walk_book(content):
        pages, group = [], None
        for it in content:
            if 'DIVIDER' in it:
                group = it['DIVIDER']
            elif 'PAGE' in it:
                p = {'id': str(it['PAGE']), 'name': it.get('name') or str(it['PAGE']), 'file': load_file(it['data'])}
                if group:
                    p['group'] = group
                pages.append(p)
                stats['pages'] += 1
        return pages

    for sh in cat:
        if 'SHELF' not in sh:
            continue
        books, group = [], None
        for it in sh['content']:
            if 'DIVIDER' in it:
                group = it['DIVIDER']
            elif 'BOOK' in it:
                b = {'id': str(it['BOOK']), 'name': it.get('name') or str(it['BOOK']), 'pages': walk_book(it['content'])}
                if group:
                    b['group'] = group
                for p in b['pages']:
                    key = '%s/%s/%s' % (sh['SHELF'], b['id'], p['id'])
                    # a page may be listed twice in a book (under two group headings) with the same data
                    if key in ids and ids[key] != p['file']:
                        raise ValueError('page id %s names two different data files' % key)
                    ids[key] = p['file']
                books.append(b)
        shelves.append({'id': str(sh['SHELF']), 'name': sh.get('name') or str(sh['SHELF']), 'books': books})

    index = {'source': 'refractiveindex.info database (M. N. Polyanskiy), catalog-nk.yml', 'url': 'https://github.com/polyanskiy/refractiveindex.info-database',
             'commit': COMMIT, 'license': 'CC0 1.0 (public domain)', 'stats': stats, 'shelves': shelves, 'files': files}
    js = json.dumps(index, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

    def deflate(b):
        c = zlib.compressobj(9, zlib.DEFLATED, -15, 9)
        return c.compress(b) + c.flush()

    os.makedirs(OUT, exist_ok=True)
    zi, zn = deflate(js), deflate(bytes(num))
    open(os.path.join(OUT, 'riidb-index.bin'), 'wb').write(zi)
    open(os.path.join(OUT, 'riidb-num.bin'), 'wb').write(zn)

    # self-check: decode every table and compare with the source text
    def rd(buf, pos):
        x = sh_ = 0
        while True:
            b = buf[pos]; pos += 1
            x |= (b & 127) << sh_; sh_ += 7
            if not b & 128:
                break
        return ((x >> 1) if not x & 1 else -((x + 1) >> 1)), pos
    bad = 0
    for f in files:
        d = yaml.safe_load(open(os.path.join(DB, 'data', f['path']), encoding='utf-8'))
        src = [b for b in d['DATA'] if b['type'].strip().startswith('tabulated')]
        tabs = [b for b in f['blocks'] if b['type'].startswith('tabulated')]
        for sb, tb in zip(src, tabs):
            nc = {'tabulated nk': 3, 'tabulated n': 2, 'tabulated k': 2}[tb['type']]
            rows = [l.split() for l in str(sb['data']).strip().split('\n') if l.strip()]
            rows = [r[:nc] + ['0'] * (nc - len(r)) for r in rows if len(r) >= 2]
            rows.sort(key=lambda r: float(r[0]))
            pos = tb['off']
            for c in range(nc):
                des = []
                for r in rows:
                    de, pos = rd(num, pos)
                    des.append(de)
                pe = pm = 0
                for r, de in zip(rows, des):
                    dm, pos = rd(num, pos)
                    e = pe + de
                    m = pm + dm if e == pe else dm
                    if float('%de%d' % (m, e)) != float(r[c]):
                        bad += 1
                    pe, pm = e, m
    print('pages %(pages)d, tables %(tables)d, formulas %(formulas)d, values %(values)d, sorted %(sorted_tables)d, repeated wl %(repeated_wavelengths)d, max mantissa digits %(max_mantissa_digits)d' % stats)
    print('index %.2f MB -> %.2f MB, numbers %.2f MB -> %.2f MB, round-trip mismatches %d' % (len(js) / 1e6, len(zi) / 1e6, len(num) / 1e6, len(zn) / 1e6, bad))
    if bad:
        sys.exit(1)


if __name__ == '__main__':
    main()
