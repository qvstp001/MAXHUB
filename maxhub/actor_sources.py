"""Small public portrait adapters; no movie scraping, cookies or challenge bypass."""
import hashlib
import json
import os
import re
import threading
import time
import uuid
from html.parser import HTMLParser
from urllib.parse import quote, unquote, urlencode, urlsplit

from .actor_names import match_key, name_forms
from .remote import RemoteError, fetch, https_url

SOURCES = ('auto', 'gfriends', 'avbase', 'minnano')
LABELS = {'gfriends': 'Gfriends', 'avbase': 'AVBase', 'minnano': 'Minnano'}


def source_name(source):
    if not isinstance(source, str) or source not in SOURCES:
        raise ValueError('请选择有效的头像来源')
    return source


def page_url(source, url):
    parsed = urlsplit(https_url(url, {'www.avbase.net'} if source == 'avbase' else {'www.minnano-av.com'}))
    path = unquote(parsed.path)
    if '\\' in path or any(part in ('.', '..') for part in path.split('/')):
        raise RemoteError('人物页地址无效')
    if source == 'avbase':
        valid = re.fullmatch(r'/talents/[^/]{1,200}', path) and not parsed.query
    else:
        valid = re.fullmatch(r'/actress[0-9]+\.html', path) and not parsed.query or parsed.path == '/search_result.php'
    if not valid:
        raise RemoteError('人物页地址不受支持')
    return url


def image_url(source, url):
    if not isinstance(url, str):
        raise RemoteError('演员头像地址无效')
    hosts = {'pics.dmm.co.jp', 'pics.dmm.com'} if source == 'avbase' else {'www.minnano-av.com'}
    parsed = urlsplit(https_url(url, hosts))
    path = unquote(parsed.path)
    prefix = r'/mono/actjpgs/[^/]+\.(?:jpg|jpeg|png)' if source == 'avbase' else r'/p_actress_(?:125_125|256_256|512_512)/[0-9]+/[0-9]+\.(?:jpg|jpeg|png)'
    if not re.fullmatch(prefix, path, re.I) or parsed.query or '\\' in path or '..' in path:
        raise RemoteError('演员头像地址不受支持')
    return url


class Node:
    def __init__(self, tag='', attrs=()):
        self.tag, self.attrs, self.children = tag, dict(attrs), []

    def text(self):
        return ''.join(c if isinstance(c, str) else c.text() for c in self.children).strip()

    def find(self, tag=None, cls=None):
        for c in self.children:
            if isinstance(c, Node):
                if (tag is None or c.tag == tag) and (cls is None or cls in c.attrs.get('class', '').split()):
                    yield c
                yield from c.find(tag, cls)


class Page(HTMLParser):
    def __init__(self, raw):
        super().__init__(convert_charrefs=True)
        self.root = Node()
        self.stack = [self.root]
        self.feed(raw.decode('utf-8-sig', errors='replace'))

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in ('area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr') and len(self.stack) < 100:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def names(values):
    return list(dict.fromkeys(v.strip() for v in values if isinstance(v, str) and 0 < len(v.strip()) <= 200))[:32]


def avbase_profile(raw):
    page = Page(raw).root
    script = next((n for n in page.find('script') if n.attrs.get('id') == '__NEXT_DATA__'), None)
    if not script:
        raise RemoteError('AVBase 人物页暂不可用或格式已变化')
    try:
        props = json.loads(script.text())['props']['pageProps']
        talent = props['talent']
        primary = talent['primary']
        label = primary['name']
        identities = [primary, *talent.get('actors', [])]
        aliases = names([v for actor in identities for v in (actor.get('name'), actor.get('ruby'))])
        image = ''
        for actor in identities:
            try:
                image = image_url('avbase', actor.get('image_url', ''))
                break
            except ValueError:
                continue
        if not image:
            raise ValueError()
        if not isinstance(label, str) or label not in aliases:
            raise ValueError()
        return dict(source='avbase', id=label, label=label, aliases=aliases, image=image)
    except (KeyError, TypeError, ValueError, AttributeError, StopIteration):
        raise RemoteError('AVBase 未提供可用的演员头像') from None


def minnano_results(raw):
    page = Page(raw).root
    # Search tables only: sidebars and recommendations also contain actress links.
    results = {}
    for table in page.find('table', 'tbllist'):
        if 'actress' not in table.attrs.get('class', '').split():
            continue
        for heading in table.find('h2', 'ttl'):
            for link in heading.find('a'):
                match = re.fullmatch(r'(?:https://www\.minnano-av\.com)?/actress([0-9]+)\.html', link.attrs.get('href', ''))
                if match and link.text():
                    results[match[1]] = link.text()
    return list(results.items())[:8]


def minnano_profile(raw):
    page = Page(raw).root
    canonical = next((n.attrs.get('href', '') for n in page.find('link') if n.attrs.get('rel') == 'canonical'), '')
    match = re.fullmatch(r'https://www\.minnano-av\.com/actress([0-9]+)\.html', canonical)
    if not match:
        return None
    persons = []
    for script in page.find('script'):
        if script.attrs.get('type') != 'application/ld+json':
            continue
        try:
            value = json.loads(script.text())
            values = value if isinstance(value, list) else [value]
            for v in values:
                if isinstance(v, dict):
                    persons.extend(v.get('@graph', [v]))
        except (ValueError, TypeError):
            continue
    heading = next(page.find('h1'), None)
    if not heading:
        raise RemoteError('Minnano 人物页暂不可用或格式已变化')
    label = ''.join(c if isinstance(c, str) else ('' if c.tag == 'span' else c.text()) for c in heading.children).strip()
    person = next((v for v in persons if isinstance(v, dict) and v.get('@type') == 'Person'
                   and isinstance(v.get('name'), str) and match_key(v['name']) == match_key(label)), None)
    if not person:
        raise RemoteError('Minnano 人物资料与标题不一致，请改用其他来源')
    aliases = [label, person.get('name')]
    for key in ('alternateName', 'additionalName'):
        value = person.get(key, [])
        aliases.extend(value if isinstance(value, list) else [value])
    for profile in page.find(cls='act-profile'):
        for row in profile.find('tr'):
            cells = [c for c in row.children if isinstance(c, Node) and c.tag in ('th', 'td')]
            if len(cells) >= 2 and cells[0].text().strip('：: ') == '別名':
                aliases.extend(re.split(r'[、,，/\n]|\([^()]*\)', cells[1].text()))
    image = person.get('image', '')
    if isinstance(image, dict):
        image = image.get('url', '')
    if isinstance(image, list):
        image = image[0] if image else ''
    image_url('minnano', image)
    if not label or len(label) > 200:
        raise RemoteError('Minnano 未提供有效演员姓名')
    return dict(source='minnano', id=match[1], label=label, aliases=names(aliases), image=image)


class ActorSources:
    def __init__(self, directory):
        self.directory = directory / 'pages'
        self.directory.mkdir(exist_ok=True)
        self.lock = threading.Lock()
        self.next_request = {}
        self.retry_after = {}

    def page(self, source, url):
        page_url(source, url)
        path = self.directory / (hashlib.sha256(url.encode()).hexdigest() + '.json')
        with self.lock:
            if path.is_file() and time.time() - path.stat().st_mtime < 86400:
                try:
                    return json.loads(path.read_text(encoding='utf-8'))
                except (OSError, ValueError):
                    pass
            now = time.monotonic()
            if now < self.retry_after.get(source, 0):
                raise RemoteError(LABELS[source] + ' 暂不可用，请五分钟后重试或选择其他来源')
            # Serialize public page requests and leave at least one second per source.
            delay = max(0, self.next_request.get(source, 0) - now)
            if delay:
                time.sleep(min(delay, 1))
            try:
                raw = fetch(url, lambda u: page_url(source, u), 2 * 1024 * 1024)
                if source == 'avbase':
                    result = {'profile': avbase_profile(raw)}
                else:
                    profile = minnano_profile(raw)
                    results = minnano_results(raw) if not profile else []
                    if not profile and not results:
                        raise RemoteError('Minnano 未找到演员，或来源暂不可用')
                    result = {'profile': profile, 'results': results}
                temporary = path.with_suffix('.' + uuid.uuid4().hex + '.tmp')
                try:
                    # Persist only the small actor record, never filmographies or whole HTML pages.
                    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
                    os.replace(temporary, path)
                finally:
                    temporary.unlink(missing_ok=True)
                return result
            except ValueError as error:
                if getattr(error, 'status', None) != 404:
                    self.retry_after[source] = time.monotonic() + 300
                raise
            except (KeyError, TypeError, AttributeError):
                self.retry_after[source] = time.monotonic() + 300
                raise RemoteError(LABELS[source] + ' 人物页格式已变化，请选择其他来源') from None
            finally:
                self.next_request[source] = time.monotonic() + 1

    def search(self, source, query, fuzzy=False):
        results = {}
        # Keep a bulk miss bounded: original spelling and up to two converted forms.
        forms = name_forms(query)[:3]
        if len(forms) > 1:
            forms = [forms[1], forms[0], *forms[2:]]
        for form in forms:
            if source == 'avbase':
                url = 'https://www.avbase.net/talents/' + quote(form, safe='')
                try:
                    item = self.page(source, url)['profile']
                except RemoteError as error:
                    if error.status == 404:
                        continue
                    raise
                keys = {match_key(n) for n in item['aliases']}
                if match_key(query) in keys or (fuzzy and match_key(form) in keys):
                    results[item['id']] = item
                    break
            else:
                url = 'https://www.minnano-av.com/search_result.php?' + urlencode({'search_scope': 'actress', 'search_word': form})
                document = self.page(source, url)
                item = document['profile']
                if item:
                    results[item['id']] = item
                    break
                # Broad candidates are shown only after an explicit search, never auto-applied.
                for identity, label in document.get('results', [])[:4]:
                    if fuzzy or match_key(label) == match_key(query):
                        item = self.identity(source, identity)
                        results[item['id']] = item
                if results:
                    break
        return list(results.values())

    def identity(self, source, identity):
        if source == 'avbase' and isinstance(identity, str) and 0 < len(identity) <= 200 and '/' not in identity:
            result = self.page(source, 'https://www.avbase.net/talents/' + quote(identity, safe=''))['profile']
            if match_key(identity) in {match_key(n) for n in result['aliases']}:
                return result
        if source == 'minnano' and isinstance(identity, str) and re.fullmatch(r'[0-9]{1,12}', identity):
            result = self.page(source, 'https://www.minnano-av.com/actress' + identity + '.html')['profile']
            if result and result['id'] == identity:
                return result
        raise RemoteError('保存的演员匹配已失效，请重新搜索候选')

    def image(self, item):
        source = item['source']
        return fetch(item['image'], lambda u: image_url(source, u), 8 * 1024 * 1024)
