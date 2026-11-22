# Chat attachments

Contract for the daemon-owned attachment store, written before the backend landed so the mobile and desktop clients can be built against it. Everything under **Protocol** is the wire and type contract; the file layout and retention rules describe the daemon. Earlier behaviour (iCloud `Artifacts/`, the seven-day `files/` cache, `artifact` events) is replaced, not migrated: old chat attachments stay where they were and are not readable through the new commands.

**What changes.** Every file, photo or video a person attaches in Code or Ask, and every file an agent delivers with `attach_file`, lands in one account-scoped store on the paired computer: `~/.lucidity/attachments/<accountHash>/`. Accepted content stays until someone deletes it. Only abandoned uploads and unreferenced imports expire. Clients hold references (`ChatAttachment`) in history and read bytes on demand, in bounded chunks, either over the relay or over the daemon's loopback route when they run on the same computer. Notes and Journal are untouched; `attach_file` no longer writes into the Notes vault.

## Protocol

All schemas live in `packages/shared/src/chatAttachments.ts` and `packages/shared/src/fileUploads.ts`, exported from `@lucidity/shared`. The daemon advertises the whole feature set as one runtime feature, `chat-attachments`. A client that does not see it must keep today's behaviour (192 KiB chunks, one in flight, no reads).

### The reference

```ts
ChatAttachment = {
  id: string;            // uuid: the upload's fileId, or a daemon-minted uuidv7 for imports
  name: string;          // display name, no slashes or control characters, <= 180 chars
  mediaType: string;     // MIME type
  size: number;          // bytes, <= ATTACHMENT_MAX_BYTES, which covers FILE_UPLOAD_MAX_BYTES and the per-clip VIDEO_MAX_BYTES (both 100 MiB; the video cache's 500 MiB is a total, not a clip size)
  sha256: string;        // content digest, hex; cache key and read integrity check
  origin: 'upload' | 'generated';   // a person attached it, or an agent delivered it
  caption?: string;      // <= 1000 chars
  preview?: { mediaType: 'image/jpeg'; width: number; height: number; dataBase64: string };
                         // <= 128 px on the long edge, <= 16 KB of base64; absent when none could be made
  deleted?: true;        // tombstone: the bytes are gone, the reference stays in history
}
```

The reference never contains a computer path. A client may cache bytes under `sha256` and must drop them when `deleted` appears.

### Upload (relay `file-upload`, loopback `/attachments/upload`)

The command shape is unchanged: `start` with metadata, `chunk` with `offset` and `base64`, `finish`, `cancel`. Two things grow.

```ts
FileUploadMetadata += { caption?: string; preview?: ChatAttachmentPreview }   // on start
FileUploadReceipt   = { fileId; offset; ready;
                        chunkBytes?: number;   // on start: largest chunk this daemon accepts (FILE_UPLOAD_MAX_CHUNK_BYTES, 1 MiB)
                        inFlight?: number;     // on start: how many chunks may be outstanding (FILE_UPLOAD_PIPELINE_DEPTH, 4)
                        attachment?: ChatAttachment }  // once ready
```

Pipelining is a client decision, bounded by the start receipt: send up to `inFlight` chunks of `chunkBytes` without waiting, each as its own `file-upload` request, in offset order. The daemon processes one account's commands strictly in order, so receipts come back in order too. A chunk whose `offset` is below the stored length is compared byte for byte and acknowledged (a retransmit); one above it fails with a position error, and so does every chunk queued behind it. Recovery is one `start`: its receipt carries the real stored offset and the client resumes from there. `ready` receipts are idempotent. `start` on a finished upload returns `ready: true` and the reference.

Durability is unchanged where it matters: a finished upload is verified against the client's digest, fsynced and renamed into place before `ready` is answered. Partial bytes are no longer fsynced per chunk; a crash before `finish` just lowers the offset `start` reports.

The same `fileId` is the attachment `id`. Clients may upload while composing and reference the ids later in `uploadedImages` (Code and Ask) and `uploadedFiles` (Code).

### Reading (relay `attachment-read`, loopback `/attachments/read`)

```ts
request:  { id, kind: 'attachment-read', command: { attachmentId: string; requestId: string; offset: number; length: number } }
response: { kind: 'attachment-read', requestId, result: { attachment: ChatAttachment; offset: number; base64: string; eof: boolean } }
```

`requestId` is the retained turn the attachment belongs to: the Code or Ask request it was attached to, or the turn whose agent produced it. The daemon refuses a read unless that request exists in its runtime store and the attachment's reference list names it. There is no lookup by id or hash alone. `length` is at most `ATTACHMENT_READ_CHUNK_BYTES` (1 MiB); `eof` is true when `offset + bytes` reaches `size`. Reads are allowed for observing devices, like `message-image`. Reading a deleted attachment fails with the tombstone in the message; the reference itself is still in history with `deleted: true`.

### Deleting (relay `attachment-delete`)

```ts
request:  { id, kind: 'attachment-delete', command: { attachmentId: string; requestId: string } }
response: { kind: 'attachment-delete', requestId, attachment: ChatAttachment }   // with deleted: true
```

Only the controlling device may delete (the relay already blocks observers from non-read kinds). Deletion removes the bytes and preview, keeps a tombstone manifest so retries and late readers get a clear answer, and propagates to everything that referenced the attachment: `WorkspaceRun.attachments` and `steering[].attachments` get `deleted: true`, the logged `attachment` frame of an agent delivery is rewritten in place with `deleted: true` and no preview (same `seq`, so replays and `pull` carry the tombstone), and the vision bytes the daemon retained for an uploaded image are dropped while other images keep their positions (`message-image` for that index answers "deleted", `imageCount` is unchanged). A queued turn that still names a deleted document fails when it runs, with a message saying the file was deleted. Deletion is the only way accepted content leaves the store.

### Where references appear

- `accepted` stream frame: `attachments?: ChatAttachment[]`, the resolved uploads of that request, in `uploadedImages` then `uploadedFiles` then `videos` order. Replays and `pull` carry it unchanged.
- `attachment` stream frame: `{ type: 'attachment', requestId, attachment }`, emitted when an agent's `attach_file` succeeds. Logged with a `seq` like every other frame, so it survives reconnects and appears in history frames.
- `WorkspaceRun.attachments?: ChatAttachment[]` in Code history (`workspaces` `history` snapshots): the person's attachments for that run. Generated attachments are the `attachment` frames inside `frames`.
- `AskRequest.uploadedImages?`, `uploadedFiles?`, `videos?`: Ask accepts every attachment type by id and the `accepted` frame returns their references. Photos always work. Documents and clips need the computer's chat agent (`agentMode` other than `off`), which is what gives Ask file tools; without it the daemon refuses the request **before** acceptance with `Cannot accept this request safely: This chat can only look at photos on this computer…`, and the client keeps its draft. Planning requests (`dayPlan`, `projectPlan`) take photos only. Queued Ask drafts return `uploadedFiles` metadata the same way Code drafts do.
- `SteerRequest.uploadedImages?`, `uploadedFiles?`: a live instruction can carry prepared uploads (no videos). They bind to the **target turn**, so reads use the target's `requestId`. The history entry under `WorkspaceRun.steering[].attachments` carries the references; a queued message absorbed as steering carries its own `attachments` the same way.

The `artifact` frame and `Artifact` type remain in the shared schema for one release so existing clients compile, but the daemon no longer emits them.

### `attach_file`

The MCP tool keeps its signature, `attach_file(path, project?, caption?)`, and returns `{ type: 'lucidity.attachment', attachment: ChatAttachment }` as both text and `structuredContent`. It calls the daemon's loopback import route; the file must sit inside a configured repository, repository root or the worktrees directory. `project` is accepted and ignored. Executors recognise the receipt with `attachmentFromToolResult` and emit the `attachment` frame.

### Loopback routes

On the daemon's local server (`127.0.0.1`, port in `~/.lucidity/editor-endpoint.json`, bearer token in `~/.lucidity/chat-token`), three `POST` routes with `Content-Type: application/json`, `Authorization: Bearer <token>`, `X-Lucidity-Computer: <computerId>`, no `Origin` header, **and one proof of the signed-in account**. The token file only proves access to the local user account, and a desktop signed into a different Lucidity account on the same machine can read it, so each request must also carry one of:

- `X-Lucidity-Account: sha256(apiUrl + "\n" + apiKey)`, for a process that holds the pairing key (the MCP server sends this, like `/agents`).
- `X-Lucidity-Attachment-Session: <token>`, for a desktop or other client that never sees the key. The client sends `{ kind: 'attachment-session' }` over the relay and receives `{ kind: 'attachment-session', token, expiresAt }`; the daemon mints it only for a device the relay admitted to this account's room, so holding it proves the account. Tokens live one hour, at most 64 at once, and are not refreshed on use: ask for a new one before `expiresAt`, and treat a 403 as the cue to re-mint once and otherwise fall back to the relay. Observers may request a session (it is a read-only kind).

Desktop binding, exactly:

1. Read `~/.lucidity/editor-endpoint.json` (`{ version: 1, computerId, port }`) and `~/.lucidity/chat-token`. Use the loopback only while relay presence shows `presence.computer.id === computerId`, the same gate `connection.ts` applies to editor reads.
2. Send `{ id, kind: 'attachment-session' }` on the room socket. Keep `token` and `expiresAt` from the `attachment-session` reply in memory for this account only; drop them on sign-out or account switch.
3. Every loopback request carries `Authorization: Bearer <chat-token>`, `X-Lucidity-Computer: <computerId>`, `X-Lucidity-Attachment-Session: <token>`, `Content-Type: application/json`, and no `Origin`.
4. On 401 or 403, re-mint once; if that fails, use the relay for the request. Before `expiresAt`, mint again. There is no refresh on use.

The daemon side is `apps/daemon/src/chat/server.ts` (`/attachments/*` checks) and `apps/daemon/src/attachments/sessions.ts`.

| Route | Body | Reply |
|---|---|---|
| `/attachments/upload` | `FileUploadCommand` | `FileUploadReceipt` |
| `/attachments/read` | `AttachmentReadCommand` | `AttachmentReadResult` |
| `/attachments/import` | `{ path: string; caption?: string }` | `{ attachment: ChatAttachment }` |

Errors are `{ error: string }` with 400, 401 or 403. The body limit on these routes is one chunk plus headroom. A desktop app on the same computer should try the loopback route first and fall back to the relay on any failure, the way `localWorkspace.ts` already does for reads. Same-computer transfer therefore never leaves the machine, and the relay keeps carrying messages, control and presence unchanged.

## Store

```
~/.lucidity/attachments/<sha256(apiUrl + "\n" + apiKey)>/<attachmentId>/
  manifest.json      { id, name, mediaType, size, md5, sha256?, origin, caption?, preview?, created, ready, refs: string[], deleted?: ISO }
  upload.part        while uploading
  content.<ext>      once ready (or a hard link to the video store's clip)
  preview.jpg        when a preview was generated
```

`refs` lists the request ids that may read the attachment. Uploads are bound when the request naming them is accepted (direct or queued). Imports are bound when the daemon processes the `attachment` frame for the running turn. Videos keep their upload and inspection pipeline in `videos/`; on acceptance the daemon adopts the clip into the attachment store by hard link under the video id, so it is readable like any other attachment while the video cache keeps expiring on its own schedule.

Previews are generated with `ffmpeg` when it is installed, for `image/*` and `video/*`, scaled to 128 px on the long edge. A client may supply its own preview on `start`; it is validated and used instead. Without `ffmpeg` and without a client preview, the reference has no `preview`.

## Retention

- Accepted and referenced: kept until `attachment-delete`. No age, size or count limit evicts it.
- Finished but never referenced (a draft that was never sent, an import whose turn died before the frame was processed): removed 24 hours after creation.
- Unfinished uploads: removed 24 hours after creation. At most 32 unfinished uploads and 1 GiB of partial bytes per account at once.
- Deleted: the tombstone manifest stays so reads and retries answer consistently.
- Re-pairing changes `accountHash`, which orphans the directory; this matches memory and the recall index.
- A reference that names a request this computer does not know (an acceptance that never committed) does not retain content: the sweep treats it as unreferenced.

Durability details: uploads are bound to their request **before** the `accepted` frame is written, and released again if acceptance fails, so a device can read anything an `accepted` frame names. At startup the daemon rebinds from the accepted records (`attachmentBindings` in `runtime.sqlite`) before the first sweep, covering a crash between binding and acceptance. Manifests are fsynced before the rename and the directory is synced after it; the same applies to content renames. Imports copy from the file handle that was opened with `O_NOFOLLOW` and checked, never by path a second time.

History references live in `runtime.sqlite`, which retains frames. The JSONL turn logs under `turns/` are pruned after 24 hours and only feed diagnostic exports; nothing here reads them.

## Out of scope

Person-to-person messages stay text only. Inline `images` and `files` in a request (the legacy base64 fields) still work for the model but are not stored as attachments; clients should upload instead. No cloud replica, no public URL, no cross-computer fetch: a client offline from the computer shows what it cached.
