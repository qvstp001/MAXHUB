"""SubtitleCat/Xunlei name search and selected text tracks; never read video bytes.

Provider conventions: github.com/736368217/PotplayerJavChineseSubs_subtitlecat (MIT).
Parsers are implemented with the standard library; see docs/SOURCES.md.
"""
import base64
import binascii
import hashlib
import json
import os
import re
import threading
import time
import uuid
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, unquote, urlencode, urljoin, urlsplit

from .remote import RemoteError, fetch, https_url
from .texttracks import to_webvtt

CAT = 'https://www.subtitlecat.com'
XUNLEI = 'https://api-shoulei-ssl.xunlei.com/oracle/subtitle'
MAXIMUM = 4 * 1024 * 1024
LANGUAGES = {'zh-CN': '简体中文', 'zh-TW': '繁體中文', 'en': '英语', 'ja': '日语'}


class Links(HTMLParser):
    def __init__(self, table=False):
        super().__init__(convert_charrefs=True)
        self.table_only, self.depth, self.found = table, 0, False
        self.links, self.current = [], None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'table' and (self.depth or 'sub-table' in attrs.get('class', '').split()):
            self.depth += 1
            self.found = True
        if tag == 'a' and (self.depth or not self.table_only):
            self.current = [attrs.get('href', ''), '']

    def handle_data(self, data):
        if self.current:
            self.current[1] += data

    def handle_endtag(self, tag):
        if tag == 'a' and self.current:
            self.current[1] = ' '.join(self.current[1].split())
            self.links.append(self.current)
            self.current = None
        if tag == 'table' and self.depth:
            self.depth -= 1


def cat_url(url, suffix=None):
    url = urljoin(CAT + '/', url)
    parsed = urlsplit(url)
    path = unquote(parsed.path)
    https_url(parsed._replace(path=quote(path, safe='/')).geturl(), {'www.subtitlecat.com'})
    if parsed.query or not re.fullmatch(r'/subs/\d+/[^/\\\x00-\x1f]+\.(?:html|srt)', path) \
            or (suffix and not path.lower().endswith(suffix)):
        raise RemoteError('SubtitleCat 下载地址不受支持')
    return CAT + quote(path, safe='/')


def xunlei_url(url):
    https_url(url, {'subtitle.v.geilijiasu.com'})
    parsed = urlsplit(url)
    if parsed.query or not re.fullmatch(r'/[a-fA-F0-9]{2}/[a-fA-F0-9]{2}/[a-fA-F0-9]{40}\.(?:srt|ass|ssa|vtt)', parsed.path):
        raise RemoteError('迅雷字幕下载地址不受支持')
    return url


def search_url(url, source):
    parsed = urlsplit(https_url(url, {'www.subtitlecat.com'} if source == 'subtitlecat' else {'api-shoulei-ssl.xunlei.com'}))
    if parsed.path != ('/index.php' if source == 'subtitlecat' else '/oracle/subtitle'):
        raise RemoteError('字幕搜索地址不受支持')
    return url


def encode_id(row):
    return base64.urlsafe_b64encode(json.dumps(row, ensure_ascii=False).encode()).decode().rstrip('=')


def decode_id(value, source):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,1800}', value):
        raise ValueError('字幕编号无效')
    try:
        row = json.loads(base64.b64decode(value + '=' * (-len(value) % 4), altchars=b'-_', validate=True))
        if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in ('url', 'title', 'language')):
            raise ValueError
        if not 1 <= len(row['title']) <= 240 or len(row['language']) > 100:
            raise ValueError
        row['url'] = cat_url(row['url'], '.html') if source == 'subtitlecat' else xunlei_url(row['url'])
        return row
    except (ValueError, UnicodeError, binascii.Error):
        raise ValueError('字幕编号无效') from None


def matches(title, query):
    # Keep numeric portions intact: DEMO-001 must not silently match DEMO-1001.
    fc2 = re.fullmatch(r'FC2[-_ ]?(?:PPV[-_ ]?)?(\d{4,10})', query.strip(), re.I)
    if fc2:
        return bool(re.search(r'(?<![A-Za-z0-9])FC2[-_ ]?(?:PPV[-_ ]?)?' + re.escape(fc2[1]) + r'(?![A-Za-z0-9])', title, re.I))
    match = re.fullmatch(r'([A-Za-z]{2,12})[-_ ]?(\d{2,8})', query.strip())
    if not match:
        return True
    return bool(re.search(r'(?<![A-Za-z0-9])' + re.escape(match[1]) + r'[-_ ]?' + re.escape(match[2]) + r'(?![A-Za-z0-9])', title, re.I))


class Subtitles:
    def __init__(self, store, directory):
        self.store = store
        self.directory = Path(directory) / 'subtitles'
        self.directory.mkdir(exist_ok=True)
        self.lock = threading.Lock()
        self.cache = {}
        self.selection_serial = 0
        self.selections = {}
        with store.connect() as db:
            db.executescript('''CREATE TABLE IF NOT EXISTS resource_subtitles (
                id TEXT PRIMARY KEY,resource_id TEXT NOT NULL,title TEXT NOT NULL,language TEXT NOT NULL,
                source TEXT NOT NULL,format TEXT NOT NULL,original TEXT NOT NULL,vtt TEXT NOT NULL,added REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS subtitles_resource ON resource_subtitles(resource_id);
                CREATE TABLE IF NOT EXISTS selected_subtitles (resource_id TEXT PRIMARY KEY,subtitle_id TEXT,delay REAL NOT NULL DEFAULT 0);''')

    def cached(self, key, loader):
        with self.lock:
            item = self.cache.get(key)
            if item and item[0] > time.monotonic():
                return item[1]
        value = loader()
        with self.lock:
            if len(self.cache) >= 32:
                self.cache.pop(next(iter(self.cache)))
            self.cache[key] = (time.monotonic() + 300, value)
        return value

    @staticmethod
    def source(source):
        if source not in ('subtitlecat', 'xunlei'):
            raise ValueError('请选择迅雷或 SubtitleCat')
        return source

    def search(self, query, source, offset=0):
        self.source(source)
        query = query.strip()
        if not 2 <= len(query) <= 200 or type(offset) is not int or not 0 <= offset < 60 or offset % 6:
            raise ValueError('搜索词需为 2–200 个字符，分页位置无效')
        def load():
            url = (CAT + '/index.php?' + urlencode({'search': query}) if source == 'subtitlecat'
                   else XUNLEI + '?' + urlencode({'name': query}))
            raw = fetch(url, lambda u: search_url(u, source))
            candidates = {}
            if source == 'subtitlecat':
                page = Links(table=True)
                page.feed(raw.decode('utf-8-sig'))
                if not page.found:
                    raise ValueError('SubtitleCat 搜索页面未取得，请稍后重试')
                for href, title in page.links:
                    if not title or not matches(title, query):
                        continue
                    try:
                        url = cat_url(href, '.html')
                    except ValueError:
                        continue
                    candidates.setdefault(url, dict(url=url, title=title[:240], language='选择字幕语言', format='SRT'))
            else:
                try:
                    payload = json.loads(raw)
                except (ValueError, UnicodeError):
                    raise ValueError('迅雷字幕搜索结果无法读取') from None
                if not isinstance(payload, dict) or payload.get('code') != 0 or not isinstance(payload.get('data'), list):
                    raise ValueError('迅雷字幕搜索结果暂不可用')
                for row in payload['data'][:1000]:
                    if not isinstance(row, dict):
                        continue
                    title = str(row.get('name') or '')[:240]
                    if not title or not matches(title, query):
                        continue
                    try:
                        url = xunlei_url(str(row.get('url') or ''))
                    except ValueError:
                        continue
                    languages = row.get('languages')
                    language = ' / '.join(str(v) for v in languages)[:100] if isinstance(languages, list) else '语言未标注'
                    candidates.setdefault(url, dict(url=url, title=title, language=language, format=url.rsplit('.', 1)[-1].upper()))
            return [dict(id=encode_id({k: r[k] for k in ('url', 'title', 'language')}),
                         **{k: v for k, v in r.items() if k != 'url'}) for r in list(candidates.values())[:60]]
        rows = self.cached(('search', source, query), load)
        return {'results': rows[offset:offset+6], 'more': offset + 6 < len(rows), 'source': source}

    def files(self, source, identity, private=False):
        self.source(source)
        row = decode_id(identity, source)
        def load():
            if source == 'xunlei':
                return [dict(index=0, url=row['url'], title=row['title'], language=row['language'])]
            parser = Links()
            parser.feed(fetch(row['url'], lambda u: cat_url(u, '.html')).decode('utf-8-sig'))
            files = {}
            for href, _ in parser.links:
                language = next((code for code in LANGUAGES if unquote(href).endswith('-' + code + '.srt')), None)
                if not language:
                    continue
                try:
                    url = cat_url(urljoin(row['url'], href), '.srt')
                except ValueError:
                    continue
                files.setdefault(language, dict(url=url, title=row['title'], language=LANGUAGES[language]))
            return [dict(index=i, **files[code]) for i, code in enumerate(LANGUAGES) if code in files]
        rows = self.cached(('files', source, identity), load)
        return rows if private else [{k: v for k, v in r.items() if k != 'url'} for r in rows]

    def select(self, resource, values):
        with self.lock:
            self.selection_serial += 1
            version = self.selection_serial
            self.selections[resource] = version
        try:
            return self._select(resource, values, version)
        finally:
            with self.lock:
                if self.selections.get(resource) == version:
                    del self.selections[resource]

    def _select(self, resource, values, version):
        delay = values.get('delay', 0)
        if type(delay) not in (int, float) or not -120 <= delay <= 120:
            raise ValueError('字幕偏移需为 -120 到 120 秒')
        if values.get('off') is True:
            with self.lock:
                if self.selections.get(resource) == version:
                    with self.store.connect() as db:
                        db.execute('DELETE FROM selected_subtitles WHERE resource_id=?', (resource,))
            return self.tracks(resource)
        if 'saved_id' in values:
            if not isinstance(values['saved_id'], str) or not re.fullmatch(r'[a-f0-9]{32}', values['saved_id']):
                raise ValueError('字幕编号无效')
            with self.store.connect() as db:
                row = db.execute('SELECT id FROM resource_subtitles WHERE id=? AND resource_id=?', (values['saved_id'], resource)).fetchone()
            if not row:
                raise ValueError('此资源的字幕不存在')
            identity = row['id']
        else:
            source = self.source(values.get('source'))
            index = values.get('index', 0)
            if type(index) is not int or not 0 <= index <= 8:
                raise ValueError('字幕文件编号无效')
            row = next((r for r in self.files(source, values.get('id'), True) if r['index'] == index), None)
            if row is None:
                raise ValueError('此结果中没有所选语言字幕')
            raw = fetch(row['url'], cat_url if source == 'subtitlecat' else xunlei_url)
            fmt = urlsplit(row['url']).path.rsplit('.', 1)[-1].lower()
            text = to_webvtt(raw, fmt)
            if '-->' not in text:
                raise ValueError('字幕中没有有效的时间轴')
            identity = hashlib.sha256((resource + source + row['url']).encode() + raw).hexdigest()[:32]
            original, vtt = identity + '.original.' + fmt, identity + '.vtt'
            # Immutable filenames prevent readers seeing half-written or replaced tracks.
            for name, data in ((original, raw), (vtt, text.encode('utf-8'))):
                if not (self.directory / name).exists():
                    temporary = self.directory / (uuid.uuid4().hex + '.tmp')
                    try:
                        temporary.write_bytes(data)
                        os.replace(temporary, self.directory / name)
                    finally:
                        temporary.unlink(missing_ok=True)
            with self.store.connect() as db:
                db.execute('INSERT OR REPLACE INTO resource_subtitles VALUES (?,?,?,?,?,?,?,?,?)',
                    (identity, resource, row['title'], row['language'], source, fmt, original, vtt, time.time()))
        with self.lock:
            if self.selections.get(resource) == version:
                with self.store.connect() as db:
                    db.execute('INSERT OR REPLACE INTO selected_subtitles VALUES (?,?,?)', (resource, identity, delay))
        return self.tracks(resource)

    def tracks(self, resource):
        with self.store.connect() as db:
            rows = db.execute('SELECT id,title,language,source,format FROM resource_subtitles WHERE resource_id=? ORDER BY added DESC LIMIT 40', (resource,)).fetchall()
            selected = db.execute('SELECT subtitle_id,delay FROM selected_subtitles WHERE resource_id=?', (resource,)).fetchone()
        return dict(items=[dict(r, url='/api/subtitles/saved/' + r['id'] + '/track', download='/api/subtitles/saved/' + r['id'] + '/download') for r in rows],
                    selected=selected['subtitle_id'] if selected else None, delay=selected['delay'] if selected else 0)

    def file(self, identity, download=False):
        with self.store.connect() as db:
            row = db.execute('SELECT * FROM resource_subtitles WHERE id=?', (identity,)).fetchone()
        if not row:
            raise FileNotFoundError()
        return self.directory / (row['original'] if download else row['vtt']), row['format']
