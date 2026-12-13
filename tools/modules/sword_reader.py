"""Minimal reader for SWORD zCom / zCom4 commentary modules (KJV versification).

    entries(module_dir, data_path, verse_counts) -> iterator of (vid, text)

File layout (per testament, ot.* and nt.*):
  .bzv  one record per verse slot: block(u32) offset(u32) size(u16 | u32 for zCom4)
  .bzs  one record per block:      offset(u32) zsize(u32) size(u32) into .bzz
  .bzz  zlib-compressed blocks
Verse slots in KJV order: [0] module heading, [1] testament heading, then for each
book: book heading, and for each chapter: chapter heading followed by its verses.
"""
import struct
import zlib
from pathlib import Path


def _read_blocks(base):
    bzs = (base.with_suffix(".bzs")).read_bytes()
    return [struct.unpack_from("<III", bzs, i) for i in range(0, len(bzs), 12)]


def has_testament(path, testament):
    return any((Path(path) / f"{testament}.{p}zv").exists() for p in "bcv") or (Path(path) / f"{testament}.vss").exists()


def raw_entries(path, testament, books, verse_counts, wide=False):
    """RawText / RawCom (uncompressed): <t>.vss = offset(u32) size(u16|u32) per verse slot, <t> = text."""
    vss = (Path(path) / f"{testament}.vss").read_bytes()
    data = (Path(path) / testament).read_bytes()
    rec = 8 if wide else 6
    seen = {}
    slot = 2
    for b in books:
        slot += 1
        for c, nv in enumerate(verse_counts[b], start=1):
            slot += 1
            for v in range(1, nv + 1):
                o = slot * rec
                if o + rec <= len(vss):
                    off, size = struct.unpack_from("<II" if wide else "<IH", vss, o)
                    if size:
                        t = data[off:off + size].decode("utf-8", "replace")
                        if t.strip():
                            yield (b * 1_000_000 + c * 1000 + v, off, t)
                slot += 1


def entries(path, testament, books, verse_counts, wide=True):
    """path: folder with ot.?z* / nt.?z* (b = blocked by book, c = by chapter, v = by verse);
    books: list of book numbers in this testament (1..39 or 40..66)."""
    if (Path(path) / f"{testament}.vss").exists() and not any((Path(path) / f"{testament}.{p}zv").exists() for p in "cbv"):
        yield from raw_entries(path, testament, books, verse_counts, wide)
        return
    prefix = next(p for p in "cbv" if (Path(path) / f"{testament}.{p}zv").exists())
    base = Path(path) / f"{testament}.{prefix}zv"
    bzv = base.read_bytes()
    rec = 12 if wide else 10
    blocks = [__import__("struct").unpack_from("<III", b, i) for b in [(Path(path) / f"{testament}.{prefix}zs").read_bytes()] for i in range(0, len(b), 12)]
    bzz = (Path(path) / f"{testament}.{prefix}zz").read_bytes()
    cache = {}

    def text_at(slot):
        o = slot * rec
        if o + rec > len(bzv):
            return None, None
        if wide:
            blk, off, size = struct.unpack_from("<III", bzv, o)
        else:
            blk, off, size = struct.unpack_from("<IIH", bzv, o)
        if size == 0 or blk >= len(blocks):
            return None, None
        if blk not in cache:
            zo, zs, _ = blocks[blk]
            cache.clear()
            cache[blk] = zlib.decompress(bzz[zo:zo + zs])
        return (blk, off), cache[blk][off:off + size].decode("utf-8", "replace")

    slot = 2  # 0 = module heading, 1 = testament heading
    for b in books:
        slot += 1  # book heading
        for c, nv in enumerate(verse_counts[b], start=1):
            slot += 1  # chapter heading
            for v in range(1, nv + 1):
                key, t = text_at(slot)
                if t and t.strip():
                    yield (b * 1_000_000 + c * 1000 + v, key, t)
                slot += 1


def ld_entries(base, compressed=True, rawld4=True, encoding="utf-8"):
    """SWORD lexicon/dictionary (RawLD / zLD): yields (key, text).
    base = path without extension (…/dict). idx: (offset u32, size u32) into .dat;
    .dat holds 'KEY\r\n' then the text (RawLD) or a (block u32, entry u32) pointer (zLD)."""
    base = Path(base)
    idx = base.with_suffix(".idx").read_bytes()
    dat = base.with_suffix(".dat").read_bytes()
    if compressed:
        zdx = base.with_suffix(".zdx").read_bytes()
        zdt = base.with_suffix(".zdt").read_bytes()
        blocks = {}

    def block(n):
        if n not in blocks:
            off, size = struct.unpack_from("<II", zdx, n * 8)
            raw = zlib.decompress(zdt[off:off + size])
            count = struct.unpack_from("<I", raw, 0)[0]
            ents = [struct.unpack_from("<II", raw, 4 + i * 8) for i in range(count)]
            blocks.clear()
            blocks[n] = (raw, ents)
        return blocks[n]

    step, fmt = (8, "<II") if (compressed or rawld4) else (6, "<IH")  # plain RawLD: u16 sizes
    for i in range(0, len(idx) - step + 1, step):
        off, size = struct.unpack_from(fmt, idx, i)
        rec = dat[off:off + size]
        cut = rec.find(b"\n")
        key = rec[:cut].rstrip(b"\r").decode("utf-8", "replace")
        body = rec[cut + 1:]
        if compressed:
            if len(body) < 8:
                continue
            bn, en = struct.unpack_from("<II", body, 0)
            raw, ents = block(bn)
            if en >= len(ents):
                continue
            eo, es = ents[en]
            text = raw[eo:eo + es].decode("utf-8", "replace").rstrip("\x00")
        else:
            text = body.decode(encoding, "replace")
        yield key, text
