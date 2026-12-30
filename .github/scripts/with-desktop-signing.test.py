import base64
import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("desktop_signing", Path(__file__).with_name("with-desktop-signing.py"))
signing = importlib.util.module_from_spec(spec)
spec.loader.exec_module(signing)


class SigningCredentialsTest(unittest.TestCase):
    def environment(self):
        return {
            "DESKTOP_DEVELOPER_ID_P12_BASE64": base64.b64encode(b"fixture .p12").decode(),
            "DESKTOP_DEVELOPER_ID_P12_PASSWORD": "fixture export password",
            "DESKTOP_NOTARY_P8_BASE64": base64.b64encode(b"-----BEGIN PRIVATE KEY-----\nfixture\n").decode(),
            "DESKTOP_APPLE_TEAM_ID": "ABCDEFGHIJ",
            "DESKTOP_NOTARY_KEY_ID": "ABCDEFGHIJ",
            "DESKTOP_NOTARY_ISSUER_ID": "00000000-0000-0000-0000-000000000000",
            "APPLE_KEYCHAIN_PROFILE": "stale-profile",
            "CSC_LINK": "stale-link",
        }

    def keychain(self, command, *_):
        if command == "default-keychain":
            return '"/tmp/original.keychain-db"'
        if command == "list-keychains":
            return '"/tmp/original.keychain-db" "/tmp/other.keychain-db"'
        if command == "find-identity":
            return '  1) ABC123 "Developer ID Application: Fixture (ABCDEFGHIJ)"\n     1 valid identities found'
        return ""

    def test_secrets_are_confined_and_the_temporary_keychain_is_restored(self):
        environment = self.environment()
        paths = []

        def child(command, *, env):
            self.assertEqual(command, ["fake-sign"])
            self.assertNotIn("DESKTOP_DEVELOPER_ID_P12_BASE64", env)
            self.assertNotIn("DESKTOP_DEVELOPER_ID_P12_PASSWORD", env)
            self.assertNotIn("DESKTOP_NOTARY_P8_BASE64", env)
            self.assertNotIn("CSC_LINK", env)
            self.assertNotIn("APPLE_KEYCHAIN_PROFILE", env)
            self.assertEqual(env["DESKTOP_SIGNING_IDENTITY"], "Developer ID Application: Fixture (ABCDEFGHIJ)")
            path = Path(env["APPLE_API_KEY"])
            self.assertTrue(path.read_bytes().startswith(b"-----BEGIN PRIVATE KEY-----"))
            self.assertFalse(path.with_name("developer-id.p12").exists())
            paths.append(path)
            return subprocess.CompletedProcess(command, 19)

        with patch.object(signing, "security", side_effect=self.keychain) as security:
            with patch.object(signing.subprocess, "run", side_effect=child):
                self.assertEqual(signing.run(["fake-sign"], environment, None), 19)
        self.assertFalse(paths[0].parent.exists())
        self.assertEqual(
            [call.args[:1] for call in security.call_args_list[-3:]],
            [("default-keychain",), ("list-keychains",), ("delete-keychain",)],
        )

    def test_security_failure_does_not_echo_password_arguments_or_stderr(self):
        with patch.object(signing.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, "", "fixture secret")):
            with self.assertRaisesRegex(RuntimeError, "^macOS security import failed$"):
                signing.security("import", "-P", "fixture secret")


if __name__ == "__main__":
    unittest.main()
