#!/usr/bin/env python3
"""Inventory local license declarations; does not determine legal compatibility."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text())


def inventory(root, workspace=False):
    records = {}
    paths = (list(root.glob('*/node_modules/*/package.json')) + list(root.glob('*/node_modules/@*/*/package.json'))) if workspace else root.rglob('package.json')
    for path in paths if root.exists() else []:
        try:
            value = read_json(path)
        except (ValueError, OSError):
            continue
        if not value.get('name') or not value.get('version'):
            continue
        key = (value['name'], value['version'])
        record = records.setdefault(key, {
            'name': key[0], 'version': key[1], 'declarations': [], 'paths': [],
        })
        license = value.get('license', value.get('licenses', 'UNKNOWN'))
        if license not in record['declarations']:
            record['declarations'].append(license)
        record['paths'].append(str(path))
    return sorted(records.values(), key=lambda record: (record['name'], record['version']))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--payload', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    files = subprocess.check_output(['git', 'ls-files', '-z']).decode().split('\0')
    notices, manifests, locks = [], [], []
    for filename in filter(None, files):
        path = Path(filename)
        if not path.is_file():
            continue
        if re.search(r'(^|[-_.])(license|copying|notice|attribution|ofl)([-_.]|$)', path.name, re.I) or '/licenses/' in filename:
            notices.append({'path': filename, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
        if path.name == 'package.json':
            value = read_json(path)
            manifests.append({'path': filename, 'name': value.get('name'), 'license': value.get('license', 'UNKNOWN')})
        if path.name == 'package-lock.json':
            for name, value in read_json(path).get('packages', {}).items():
                if name:
                    locks.append({'lock': filename, 'path': name, 'version': value.get('version'), 'license': value.get('license', 'UNKNOWN')})
    report = {
        'coverage': 'Tracked notices/manifests/npm lock declarations; installed pnpm packages and optional retained payload. Missing installs, native libraries, model weights and binary-embedded components need separate review. Metadata is not legal clearance.',
        'notices': notices, 'manifests': manifests, 'npmLockPackages': locks,
        'installed': inventory(Path('node_modules/.pnpm'), workspace=True),
        'payload': inventory(args.payload) if args.payload else [],
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: len(value) for key, value in report.items() if isinstance(value, list)}))


if __name__ == '__main__':
    main()
