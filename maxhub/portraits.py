"""Manual Gfriends portraits in /data; source media and NFO remain untouched."""
import hashlib
import io
import json
import os
import re
import threading
import time
import unicodedata
import uuid
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from PIL import Image, ImageOps, UnidentifiedImageError

from .remote import RemoteError, fetch, https_url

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
        self.worker_lock = threading.Lock()
        self.cancelled = threading.Event()
        self.status = dict(running=False, processed=0, updated=0, missing=0, errors=[])
        with store.connect() as db:
            db.execute('CREATE TABLE IF NOT EXISTS actor_portraits (name TEXT PRIMARY KEY,file TEXT NOT NULL,updated REAL NOT NULL)')

    def decorate(self, rows):
        names = list(dict.fromkeys(row['name'] for row in rows))
        if not names:
            return rows
        with self.store.connect() as db:
            cached = {r['name']: r['file'] for r in db.execute('SELECT name,file FROM actor_portraits WHERE name IN ('
                      + ','.join('?' for _ in names) + ')', names)}
        for row in rows:
            file = cached.get(row['name'])
            if file and (self.directory / file).is_file():
                row['thumb'] = '/api/portraits/' + file
                row['portrait_source'] = 'Gfriends'
        return rows

    def known(self, name):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 200:
            raise ValueError('请选择有效的演员')
        name = name.strip()
        with self.store.connect() as db:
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
                        self.retry_after = 0
                        raise RemoteError('Gfriends 头像索引暂不可用，请稍后重试') from None
            if not path.is_file():
                raise RemoteError('Gfriends 头像索引暂不可用，请稍后重试')
            if self.cached_index is None or self.index_mtime != path.stat().st_mtime_ns:
                self.cached_index = json.loads(path.read_text(encoding='utf-8'))
                self.index_mtime = path.stat().st_mtime_ns
            return self.cached_index

    def acquire(self, name, query=''):
        name = self.known(name)
        query = query.strip() if isinstance(query, str) else ''
        if len(query) > 200:
            raise ValueError('匹配姓名过长')
        file = self.index().get(name_key(query or name))
        if not file:
            raise ValueError('Gfriends 未匹配到头像，可尝试日文名或其它艺名')
        raw = fetch(BASE + 'Content/' + file, provider_url, 8 * 1024 * 1024)
        try:
            with Image.open(io.BytesIO(raw)) as original:
                if original.width * original.height > 12_000_000:
                    raise ValueError('头像分辨率过大')
                original.draft('RGB', (512, 768))
                image = ImageOps.exif_transpose(original)
                image.thumbnail((512, 768))
                output = io.BytesIO()
                image.convert('RGB').save(output, 'WEBP', quality=85)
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
        with self.store.connect() as db:
            db.execute('INSERT OR REPLACE INTO actor_portraits VALUES (?,?,?)', (name, file, time.time()))
        return self.decorate([{'name': name}])[0]

    def reset(self, name):
        name = self.known(name)
        with self.store.connect() as db:
            db.execute('DELETE FROM actor_portraits WHERE name=?', (name,))
        return {'name': name, 'reset': True}

    def start(self):
        if not self.worker_lock.acquire(blocking=False):
            raise ValueError('头像补全正在进行')
        self.cancelled.clear()
        self.status = dict(running=True, processed=0, updated=0, missing=0, errors=[])
        threading.Thread(target=self.run, daemon=True).start()
        return self.status.copy()

    def run(self):
        try:
            self.index()
            after = ''
            while not self.cancelled.is_set():
                with self.store.connect() as db:
                    rows = db.execute("SELECT f.name FROM facets f WHERE f.kind='actor' AND f.name>? "
                        "AND EXISTS (SELECT 1 FROM resources r WHERE r.movie_id=f.movie_id) GROUP BY f.name "
                        "HAVING max(f.thumb IS NOT NULL)=0 ORDER BY f.name LIMIT 100", (after,)).fetchall()
                rows = self.decorate([dict(row) for row in rows])
                if not rows:
                    break
                for row in rows:
                    if self.cancelled.is_set():
                        break
                    after = row['name']
                    if row.get('thumb'):
                        continue
                    try:
                        self.acquire(after)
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
