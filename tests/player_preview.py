"""Native-player acceptance preview, synthetic video only, bound to loopback."""
import base64
import json
import os
from pathlib import Path
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from maxhub.server import App, make_server
from desktop_fixture import synthetic_art


def main():
    project = Path(__file__).resolve().parent.parent
    text = (project / 'tests/synthetic-controls-video.cjs').read_text(encoding='utf-8')
    clip = base64.b64decode(json.loads(text.split('Buffer.from(', 1)[1].split(",'base64')", 1)[0]))
    root = project / '.test-data' / 'native-player-preview-v2'
    media = root / 'media'
    media.mkdir(parents=True, exist_ok=True)
    synthetic_art(media)

    class Cloud(BaseHTTPRequestHandler):
        def do_GET(self):
            match = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
            start = int(match[1]) if match else 0
            end = min(int(match[2]), len(clip)-1) if match and match[2] else len(clip)-1
            if start > end:
                self.send_error(416)
                return
            self.send_response(206 if match else 200)
            self.send_header('Content-Type', 'video/mp4')
            self.send_header('Accept-Ranges', 'bytes')
            self.send_header('Content-Length', str(end-start+1))
            if match:
                self.send_header('Content-Range', f'bytes {start}-{end}/{len(clip)}')
            self.end_headers()
            try:
                self.wfile.write(clip[start:end+1])
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def log_message(self, *args):
            pass

    cloud = ThreadingHTTPServer(('127.0.0.1', 0), Cloud)

    class Gateway(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(302)
            self.send_header('Location', f'http://127.0.0.1:{cloud.server_port}/synthetic.mp4')
            self.send_header('Content-Length', '0')
            self.end_headers()

        def log_message(self, *args):
            pass

    gateway = ThreadingHTTPServer(('127.0.0.1', 0), Gateway)
    for part in ('1', '2'):
        (media / f'PLAY-001-CD{part}.strm').write_text(f'http://127.0.0.1:{gateway.server_port}/synthetic-{part}.mp4', encoding='utf-8')
    (media / 'PLAY-001.nfo').write_text('<movie><num>PLAY-001</num><title>播放器交互预览</title><premiered>2020-06-12</premiered><rating>7.5</rating><studio>虚构工作室</studio><director>示例导演</director><actor><name>示例演员</name><role>出演</role><thumb>actor.png</thumb></actor><tag>虚构预览</tag><plot>虚构图形与静音视频。可测试暂停、拖动、前后10秒、倍速、音量、画中画与全屏。</plot><runtime>1</runtime><thumb aspect="poster">poster.png</thumb><fanart><thumb>fanart.jpg</thumb></fanart></movie>', encoding='utf-8')
    port = int(os.getenv('MAXHUB_PLAYER_PREVIEW_PORT', '18098'))
    app = App(root / 'data', [media], f'http://127.0.0.1:{port}')
    app.scanner.start()
    while app.scanner.status['running']:
        time.sleep(.01)
    server = make_server(app, '127.0.0.1', port)
    app.store.put({'public_url': f'http://127.0.0.1:{server.server_port}'})
    for service in (cloud, gateway):
        threading.Thread(target=service.serve_forever, daemon=True).start()
    print(f'Native player preview: http://127.0.0.1:{server.server_port}', flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        for service in (gateway, cloud):
            service.shutdown()
            service.server_close()


if __name__ == '__main__':
    main()
