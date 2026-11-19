import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("test_keychain_wrapper", Path(__file__).with_name("with-test-keychain.py"))
wrapper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wrapper)


class TestKeychain(unittest.TestCase):
    def run_command(self, code):
        original = ["/Library/Keychains/System.keychain", "/Users/build runner/Library/Keychains/login.keychain-db"]
        state = {"default": original[0], "search": original[:], "created": set()}
        used = []

        def security(*args):
            if args == ("default-keychain", "-d", "user"):
                return '"' + state["default"] + '"'
            if args == ("list-keychains", "-d", "user"):
                return "\n".join('"' + name + '"' for name in state["search"])
            if args[0] == "create-keychain":
                state["created"].add(args[-1])
                used.append(args[-1])
            elif args[0] == "default-keychain":
                state["default"] = args[-1]
            elif args[0] == "list-keychains":
                state["search"] = list(args[4:])
            elif args[0] == "delete-keychain":
                state["created"].remove(args[-1])
            return ""

        run = subprocess.run

        def command(*args, **kwargs):
            self.assertEqual(state["search"], [state["default"]])
            self.assertIn(state["default"], state["created"])
            return run(*args, **kwargs)

        try:
            with patch.object(wrapper, "security", security), patch.object(sys, "platform", "darwin"), \
                 patch.object(sys, "argv", ["wrapper", sys.executable, "-c", code]), \
                 patch.object(wrapper.subprocess, "run", command), patch.object(wrapper.signal, "signal"):
                return wrapper.main()
        finally:
            self.assertEqual(state, {"default": original[0], "search": original, "created": set()})
            self.assertEqual(len(used), 1)
            self.assertFalse(os.path.exists(os.path.dirname(used[0])))

    def test_success_restores_keychains_and_removes_temporary_directory(self):
        self.assertEqual(self.run_command("pass"), 0)

    def test_failure_preserves_exit_code_and_restores_keychains(self):
        self.assertEqual(self.run_command("raise SystemExit(7)"), 7)

    def test_launch_error_also_restores_keychains(self):
        with patch.object(wrapper.subprocess, "run", side_effect=FileNotFoundError("missing test command")):
            with self.assertRaises(FileNotFoundError):
                self.run_command("pass")

    def test_interruption_restores_keychains(self):
        with patch.object(wrapper.subprocess, "run", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.run_command("pass")


if __name__ == "__main__":
    unittest.main()
