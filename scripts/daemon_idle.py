"""Read-only work ledger inspection for legacy daemon activation checks.

This is a snapshot, not an admission fence or permission to restart a daemon.
Held follow-ups remain persisted for review and do not execute until released.
Unknown or inconsistent unfinished runs conservatively block activation.
"""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3


def inspect_idle(ledger):
    with closing(sqlite3.connect(Path(ledger).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        # Keep runs and queue ownership in the same snapshot.
        db.execute("BEGIN")
        unfinished, held = db.execute("""
            SELECT count(*), COALESCE(sum(CASE WHEN runs.state='queued' AND EXISTS (
                SELECT 1 FROM records WHERE bucket='queue' AND records.id=runs.id
                AND json_extract(value,'$.request.id')=runs.id
                AND json_extract(value,'$.state')='held'
                AND json_type(value,'$.blockedBy')='text'
                AND length(json_extract(value,'$.blockedBy'))>0
            ) THEN 1 ELSE 0 END), 0)
            FROM runs WHERE terminal IS NULL
        """).fetchone()
        counts = {
            "blockingRuns": unfinished - held,
            "queue": db.execute("""SELECT count(*) FROM records WHERE bucket='queue'
                AND json_extract(value,'$.state') IN ('running','steering','queued')
            """).fetchone()[0],
            "automations": db.execute("""SELECT count(*) FROM records WHERE bucket='automation-runs'
                AND json_extract(value,'$.status')='running'
            """).fetchone()[0],
            "shells": db.execute("""SELECT count(*) FROM records WHERE bucket LIKE 'editor-shell:%'
                AND json_extract(value,'$.state') IN ('running','stopping')
            """).fetchone()[0],
        }
    # A command may occur in both runs and queue; this is not an agent count.
    blocking = sum(counts.values())
    return {**counts, "heldRuns": held, "blockingRecords": blocking, "idle": blocking == 0}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path, help="Path to turns/runtime.sqlite")
    print(json.dumps(inspect_idle(parser.parse_args().ledger)))
