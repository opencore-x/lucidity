# Private Journal and Notes search

Approved by Ankit on 18 September 2026. Implementation completed on
`feat/icloud-notes-workspace`; production rollout and personal Journal migration
have not happened. Lucidity #452 tracks Notes search; #450 tracks Journal through
physical-device acceptance. [Current checkpoint](private-vault-work-checkpoint.md).

## Decisions

Canonical files belong to the user in the Lucidity iCloud Drive folder. Each
device builds its own disposable search index outside that folder. iCloud moves
files; Lucidity handles record identity, corrections, deletion and incomplete
reads. There is no additional vault password or encryption layer in this phase.

Apple-first access is an accepted compromise. Ordinary AI uses the existing
connection without repeated entry-by-entry consent. Private storage does not
make the current readable chat relay private: Journal-derived conversations can
still pass through Lucidity, and configured providers process the requested AI
input. Only chosen task fields are published when the user taps **Add to Tasks**.

## What is implemented

| Area                     | Implementation                                                                                                                                                     | Practical limit                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Notes search             | Browser and right drawer search filenames, paths and literal Markdown contents; excerpts highlight matches and open the matching passage.                          | Saved Markdown only. PDF/OCR and semantic search remain separate.                                                                                                       |
| Local index              | Shared SQLite document table and FTS5 trigrams, with a literal fallback for short queries or older engines. Scoped by account and record kind; rebuilt from files. | Cloud-only files cannot be searched until downloaded.                                                                                                                   |
| Capture                  | Durable phone recovery file followed by a coordinated canonical vault write; no hosted upload path or queue trimming.                                              | A phone-only recovery file is not an iCloud backup and does not survive app deletion.                                                                                   |
| Timeline                 | Reconstructs day summaries and effective corrected text from canonical records; local reads work offline after activation.                                         | Initial restore requires file discovery and download. Timeline aggregates currently rebuild in memory; SQLite stores searchable effective text.                         |
| Corrections              | Immutable parent-revision records preserve raw words and show both concurrent correction candidates.                                                               | Competing edits require explicit resolution. Editing internal records directly can fail validation; the original file is preserved for repair.                          |
| Deletion                 | A minimal tombstone wins over stale offline replay; known raw/corrected/derived bodies and search entries are removed.                                             | Provider recovery/version retention is separate. Deleting a file intentionally still propagates through iCloud.                                                         |
| Review                   | Private observations, evidence, suggestions and decisions live in the vault; hosted non-Journal proposals remain in the same Review screen.                        | Publishing a task requires the API; private links may need catalogue access to validate a target.                                                                       |
| Task publication         | Durable local intent plus an atomic server receipt keyed by owner/proposal makes retries idempotent. Evidence is excluded from the request.                        | An interrupted Add to Tasks must finish with the original chosen fields before a different decision; permanently unavailable targets can require manual reconciliation. |
| AI extraction            | Existing daemon reads local effective words and writes local observations/proposals, including empty/error extraction stamps.                                      | Requires the connected computer, downloaded files and configured AI provider. The existing four-hour schedule is unchanged.                                             |
| MCP and chat recall      | Private routing resolves the local vault and refuses hosted-content fallback. Journal tools search local SQLite and use corrected dated text.                      | Node 22+ and a configured local folder are required; an API key alone cannot read migrated Journal content. MCP/daemon routing metadata still needs the API.            |
| Android                  | Shows the Apple-only private Journal limitation; it does not create a separate hosted Journal after migration.                                                     | No Android iCloud/private-provider adapter is implemented.                                                                                                              |
| Recovery after reinstall | Uploaded canonical files and their activation receipt can reconstruct the local Journal and index. Uninstall never invokes vault deletion.                         | New Journal propagation/reinstall still needs physical-device verification. Existing Notes acceptance does not substitute for it.                                       |

## Canonical layout and integrity

Records use the reserved namespace:

```text
Journal/Records/<Lucidity user UUID>/
  captures/YYYY/MM/DD/<segment UUID>.md
  corrections/<segment UUID>/<correction UUID>.md
  deletions/<segment UUID>.md
  extractions/<segment UUID>/<extraction UUID>.md
  decisions/<proposal UUID>/<decision UUID>.md
  imports/days/<day UUID>.md
  imports/proposals/<proposal UUID>.md
  activation/<migration UUID>.md
```

Every file begins with a versioned JSON metadata comment. Raw capture and
correction bodies have SHA-256 hashes. Preserve IDs, original local date and time
zone, UTC capture instant, duration/source/engine, raw and corrected words, and
legacy extraction/proposal status. Correction parents are content revisions,
so arrival order cannot silently choose a winner. Missing parents make history
incomplete. Deletion markers remove newly arriving stale bodies again.

Generic Notes enumeration, reads, writes and indexing exclude the internal
Journal namespace. Existing Obsidian Markdown elsewhere is unchanged. The
records remain ordinary readable files, but direct editing of internal metadata
is not a supported Journal editor. A human-friendly daily export is future work.

On iOS, native `writeScoped` and `removeScoped` check the Apple-account scope on
the file queue and reuse coordinated file/revision checks. Recovery records are
bound to both Lucidity owner and Apple scope; they are never silently replayed
into another account. Failed disk writes keep the words visible and prevent
navigation until retried. Readiness errors clear searchable stale data.

The Node adapter rejects linked paths and uses atomic create plus fsync. It is
a filesystem adapter, not a native macOS NSFileCoordinator integration. It can
recognize iCloud placeholders but cannot force their download. Keep Journal
available locally in Finder on the computer used by the daemon.

## Local index

`packages/shared/src/vault-search.ts` is shared by Notes and Journal. iOS stores
SQLite and its WAL in app cache storage, excluded from backup. Node uses
`~/Library/Caches/Lucidity/Journal` (or its platform cache equivalent), never the
synchronized vault. `LUCIDITY_JOURNAL_CACHE_DIR` can override that directory; a
location inside the vault, including a symlink into it, is rejected.

Notes discovery is incremental by file fingerprint. Edits, imports, renames,
deletions and foreground/account changes reconcile the index. At most eight
cloud-only Markdown downloads are requested at once; stalled requests rotate
after 30 seconds. Attachment bodies and remote embeds are not fetched for search.
Incomplete coverage appears quietly in search results. Queries and passage
anchors stay in memory instead of navigation URLs or analytics.

Journal indexes only the currently resolved correction, suppressing conflicting
or stale evidence. Deletion clears indexed text. Canonical files are sufficient
to rebuild observations, decisions and search after SQLite is removed.

## Migration and server cutover

SQL migration `0041_private_journal.sql` adds a separate `journal_storage` table
and `journal_task_receipts`. It does not change public user DTOs. PostgreSQL
functions and row locks provide atomic operations with the production Neon HTTP
client; there are no unsupported interactive client transactions.

1. Open/check the destination before freezing hosted Journal writes.
2. `/api/journal/storage/begin` creates an idempotent migration ID under a user
   row lock. Database triggers stop late writes by old API processes. Updated
   hosted Journal proposal acceptance is atomic with task creation and freeze.
3. Export every page of days, segments, observations, extraction stamps and
   Journal proposals. Verify stable counts and SHA-256 digest before importing.
4. Write canonical records with stable IDs; read them back. Include this phone's
   legacy unsent captures before cutover. Partial imports can be retried.
5. Write a canonical activation receipt with the imported file hashes, then
   complete the server mode switch. A lost completion response is recoverable;
   a second device never reimports stale hosted history after completion.
6. Ordinary capture/read/correction/delete/search/extraction now use the vault.
   Hosted Journal endpoints reject old clients with 426. Original rows remain
   temporarily for recovery and are not treated as the live Journal.
7. **Remove old server copy** first verifies every migrated file, or its deletion
   marker, plus the activation receipt and provider-upload status. A separate
   user confirmation calls `/remove-originals`, deleting that owner's hosted
   Journal and Journal suggestions. Accepted public tasks remain. Infrastructure
   backups/log retention are separate and have not been audited for erasure.

During migration the hosted snapshot is frozen, including mutations that would
change its foreign-key references. Finish or resume the move before deleting
linked public records. After private cutover, ordinary task/project/person
removal can clear legacy reference IDs without reopening hosted content writes.
Account deletion still owns its database cascades; it does not delete iCloud.

## Rollout order

The implementation flag `PRIVATE_JOURNAL_MIGRATION_ENABLED=1` is **off by default**.
Before enabling it:

1. Apply DB migration 0041 through the normal deployment process. Restart the
   API so its schema-availability probe is refreshed.
2. Deploy the API with atomic hosted acceptance and drain every old API process
   before enabling migration. A trigger alone cannot repair an old process that
   creates a task before recording its proposal decision.
3. Deliver the native iCloud mobile build containing SQLite, Expo Crypto and the
   scoped Journal methods (runtime `6-icloud-journal-quick-capture`), plus compatible daemon/MCP packages. Connect the Mac
   with `notesPath` / `LUCIDITY_NOTES_PATH` to the same iCloud folder and use Node
   22+. Upgrade other devices and reconcile their legacy pending captures too;
   the move only imports the current phone's unsent queue.
4. Verify synthetic physical-device propagation, offline capture/correction,
   account change, uploaded-file uninstall/reinstall and publication retry.
5. Enable migration for the intended rollout. Move personal history through the
   app. Keep originals until independent cloud-file verification passes.

Do not deploy older hosted-only clients for a migrated account. Rollback means
retaining private routing and repairing the vault, not silently turning hosted
uploads back on. Turning off the flag stops new migrations and allows existing
moves to resume.

No production schema, account migration, server deletion or EAS build was
performed during this implementation. Inline Notes AI #451 remains deferred.

Primary references: [SQLite FTS5](https://www.sqlite.org/fts5.html),
[Apple document synchronization](https://developer.apple.com/documentation/uikit/synchronizing-documents-in-the-icloud-environment),
[Apple background strategies](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app).
