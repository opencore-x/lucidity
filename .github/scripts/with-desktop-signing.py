#!/usr/bin/env python3
"""Expose the release identity and notary key only to the signing command."""

import base64
import binascii
import os
from pathlib import Path
import re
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
        # Import, unlock and partition commands carry passwords in their arguments.
        raise RuntimeError(f"macOS security {arguments[0]} failed")
    return result.stdout


def take_base64(environment, name, max_size):
    value = environment.pop(name, "")
    if not value or len(value) > max_size * 2:
        raise RuntimeError(f"Set {name} to the base64 contents of the original file")
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise RuntimeError(f"{name} must be single-line base64") from None
    if not data or len(data) > max_size:
        raise RuntimeError(f"Invalid file size for {name}")
    return data


def private_file(path, data):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as handle:
        handle.write(data)


def signing_identity(keychain, team):
    matches = re.findall(
        r'^\s*\d+\) [A-Fa-f0-9]+ "(Developer ID Application: [^"\r\n]+ \('
        + re.escape(team)
        + r'\))"\s*$',
        security("find-identity", "-v", "-p", "codesigning", keychain),
        re.MULTILINE,
    )
    if len(matches) != 1:
        raise RuntimeError("Require exactly one valid Developer ID Application identity for the configured team")
    return matches[0]


def interrupted(_signal, _frame):
    raise KeyboardInterrupt


def run(command, environment, temporary):
    p12 = take_base64(environment, "DESKTOP_DEVELOPER_ID_P12_BASE64", 64 * 1024)
    p8 = take_base64(environment, "DESKTOP_NOTARY_P8_BASE64", 16 * 1024)
    export_password = environment.pop("DESKTOP_DEVELOPER_ID_P12_PASSWORD", "")
    team = environment.get("DESKTOP_APPLE_TEAM_ID", "")
    key_id = environment.get("DESKTOP_NOTARY_KEY_ID", "")
    issuer = environment.get("DESKTOP_NOTARY_ISSUER_ID", "")
    if not export_password or not p8.startswith(b"-----BEGIN PRIVATE KEY-----"):
        raise RuntimeError("Require the .p12 export password and the original team notarization .p8")
    if not re.fullmatch(r"[A-Z0-9]{10}", team) or not re.fullmatch(r"[A-Z0-9]{10}", key_id):
        raise RuntimeError("Set the ten-character Apple team and notarization key IDs")
    if not re.fullmatch(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}", issuer):
        raise RuntimeError("Set the notarization team issuer UUID")
    for name in list(environment):
        if name.startswith(("APPLE_", "CSC_", "WIN_CSC_")):
            del environment[name]

    original_default = shlex.split(security("default-keychain", "-d", "user"))
    original_search = shlex.split(security("list-keychains", "-d", "user"))
    if len(original_default) != 1:
        raise RuntimeError("Cannot determine the original default Keychain")
    with tempfile.TemporaryDirectory(prefix="lucidity-desktop-signing-", dir=temporary) as directory:
        root = Path(directory)
        keychain = str(root / "signing.keychain-db")
        certificate = root / "developer-id.p12"
        api_key = root / "notary.p8"
        private_file(certificate, p12)
        private_file(api_key, p8)
        password = secrets.token_hex(32)
        created = False
        try:
            security("create-keychain", "-p", password, keychain)
            created = True
            security("set-keychain-settings", "-lut", "7200", keychain)
            security("unlock-keychain", "-p", password, keychain)
            security("import", str(certificate), "-f", "pkcs12", "-k", keychain, "-P", export_password, "-T", "/usr/bin/codesign")
            certificate.unlink()
            security("set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", password, keychain)
            security("list-keychains", "-d", "user", "-s", keychain)
            security("default-keychain", "-d", "user", "-s", keychain)
            environment.update(
                LUCIDITY_MAC_TEAM_ID=team, DESKTOP_SIGNING_IDENTITY=signing_identity(keychain, team),
                APPLE_API_KEY=str(api_key), APPLE_API_KEY_ID=key_id, APPLE_API_ISSUER=issuer,
            )
            return subprocess.run(command, env=environment).returncode
        finally:
            if created:
                cleanup_failed = False
                for arguments in [
                    ("default-keychain", "-d", "user", "-s", *original_default),
                    ("list-keychains", "-d", "user", "-s", *original_search),
                    ("delete-keychain", keychain),
                ]:
                    try:
                        security(*arguments)
                    except RuntimeError:
                        cleanup_failed = True
                if cleanup_failed:
                    raise RuntimeError("Could not fully restore the runner Keychain configuration")


if __name__ == "__main__":
    if sys.platform != "darwin" or len(sys.argv) < 2:
        sys.exit("Usage on macOS: with-desktop-signing.py COMMAND [ARG ...]")
    signal.signal(signal.SIGTERM, interrupted)
    try:
        sys.exit(run(sys.argv[1:], os.environ, os.environ.get("RUNNER_TEMP")))
    except KeyboardInterrupt:
        sys.exit(130)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
