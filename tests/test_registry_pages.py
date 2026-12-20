"""Exercise the canonical registry through both installed entry points."""
import json
import pathlib
import runpy
import unittest
from unittest.mock import Mock, patch

ROOT = pathlib.Path(__file__).resolve().parents[1] / 'ops'
cleanup = runpy.run_path(str(ROOT / 'cleanup-stale-runners.py'))
recover = runpy.run_path(str(ROOT / 'actions-runner/recover-offline-listener.py'))
prefix = cleanup['PREFIX']


def runner(i, **updates):
    return dict({'id': i, 'name': prefix + str(i), 'busy': False, 'status': 'offline'}, **updates)


def page(start, stop, total=101):
    return {'total_count': total, 'runners': [runner(i) for i in range(start, stop + 1)]}


class RegistryTests(unittest.TestCase):
    def test_full_pages_and_short_tail(self):
        read = Mock(side_effect=[page(1, 100, 201), page(101, 200, 201), page(201, 201, 201)])
        records = cleanup['registry'](read)['runners']
        self.assertEqual(list(range(1, 202)), [row['id'] for row in records])
        self.assertEqual([cleanup['REPO'] + '?per_page=100' + s for s in ('', '&page=2', '&page=3')],
                         [call.args[0] for call in read.call_args_list])

    def test_exact_multiple_requests_no_empty_page(self):
        read = Mock(side_effect=[page(1, 100, 200), page(101, 200, 200)])
        self.assertEqual(200, len(cleanup['registry'](read)['runners']))
        self.assertEqual(2, read.call_count)

    def test_inconsistent_pages_abort_without_cleanup(self):
        for tail in (page(100, 100), page(101, 102, 102), page(102, 101), page(101, 102),
                     {'runners': [runner(101, busy=None)], 'total_count': 101},
                     {'runners': [runner(True)], 'total_count': 101},
                     {'runners': [runner(101, status='unknown')], 'total_count': 101}):
            with self.subTest(tail=tail), patch.dict(cleanup['cleanup'].__globals__,
                    get=Mock(side_effect=[page(1, 100), tail]), apply_one=Mock()) as g:
                with self.assertRaises(RuntimeError):
                    cleanup['cleanup'](10000, 5, 3600, True)
                g['apply_one'].assert_not_called()

    def test_online_or_busy_on_last_page_prevents_recovery(self):
        for status in (dict(status='online'), dict(busy=True)):
            tail = {'total_count': 101, 'runners': [runner(101, **status)]}
            run = Mock(side_effect=[json.dumps(page(1, 100)), json.dumps(tail)])
            with patch.dict(recover['main'].__globals__, run=run):
                recover['main']()
            self.assertEqual(2, run.call_count)
            self.assertTrue(all(c.args[:2] == ('gh', 'api') for c in run.call_args_list))

    def test_changed_container_blocks_restart_after_final_registry(self):
        state = {'Running': True, 'StartedAt': '2020-01-01T00:00:00Z'}
        run = Mock(return_value=json.dumps(page(1, 0, 0)))
        with patch.dict(recover['main'].__globals__, run=run,
                        container_state=Mock(side_effect=[state, dict(state, StartedAt='2021-01-01T00:00:00Z')]),
                        has_worker=Mock(return_value=False)), patch('time.sleep'):
            recover['main']()
        self.assertTrue(all(c.args[:2] == ('gh', 'api') for c in run.call_args_list))

    def test_busy_on_final_snapshot_or_late_worker_blocks_restart(self):
        state = {'Running': True, 'StartedAt': '2020-01-01T00:00:00Z'}
        for busy in (False, True):
            data = page(1, 1, 1)
            data['runners'][0]['busy'] = busy
            run = Mock(side_effect=[json.dumps(page(1, 0, 0)), json.dumps(data)])
            with patch.dict(recover['main'].__globals__, run=run,
                            container_state=Mock(return_value=state),
                            has_worker=Mock(side_effect=[False, True])), patch('time.sleep'):
                recover['main']()
            self.assertEqual(2, run.call_count)
            self.assertTrue(all(c.args[:2] == ('gh', 'api') for c in run.call_args_list))

    def test_idle_offline_listener_recovers_once_after_complete_readbacks(self):
        state = {'Running': True, 'StartedAt': '2020-01-01T00:00:00Z'}
        run = Mock(side_effect=[json.dumps(page(1, 100)), json.dumps(page(101, 101))] * 2 + [''])
        with patch.dict(recover['main'].__globals__, run=run,
                        container_state=Mock(return_value=state),
                        has_worker=Mock(return_value=False)), patch('time.sleep'):
            recover['main']()
        self.assertEqual(5, run.call_count)
        self.assertTrue(all(c.args[:2] == ('gh', 'api') for c in run.call_args_list[:4]))
        run.assert_called_with('systemctl', '--user', 'restart', 'poststeward-showcase-runner.service', timeout=35)
