import copy
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import unittest

spec = importlib.util.spec_from_file_location('repack', Path(__file__).with_name('repack-npm-docs.py'))
repack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repack)


class DocumentationArchiveTest(unittest.TestCase):
    def setUp(self):
        self.source = {'name': repack.NAME, 'version': '0.10.1', 'description': 'New copy',
                       'files': ['bin', 'README.md'], 'engines': {'node': '>=22.13.0'}}
        manifest = {**self.source, 'version': '0.10.0', 'description': 'Old copy',
                    'files': self.source['files'] + ['npm-shrinkwrap.json', 'vendor'],
                    'dependencies': {'example': '1.2.3'}}
        self.lock = {'name': repack.NAME, 'version': '0.10.0', 'lockfileVersion': 3,
                     'packages': {'': {'version': '0.10.0', 'dependencies': manifest['dependencies']},
                                  'node_modules/example': {'version': '1.2.3', 'integrity': 'unchanged'},
                                  'vendor/mcp-server': {'version': '0.10.0'}}}
        self.files = {'package/package.json': repack.encode(manifest),
                      'package/npm-shrinkwrap.json': repack.encode(self.lock),
                      'package/vendor/mcp-server/package.json': repack.encode({'version': '0.10.0'}),
                      'package/README.md': b'Old copy', 'package/bin/lucidity.js': b'exact runtime bytes',
                      'package/LICENSE': b'exact license bytes'}

    def archive(self, extra=None):
        data = io.BytesIO()
        with tarfile.open(fileobj=data, mode='w:gz') as archive:
            for name, content in self.files.items():
                member = tarfile.TarInfo(name)
                member.size = len(content)
                member.mode = 0o755 if '/bin/' in name else 0o644
                archive.addfile(member, io.BytesIO(content))
            if extra:
                archive.addfile(extra)
        return data.getvalue()

    def test_only_documentation_and_version_metadata_change(self):
        data, changed = repack.repack(self.archive(), self.source, b'New README', '0.10.0')
        entries = repack.read_archive(data)
        self.assertEqual(len(changed), 4)
        self.assertEqual(entries['package/bin/lucidity.js'][1], self.files['package/bin/lucidity.js'])
        self.assertEqual(entries['package/bin/lucidity.js'][0].mode, 0o755)
        self.assertEqual(entries['package/LICENSE'][1], self.files['package/LICENSE'])
        self.assertEqual(entries['package/README.md'][1], b'New README')
        expected = copy.deepcopy(self.lock)
        expected['version'] = expected['packages']['']['version'] = '0.10.1'
        expected['packages']['vendor/mcp-server']['version'] = '0.10.1'
        self.assertEqual(json.loads(entries['package/npm-shrinkwrap.json'][1]), expected)

    def test_rejects_runtime_manifest_change(self):
        self.source['engines'] = {'node': '>=24'}
        with self.assertRaisesRegex(ValueError, 'Non-documentation'):
            repack.repack(self.archive(), {**self.source, 'engines': {'node': '>=26'}}, b'new', '0.10.0')

    def test_requires_next_patch(self):
        self.source['version'] = '0.11.0'
        with self.assertRaisesRegex(ValueError, 'next patch'):
            repack.repack(self.archive(), self.source, b'new', '0.10.0')

    def test_rejects_symlinks_and_escaping_paths(self):
        for name, kind in [('package/link', tarfile.SYMTYPE), ('package/../outside', tarfile.REGTYPE)]:
            member = tarfile.TarInfo(name)
            member.type = kind
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'Unexpected package archive entry'):
                repack.repack(self.archive(member), self.source, b'new', '0.10.0')


if __name__ == '__main__':
    unittest.main()
