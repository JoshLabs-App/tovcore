"""Data-safety regression checks; no real model, git mutation, or deployment."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import complete_local_tags as job


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.cache = self.root / 'cache'
        (self.root / 'data').mkdir()
        (self.root / 'web').mkdir()
        self.file = self.root / 'data/song-focus.json'
        self.file.write_text(json.dumps({'focus': {'old': 'god'}}))
        self.song = {'id': 'new', 'meta': {'title': 'Prayer'}, 'lyrics': 'Lord hear my prayer'}
        self.patches = [patch.object(job, 'ROOT', self.root), patch.object(job, 'CACHE', self.cache)]
        for p in self.patches:
            p.start()
        self.result = {'focus': 'dialog', 'to': 'god', 'about': 'us', 'reason': '向神祈求',
                       'evidence': 'Lord hear my prayer', 'input_hash': job.key('focus', self.song)}
        job.save(job.result_path('focus', self.song), self.result)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        self.tmp.cleanup()

    def test_fabricated_evidence_rejected(self):
        with self.assertRaises(AssertionError):
            job.validate('focus', {**self.result, 'evidence': 'invented lyric'}, self.song)

    def test_changed_lyrics_invalidate_result(self):
        with self.assertRaises(AssertionError):
            job.validate('focus', self.result, {**self.song, 'lyrics': 'different text'})

    def test_children_without_metadata_stays_unclassified(self):
        response = {'message': {'content': json.dumps({'styles': ['children'], 'reason': '歌词简单', 'evidence_index': 2})}}
        with patch.object(job, 'wait_for_idle'), patch.object(job, 'request', return_value=response):
            result = job.ask('style', self.song)
        self.assertEqual(result['styles'], [])
        self.assertEqual(result['rejected_without_metadata'], ['children'])

    def test_repeated_malformed_output_does_not_invent_label(self):
        with patch.object(job, 'wait_for_idle'), patch.object(job, 'request', return_value={'message': {'content': '{}'}}):
            result = job.ask('focus', self.song)
        self.assertEqual(result['status'], 'abstained')
        self.assertIsNone(result['focus'])

    def test_other_tasks_dirty_export_blocks_publication(self):
        before = self.file.read_bytes()
        with patch.object(job.subprocess, 'run', return_value=SimpleNamespace(returncode=1)):
            with self.assertRaises(AssertionError):
                job.publish('focus', [self.song])
        self.assertEqual(before, self.file.read_bytes())

    def test_failed_tests_preserve_old_labels_and_never_deploy(self):
        commands = []
        def run(cmd, **kwargs):
            commands.append(cmd)
            if cmd == ['npm', 'test']:
                raise RuntimeError('test failure')
            return SimpleNamespace(returncode=0)
        with patch.object(job.subprocess, 'run', side_effect=run):
            with self.assertRaises(RuntimeError):
                job.publish('focus', [self.song])
        self.assertEqual(job.read(self.file)['focus'], {'old': 'god', 'new': 'dialog'})
        self.assertNotIn(['npm', 'run', 'deploy'], commands)
        self.assertTrue((self.cache / 'focus-publication.json').exists())

    def test_resume_after_export_still_deploys(self):
        with patch.object(job.subprocess, 'run', side_effect=[SimpleNamespace(returncode=0), RuntimeError('test failure')]):
            with self.assertRaises(RuntimeError):
                job.publish('focus', [self.song])
        commands = []
        def run(cmd, **kwargs):
            commands.append(cmd)
            return SimpleNamespace(returncode=0)
        from io import BytesIO
        with patch.object(job.subprocess, 'run', side_effect=run), \
             patch.object(job.subprocess, 'check_output', side_effect=['main\n', 'a' * 40]), \
             patch.object(job.urllib.request, 'urlopen', return_value=BytesIO(json.dumps({'version': 'a' * 40}).encode())):
            job.publish('focus', [self.song])
        self.assertIn(['npm', 'run', 'deploy'], commands)
        self.assertEqual(job.read(self.cache / 'focus-deployed.json')['added'], 1)


if __name__ == '__main__':
    unittest.main()
