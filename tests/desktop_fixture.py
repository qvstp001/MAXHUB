"""独立的桌面交互测试服务，仅使用虚构媒体，监听本机 18099。"""
import os
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from maxhub.server import App, make_server


def synthetic_art(media):
    """Geometric fictional artwork to make aspect ratios and layout visible."""
    for file, size in (('poster.png', (600, 900)), ('fanart.jpg', (1440, 900))):
        image = Image.new('RGB', size)
        draw = ImageDraw.Draw(image)
        w, h = size
        for y in range(h):
            draw.line((0, y, w, y), fill=(20 + y*20//h, 38 + y*30//h, 51 + y*34//h))
        draw.ellipse((w*.42, h*.14, w*1.02, h*.14+w*.6), fill='#a9b7aa')
        draw.polygon([(0,h*.8),(w*.4,h*.4),(w*.75,h),(0,h)], fill='#48666b')
        draw.polygon([(w*.2,h),(w*.82,h*.48),(w*1.2,h)], fill='#253c47')
        font = ImageFont.load_default(size=round(w*.025))
        title = ImageFont.load_default(size=round(w*.067))
        draw.text((w*.07,h*.075), 'MAXHUB  /  LOCAL COLLECTION', font=font, fill='#dde4de')
        draw.text((w*.07,h*.71), 'THE QUIET\nCOLLECTION', font=title, fill='#f3eee4', spacing=4)
        image.save(media/file)
    avatar = Image.new('RGB', (160,160), '#dce4df')
    draw = ImageDraw.Draw(avatar)
    draw.ellipse((54,28,106,80), fill='#7a9086')
    draw.ellipse((29,85,131,190), fill='#7a9086')
    avatar.save(media/'actor.png')


def main():
    fixture_name = os.getenv('MAXHUB_FIXTURE_NAME', 'desktop-profiles')
    if not fixture_name or any(c in fixture_name for c in '/\\:') or fixture_name in ('.', '..'):
        raise ValueError('Invalid fixture name')
    root = Path(__file__).resolve().parent.parent / '.test-data' / fixture_name
    media = root / 'media'
    media.mkdir(parents=True, exist_ok=True)
    synthetic_art(media)
    for name in ('sample-1.png', 'sample-2.png'):
        (media / name).write_bytes((media / 'fanart.jpg').read_bytes())
    for i in range(80):
        studio = '厂商甲' if i % 4 < 2 else '厂商乙'
        folder = media / studio
        if i >= 40:
            folder = folder / '子目录'
        folder.mkdir(parents=True, exist_ok=True)
        code = f'DESK-{i:03}'
        parts = [f'{code}-CD1', f'{code}-CD2'] if i == 0 else [code]
        for part in parts:
            (folder / f'{part}.strm').write_text(f'https://example.test/unused/{part}.mp4', encoding='utf-8')
        image = os.path.relpath(media / 'poster.png', folder).replace('\\', '/')
        cover = os.path.relpath(media / 'fanart.jpg', folder).replace('\\', '/')
        avatar = os.path.relpath(media / 'actor.png', folder).replace('\\', '/')
        sample = os.path.relpath(media / 'sample-1.png', folder).replace('\\', '/')
        sample2 = os.path.relpath(media / 'sample-2.png', folder).replace('\\', '/')
        tags = '<tag>剧情</tag>' if i % 2 == 0 else ''
        tags += '<tag>收藏</tag>' if i % 3 == 0 else ''
        (folder / f'{code}.nfo').write_text(f'<movie><num>{code}</num><title>桌面测试影片 {i:03}</title>'
            f'<originaltitle>Desktop fixture {i:03}</originaltitle><premiered>{2020+i%5}-06-12</premiered>'
            f'<runtime>120</runtime><rating>7.5</rating><director>示例导演</director><plot>本地虚构测试资料。</plot>'
            f'<studio>{studio}</studio><actor><name>{"演员甲" if i%2==0 else "演员乙"}</name>'
            f'<role>出演</role><thumb>{avatar}</thumb></actor><fanart><thumb>{cover}</thumb></fanart>'
            f'<sample>{sample}</sample><sample>{sample2}</sample>'
            f'<tag>共有</tag>{tags}<thumb aspect="poster">{image}</thumb></movie>', encoding='utf-8')
    app = App(root / 'data', [media], 'http://127.0.0.1:18099')
    if os.getenv('MAXHUB_FIXTURE_PORTRAITS') == '1':
        import json
        # Explicit fictional transport for candidate/preview/persistent binding browser tests.
        app.portraits.directory.joinpath('index.json').write_text(json.dumps({
            '架空結衣': 'synthetic/架空結衣.jpg', '虚构译名': 'synthetic/架空結衣.jpg'}), encoding='utf-8')
        item = dict(source='avbase', id='架空結衣', label='架空結衣', aliases=['架空結衣', '虚构译名'],
                    image='https://pics.dmm.co.jp/mono/actjpgs/synthetic.jpg')
        app.portraits.sources.search = lambda source, query, **kwargs: [dict(item)] if source == 'avbase' else []
        app.portraits.sources.identity = lambda source, identity: dict(item)
        app.portraits.download = lambda item: media.joinpath('actor.png').read_bytes()
    app.scanner.lock.acquire()
    app.scanner.run(force=True)
    if app.scanner.status['errors']:
        raise RuntimeError(app.scanner.status['errors'])
    server = make_server(app, '127.0.0.1', int(os.getenv('MAXHUB_FIXTURE_PORT', '18099')))
    app.store.put({'public_url': f'http://127.0.0.1:{server.server_port}'})
    print(f'Desktop fixture ready: http://127.0.0.1:{server.server_port}', flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
