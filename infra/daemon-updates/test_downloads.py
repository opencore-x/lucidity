"""Native Caddy route acceptance; no production files or services are touched."""
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def main():
    caddy = sys.argv[1]
    fragment = pathlib.Path(__file__).with_name('downloads.caddy').read_text()
    with tempfile.TemporaryDirectory(prefix='lucidity-downloads-') as directory:
        root = pathlib.Path(directory)
        public = root / 'public'
        files = {
            'computer-releases/0.10.0/lucidity-0.10.0-darwin-arm64.tgz': b'complete-runtime-fixture',
            'computer-releases/catalogs/internal.json': b'{"fixture":true}',
            'computer-releases/catalogs/private.key': b'must-not-serve',
            'computer-releases/artifacts.json': b'must-not-serve',
        }
        for name, contents in files.items():
            target = public / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(contents)
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        # An occupied port fails rather than replacing another service.
        config = root / 'Caddyfile'
        config.write_text('{\n admin off\n auto_https off\n}\nhttp://:' + str(port) + ' {\n bind 127.0.0.1\n route {\n'
                          + ' @downloads {\n host api.lucidity.my\n path /computer-releases/*\n }\n handle @downloads {\n'
                          + fragment.replace('/opt/apps/lucidity-updates/public', str(public))
                          + '\n }\n handle {\n respond "api-fallback" 200\n }\n}\n}\n')
        log = (root / 'caddy.log').open('w+')
        child = subprocess.Popen([caddy, 'run', '--config', str(config), '--adapter', 'caddyfile'], stdout=log, stderr=log)
        try:
            def get(path, headers=None):
                request = urllib.request.Request(f'http://127.0.0.1:{port}' + path,
                                                 headers={'Host': 'api.lucidity.my', **(headers or {})})
                try:
                    response = urllib.request.urlopen(request, timeout=2)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    assert response.url == request.full_url, 'Unexpected redirect'
                    return response.status, response.headers, response.read()

            deadline = time.monotonic() + 10
            while True:
                if child.poll() is not None:
                    log.seek(0)
                    raise AssertionError(log.read())
                try:
                    assert get('/health')[2] == b'api-fallback'
                    break
                except urllib.error.URLError:
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.1)
            archive = '/computer-releases/0.10.0/lucidity-0.10.0-darwin-arm64.tgz'
            status, headers, body = get(archive)
            assert status == 200 and body == files[archive[1:]]
            assert headers['Cache-Control'] == 'no-store'
            assert headers['X-Content-Type-Options'] == 'nosniff'
            assert get(archive, {'Range': 'bytes=0-7'})[::2] == (206, b'complete')
            missing_archive = '/computer-releases/0.10.0/lucidity-0.10.0-win32-x64.tgz'
            status, headers, _ = get(missing_archive)
            assert status == 404 and headers.get('Cache-Control') == 'no-store', (status, dict(headers))
            status, headers, _ = get(archive, {'Range': 'bytes=999999-1000000'})
            assert status == 416 and headers.get('Cache-Control') == 'no-store', (status, dict(headers))
            for host in ['lucidity.my', 'www.lucidity.my']:
                assert get(archive, {'Host': host})[::2] == (200, b'api-fallback'), host
            status, headers, body = get('/computer-releases/catalogs/internal.json')
            assert status == 200 and body == b'{"fixture":true}' and headers['Cache-Control'] == 'no-store'
            for name in ['/computer-releases/', '/computer-releases/catalogs/', '/computer-releases/catalogs/private.key',
                         '/computer-releases/artifacts.json', '/computer-releases/catalogs/stable.json',
                         '/computer-releases/0.10.0/lucidity-0.10.0-win32-x64.tgz']:
                assert get(name)[0] == 404, name
            print('PASS: direct archives, range requests, catalog/cache policy, private/missing paths, hostname isolation and API fallback')
        finally:
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=5)
            log.close()


if __name__ == '__main__':
    main()
