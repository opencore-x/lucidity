import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from daemon_idle import inspect_idle


class IdleSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.ledger = Path(self.directory.name) / "runtime.sqlite"
        self.db = sqlite3.connect(self.ledger)
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE runs (id TEXT PRIMARY KEY, state TEXT, terminal TEXT);
            CREATE TABLE records (bucket TEXT, id TEXT, value TEXT);
        """)

    def run_entry(self, key="turn", state="queued", terminal=None):
        self.db.execute("INSERT INTO runs VALUES (?,?,?)", (key, state, terminal))
        self.db.commit()

    def record(self, bucket="queue", key="turn", **value):
        self.db.execute("INSERT INTO records VALUES (?,?,?)", (bucket, key, json.dumps(value)))
        self.db.commit()

    def test_held_followup_is_idle_and_unchanged(self):
        self.run_entry()
        self.record(state="held", request={"id": "turn"}, blockedBy="interrupted")
        before = list(self.db.iterdump())
        result = inspect_idle(self.ledger)
        self.assertTrue(result["idle"])
        self.assertEqual(result["heldRuns"], 1)
        self.assertEqual(result["blockingRecords"], 0)
        self.assertEqual(list(self.db.iterdump()), before)

    def test_active_run_still_blocks_beside_held_followup(self):
        self.run_entry()
        self.record(state="held", request={"id": "turn"}, blockedBy="interrupted")
        self.run_entry("active", "running")
        result = inspect_idle(self.ledger)
        self.assertFalse(result["idle"])
        self.assertEqual(result["blockingRuns"], 1)
        self.assertEqual(result["heldRuns"], 1)

    def test_unknown_or_inconsistent_runs_block(self):
        for queue in [None, {}, {"state": "held"},
                      {"state": "held", "request": {"id": "different"}, "blockedBy": "prior"},
                      {"state": "held", "request": {"id": "turn"}, "blockedBy": ""}]:
            with self.subTest(queue=queue):
                self.db.execute("DELETE FROM records")
                self.db.execute("DELETE FROM runs")
                self.run_entry()
                if queue is not None:
                    self.record(**queue)
                self.assertFalse(inspect_idle(self.ledger)["idle"])

    def test_running_state_is_not_hidden_by_held_record(self):
        self.run_entry(state="running")
        self.record(state="held", request={"id": "turn"}, blockedBy="prior")
        self.assertFalse(inspect_idle(self.ledger)["idle"])

    def test_released_followup_blocks_again(self):
        self.run_entry()
        self.record(state="held", request={"id": "turn"}, blockedBy="prior")
        self.assertTrue(inspect_idle(self.ledger)["idle"])
        self.db.execute("UPDATE records SET value=?", (json.dumps({"state": "queued", "request": {"id": "turn"}}),))
        self.db.commit()
        self.assertFalse(inspect_idle(self.ledger)["idle"])

    def test_other_live_work_blocks_without_run_row(self):
        for bucket, value in [("queue", {"state": "queued"}),
                              ("queue", {"state": "running"}),
                              ("queue", {"state": "steering"}),
                              ("automation-runs", {"status": "running"}),
                              ("editor-shell:fixture", {"state": "running"}),
                              ("editor-shell:fixture", {"state": "stopping"})]:
            with self.subTest(bucket=bucket, value=value):
                self.db.execute("DELETE FROM records")
                self.record(bucket, **value)
                self.assertFalse(inspect_idle(self.ledger)["idle"])

    def test_finished_work_does_not_block(self):
        self.run_entry(state="done", terminal='{"type":"done"}')
        self.record(state="done")
        self.assertTrue(inspect_idle(self.ledger)["idle"])

    def test_missing_or_corrupt_ledger_fails_closed(self):
        missing = self.ledger.with_name("missing.sqlite")
        with self.assertRaises(sqlite3.Error):
            inspect_idle(missing)
        self.assertFalse(missing.exists())
        self.record(state="queued")
        self.db.execute("UPDATE records SET value='{' ")
        self.db.commit()
        with self.assertRaises(sqlite3.Error):
            inspect_idle(self.ledger)


if __name__ == "__main__":
    unittest.main()
