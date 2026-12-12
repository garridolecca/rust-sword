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
    return any((Path(path) / f"{testament}.{p}zv").exists() for p in "bcv")


def entries(path, testament, books, verse_counts, wide=True):
    """path: folder with ot.?z* / nt.?z* (b = blocked by book, c = by chapter, v = by verse);
    books: list of book numbers in this testament (1..39 or 40..66)."""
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
