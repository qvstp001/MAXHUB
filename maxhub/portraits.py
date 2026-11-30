"""Explicit actor portrait matching in /data; source media remain untouched."""
import hashlib
import base64
import binascii
import io
import json
import os
import re
import threading
import time
import unicodedata
import uuid
from difflib import get_close_matches
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from PIL import Image, ImageOps, UnidentifiedImageError

from .remote import RemoteError, fetch, https_url
from .actors import resolve
from .actor_names import clean_name, match_key, name_forms
from .actor_sources import ActorSources, LABELS, source_name

BASE = 'https://raw.githubusercontent.com/gfriends/gfriends/master/'


def name_key(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', value)).casefold()


def provider_url(url):
    https_url(url, {'raw.githubusercontent.com'})
    parsed = urlsplit(url)
    prefix = '/gfriends/gfriends/master/'
    if not (parsed.path == prefix + 'Filetree.json' or parsed.path.startswith(prefix + 'Content/')) or parsed.query or '..' in unquote(parsed.path).split('/'):
        raise RemoteError('头像来源地址不受支持')
    return url


class Portraits:
    def __init__(self, store, directory):
        self.store = store
        self.directory = Path(directory) / 'portraits'
        self.directory.mkdir(exist_ok=True)
        self.index_lock = threading.Lock()
        self.cached_index = None
        self.index_mtime = None
        self.retry_after = 0
        self.sources = ActorSources(self.directory)
        self.matches_lock = threading.Lock()
        self.candidates = {}
        self.normalized_index = None
        self.worker_lock = threading.Lock()
        self.cancelled = threading.Event()
        self.status = dict(running=False, processed=0, updated=0, missing=0, errors=[])
        with store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS actor_portraits (name TEXT PRIMARY KEY,file TEXT NOT NULL,updated REAL NOT NULL)')
            if 'source' not in {r['name'] for r in db.execute('PRAGMA table_info(actor_portraits)')}:
                db.execute("ALTER TABLE actor_portraits ADD COLUMN source TEXT NOT NULL DEFAULT 'Gfriends'")
            db.execute('CREATE TABLE IF NOT EXISTS portrait_matches (name TEXT PRIMARY KEY,match TEXT NOT NULL,updated REAL NOT NULL)')

    def decorate(self, rows):
        names = list(dict.fromkeys(row['name'] for row in rows))
        if not names:
            return rows
        with self.store.connect() as db:
            cached = {r['name']: r for r in db.execute('SELECT name,file,source FROM actor_portraits WHERE name IN ('
                      + ','.join('?' for _ in names) + ')', names)}
            bindings = {r['name']: json.loads(r['match']) for r in db.execute('SELECT name,match FROM portrait_matches WHERE name IN ('
                        + ','.join('?' for _ in names) + ')', names)}
        for row in rows:
            record = cached.get(row['name'])
            file = record['file'] if record else None
            if file and (self.directory / file).is_file():
                row['thumb'] = '/api/portraits/' + file
                row['portrait_source'] = record['source']
            if row['name'] in bindings:
                item = bindings[row['name']]
                row['portrait_match'] = {k: item[k] for k in ('source', 'label', 'query')}
        return rows

    def known(self, name):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 200:
            raise ValueError('请选择有效的演员')
        name = name.strip()
        with self.store.connect() as db:
            name = resolve(db, name)
            if not db.execute("SELECT 1 FROM facets WHERE kind='actor' AND name=? LIMIT 1", (name,)).fetchone():
                raise ValueError('本地媒体库中未找到此演员')
        return name

    def index(self):
        path = self.directory / 'index.json'
        with self.index_lock:
            if (not path.is_file() or time.time() - path.stat().st_mtime > 3 * 86400) and time.time() >= self.retry_after:
                try:
                    payload = json.loads(fetch(BASE + 'Filetree.json', provider_url, 32 * 1024 * 1024))
                    if not isinstance(payload, dict) or not isinstance(payload.get('Content'), dict):
                        raise RemoteError('头像索引格式已变化')
                    result = {}
                    # Gfriends orders companies by quality ascending; the last match wins.
                    for company, files in payload['Content'].items():
                        if not isinstance(company, str) or '/' in company or company in ('.', '..') or not isinstance(files, dict):
                            continue
                        for name, value in files.items():
                            if not isinstance(name, str) or not isinstance(value, str):
                                continue
                            file = value.partition('?')[0]
                            if not file.lower().endswith('.jpg') or any(c in file for c in '/\\\x00') or file in ('.', '..'):
                                continue
                            result[name_key(Path(name).stem)] = quote(company, safe='') + '/' + quote(file, safe='')
                    if not result:
                        raise RemoteError('头像索引为空')
                    temporary = path.with_suffix('.tmp')
                    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
                    os.replace(temporary, path)
                except (RemoteError, ValueError, UnicodeError):
                    self.retry_after = time.time() + 300
                    if not path.is_file():
                        raise RemoteError('Gfriends 头像索引暂不可用，请稍后重试') from None
            if not path.is_file():
                raise RemoteError('Gfriends 头像索引暂不可用，请稍后重试')
            if self.cached_index is None or self.index_mtime != path.stat().st_mtime_ns:
                self.cached_index = json.loads(path.read_text(encoding='utf-8'))
                self.index_mtime = path.stat().st_mtime_ns
                self.normalized_index = None
            return self.cached_index

    def gfriends(self, query, fuzzy=False):
        index = self.index()
        cache = self.normalized_index
        if cache is None or cache[0] is not index:
            normalized = {}
            aliases = {}
            for alias, file in index.items():
                identity = unquote(file.rsplit('/', 1)[-1])[:-4]
                normalized.setdefault(match_key(alias), {})[identity] = file
                aliases.setdefault(identity, []).append(alias)
            cache = self.normalized_index = (index, normalized, aliases)
        _, normalized, aliases = cache
        key = match_key(query)
        found = normalized.get(key, {})
        exact = bool(found)
        if not found and fuzzy and len(key) >= 3:
            found = {}
            for form in name_forms(query):
                found.update(normalized.get(match_key(form), {}))
            for close in get_close_matches(key, normalized, n=8, cutoff=.78):
                found.update(normalized[close])
        return [dict(source='gfriends', id=file, label=identity, aliases=aliases[identity][:32],
                     image=BASE + 'Content/' + file, exact=exact) for identity, file in list(found.items())[:8]]

    def binding(self, name):
        with self.store.connect() as db:
            row = db.execute('SELECT match FROM portrait_matches WHERE name=?', (name,)).fetchone()
        return json.loads(row['match']) if row else None

    def forget(self, name):
        name = self.known(name)
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            name = resolve(db, name)
            db.execute('DELETE FROM portrait_matches WHERE name=?', (name,))
        return {'name': name, 'forgotten': True}

    def search(self, name, query='', source='auto'):
        name = self.known(name)
        source = source_name(source)
        query = clean_name(query or name)
        results, errors = [], []
        terms = [query]
        for provider in (('gfriends', 'avbase', 'minnano') if source == 'auto' else (source,)):
            try:
                items = self.gfriends(query, fuzzy=True) if provider == 'gfriends' else self.sources.search(provider, terms[-1], fuzzy=True)
                if not items and provider != 'gfriends' and len(terms) > 1:
                    items = self.sources.search(provider, query, fuzzy=True)
                for item in items:
                    item.setdefault('exact', any(match_key(term) in {match_key(n) for n in item['aliases']} for term in terms))
                    if provider == 'gfriends' and item['exact'] and item['label'] not in terms:
                        terms.append(item['label'])
                    token = uuid.uuid4().hex
                    with self.matches_lock:
                        self.candidates = {k: v for k, v in self.candidates.items() if v['expires'] > time.time()}
                        while len(self.candidates) >= 200:
                            self.candidates.pop(next(iter(self.candidates)))
                        self.candidates[token] = dict(actor=name, query=query, item=item, expires=time.time() + 1800)
                    results.append({k: item[k] for k in ('source', 'label', 'aliases', 'exact')} | {
                        'candidate': token, 'preview': '/api/portraits/preview?candidate=' + token})
            except ValueError as error:
                errors.append({'source': LABELS[provider], 'error': str(error)})
        return dict(results=results, errors=errors)

    def candidate(self, token, name=None):
        if not isinstance(token, str) or not re.fullmatch(r'[a-f0-9]{32}', token):
            raise ValueError('候选无效，请重新搜索')
        with self.matches_lock:
            candidate = self.candidates.get(token)
            if not candidate or candidate['expires'] <= time.time():
                raise ValueError('候选已过期，请重新搜索')
            candidate = candidate.copy()
        if name is not None and self.store.actors.resolve(candidate['actor']) != name:
            raise ValueError('候选不属于此演员，请重新搜索')
        return candidate

    def download(self, item):
        if item['source'] == 'gfriends':
            return fetch(item['image'], provider_url, 8 * 1024 * 1024)
        return self.sources.image(item)

    def preview(self, token):
        candidate = self.candidate(token)
        # A successful preview can be reused on selection; remote addresses never reach the browser.
        file = candidate.get('file')
        if not file or not (self.directory / file).is_file():
            file = self.cache_image(self.download(candidate['item']), LABELS[candidate['item']['source']])
            with self.matches_lock:
                if token in self.candidates:
                    self.candidates[token]['file'] = file
        return (self.directory / file).read_bytes()

    def acquire(self, name, query='', batch=False, source='gfriends', candidate=None):
        name = self.known(name)
        source = source_name(source)
        with self.store.connect() as db:
            portrait = db.execute('SELECT * FROM actor_portraits WHERE name=?', (name,)).fetchone()
            binding = db.execute('SELECT * FROM portrait_matches WHERE name=?', (name,)).fetchone()
            before = (tuple(portrait) if portrait else None, tuple(binding) if binding else None)
        if not isinstance(query, str):
            raise ValueError('匹配姓名无效')
        query = clean_name(query) if query.strip() else ''
        if candidate is not None:
            chosen = self.candidate(candidate, name)
            item = chosen['item']
            raw = (self.directory / chosen['file']).read_bytes() if chosen.get('file') else self.download(item)
            return self.save_image(name, raw, LABELS[item['source']], match={**item, 'query': chosen['query']})
        saved = self.binding(name)
        errors = []
        # Reuse confirmed remote identity only when its query/provider still applies.
        if saved and (not query or match_key(query) == match_key(saved['query'])) and source in ('auto', saved['source']):
            try:
                item = saved if saved['source'] == 'gfriends' else self.sources.identity(saved['source'], saved['id'])
                raw = self.download(item)
                return self.save_image(name, raw, LABELS[item['source']], before, batch, {**item, 'query': saved['query']})
            except ValueError as error:
                # Never replace a confirmed identity with a guess from another provider.
                raise ValueError('已保存的匹配暂不可用：' + str(error) + '；可重新搜索候选或清除匹配规则') from None
        queries = [query] if query else [name, *self.store.actors.aliases(name)]
        for provider in (('gfriends', 'avbase', 'minnano') if source == 'auto' else (source,)):
            for term in queries[:8]:
                if batch and self.cancelled.is_set():
                    raise ValueError('已停止')
                try:
                    items = self.gfriends(term) if provider == 'gfriends' else self.sources.search(provider, term)
                    items = [item for item in items if item.get('exact') or match_key(term) in {match_key(n) for n in item['aliases']}]
                    if len(items) > 1:
                        raise ValueError('姓名对应多个演员，请搜索候选后确认')
                    if len(items) == 1:
                        item = items[0]
                        if provider == 'gfriends' and item['label'] not in queries:
                            queries.append(item['label'])
                        raw = self.download(item)
                        return self.save_image(name, raw, LABELS[provider], before, batch, {**item, 'query': query or term})
                except ValueError as error:
                    if '多个演员' in str(error) or '手动更新' in str(error):
                        raise
                    errors.append(LABELS[provider] + '：' + str(error))
        raise ValueError('未匹配到唯一头像，请搜索候选、填写其他艺名或上传头像。' + (' ' + '；'.join(dict.fromkeys(errors)) if errors else ''))

    def upload(self, name, encoded):
        name = self.known(name)
        if not isinstance(encoded, str) or len(encoded) > 8 * 1024 * 1024:
            raise ValueError('头像文件不能超过 6 MiB')
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError('头像上传内容无效') from None
        if not raw or len(raw) > 6 * 1024 * 1024:
            raise ValueError('头像文件不能超过 6 MiB')
        return self.save_image(name, raw, 'custom')

    def cache_image(self, raw, source):
        try:
            with Image.open(io.BytesIO(raw)) as original:
                if original.format not in ('JPEG', 'PNG', 'WEBP'):
                    raise ValueError('请选择 JPEG、PNG 或 WebP 图片')
                if original.width * original.height > 12_000_000:
                    raise ValueError('头像分辨率过大')
                original.draft('RGB', (512, 768))
                image = ImageOps.exif_transpose(original)
                image.thumbnail((512, 768))
                output = io.BytesIO()
                image.convert('RGBA' if source == 'custom' and 'A' in image.getbands() else 'RGB').save(output, 'WEBP', quality=85)
                data = output.getvalue()
        except (OSError, UnidentifiedImageError, Image.DecompressionBombError):
            raise ValueError('头像文件无法读取') from None
        file = hashlib.sha256(data).hexdigest() + '.webp'
        path = self.directory / file
        if not path.exists():
            temporary = self.directory / (uuid.uuid4().hex + '.tmp')
            try:
                temporary.write_bytes(data)
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        return file

    def save_image(self, name, raw, source, before=None, batch=False, match=None):
        file = self.cache_image(raw, source)
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            name = resolve(db, name)
            current = db.execute('SELECT * FROM actor_portraits WHERE name=?', (name,)).fetchone()
            binding = db.execute('SELECT * FROM portrait_matches WHERE name=?', (name,)).fetchone()
            snapshot = (tuple(current) if current else None, tuple(binding) if binding else None)
            if batch and (snapshot != before or (current and current['source'] == 'custom')):
                raise ValueError('头像已被手动更新，跳过覆盖')
            db.execute('INSERT OR REPLACE INTO actor_portraits(name,file,updated,source) VALUES (?,?,?,?)', (name, file, time.time(), source))
            if match:
                db.execute('INSERT OR REPLACE INTO portrait_matches VALUES (?,?,?)',
                           (name, json.dumps(match, ensure_ascii=False), time.time()))
        return self.decorate([{'name': name}])[0]

    def reset(self, name):
        name = self.known(name)
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            name = resolve(db, name)
            db.execute('DELETE FROM actor_portraits WHERE name=?', (name,))
        return {'name': name, 'reset': True}

    def start(self, names=None, mode='missing', source='gfriends'):
        source = source_name(source)
        if mode not in ('missing', 'all'):
            raise ValueError('无效的批量头像模式')
        if names is not None:
            if not isinstance(names, list) or not 1 <= len(names) <= 100:
                raise ValueError('一次请选择 1–100 个演员')
            names = list(dict.fromkeys(self.known(name) for name in names))
        if not self.worker_lock.acquire(blocking=False):
            raise ValueError('头像补全正在进行')
        self.cancelled.clear()
        self.status = dict(running=True, processed=0, updated=0, missing=0, skipped=0, errors=[])
        threading.Thread(target=self.run, args=(names, mode, source), daemon=True).start()
        return self.status.copy()

    def run(self, names=None, mode='missing', source='gfriends'):
        try:
            after = ''
            while not self.cancelled.is_set():
                with self.store.connect() as db:
                    selection = '' if names is None else ' AND f.name IN (' + ','.join('?' for _ in names) + ')'
                    rows = db.execute("SELECT f.name,max(f.thumb IS NOT NULL) local FROM facets f WHERE f.kind='actor' AND f.name>? "
                        "AND EXISTS (SELECT 1 FROM resources r WHERE r.movie_id=f.movie_id) GROUP BY f.name "
                        + 'HAVING 1=1' + selection + ' ORDER BY f.name LIMIT 100', [after, *(names or [])]).fetchall()
                rows = self.decorate([dict(row) for row in rows])
                if not rows:
                    break
                for row in rows:
                    if self.cancelled.is_set():
                        break
                    after = row['name']
                    if row.get('portrait_source') == 'custom' or (mode == 'missing' and (row.get('thumb') or row['local'])):
                        self.status['skipped'] += 1
                        self.status['processed'] += 1
                        continue
                    try:
                        self.acquire(after, batch=True, source=source)
                        self.status['updated'] += 1
                    except ValueError as error:
                        self.status['missing'] += 1
                        if len(self.status['errors']) < 20:
                            self.status['errors'].append({'name': after, 'error': str(error)})
                    self.status['processed'] += 1
                    self.cancelled.wait(.3)
        except ValueError as error:
            self.status['errors'].append({'error': str(error)})
        finally:
            self.status['running'] = False
            self.worker_lock.release()
