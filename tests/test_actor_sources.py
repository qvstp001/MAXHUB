"""Fictional identities and provider pages; no network or NAS dependencies."""
import base64
import json
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

import test_extras
from maxhub.actor_names import match_key, name_forms
from maxhub.actor_sources import ActorSources, avbase_profile, minnano_profile, minnano_results, image_url, page_url
from maxhub.remote import RemoteError
from maxhub.server import App


def avbase(name='架空結衣', aliases=()):
    actors = [dict(name=n, ruby='', image_url='') for n in aliases]
    primary = dict(name=name, ruby='かくうゆい', image_url='https://pics.dmm.co.jp/mono/actjpgs/synthetic.jpg')
    props = dict(talent=dict(id=1, primary=primary, actors=actors), works=[dict(name='不应导入')])
    return ('<html><script id="__NEXT_DATA__" type="application/json">' + json.dumps(dict(props=dict(pageProps=props))) + '</script></html>').encode()


def minnano(name='架空結衣', identity='123'):
    person = dict({'@type': 'Person'}, name=name, alternateName=['架空ゆい'], image=f'https://www.minnano-av.com/p_actress_125_125/1/{identity}.jpg')
    other = dict({'@type': 'Person'}, name='无关推荐演员', image='https://evil.example/no.jpg')
    return (f'<link rel="canonical" href="https://www.minnano-av.com/actress{identity}.html"><h1>{name}<span>かくうゆい</span></h1>'
            '<script type="application/ld+json">' + json.dumps([other, person]) + '</script>'
            '<div class="act-profile"><table><tr><th>別名：</th><td>虚构译名、架空結衣</td></tr></table></div>'
            '<aside><table><tr><th>別名</th><td>无关演员</td></tr></table></aside>').encode()


class SourceParsersTest(unittest.TestCase):
    def test_chinese_traditional_japanese_forms_without_phonetic_guesses(self):
        for group in [('三上悠亚', '三上悠亞', '三上悠亜'), ('樱空桃', '櫻空桃', '桜空桃'), ('吉泽明步', '吉澤明步', '吉沢明歩')]:
            self.assertEqual(len({match_key(n) for n in group}), 1)
            self.assertIn(group[-1], name_forms(group[0]))
        self.assertNotEqual(match_key('优'), match_key('ゆう'))
        self.assertIn('架空結衣', name_forms('演员甲（架空結衣）'))
        for value in ('', 'x'*201, 'actor\x00', 42):
            with self.assertRaises(ValueError): name_forms(value)

    def test_scoped_structured_parsers_exclude_recommendations_and_work_data(self):
        item = avbase_profile(avbase(aliases=['虚构译名']))
        self.assertEqual((item['label'], item['aliases']), ('架空結衣', ['架空結衣', 'かくうゆい', '虚构译名']))
        self.assertNotIn('works', item)
        item = minnano_profile(minnano())
        self.assertEqual(item['id'], '123')
        self.assertIn('虚构译名', item['aliases'])
        self.assertNotIn('无关演员', item['aliases'])
        self.assertNotIn('无关推荐演员', item['aliases'])
        results = '<aside><h2 class="ttl"><a href="/actress999.html">推荐演员</a></h2></aside><table class="tbllist actress"><tr><td><h2 class="ttl"><a href="/actress123.html">架空結衣</a></h2></td></tr></table>'
        self.assertEqual(minnano_results(results.encode()), [('123', '架空結衣')])
        with self.assertRaises(ValueError):
            minnano_profile(minnano().replace('架空結衣<span>'.encode(), '错误姓名<span>'.encode()))
        with self.assertRaises(ValueError): avbase_profile(b'<html>Challenge</html>')

    def test_url_allowlists_reject_arbitrary_redirects_and_artwork(self):
        for source, url in [('avbase', 'https://pics.dmm.co.jp/mono/actjpgs/a.jpg'),
                            ('minnano', 'https://www.minnano-av.com/p_actress_125_125/1/123.jpg')]:
            self.assertEqual(image_url(source, url), url)
        for url in ('http://pics.dmm.co.jp/mono/actjpgs/a.jpg', 'https://evil.example/mono/actjpgs/a.jpg',
                    'https://pics.dmm.co.jp/mono/movie/a.jpg', 'https://pics.dmm.co.jp/mono/actjpgs/../a.jpg',
                    'https://pics.dmm.co.jp:8443/mono/actjpgs/a.jpg', 'https://pics.dmm.co.jp/mono/actjpgs/a.jpg?redirect=evil'):
            with self.assertRaises(ValueError): image_url('avbase', url)
        for url in ('https://127.0.0.1/talents/a', 'https://www.avbase.net/talents/../a', 'https://www.avbase.net/works/a'):
            with self.assertRaises(ValueError): page_url('avbase', url)


class ActorMatchingTest(unittest.TestCase):
    setUp = test_extras.ExtrasTest.setUp
    tearDown = test_extras.ExtrasTest.tearDown
    request = test_extras.ExtrasTest.request
    wait_portraits = test_extras.ExtrasTest.wait_portraits

    def test_chinese_gfriends_aliases_ambiguous_and_fuzzy_need_confirmation(self):
        portraits = self.app.portraits
        index = {'架空結衣': 'synthetic/架空結衣.jpg', '虚构译名': 'synthetic/架空結衣.jpg'}
        with patch.object(portraits, 'index', return_value=index), patch('maxhub.portraits.fetch', return_value=self.image):
            result = portraits.acquire('演员甲', '架空结衣')
            self.assertEqual(result['portrait_source'], 'Gfriends')
            self.assertEqual(result['portrait_match']['label'], '架空結衣')
            self.assertEqual(portraits.acquire('演员乙', '虚构译名')['portrait_match']['label'], '架空結衣')
        index = {'架空結衣': 'synthetic/架空結衣.jpg', '架空结衣': 'synthetic/另一个演员.jpg'}
        portraits.forget('演员甲')
        with patch.object(portraits, 'index', return_value=index), patch('maxhub.portraits.fetch') as fetch:
            with self.assertRaisesRegex(ValueError, '多个演员'): portraits.acquire('演员甲', '架空结衣')
            self.assertEqual(len(portraits.search('演员甲', '架空结衣', 'gfriends')['results']), 2)
            with self.assertRaisesRegex(ValueError, '未匹配'): portraits.acquire('演员甲', '架空结伊')
            fuzzy = portraits.search('演员甲', '架空結衣x', 'gfriends')['results']
            self.assertTrue(fuzzy and all(not r['exact'] for r in fuzzy))
            bracketed = portraits.search('演员甲', '架空结衣（虚构艺名）', 'gfriends')['results']
            self.assertTrue(bracketed and all(not r['exact'] for r in bracketed))
            fetch.assert_not_called()

    def test_candidate_preview_selection_binding_restart_merge_and_forget(self):
        portraits = self.app.portraits
        item = avbase_profile(avbase(aliases=['虚构译名']))
        with patch.object(portraits.sources, 'search', return_value=[item]), patch('maxhub.actor_sources.fetch', return_value=self.image) as download:
            search = self.request('/api/portraits/search?' + urlencode(dict(name='演员乙', q='虚构译名', source='avbase')))
            self.assertEqual(search[0], 200)
            candidate = search[2]['results'][0]
            self.assertNotIn('image', candidate)
            self.assertEqual(self.request(candidate['preview'])[1]['Content-Type'], 'image/webp')
            self.assertEqual(self.request('/api/portraits', dict(name='演员甲', candidate=candidate['candidate']))[0], 400)
            result = self.request('/api/portraits', dict(name='演员乙', candidate=candidate['candidate']))
            self.assertEqual(result[0], 200)
            self.assertEqual(result[2]['portrait_source'], 'AVBase')
            self.assertEqual(download.call_count, 1)  # reuse the successfully decoded preview
            self.assertEqual(self.request('/api/portraits', dict(name='演员乙', candidate='a'*32))[0], 400)
            portraits.candidates[candidate['candidate']]['expires'] = 0
            self.assertEqual(self.request(candidate['preview'])[0], 400)
        restored = App(self.root/'data', [self.media])
        with patch.object(restored.portraits.sources, 'identity', return_value=item) as lookup, patch('maxhub.actor_sources.fetch', return_value=self.image):
            restored.portraits.acquire('演员乙', source='auto')
            lookup.assert_called_once_with('avbase', '架空結衣')
        self.app.store.actors.merge('演员甲', ['演员乙'])
        self.assertEqual(portraits.binding('演员甲')['query'], '虚构译名')
        self.assertIsNone(portraits.binding('演员乙'))
        thumb = portraits.decorate([dict(name='演员甲')])[0]['thumb']
        self.assertEqual(self.request('/api/portraits', dict(name='演员乙', forget=True))[0], 200)
        self.assertIsNone(portraits.binding('演员甲'))
        self.assertEqual(portraits.decorate([dict(name='演员甲')])[0]['thumb'], thumb)

    def test_auto_fallback_uses_gfriends_chinese_alias_and_preserves_custom(self):
        portraits = self.app.portraits
        item = avbase_profile(avbase())
        def search(source, query, **kwargs):
            return [item] if query == '架空結衣' else []
        with patch.object(portraits, 'index', return_value={'虚构译名':'synthetic/架空結衣.jpg'}), \
             patch('maxhub.portraits.fetch', side_effect=RemoteError('合成 Gfriends 图片故障')), \
             patch.object(portraits.sources, 'search', side_effect=search) as lookup, \
             patch('maxhub.actor_sources.fetch', return_value=self.image):
            result = portraits.acquire('演员甲', '虚构译名', source='auto')
            self.assertEqual(result['portrait_source'], 'AVBase')
            self.assertIn(unittest.mock.call('avbase', '架空結衣'), lookup.call_args_list)
        portraits.upload('演员甲', base64.b64encode(self.image).decode())
        with patch.object(portraits.sources, 'identity', side_effect=AssertionError('must skip custom')):
            portraits.start(['演员甲'], 'all', 'auto')
            self.assertEqual(self.wait_portraits()['skipped'], 1)

    def test_confirmed_match_failure_does_not_change_identity_or_custom_on_race(self):
        portraits = self.app.portraits
        item = avbase_profile(avbase())
        with patch.object(portraits.sources, 'search', return_value=[item]), patch('maxhub.actor_sources.fetch', return_value=self.image):
            portraits.acquire('演员甲', '架空结衣', source='avbase')
        with patch.object(portraits.sources, 'identity', side_effect=RemoteError('blocked')), patch.object(portraits, 'gfriends') as fallback:
            with self.assertRaisesRegex(ValueError, '已保存的匹配'): portraits.acquire('演员甲', source='auto')
            fallback.assert_not_called()
        def racing(item):
            portraits.upload('演员甲', base64.b64encode(self.image).decode())
            return self.image
        with patch.object(portraits.sources, 'identity', return_value=item), patch.object(portraits, 'download', side_effect=racing):
            with self.assertRaisesRegex(ValueError, '手动更新'): portraits.acquire('演员甲', batch=True, source='auto')
        self.assertEqual(portraits.decorate([dict(name='演员甲')])[0]['portrait_source'], 'custom')
        portraits.reset('演员甲')
        def forgetting(item):
            portraits.forget('演员甲')
            return self.image
        with patch.object(portraits.sources, 'identity', return_value=item), patch.object(portraits, 'download', side_effect=forgetting):
            with self.assertRaisesRegex(ValueError, '手动更新'): portraits.acquire('演员甲', batch=True, source='auto')
        self.assertIsNone(portraits.binding('演员甲'))
        self.assertNotIn('thumb', portraits.decorate([dict(name='演员甲')])[0])

    def test_public_pages_cache_backoff_and_404_form_fallback(self):
        sources = ActorSources(self.app.portraits.directory)
        url = 'https://www.avbase.net/talents/' + 'fictional'
        with patch('maxhub.actor_sources.fetch', return_value=avbase()) as fetch:
            self.assertEqual(sources.page('avbase', url), sources.page('avbase', url))
            fetch.assert_called_once()
        with patch('maxhub.actor_sources.fetch', side_effect=RemoteError('blocked', status=403)) as fetch:
            for _ in range(2):
                with self.assertRaises(ValueError): sources.page('avbase', url+'2')
            fetch.assert_called_once()
        sources.retry_after.clear()
        sources.next_request.clear()
        with patch('maxhub.actor_sources.fetch', side_effect=[RemoteError('not found', status=404), avbase('架空结衣')]), patch('maxhub.actor_sources.time.sleep'):
            self.assertEqual(sources.search('avbase', '架空结衣')[0]['label'], '架空结衣')
        with patch('maxhub.actor_sources.fetch', side_effect=RemoteError('blocked', status=403)):
            result = self.request('/api/portraits/search?' + urlencode(dict(name='演员甲', q='虚构译名', source='minnano')))
            self.assertEqual(result[0], 200)
            self.assertEqual(result[2]['results'], [])
            self.assertEqual(result[2]['errors'][0]['source'], 'Minnano')
        self.assertEqual(self.request('/api/portraits/job', dict(source='unknown'))[0], 400)
