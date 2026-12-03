"""fontTools-lite: the slice of fontTools.ttLib that build123d/text.py uses.

TTFont(path)            -> font["name"].names (records: nameID, platformID,
                           platEncID, langID, string, toUnicode()), "fvar" in font,
                           font["fvar"].instances (subfamilyNameID, flags,
                           postscriptNameID)
ttCollection.TTCollection(path) -> iterable of TTFont, one per face
TTLibError, TTLibFileIsCollectionError
Reads sfnt / OpenType / TrueType Collections. No WOFF/WOFF2, no other tables.
"""

import codecs
import struct

__all__ = ["TTFont", "TTLibError", "TTLibFileIsCollectionError", "ttCollection"]


class TTLibError(Exception):
    pass


class TTLibFileIsCollectionError(TTLibError):
    pass


# platformID -> platEncID -> codec (Mac roman further keyed by langID), as fontTools
_MAC_ROMAN = {15: "mac_iceland", 17: "mac_turkish", 18: "mac_croatian", 37: "mac_romanian"}
_MAC_ROMAN.update(dict.fromkeys((24, 25, 26, 27, 28, 36, 38, 39, 40), "mac_latin2"))
_ENCODINGS = {
    0: dict.fromkeys(range(7), "utf_16_be"),
    # fontTools' x_mac_*_ttx codecs are these with a few Mac-specific code points
    1: {0: None, 1: "shift_jis", 2: "big5", 3: "euc_kr", 6: "mac_greek",
        7: "mac_cyrillic", 25: "gb2312", 29: "mac_latin2", 35: "mac_turkish",
        37: "mac_iceland"},
    2: {0: "ascii", 1: "utf_16_be", 2: "latin1"},
    3: {0: "utf_16_be", 1: "utf_16_be", 2: "shift_jis", 3: "gb2312", 4: "big5",
        5: "euc_kr", 6: "johab", 10: "utf_16_be"},
}


def _isascii(b):
    return 0x20 <= b <= 0x7E or b in (0x09, 0x0A, 0x0D)


class NameRecord:
    def __init__(self, nameID, platformID, platEncID, langID, string):
        self.nameID, self.platformID, self.platEncID, self.langID = (
            nameID, platformID, platEncID, langID)
        self.string = string

    def getEncoding(self, default="ascii"):
        enc = _ENCODINGS.get(self.platformID, {}).get(self.platEncID, default)
        if enc is None:  # Mac roman, by language
            enc = _MAC_ROMAN.get(self.langID, "mac_roman")
        return enc

    def toUnicode(self, errors="strict"):
        # fontTools' repairs for misencoded strings, kept so names come out the same
        enc, s = self.getEncoding(), self.string
        if enc == "utf_16_be" and len(s) % 2 == 1:
            if s[-1] == 0:
                s = s[:-1]
            elif all(b == 0 if i % 2 else _isascii(b) for i, b in enumerate(s)):
                s = b"\0" + s
            elif s[0] == 0 and all(_isascii(b) for b in s[1:]):
                s = b"".join(b"\0" + bytes([b]) for b in s[1:])
        text = s.decode(enc, errors)
        if all(ord(c) == 0 if i % 2 == 0 else _isascii(ord(c)) for i, c in enumerate(text)):
            text = text[1::2]
        return text


class _NameTable:
    def __init__(self, data):
        _, n, string_offset = struct.unpack(">HHH", data[:6])
        strings = data[string_offset:]
        self.names = []
        for i in range(n):
            rec = data[6 + 12 * i : 18 + 12 * i]
            if len(rec) < 12:
                continue
            pid, eid, lid, nid, length, off = struct.unpack(">6H", rec)
            if off + length > len(strings):
                continue  # fontTools logs and skips these too
            self.names.append(NameRecord(nid, pid, eid, lid, strings[off : off + length]))


class _Instance:
    def __init__(self, data):
        self.subfamilyNameID, self.flags = struct.unpack(">HH", data[:4])


class _FvarTable:
    def __init__(self, data):
        version, offset, _, axis_count, axis_size, count, size = struct.unpack(
            ">LHHHHHH", data[:16])
        if version != 0x00010000:
            raise TTLibError("unsupported 'fvar' version %04x" % version)
        pos = offset + axis_count * axis_size
        self.instances = [_Instance(data[pos + i * size : pos + (i + 1) * size])
                          for i in range(count)]


_TABLES = {"name": _NameTable, "fvar": _FvarTable}


def _read(path):
    with open(path, "rb") as f:
        return f.read()


class TTFont:
    def __init__(self, file, fontNumber=-1, _data=None):
        data = _data if _data is not None else _read(file)
        offset = 0
        if data[:4] == b"ttcf":
            offsets = _ttc_offsets(data)
            if not 0 <= fontNumber < len(offsets):
                raise TTLibFileIsCollectionError(
                    "specify a font number between 0 and %d (inclusive)" % (len(offsets) - 1))
            offset = offsets[fontNumber]
        head = data[offset : offset + 12]
        if len(head) != 12:
            raise TTLibError("Not a TrueType or OpenType font (not enough data)")
        if head[:4] not in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
            raise TTLibError("Not a TrueType or OpenType font (bad sfntVersion)")
        (num_tables,) = struct.unpack(">H", head[4:6])
        self._data, self._dir, self._tables = data, {}, {}
        for i in range(num_tables):
            entry = data[offset + 12 + 16 * i : offset + 28 + 16 * i]
            if len(entry) != 16:
                raise TTLibError("Not a TrueType or OpenType font (truncated table directory)")
            tag, _, toff, length = struct.unpack(">4sLLL", entry)
            self._dir[tag.decode("latin1")] = (toff, length)

    def __contains__(self, tag):
        return tag in self._dir

    def __getitem__(self, tag):
        if tag not in self._tables:
            if tag not in self._dir:
                raise KeyError("'%s' table not found" % tag)
            toff, length = self._dir[tag]
            raw = self._data[toff : toff + length]
            if len(raw) != length:
                raise TTLibError("'%s' table is truncated" % tag)
            try:
                self._tables[tag] = _TABLES[tag](raw)
            except struct.error as err:
                raise TTLibError("could not read the '%s' table: %s" % (tag, err)) from err
        return self._tables[tag]


def _ttc_offsets(data):
    if len(data) < 12 or data[:4] != b"ttcf":
        raise TTLibError("Not a Font Collection" + (" (not enough data)" if len(data) < 12 else ""))
    (num,) = struct.unpack(">L", data[8:12])
    table = data[12 : 12 + 4 * num]
    if len(table) != 4 * num:
        raise TTLibError("Not a Font Collection (not enough data)")
    return struct.unpack(">%dL" % num, table)


class _TTCollectionModule:
    class TTCollection:
        def __init__(self, file):
            data = _read(file)
            self.fonts = [TTFont(None, i, data) for i in range(len(_ttc_offsets(data)))]

        def __iter__(self):
            return iter(self.fonts)

        def __len__(self):
            return len(self.fonts)

        def __getitem__(self, i):
            return self.fonts[i]


ttCollection = _TTCollectionModule
codecs.lookup("mac_roman")  # fail at import, not mid-parse, if a codec is missing
