import hashlib
import json
import os
import re
import threading
import time
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .catalog import index_movie, index_resource

IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'}


def identity(value):
    return hashlib.sha256(value.encode()).hexdigest()[:32]


def bounded(path, root):
    path, root = Path(path).resolve(), Path(root).resolve()
    if not path.is_relative_to(root):
        raise ValueError('路径超出媒体目录')
    return path


def read_limited(path, limit):
    with Path(path).open('rb') as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f'文件过大：{Path(path).name}')
    return data.decode('utf-8-sig')


def strm_target(path):
    lines = [line.strip() for line in read_limited(path, 65536).splitlines() if line.strip() and not line.lstrip().startswith('#')]
    if len(lines) != 1:
        raise ValueError('STRM 必须包含一个 HTTP(S) 播放地址')
    value = lines[0]
    url = urlsplit(value)
    if url.scheme not in ('http', 'https') or not url.hostname or any(c.isspace() or ord(c) < 32 for c in value):
        raise ValueError('仅支持 HTTP(S) STRM；不支持本地路径或 Kodi |Header 语法')
    if '|' in value:
        raise ValueError('暂不支持 Kodi |Header 语法')
    # Location headers must remain ASCII. Preserve all existing URL escaping/signatures.
    from urllib.parse import quote
    return quote(value, safe=":/?#[]@!$&'()*+,;=%-._~")


def directory_fingerprint(folder, files):
    """Stat local sidecars once per directory; never open unchanged NFO/STRM files."""
    candidates = [p for p in files if p.suffix.lower() in IMAGE_EXT | {'.strm', '.nfo'}]
    for name in ('.actors', 'extrafanart', 'screenshots', 'javdex-samples'):
        directory = Path(folder) / name
        if directory.is_dir():
            candidates.extend(p for p in directory.iterdir() if p.suffix.lower() in IMAGE_EXT)
    digest = hashlib.sha256(b'qmaxhub-sidecars-v1')
    for path in sorted(candidates, key=lambda p: str(p)):
        stat = path.stat()
        digest.update(json.dumps([str(path), str(path.resolve()), stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns]).encode())
    return digest.hexdigest()


def nfo_metadata(path, root, stem, files):
    document = ET.Element('movie')
    if path:
        xml = read_limited(bounded(path, root), 2 * 1024 * 1024)
        if re.search(r'<!\s*(DOCTYPE|ENTITY)', xml, re.I):
            raise ValueError('NFO 不允许 DTD 或实体声明')
        document = ET.fromstring(xml)
        if document.tag != 'movie':
            raise ValueError('NFO 根节点必须为 movie')
    def text(name):
        return (document.findtext(name) or '').strip()
    code = text('num') or next(((n.text or '').strip() for n in document.findall('uniqueid') if n.get('type', '').lower() in ('num', 'jav', 'javid')), '') or text('id')
    if not code:
        match = re.search(r'(?i)([a-z]{2,12}[-_]\d{2,8}|\d{6}[-_]\d{2,4})', stem)
        code = match.group(1).replace('_', '-').upper() if match else ''
    def image(reference):
        if not reference or urlsplit(reference).scheme or reference.startswith('//'):
            return None
        base = path.parent if path else files[0].parent
        candidate = bounded(base / unquote(reference.replace('\\', '/')), root)
        return str(candidate) if candidate.is_file() and candidate.suffix.lower() in IMAGE_EXT else None
    lookup = {p.name.casefold(): p for p in files}
    stems = list(dict.fromkeys([stem, re.sub(r'(?i)[-_. ](?:cd|part|disc)\d+$', '', stem)] +
                              ([path.stem] if path and path.stem.casefold() != 'movie' else [])))
    def local(names):
        for name in names:
            for ext in ('.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'):
                candidate = lookup.get((name + ext).casefold())
                if candidate:
                    return str(bounded(candidate, root))
        return None
    poster = next((image(n.text) for n in document.findall('thumb') if n.get('aspect') == 'poster' and n.text), None)
    poster = poster or image(text('art/poster')) or local([name + suffix for name in stems for suffix in ('-poster', '.poster')] + ['poster', 'folder'] + [name + '-thumb' for name in stems] + ['thumb', *stems])
    cover = local([name + suffix for name in stems for suffix in ('-landscape', '-fanart', '.fanart')] + ['fanart'] + [name + '-thumb' for name in stems] + ['thumb'] + [name + '-cover' for name in stems] + ['cover'])
    cover = cover or next((image(n.text) for n in document.findall('fanart/thumb') if n.text), None)
    poster = poster or next((image(n.text) for n in document.findall('thumb') if n.text), None) or cover
    actors = []
    for actor in document.findall('actor'):
        name = (actor.findtext('name') or '').strip()
        if name:
            thumb = image((actor.findtext('thumb') or '').strip())
            if not thumb:
                thumb = image('.actors/' + name.replace(' ', '_') + '.jpg')
            actors.append({'name': name, 'role': (actor.findtext('role') or '').strip(), 'thumb': thumb})
    samples = []
    for node in document.findall('fanart/thumb')[1:] + document.findall('sample'):
        value = image(node.text)
        if value and value != cover:
            samples.append(value)
    base = path.parent if path else files[0].parent
    for folder in ('extrafanart', 'screenshots', 'javdex-samples'):
        directory = bounded(base / folder, root)
        if directory.is_dir():
            candidates = sorted(directory.iterdir(), key=lambda p: [int(v) if v.isdigit() else v for v in re.split(r'(\d+)', p.name.casefold())])
            for candidate in candidates:
                if candidate.is_file() and candidate.suffix.lower() in IMAGE_EXT and (folder != 'javdex-samples' or candidate.name.startswith(stem + '-')):
                    samples.append(str(bounded(candidate, root)))
    def number(value):
        try:
            n = float(value)
            return n if 0 <= n <= 100000 else 0
        except (ValueError, TypeError):
            return 0
    return dict(code=code.upper(), title=text('title') or stem, original_title=text('originaltitle'),
                plot=text('plot') or text('outline'), date=text('premiered') or text('releasedate') or text('release'),
                year=text('year'), studio=text('studio') or text('maker'), director=text('director'),
                series=text('set/name') or text('set'), runtime=number(text('runtime')),
                score=number(text('rating') or text('ratings/rating/value')),
                tags=list(dict.fromkeys((n.text or '').strip() for n in document.findall('tag') + document.findall('genre') if (n.text or '').strip())),
                actors=actors, poster=poster, cover=cover or poster, samples=list(dict.fromkeys(samples)),
                nfo=str(path) if path else None)


class Scanner:
    def __init__(self, store, roots):
        self.store, self.roots = store, [Path(r).resolve() for r in roots]
        self.lock = threading.Lock()
        self.status = {'running': False, 'processed': 0, 'updated': 0, 'unchanged': 0, 'removed_resources': 0, 'removed_movies': 0, 'errors': [], 'finished': None}

    def start(self, force=False):
        if not self.lock.acquire(blocking=False):
            return False
        self.status = {'running': True, 'processed': 0, 'updated': 0, 'unchanged': 0, 'removed_resources': 0, 'removed_movies': 0, 'errors': [], 'finished': None}
        threading.Thread(target=self.run, args=(force,), daemon=True).start()
        return True

    def run(self, force=False):
        generation = uuid.uuid4().hex
        try:
            for root in self.roots:
                try:
                    if not root.is_dir():
                        raise ValueError(f'目录不可用：{root}')
                    with self.store.connect() as db:
                        existing = {r['id']: dict(r) for r in db.execute(
                            'SELECT id,available,fingerprint FROM resources WHERE root=?', (str(root),))}
                    unchanged = []
                    walk_errors = []
                    for folder, directories, filenames in os.walk(root, followlinks=False, onerror=walk_errors.append):
                        directories[:] = [d for d in directories if not d.startswith('.')]
                        files = [Path(folder) / f for f in filenames]
                        lookup = {p.name.casefold(): p for p in files}
                        streams = [p for p in files if p.suffix.lower() == '.strm']
                        if not streams:
                            continue
                        try:
                            fingerprint = directory_fingerprint(folder, files)
                        except OSError:
                            # Read each resource normally to report the precise failure.
                            fingerprint = ''
                        for stream in streams:
                            resource_id = identity(str(root) + '/' + stream.relative_to(root).as_posix())
                            try:
                                bounded(stream, root)
                                previous = existing.get(resource_id)
                                if not force and fingerprint and previous and previous['available'] and previous['fingerprint'] == fingerprint:
                                    unchanged.append(resource_id)
                                    if len(unchanged) >= 512:
                                        self.mark_seen(generation, unchanged)
                                        unchanged.clear()
                                    self.status['unchanged'] += 1
                                    self.status['processed'] += 1
                                    continue
                                nfo = lookup.get((stream.stem + '.nfo').casefold())
                                part_stem = re.sub(r'(?i)[-_. ](?:cd|part|disc)\d+$', '', stream.stem)
                                nfo = nfo or lookup.get((part_stem + '.nfo').casefold())
                                # movie.nfo is unambiguous only in a single-title directory.
                                if not nfo and (len(streams) == 1 or all(re.sub(r'(?i)[-_. ](?:cd|part|disc)\d+$', '', s.stem) == re.sub(r'(?i)[-_. ](?:cd|part|disc)\d+$', '', stream.stem) for s in streams)):
                                    nfo = lookup.get('movie.nfo')
                                if not nfo and len(streams) == 1:
                                    candidates = [p for p in files if p.suffix.lower() == '.nfo']
                                    nfo = candidates[0] if len(candidates) == 1 else None
                                metadata = nfo_metadata(nfo, root, stream.stem, files)
                                target = strm_target(stream)
                                movie_id = identity('code:' + metadata['code'] if metadata['code'] else 'path:' + resource_id)
                                with self.store.connect() as db:
                                    db.execute('INSERT INTO movies VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata',
                                               (movie_id, json.dumps(metadata, ensure_ascii=False), time.time()))
                                    db.execute('INSERT OR REPLACE INTO resources VALUES (?,?,?,?,?,?,?,?)',
                                               (resource_id, movie_id, str(root), str(stream), target, 1, fingerprint, generation))
                                    index_movie(db, movie_id, metadata)
                                    index_resource(db, resource_id, str(root), str(stream))
                                self.status['updated'] += 1
                            except (OSError, ValueError, ET.ParseError) as error:
                                with self.store.connect() as db:
                                    db.execute('UPDATE resources SET available=0,seen=? WHERE id=?', (generation, resource_id))
                                self.error(stream, error)
                            self.status['processed'] += 1
                    self.mark_seen(generation, unchanged)
                    if walk_errors:
                        for error in walk_errors:
                            self.error(root, error)
                    else:
                        self.prune_deleted(root, generation)
                        with self.store.connect() as db:
                            db.execute('UPDATE resources SET available=0 WHERE root=? AND seen<>?', (str(root), generation))
                except (OSError, ValueError) as error:
                    self.error(root, error)
            # Sources explicitly removed from settings no longer belong in the
            # browsing index. Only reconcile after a fully successful scan.
            if self.roots and not self.status['errors']:
                with self.store.connect() as db:
                    active = {str(root) for root in self.roots}
                    obsolete = [r['id'] for r in db.execute('SELECT id,root FROM resources') if r['root'] not in active]
                self.remove_records(obsolete)
        except Exception as error:
            self.error('扫描任务', error)
        finally:
            finished = {**self.status, 'running': False, 'finished': time.time()}
            try:
                self.store.put({'last_scan': finished})
            finally:
                self.status = finished
                self.lock.release()

    def prune_deleted(self, root, generation):
        # A failed/unmounted source is not evidence that its files were deleted.
        if not root.is_dir():
            raise ValueError(f'目录不可用：{root}')
        with os.scandir(root) as entries:
            next(entries, None)
        with self.store.connect() as db:
            rows = db.execute('SELECT id,path FROM resources WHERE root=? AND (seen<>? OR available=0)',
                              (str(root), generation)).fetchall()
        missing = []
        for row in rows:
            try:
                Path(row['path']).stat()
            except FileNotFoundError:
                missing.append(row['id'])
            except OSError as error:
                self.error(Path(row['path']), error)
        if not root.is_dir():
            raise ValueError(f'目录不可用：{root}')
        with os.scandir(root) as entries:
            next(entries, None)
        self.remove_records(missing)

    def remove_records(self, identities):
        if identities:
            resources, movies = self.store.remove_resources(identities)
            self.status['removed_resources'] += resources
            self.status['removed_movies'] += movies

    def error(self, path, error):
        if len(self.status['errors']) < 200:
            message = ('无权读取媒体目录或文件，请检查容器运行用户的读取和目录遍历权限。'
                       if isinstance(error, PermissionError) else str(error))
            self.status['errors'].append({'path': str(path), 'message': message})

    def mark_seen(self, generation, identities):
        if identities:
            with self.store.connect() as db:
                db.executemany('UPDATE resources SET seen=? WHERE id=?', ((generation, i) for i in identities))
