"""Synthetic portrait/subtitle providers: never connect to NAS or public services."""
import gzip
import hashlib
import http.client
import io
import json
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode

from PIL import Image

from maxhub.server import App, make_server
from maxhub import remote
from maxhub.portraits import BASE, name_key, provider_url
from maxhub.subtitles import CAT, XUNLEI, cat_url, xunlei_url, encode_id, matches
from maxhub.texttracks import to_webvtt

SRT = '1\n00:00:01,000 --> 00:00:03,500\n合成字幕\n'.encode()
DOWNLOAD = 'https://subtitle.v.geilijiasu.com/ab/cd/' + 'a'*40 + '.srt'


class ExtrasTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.media = self.root / 'media'
        self.media.mkdir()
        (self.media / 'DEMO-001.strm').write_text('https://example.test/not-requested.mp4')
        (self.media / 'DEMO-001-CD2.strm').write_text('https://example.test/not-requested-2.mp4')
        (self.media / 'DEMO-001.nfo').write_text('<movie><num>DEMO-001</num><title>合成影片</title><actor><name>演员甲</name></actor><actor><name>演员乙</name><thumb>local.jpg</thumb></actor></movie>', encoding='utf-8')
        output = io.BytesIO()
        Image.new('RGB', (40, 60), 'blue').save(output, 'JPEG')
        self.image = output.getvalue()
        (self.media / 'local.jpg').write_bytes(self.image)
        self.app = App(self.root / 'data', [self.media])
        self.app.scanner.lock.acquire()
        self.app.scanner.run()
        self.movie = self.app.store.movies()[0]
        self.resource = self.movie['resources'][0]['id']
        self.server = make_server(self.app, '127.0.0.1', 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def request(self, path, body=None, headers=None):
        client = http.client.HTTPConnection('127.0.0.1', self.server.server_port)
        client.request('POST' if body is not None else 'GET', path, None if body is None else json.dumps(body),
                       {'Content-Type': 'application/json', **(headers or {})})
        response = client.getresponse()
        raw = response.read()
        result = response.status, dict(response.getheaders()), json.loads(raw) if 'json' in response.getheader('Content-Type', '') else raw
        client.close()
        return result

    def provider(self, url, validate, maximum=None):
        validate(url)
        if url.startswith(XUNLEI):
            return json.dumps({'code': 0, 'data': [{'name': 'DEMO-001 合成字幕', 'url': DOWNLOAD, 'languages': ['简体中文']},
                {'name': 'DEMO-1001 错误匹配', 'url': DOWNLOAD.replace('ab/cd', 'ac/cd')},
                {'name': 'DEMO-001 非法地址', 'url': 'http://127.0.0.1/secret.srt'}]}).encode()
        if '/index.php?' in url:
            return '<table class="sub-table"><tr><td><a href="/subs/100/DEMO-001.html">DEMO-001 &amp; 合成字幕</a></td></tr><tr><td><a href="/subs/100/DEMO-1001.html">DEMO-1001</a></td></tr></table>'.encode()
        if url.endswith('.html'):
            return '<a href="DEMO-001 synthetic-zh-CN.srt">中文</a><a href="/subs/100/DEMO-001-en.srt">English</a><a href="https://evil.example/DEMO-001-zh-TW.srt">wrong</a>'.encode()
        return SRT

    def test_portraits_alias_quality_cache_reset_and_all_public_views(self):
        tree = {'Content': {'low': {'演员甲.jpg': 'low.jpg'}, 'high': {'演员甲.jpg': 'high.jpg', '別名.jpg': 'high.jpg'}}}
        calls = []
        def get(url, validate, maximum):
            calls.append(validate(url))
            return json.dumps(tree).encode() if url.endswith('Filetree.json') else self.image
        before = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in self.media.iterdir()}
        key = self.app.store.get('signing_key')
        with patch('maxhub.portraits.fetch', side_effect=get):
            result = self.request('/api/portraits', {'name': '演员甲', 'query': '別名'})
            self.assertEqual(result[0], 200)
            thumb = result[2]['thumb']
            self.assertEqual(calls[-1], BASE + 'Content/high/high.jpg')
            self.assertEqual(self.app.portraits.index()[name_key('演员甲')], 'high/high.jpg')
            self.assertEqual(sum(url.endswith('Filetree.json') for url in calls), 1)
            image = self.request(thumb)
            self.assertEqual(image[0], 200)
            self.assertEqual(image[1]['Content-Type'], 'image/webp')
            self.request('/api/favorites/actors', {'name': '演员甲', 'favorite': True})
            self.assertEqual(self.request('/api/favorites/actors')[2]['items'][0]['thumb'], thumb)
            self.assertEqual(self.request('/api/entities?'+urlencode({'kind':'actor','name':'演员甲'}))[2]['thumb'], thumb)
            self.assertEqual(next(r for r in self.request('/api/facets?kind=actor')[2]['items'] if r['name']=='演员甲')['thumb'], thumb)
            self.assertEqual(self.request('/api/movies/'+self.movie['id'])[2]['actors'][0]['thumb'], thumb)
            restored = App(self.root / 'data', [self.media])
            self.assertEqual(restored.portraits.decorate([{'name':'演员甲'}])[0]['thumb'], thumb)
            self.assertEqual(self.request('/api/portraits', {'name':'演员甲','reset':True})[0], 200)
            self.assertIsNone(self.request('/api/entities?'+urlencode({'kind':'actor','name':'演员甲'}))[2]['thumb'])
        self.assertEqual(self.app.store.get('signing_key'), key)
        self.assertEqual(before, {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in self.media.iterdir()})
        self.assertEqual(self.request('/api/portraits', {'name':'not-in-library'})[0], 400)

    def test_missing_portrait_job_skips_local_images_and_does_not_start_itself(self):
        self.assertFalse(self.app.portraits.status['running'])
        index = self.app.portraits.directory / 'index.json'
        index.write_text(json.dumps({name_key('演员甲'):'synthetic/photo.jpg'}))
        with patch('maxhub.portraits.fetch', return_value=self.image) as get:
            self.assertEqual(self.request('/api/portraits/job', {})[0], 200)
            deadline = time.monotonic() + 3
            while self.app.portraits.status['running'] and time.monotonic() < deadline:
                time.sleep(.01)
            self.assertFalse(self.app.portraits.status['running'])
            self.assertEqual(self.app.portraits.status['updated'], 1)
            self.assertEqual(get.call_count, 1)

    def test_both_subtitle_providers_and_persistent_resource_selection(self):
        endpoint = '/api/movies/'+self.movie['id']+'/subtitles'
        before = (self.media / 'DEMO-001.strm').read_bytes()
        with patch('maxhub.subtitles.fetch', side_effect=self.provider):
            for source in ('xunlei','subtitlecat'):
                search = self.request('/api/subtitles/search?'+urlencode({'source':source,'q':'DEMO-001'}))
                self.assertEqual(search[0], 200)
                self.assertEqual(len(search[2]['results']), 1)
                result = search[2]['results'][0]
                files = self.request('/api/subtitles/files?'+urlencode({'source':source,'id':result['id']}))[2]['files']
                self.assertNotIn('url', files[0])
                with patch.object(self.app, 'source', side_effect=AssertionError('must not read video/STRM target')):
                    status, _, selected = self.request(endpoint, {'resource_id':self.resource,'source':source,'id':result['id'],'index':0,'delay':1.5})
                self.assertEqual(status, 200)
                self.assertEqual(selected['delay'], 1.5)
                track = next(r for r in selected['items'] if r['id']==selected['selected'])
                self.assertIn(b'WEBVTT', self.request(track['url'])[2])
                self.assertEqual(self.request(track['download'])[2], SRT)
                self.assertIn('attachment', self.request(track['download'])[1]['Content-Disposition'])
                self.assertEqual(App(self.root/'data',[self.media]).subtitles.tracks(self.resource)['selected'], track['id'])
        other = self.movie['resources'][1]['id']
        self.assertEqual(self.request(endpoint, {'resource_id':other,'saved_id':track['id']})[0], 400)
        self.assertEqual(self.request(endpoint, {'resource_id':self.resource,'off':True})[2]['selected'], None)
        self.assertEqual(self.request(endpoint+'?resource_id=invalid')[0], 404)
        self.assertEqual(before, (self.media/'DEMO-001.strm').read_bytes())
        self.assertIsNone(self.app.store.movie(self.movie['id'])['last_played'])

    def test_subtitle_validation_and_origin_boundaries(self):
        with patch('maxhub.subtitles.fetch', side_effect=self.provider) as get:
            for q in ('x','x'*201):
                self.assertEqual(self.request('/api/subtitles/search?'+urlencode({'q':q}))[0],400)
            self.assertEqual(get.call_count,0)
            self.assertEqual(self.request('/api/subtitles/search?q=DEMO-001&source=bad')[0],400)
            evil = encode_id(dict(url='https://127.0.0.1/private.srt',title='synthetic',language='中文'))
            self.assertEqual(self.request('/api/subtitles/files?'+urlencode({'source':'xunlei','id':evil}))[0],400)
            self.assertEqual(self.request('/api/portraits', {'name':'演员甲'}, {'Origin':'https://evil.example'})[0],403)
            self.assertEqual(self.request('/api/portraits/job', {'unknown':True})[0],400)
            self.assertEqual(self.request('/api/movies/'+self.movie['id']+'/subtitles', {'resource_id':self.resource,'saved_id':[]})[0],400)
        self.assertFalse(matches('DEMO-1001','DEMO-001'))
        self.assertTrue(matches('a demo_001 subtitle','DEMO-001'))
        self.assertTrue(matches('FC2-123456 subtitle','FC2-PPV-123456'))
        self.assertFalse(matches('FC2-PPV-1123456 subtitle','FC2-PPV-123456'))
        for validator,url in ((cat_url,'https://evil.example/subs/1/a.html'),(cat_url,CAT+'/subs/1/../a.srt'),
                              (xunlei_url,DOWNLOAD+'?redirect=evil'),(provider_url,BASE+'../private')):
            with self.assertRaises(ValueError):validator(url)

    def test_late_subtitle_download_does_not_undo_a_newer_off_selection(self):
        started, finish = threading.Event(), threading.Event()
        def slow(*args, **kwargs):
            started.set()
            finish.wait(3)
            return SRT
        identity = encode_id(dict(url=DOWNLOAD, title='DEMO-001', language='中文'))
        with patch('maxhub.subtitles.fetch', side_effect=slow), ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.app.subtitles.select, self.resource, {'source':'xunlei','id':identity,'index':0})
            self.assertTrue(started.wait(2))
            self.app.subtitles.select(self.resource, {'off':True})
            finish.set()
            self.assertIsNone(pending.result(3)['selected'])
        self.assertIsNone(self.app.subtitles.tracks(self.resource)['selected'])
        self.assertEqual(self.app.subtitles.selections, {})


class RemoteAndConversionTest(unittest.TestCase):
    def test_bounded_fetch_blocks_redirects_and_compressed_expansion(self):
        validate=lambda u:remote.https_url(u,{'source.example'})
        opener=unittest.mock.Mock()
        opener.open.side_effect=HTTPError('https://source.example/a',302,'redirect',{'Location':'http://127.0.0.1/private'},None)
        with patch('maxhub.remote.build_opener',return_value=opener):
            with self.assertRaises(ValueError):remote.fetch('https://source.example/a',validate,64)
        self.assertEqual(opener.open.call_count,1)
        for data,headers in ((b'x'*65,{}),(gzip.compress(b'x'*200),{'Content-Encoding':'gzip'})):
            response=io.BytesIO(data);response.headers=headers
            opener.open.side_effect=None;opener.open.return_value=response
            with patch('maxhub.remote.build_opener',return_value=opener):
                with self.assertRaisesRegex(ValueError,'过大'):remote.fetch('https://source.example/a',validate,64)

    def test_encodings_and_ass_srt_vtt_conversion(self):
        for raw in (SRT,SRT.decode().encode('utf-16'),SRT.decode().encode('gbk')):
            self.assertIn('00:00:01.000 --> 00:00:03.500\n合成字幕',to_webvtt(raw,'srt'))
        ass=b'[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:01.00,0:00:03.00,{\\b1}Synthetic\\Nsubtitle\n'
        self.assertIn('Synthetic\nsubtitle',to_webvtt(ass,'ass'))
        self.assertTrue(to_webvtt(b'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nText','vtt').startswith('WEBVTT'))
