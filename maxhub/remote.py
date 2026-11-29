"""Bounded HTTPS reads for explicitly selected portrait/subtitle providers."""
import gzip
import io
import threading
import time
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class RemoteError(ValueError):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


WORKERS = threading.BoundedSemaphore(3)


def https_url(url, hosts):
    try:
        parsed = urlsplit(url)
        valid = parsed.port in (None, 443)
    except ValueError:
        valid = False
    if not valid or parsed.scheme != 'https' or parsed.hostname not in hosts or parsed.username or parsed.password \
            or parsed.fragment or any(ord(c) < 33 for c in url):
        raise RemoteError('远程地址不受支持')
    return url


def fetch(url, validate, maximum=4 * 1024 * 1024):
    """Validate every redirect; bound compressed/decompressed bytes and total time."""
    if not WORKERS.acquire(timeout=.5):
        raise RemoteError('远程请求较多，请稍后重试')
    deadline = time.monotonic() + 20
    try:
        opener = build_opener(NoRedirect())
        for _ in range(4):
            url = validate(url)
            request = Request(url, headers={'User-Agent': 'Mozilla/5.0 MAXHUB', 'Accept-Encoding': 'gzip'})
            try:
                response = opener.open(request, timeout=8)
            except HTTPError as error:
                if error.code in (301, 302, 303, 307, 308):
                    location = error.headers.get('Location', '')
                    error.close()
                    url = urljoin(url, location)
                    continue
                error.close()
                message = (f'来源限制访问（HTTP {error.code}），请稍后重试或切换来源' if error.code in (403, 429)
                           else '来源页面不存在（HTTP 404）' if error.code == 404 else '来源暂不可用，请稍后重试')
                raise RemoteError(message, status=error.code) from None
            with response:
                data = bytearray()
                read = getattr(response, 'read1', response.read)
                while True:
                    if time.monotonic() > deadline:
                        raise RemoteError('来源响应超时，请稍后重试')
                    chunk = read(min(65536, maximum + 1 - len(data)))
                    if not chunk:
                        break
                    data.extend(chunk)
                    if len(data) > maximum:
                        raise RemoteError('远程文件过大')
                if response.headers.get('Content-Encoding', '').lower() == 'gzip':
                    with gzip.GzipFile(fileobj=io.BytesIO(data)) as zipped:
                        data = zipped.read(maximum + 1)
                    if len(data) > maximum:
                        raise RemoteError('远程文件过大')
                return bytes(data)
        raise RemoteError('来源跳转次数过多')
    except (URLError, OSError, TimeoutError, EOFError, HTTPException):
        raise RemoteError('来源暂时无法连接，请稍后重试') from None
    finally:
        WORKERS.release()
