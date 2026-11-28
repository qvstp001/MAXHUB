import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from maxhub import __main__, healthcheck
from maxhub.server import App


class MediaSourcesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.data = self.root / 'data'
        self.media = self.root / 'media'
        self.media.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def test_fresh_library_has_no_sources_or_startup_scan(self):
        app = App(self.data)
        self.assertEqual(app.settings()['roots'], [])
        self.assertEqual(app.settings()['public_url'], 'http://localhost:8099')
        stop = Mock()
        stop.wait.return_value = True
        with patch.object(app.scanner, 'start') as start:
            app.schedule(stop)
            start.assert_not_called()
        self.assertIsNone(app.store.get('last_scan'))

    def test_service_and_healthcheck_default_to_port_8099(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(__main__, 'App') as app, \
                patch.object(__main__, 'make_server') as server, patch.object(__main__.threading, 'Thread'):
            __main__.main()
            self.assertEqual(app.call_args.args[1], [])
            self.assertEqual(server.call_args.args[2], 8099)
        with patch.dict(os.environ, {}, clear=True), patch.object(healthcheck.http.client, 'HTTPConnection') as connection:
            connection.return_value.getresponse.return_value.status = 200
            self.assertEqual(healthcheck.main(), 0)
            self.assertEqual(connection.call_args.args, ('127.0.0.1', 8099))

    def test_sources_can_be_added_deduplicated_removed_and_restored(self):
        app = App(self.data)
        app.save_settings({'roots': [str(self.media), str(self.media / '.') ]})
        self.assertEqual(app.settings()['roots'], [str(self.media)])
        restored = App(self.data, [self.root / 'ignored-environment-source'])
        self.assertEqual(restored.settings()['roots'], [str(self.media)])
        restored.save_settings({'roots': []})
        self.assertEqual(App(self.data, [self.media]).settings()['roots'], [])

    def test_environment_only_initializes_sources_once(self):
        app = App(self.data, [self.media])
        self.assertEqual(app.settings()['roots'], [str(self.media)])
        self.assertEqual(App(self.data).settings()['roots'], [str(self.media)])

    def test_source_validation_rejects_invalid_shapes_and_paths(self):
        app = App(self.data)
        for roots in ('/media', [None], [''], ['relative/path'], [str(self.root / 'missing')], ['/x'] * 33):
            with self.subTest(roots=roots), self.assertRaises(ValueError):
                app.save_settings({'roots': roots})
            self.assertEqual(app.settings()['roots'], [])

    def test_unreadable_source_rejects_the_whole_update_without_changing_settings(self):
        app = App(self.data)
        with patch('maxhub.server.os.scandir', side_effect=PermissionError(13, 'Permission denied', str(self.media))):
            with self.assertRaisesRegex(ValueError, '读取和目录遍历权限'):
                app.save_settings({'roots': [str(self.media)], 'public_url': 'http://example.test:8099'})
        self.assertEqual(app.settings()['roots'], [])
        self.assertEqual(app.settings()['public_url'], 'http://localhost:8099')

    def test_source_changes_are_rejected_during_a_scan(self):
        app = App(self.data, [self.media])
        with app.scanner.lock:
            with self.assertRaisesRegex(ValueError, '扫描正在进行'):
                app.save_settings({'roots': []})
        self.assertEqual(app.settings()['roots'], [str(self.media)])

    def test_removing_sources_clears_the_previous_source_error(self):
        app = App(self.data, [self.media])
        app.scanner.error(self.media, PermissionError(13, 'Permission denied'))
        app.store.put({'last_scan': app.scanner.status})
        app.save_settings({'roots': []})
        self.assertEqual(app.scanner.status['errors'], [])
        self.assertEqual(app.store.get('last_scan')['errors'], [])
