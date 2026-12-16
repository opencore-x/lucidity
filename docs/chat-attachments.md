# Chat attachments

Contract and implementation notes for the daemon-owned attachment store and its mobile/desktop clients. Everything under **Protocol** is the wire and type contract; the file layout and retention rules describe the daemon. Earlier behaviour (iCloud `Artifacts/`, the seven-day `files/` cache, `artifact` events) is replaced, not migrated: old chat attachments stay where they were and are not readable through the new commands.

**What changes.** Every file, photo or video a person attaches in Code or Ask, and every file an agent delivers with `attach_file`, lands in one account-scoped store on the paired computer: `~/.lucidity/attachments/<accountHash>/`. Accepted content stays until someone deletes it. Only abandoned uploads and unreferenced imports expire. Clients hold references (`ChatAttachment`) in history and read bytes on demand, in bounded chunks, using the relay, a direct desktop WebRTC data channel, or the daemon's loopback route on the same computer. Notes and Journal are untouched; `attach_file` no longer writes into the Notes vault.

## Protocol

The attachment schemas live in `packages/shared/src/chatAttachments.ts` and `packages/shared/src/fileUploads.ts`. Room envelopes and peer signaling live in `packages/shared/src/schemas/harness.ts`. The daemon advertises the base feature as `chat-attachments` and direct desktop reads separately as `attachment-peer`. A client that does not see it must keep today's behaviour (192 KiB chunks, one in flight, no reads).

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

The same `fileId` is the attachment `id`. Clients upload while composing and reference the ids later in `uploadedImages` and `uploadedFiles` (Code and Ask).

### Reading (room `attachment-read`, loopback `/attachments/read`)

```ts
request:  { id, kind: 'attachment-read', command: { attachmentId: string; requestId: string; offset: number; length: number } }
response: { kind: 'attachment-read', requestId, result: { attachment: ChatAttachment; offset: number; base64: string; eof: boolean } }
```

`requestId` is the retained turn the attachment belongs to: the Code or Ask request it was attached to, or the turn whose agent produced it. The daemon refuses a read unless that request exists in its runtime store and the attachment's reference list names it. There is no lookup by id or hash alone. `length` is at most `ATTACHMENT_READ_CHUNK_BYTES` (1 MiB); `eof` is true when `offset + bytes` reaches `size`. Reads are allowed for observing devices, like `message-image`. Reading a deleted attachment fails with the tombstone in the message; the reference itself is still in history with `deleted: true`.

### Direct desktop downloads

The desktop checks its verified cache first. For uncached reads the route depends on the devices.

| Situation | How the bytes travel |
| --- | --- |
| Desktop and daemon on the same computer | Existing authenticated loopback HTTP, with relay recovery |
| Two computers with a reachable IPv4 UDP path | Binary WebRTC data channel, including on the same LAN |
| No compatible peer, blocked UDP or failed negotiation | Existing WebSocket attachment read through the API |

The room connection remains necessary for uncached downloads. It carries signaling, authorization, range requests, metadata and acknowledgements even when file bytes travel directly. A relay outage pauses new reads. This feature does not change mobile transfers, uploads, commands or chat streaming.

**Setup and privacy.** The API must recognize the new signaling request and the paired daemon must advertise `attachment-peer`. The desktop initiates negotiation when a download starts. On macOS the app may request local network access. Denying access leaves the relay available. The relay sees ICE candidates (including local addresses), temporary ICE credentials and DTLS fingerprints. Keep signaling payloads out of logs. Neither device opens the daemon's loopback HTTP server to the network.

By default the peers advertise IPv4 host candidates and contact no external STUN service. Routable networks, including a shared LAN, can work directly. For NAT traversal, set `LUCIDITY_ATTACHMENT_STUN=stun:your-host.example:3478` in each process environment using an approved STUN server. That server learns the public endpoint. Symmetric NAT, denied local network access or blocked UDP may still require the relay. There is no TURN dependency. The same WebRTC negotiation covers LAN and routed connections.

**Protocol.** The desktop sends `{ id, kind: 'attachment-peer', computerId, offer }` in its authenticated room. The daemon verifies its computer ID and replies with `{ requestId, kind: 'attachment-peer', answer }`. Both sides restrict the description to one ordered data channel. The offer ID becomes the peer ID for this daemon socket. Idle channels expire after 60 seconds. Disconnecting closes the channel.

Each ordinary `attachment-read` can include a top-level `peerId`. The daemon performs the same retained-turn, ownership, range and deletion checks before sending anything. The data channel accepts no file commands. The daemon sends frames of up to 32 KiB of binary payload prefixed with the 36 ASCII bytes of the read request UUID. A room reply with `direct: true` and an empty `result.base64` identifies this route. Otherwise the normal reply contains the bytes. The client correlates concurrent reads by UUID and checks the complete file digest before publishing it to the cache.

**Recovery.** Negotiation has a 2.5 second budget. If direct bytes fail to arrive within eight seconds of starting a read, the desktop requests that range through the relay. A failed direct path gets a one-minute cooldown. The relay is a permanent route. A refused attachment read still fails.

**Verification.** After installing dependencies and building the shared package, run the following in `apps/desktop` on a machine with an active IPv4 interface.

```sh
LUCIDITY_TEST_WEBRTC=1 node --import tsx --test src/peerAttachments.test.ts src/localAttachments.test.ts src/chatAttachments.test.ts
```

The opt-in test opens two real WebRTC peers on the test host with simulated room signaling. For two-device acceptance, use a fresh attachment on a separate paired computer, inspect only the direct flag and byte counts, then repeat with UDP blocked and a new uncached file. Compare SHA-256 digests. Test on a routed network separately from LAN. Confirm an unrelated turn and a deleted attachment cannot be read on either route.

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
- `X-Lucidity-Attachment-Session: <token>`, for a desktop or other client that never sees the key. The client sends `{ kind: 'attachment-session' }` over the relay and receives `{ kind: 'attachment-session', token, expiresAt }`; the daemon mints it only for a device the relay admitted to this account's room, so holding it proves the account. Tokens live one hour, at most 64 at once, and are not refreshed on use: ask for a new one before `expiresAt`, and discard the proof after a loopback failure before retrying locally; the current request can fall back to the relay. Observers may request a session (it is a read-only kind).

Desktop binding, exactly:

1. Read `~/.lucidity/editor-endpoint.json` (`{ version: 1, computerId, port }`) and `~/.lucidity/chat-token`. Use the loopback only while relay presence shows `presence.computer.id === computerId`, the same gate `connection.ts` applies to editor reads.
2. Send `{ id, kind: 'attachment-session' }` on the room socket. Keep `token` and `expiresAt` from the `attachment-session` reply in memory for this account only; drop them on sign-out or account switch.
3. Every loopback request carries `Authorization: Bearer <chat-token>`, `X-Lucidity-Computer: <computerId>`, `X-Lucidity-Attachment-Session: <token>`, `Content-Type: application/json`, and no `Origin`.
4. On a loopback failure, discard the proof, fall back to the relay and wait five seconds before trying loopback again with a fresh proof. Refresh a cached proof thirty seconds before `expiresAt`. There is no refresh on use.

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

Person-to-person messages stay text only. Inline `images` and `files` in a request (the legacy base64 fields) still work for the model but are not stored as attachments; clients should upload instead. There is no cloud replica or public URL. A disconnected client can show only what it cached from the selected computer.

## Client behaviour and verification

- Mobile starts photo, document and video uploads on selection. Send joins the existing upload, including its progress, instead of sending the same bytes again. Photo preparation still uses the existing resized JPEG path; videos keep their separate upload/inspection protocol. A changed account or selected computer invalidates the draft's prepared references.
- Desktop uses the local routes only for the selected computer after the relay proves the account. Messages, control and history still use the relay. Photos and documents negotiate bounded relay batches (up to four 1 MiB chunks); local HTTP uses one chunk at a time to preserve ordering.
- Mobile and desktop verify downloaded bytes against the attachment's SHA-256 before publishing a cache entry. Their cache identities include account, computer, turn and attachment. Concurrent opens share one download; a tombstone revokes a cached entry and blocks a late download from recreating it.
- Mobile keeps up to 512 MiB of completed cached files, desktop up to 1 GiB, evicting older copies. Eviction never deletes the daemon's durable original. Cached files remain usable when the computer is offline; an uncached file waits for that computer to return.
- Desktop Code automatically downloads up to two visible images at a time. It retries temporary failures on reconnect and resumes from completed chunks in the same session while the partial file remains cached. Image errors offer inline Retry. Desktop supports thumbnail hover and click-to-open images, video/PDF viewing and saving files. Mobile supports tap-to-open images, video playback and document sharing. Agent screenshot handoffs preserve original image indexes when another image is deleted.

Local verification on 22 November 2026 covered mobile typechecking and targeted tests, desktop typechecking/build/browser interactions, and daemon/runtime/MCP/relay checks. `node --import tsx --test scripts/local-attachments-check.mjs` from `apps/desktop` exercises the actual local HTTP route, desktop upload/download and cached reopening after its isolated daemon stops. No installed daemon was restarted and no mobile build or publication was performed. Native iPhone/iPad and Windows acceptance remains outstanding, including device switching, video/PDF opening and offline cache behaviour.
