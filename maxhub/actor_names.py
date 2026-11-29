"""Chinese/Japanese spelling candidates; conversions never merge local people."""
from functools import lru_cache
from pathlib import Path
import re
import unicodedata

from opencc import OpenCC

_simplified = OpenCC('t2s')
_traditional = OpenCC('s2t')
_jp_old = {}
_jp_new = {}
for _line in (Path(__file__).parent / 'name_data/JPShinjitaiCharacters.txt').read_text(encoding='utf-8').splitlines():
    if not _line or _line.startswith('#'):
        continue
    _new, _values = _line.split('\t')
    _old = _values.split()[0]
    _jp_old[ord(_new)] = _old
    for _value in _values.split():
        if _value != _new:
            _jp_new.setdefault(ord(_value), _new)


def clean_name(value):
    if not isinstance(value, str) or not value.strip() or len(value) > 200 or any(ord(c) < 32 for c in value):
        raise ValueError('匹配姓名须为 1–200 个字符，不能包含控制字符')
    return unicodedata.normalize('NFKC', value).strip()


@lru_cache(maxsize=100000)
def match_key(value):
    value = unicodedata.normalize('NFKC', value).casefold().translate(_jp_old)
    value = _simplified.convert(value)
    return re.sub(r'[\s・·.\-_]+', '', value)


def name_forms(value):
    value = clean_name(value)
    # Parenthetical names are search alternatives, never automatic identity links.
    pieces = [value]
    outside = re.sub(r'\([^()]*\)', '', value).strip()
    if outside and outside != value:
        alternatives = [part.strip() for block in re.findall(r'\(([^()]*)\)', value)
                        for part in re.split(r'[/、,，;；]', block) if len(part.strip()) >= 3]
        pieces = [outside, *alternatives, value]
    result = []
    for piece in pieces[:3]:
        for form in (piece, _traditional.convert(piece).translate(_jp_new), _simplified.convert(piece.translate(_jp_old))):
            if form and form not in result:
                result.append(form)
    return result[:8]


def same_name(left, right):
    return match_key(left) == match_key(right)

