# Journal in the personal vault

Feasibility review, 18 September 2026. Lucidity **#450**
(`01a0b11d-76dc-70d7-8176-969623b24fcc`), requested after Notes/Vault. This is a
design and migration plan; the live Journal has **not** been migrated or deleted.

Later source review: [architecture and feature tradeoffs](journal-vault-architecture.md).
The approved implementation now lives on `feat/icloud-notes-workspace`; read the
[implementation checkpoint](private-vault-work-checkpoint.md) for current status.
This original audit is historical. Production migration has not happened.

## Finding

Yes: the spoken Journal can use the same personal iCloud folder. Changing only
the file location would leave substantial server paths in place. The current
Journal is server-backed, even though iOS speech recognition is on-device.

| Current path         | Verified implementation                                                                                  | Required change                                                                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Capture/outbox       | `apps/mobile/hooks/useJournal.ts`, `lib/journalQueue.ts`, `lib/journalQueueStore.ts`                     | Replace upload acknowledgement with a successful durable vault write; keep unsaved captures visible.                                   |
| Read/correct/delete  | `apps/mobile/api/journal.ts` calls `/api/journal/*`                                                      | Add a local `JournalBackend` behind existing hooks and screens.                                                                        |
| Hosted records       | `packages/db/src/schema/journal.ts`, `apps/api/src/routes/journal.ts`                                    | Migrate days, IDs, original and corrected words, timestamps, observations and extraction state.                                        |
| Extraction           | `apps/daemon/src/jobs/extraction.ts` reads transcripts and writes observations/proposals through the API | Read connected vault files; keep derived observations private too.                                                                     |
| AI context/search    | `packages/runtime/src/journal/context.ts`, `packages/mcp-server/src/tools/journal.ts`                    | Replace hosted reads with local indexed reads; retain useful AI access without per-entry prompts.                                      |
| Speech               | `apps/mobile/lib/voice/stt/platformStt.ts`, `parakeetStt.ts`                                             | Retain enforced on-device recognition on iOS. Android's network fallback needs separate disclosure/handling.                           |
| AI replies/briefings | `apps/daemon/src/room/client.ts`, `room/context.ts`, chat/jobs                                           | Replies can contain journal details and traverse the hosted relay. File storage alone cannot justify “never reaches Lucidity servers.” |

`apps/daemon/src/room/journalSource.ts` is a different “journal”: agent session
logs containing briefings/reviews. It is already file-based under the daemon's
memory vault. Do not confuse that feed with the user's spoken Journal.

## Storage design

Use one immutable capture per file, for example
`Journal/2026/09/18/<segment-id>.md`. Preserve a versioned schema, stable segment
ID, local date, IANA time zone, UTC capture instant, source, engine, duration and
original transcript. Keep corrections separate from the original words. Use
append-only correction/deletion events keyed by segment ID, with deterministic
ordering and tombstones so an offline device cannot resurrect deleted entries.

A local rebuildable index assembles the existing day timeline and search. Keep
the authoritative records and conflict handling in the coordinated vault layer;
do not synchronize a shared SQLite database or rewrite one daily Markdown file
on every capture. Day-level Markdown exports can be generated for portability.

The current outbox is best-effort persistence and can trim old pending entries.
That is unsuitable as the authoritative private Journal. A failed disk write
must retain the capture and show an actionable retry. It must never report a
capture as saved merely because it exists in memory.

## Migration sequence

1. Implement/test the backend against synthetic captures. Reuse vault path,
   account, download, revision and conflict protections. Keep normal sync quiet.
2. Export **all pages** of existing server records into a staging area, preserving
   IDs and both raw/corrected variants. Include observations/extraction state or
   explicitly verify a lossless rebuild. Produce a private count/hash manifest;
   never put journal contents in task comments or diagnostic logs.
3. Verify offline read, correction, deletion, search, AI context and interrupted
   migration recovery. Include pending on-device captures and changes arriving
   during export, with idempotent IDs and a final watermark reconciliation.
4. Switch capture/read/search/extraction writers together. Stop and reconcile
   old upload queues. Do not silently fall back to hosted storage on iCloud errors.
5. Verify independent device access and uploaded-file survival across uninstall.
   Keep server history until the export and active writers are verified. Server
   deletion is a distinct, explicit final step; describe backup retention honestly.

## Privacy boundary

“Stored in your personal iCloud” can be true after the backend migration. “Never
reaches Lucidity servers” additionally requires removing or encrypting the
hosted transport for journal-derived AI replies and reviewing observations,
proposals, tasks, diagnostics and telemetry. Ordinary TLS to a Lucidity relay
still exposes content at that relay. AI-provider processing is a separate
disclosure, even with private storage.

Verified transport evidence: `apps/mobile/lib/roomClient.ts` serializes requests
with `JSON.stringify`, `apps/daemon/src/room/client.ts` sends reply text as JSON,
and `apps/api/src/room/registry.ts` forwards and temporarily buffers those frames.
Existing comments calling this “E2E” were corrected: choosing not to interpret
text is not an encryption boundary. No relay behavior changed in this audit.

Keep the user's low-friction AI decision: connecting the vault establishes
ongoing scoped access. Do not introduce per-entry approval prompts. Do not
silently publish private observations into hosted task/project records.

Acceptance must include intercepted network traffic proving no journal payloads
reach Lucidity endpoints, concurrent/offline capture integrity, timezone edges,
failed writes, old outbox replay, correction history, reinstall preservation and
an idempotent migration resumed after interruption.

The next implementation task is #450. This audit intentionally leaves the
current Journal operational and all existing history intact.
