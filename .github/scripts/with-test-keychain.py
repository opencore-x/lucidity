#!/usr/bin/env python3
"""Run native credential tests against a disposable macOS Keychain."""
import os
import secrets
import shlex
import signal
import subprocess
import sys
import tempfile


def security(*arguments):
    result = subprocess.run(
        ["/usr/bin/security", *arguments], capture_output=True, text=True
    )
    if result.returncode:
        # Never include command arguments: create/unlock carry a temporary password.
        raise RuntimeError(f"security {arguments[0]} failed: {result.stderr.strip()}")
    return result.stdout


def interrupted(_signal, _frame):
    raise KeyboardInterrupt


def main():
    if sys.platform != "darwin" or len(sys.argv) < 2:
        raise RuntimeError("Usage on macOS: with-test-keychain.py COMMAND [ARG ...]")
    original_default = shlex.split(security("default-keychain", "-d", "user"))
    original_search = shlex.split(security("list-keychains", "-d", "user"))
    if len(original_default) != 1:
        raise RuntimeError("Cannot determine the original default Keychain")
    signal.signal(signal.SIGTERM, interrupted)
    with tempfile.TemporaryDirectory(prefix="lucidity-test-keychain-", dir=os.environ.get("RUNNER_TEMP")) as directory:
        keychain = os.path.join(directory, "test.keychain-db")
        password = secrets.token_hex(32)
        created = False
        try:
            security("create-keychain", "-p", password, keychain)
            created = True
            security("set-keychain-settings", "-lut", "3600", keychain)
            security("unlock-keychain", "-p", password, keychain)
            security("list-keychains", "-d", "user", "-s", keychain)
            security("default-keychain", "-d", "user", "-s", keychain)
            return subprocess.run(sys.argv[1:]).returncode
        finally:
            if created:
                failures = []
                for arguments in [
                    ("default-keychain", "-d", "user", "-s", *original_default),
                    ("list-keychains", "-d", "user", "-s", *original_search),
                    ("delete-keychain", keychain),
                ]:
                    try:
                        security(*arguments)
                    except RuntimeError as error:
                        failures.append(str(error))
                if failures:
                    raise RuntimeError("; ".join(failures))


if __name__ == "__main__":
    try:
        result = main()
        sys.exit(result if result >= 0 else 128 - result)
    except KeyboardInterrupt:
        sys.exit(130)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
