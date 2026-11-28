"""Text subtitle conversion retained from MAXHUB's archived Peach implementation (AGPL-3.0-or-later)."""
import codecs
import re
from collections.abc import Sequence

def is_playable_format(fmt):
    return fmt in {'srt','ass','ssa','vtt'}

class SubtitleUndecodable(ValueError):
    """字节按已知编码都读不出来。消息可以直接给人看。"""


#: 按顺序试的编码。严格模式是关键：`gb18030` 几乎什么字节都能吞下去，放进来的话
#: 「认不出编码」这个结论永远不会出现，界面上只会看到一屏乱码。
ENCODINGS = ("utf-8", "gbk", "big5", "shift_jis")
_BOMS = (
    (codecs.BOM_UTF8, "utf-8"),
    (codecs.BOM_UTF32_LE, "utf-32-le"),
    (codecs.BOM_UTF32_BE, "utf-32-be"),
    (codecs.BOM_UTF16_LE, "utf-16-le"),
    (codecs.BOM_UTF16_BE, "utf-16-be"),
)


def decode(data: bytes) -> str:
    """字幕字节 → 文本。BOM 优先，其次按 `ENCODINGS` 逐个严格试。"""
    for bom, encoding in _BOMS:
        if data.startswith(bom):
            try:
                return data[len(bom):].decode(encoding)
            except UnicodeDecodeError:
                break
    for encoding in ENCODINGS:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise SubtitleUndecodable("编码未识别")


_TIME = re.compile(r"(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{1,3})")
#: 时间行两端各取一个时间戳。按 `-->` 劈开再各自解析会被 WebVTT 的 cue 设置
#: （`line:90% align:start`）带偏，那些设置跟在结束时间后面、中间只隔一个空格。
_CUE = re.compile(_TIME.pattern + r"\s*-->\s*" + _TIME.pattern)
#: ASS 的样式覆写块与 srt 里偶尔混进来的同款写法。
_ASS_OVERRIDE = re.compile(r"\{[^}]*\}")
#: WebVTT 不认 `<font>`，留下标签会被当成正文字符画出来；内容本身保留。
_FONT_TAG = re.compile(r"</?font[^>]*>", re.I)


def _clean_text(line: str) -> str:
    return _FONT_TAG.sub("", _ASS_OVERRIDE.sub("", line)).strip()


def _vtt_time(value: str) -> str | None:
    match = _TIME.search(value)
    return _format_time(*match.groups()) if match else None


def _format_time(hours: str, minutes: str, seconds: str, fraction: str) -> str:
    return f"{int(hours):02d}:{minutes}:{seconds}.{fraction.ljust(3, '0')[:3]}"


def srt_to_vtt(text: str) -> str:
    """SRT → WebVTT：时间戳逗号改点、丢掉序号行、正文按基本标签原样带过。"""
    cues = []
    for block in re.split(r"\n\s*\n", _normalise_newlines(text).strip()):
        lines = [line for line in block.split("\n") if line.strip()]
        if len(lines) > 1 and lines[0].strip().isdigit() and "-->" in lines[1]:
            lines = lines[1:]
        if not lines or "-->" not in lines[0]:
            continue
        head = _CUE.search(lines[0])
        if not head:
            continue
        start = _format_time(*head.groups()[:4])
        end = _format_time(*head.groups()[4:])
        body = [_clean_text(line) for line in lines[1:]]
        cues.append(f"{start} --> {end}\n" + "\n".join(body))
    return _wrap(cues)


def ass_to_vtt(text: str) -> str:
    """ASS/SSA → WebVTT：只取 `[Events]` 里的对白，样式、定位和特效全部丢掉。

    字段顺序读 `Format:` 那一行而不是写死：SSA 与 ASS 的列不一样，同一份 ASS 里
    `Name` 与 `Actor` 两种写法也都出现过。`Text` 一定是最后一列，所以它里面的逗号
    靠 `maxsplit` 保下来。
    """
    fields: list[str] = []
    cues: list[tuple[str, str, str]] = []
    events = False
    for line in _normalise_newlines(text).split("\n"):
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            events = stripped.casefold() == "[events]"
            continue
        if not events:
            continue
        key, _, rest = stripped.partition(":")
        if key.casefold() == "format":
            fields = [part.strip().casefold() for part in rest.split(",")]
        elif key.casefold() == "dialogue" and fields:
            parts = rest.split(",", len(fields) - 1)
            if len(parts) < len(fields):
                continue
            row = dict(zip(fields, parts))
            start = _vtt_time(_pad_ass_time(row.get("start", "")))
            end = _vtt_time(_pad_ass_time(row.get("end", "")))
            body = _clean_text(re.sub(r"\\[Nn]", "\n", row.get("text", "")).replace("\\h", " "))
            if start and end and body:
                cues.append((start, end, body))
    return _wrap([f"{start} --> {end}\n{body}" for start, end, body in sorted(cues)])


def _pad_ass_time(value: str) -> str:
    """ASS 写 `0:00:02.50`（百分之一秒），补成时间戳正则认得的形状。"""
    text = value.strip()
    head, dot, fraction = text.rpartition(".")
    return f"{head}.{fraction.ljust(2, '0')[:2]}" if dot else text


def vtt_passthrough(text: str) -> str:
    """已经是 WebVTT 的直出，只补规范要求的文件头。"""
    body = _normalise_newlines(text).lstrip("﻿")
    if body.lstrip().startswith("WEBVTT"):
        return body if body.endswith("\n") else body + "\n"
    return "WEBVTT\n\n" + body.lstrip()


def _normalise_newlines(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _wrap(cues: Sequence[str]) -> str:
    return "WEBVTT\n\n" + "\n\n".join(cues) + ("\n" if cues else "")


def to_webvtt(data: bytes, fmt: str) -> str:
    """字幕字节 → WebVTT 文本。格式不可播或编码认不出来都抛异常。"""
    if not is_playable_format(fmt):
        raise SubtitleUndecodable("图形字幕不能作为文本轨播放")
    text = decode(data)
    if fmt == "vtt":
        return vtt_passthrough(text)
    if fmt in {"ass", "ssa"}:
        return ass_to_vtt(text)
    return srt_to_vtt(text)
