"""Publish README/metadata changes using an unchanged, published runtime archive."""
import base64
import copy
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tarfile
import urllib.request


NAME = '@opencorelabs/lucidity'
REGISTRY = 'https://registry.npmjs.org'


def read_archive(data):
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        entries = {}
        for member in archive.getmembers():
            if (not member.name.startswith('package/') or '..' in member.name.split('/')
                    or member.name in entries or not (member.isfile() or member.isdir())):
                raise ValueError('Unexpected package archive entry: ' + member.name)
            entries[member.name] = (member, archive.extractfile(member).read() if member.isfile() else b'')
        return entries


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode()


def repack(data, source, readme, base):
    version = source['version']
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', base):
        raise ValueError('Expected a stable base version')
    major, minor, patch = map(int, base.split('.'))
    if version != f'{major}.{minor}.{patch + 1}':
        raise ValueError('Documentation release must be the next patch version')
    entries = read_archive(data)
    manifest = json.loads(entries['package/package.json'][1])
    if manifest['name'] != NAME or manifest['version'] != base:
        raise ValueError('Unexpected base package')
    allowed = {'version', 'description', 'homepage', 'keywords'}
    for key, value in source.items():
        expected = value + ['npm-shrinkwrap.json', 'vendor'] if key == 'files' else value
        if key not in allowed and manifest.get(key) != expected:
            raise ValueError('Non-documentation manifest change: ' + key)
    manifest.update({key: source[key] for key in allowed if key in source})
    lock = json.loads(entries['package/npm-shrinkwrap.json'][1])
    if lock['name'] != NAME or lock['version'] != base or lock['lockfileVersion'] != 3:
        raise ValueError('Unexpected dependency lock')
    lock['version'] = version
    lock['packages']['']['version'] = version
    mcp = json.loads(entries['package/vendor/mcp-server/package.json'][1])
    if mcp['version'] != base:
        raise ValueError('Unexpected bundled MCP version')
    mcp['version'] = version
    for path, package in lock['packages'].items():
        if path in ('vendor/mcp-server', 'node_modules/@lucidity/mcp-server') and not package.get('link'):
            if package.get('version') != base:
                raise ValueError('Unexpected locked MCP version')
            package['version'] = version
    replacements = {
        'package/README.md': readme,
        'package/package.json': encode(manifest),
        'package/npm-shrinkwrap.json': encode(lock),
        'package/vendor/mcp-server/package.json': encode(mcp),
    }
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w:gz') as archive:
        for name, (member, content) in entries.items():
            member = copy.copy(member)
            content = replacements.get(name, content)
            member.size = len(content)
            archive.addfile(member, io.BytesIO(content) if member.isfile() else None)
    result = output.getvalue()
    packed = read_archive(result)
    if packed.keys() != entries.keys():
        raise ValueError('Archive inventory changed')
    for name, (member, content) in entries.items():
        after, actual = packed[name]
        if after.mode != member.mode or after.type != member.type or actual != replacements.get(name, content):
            raise ValueError('Unexpected archive change: ' + name)
    return result, sorted(replacements)


def download(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read()


def main():
    base, version = sys.argv[1:]
    root = Path(__file__).resolve().parent.parent
    source = json.loads((root / 'npm/package.json').read_text())
    if source['version'] != version:
        raise ValueError('Requested version differs from source')
    metadata = json.loads(download(f'{REGISTRY}/@opencorelabs%2Flucidity'))
    if metadata['dist-tags']['latest'] != base or version in metadata['versions']:
        raise ValueError('Base is no longer latest or target version already exists')
    dist = metadata['versions'][base]['dist']
    url = f'{REGISTRY}/@opencorelabs/lucidity/-/lucidity-{base}.tgz'
    if dist['tarball'] != url:
        raise ValueError('Unexpected registry archive URL')
    data = download(url)
    integrity = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
    if integrity != dist['integrity']:
        raise ValueError('Published archive integrity mismatch')
    result, changed = repack(data, source, (root / 'npm/README.md').read_bytes(), base)
    output = root / 'dist/npm'
    output.mkdir(parents=True, exist_ok=True)
    filename = f'opencorelabs-lucidity-{version}.tgz'
    with (output / filename).open('xb') as file:
        file.write(result)
    report = {'filename': filename, 'integrity': 'sha512-' + base64.b64encode(hashlib.sha512(result).digest()).decode(),
              'documentationOnly': True, 'baseVersion': base, 'baseIntegrity': integrity, 'changedFiles': changed}
    (output / 'pack-report.json').write_bytes(encode(report))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
