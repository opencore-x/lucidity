# Direct sends

A message that reaches the computer without going through the relay is admitted in one place, `apps/daemon/src/room/directWriteDoor.ts`. The same-Mac socket (`apps/daemon/src/hostWrites`) uses it today and a Wi-Fi transport is meant to use it too. It works whether or not the relay is up. It only exists with `LUCIDITY_RELAY_CODE_CONTROLLER=1` and a transport switch (`LUCIDITY_DAEMON_HOST_WRITES=1` for the same Mac), all off by default.

## Who may write

Only the device holding Code control. The relay decides who that is and tells the computer, and it sends a change of holder before it forwards anything from the new one, so the old device loses both routes together. While the computer's relay socket is down or silent, the device named last keeps control. Once the socket reopens, nobody holds control until the computer has registered and the relay has named someone, because the relay can already forward another device's message in that gap.

If only that device's relay link is lost while the computer stays connected, the relay keeps naming it, under the same generation, for five minutes or until another device takes control. That covers only a socket that ended without a close frame. A clean close, removing or signing out the device, unpairing, deleting the account, or a changed release or protocol ends it at once. Five minutes rides over several reconnects (the heartbeat reaps a dead socket in 15 s and clients back off to about 30 s) and is the longest a device that signed out while offline, which the relay never hears about, could keep direct control. This is relay behaviour, behind `LUCIDITY_RELAY_CODE_CONTROLLER`, so it needs an API release.

## Answers

`access` returns `allowed`, `refused` or `unknown`. `refused` is final and the message must not be tried on another route: no grant, an expired grant, another device or account holding control, or a worktree or Main the grant does not cover. `unknown` means nothing was judged, so the caller keeps the message and may use the relay: the relay has named nobody, control left and came back since the grant was issued (get a new grant), the computer is draining for an update, or the room client has not started.

`send` and `receipt` return `receipt`, `denied` (final), `review` (show it to the person) or `unavailable`. After `unavailable` or a lost reply, ask for the receipt before sending again, on either route. The request ID makes a message that arrives twice run once.

The door takes a queued message for a worktree or for Main with its images, files, reply tag, Fast mode and provider choice, up to 48 MiB. Uploads the message names are read and bound to it before it is saved, and released if it is not. Video is refused and stays on the relay, as do changes to a conversation's model and effort settings.

## Main

Main is a repository's own checkout, named by its repository with no worker. The same-Mac socket takes it under the same rule about who may write, and only while the computer allows coding in Main (`allowInPlace`). With that off the answer for Main is `unknown`, so worktrees keep working and a message for Main waits or goes to the relay, which refuses it when it runs. Main has a real conversation revision. A message written before Main was cleared gets a `missing` receipt naming the new revision, and Desktop says the conversation changed, as it does over the relay. The Wi-Fi route does not take Main: its message shape still requires a worker and its grants name none.

An offer names the repositories whose Main it covers in `checkouts`, left out when there are none. Desktop adds them only when the agent reports `same-mac-main`, and the API holds the offer back with a 503 if the live computer doesn't. An API from before Main rejects the field with a 400, and Desktop then offers the worktrees alone. An older Desktop never sends it. So an agent or API older than this keeps taking worktree sends, and Main stays on the relay until both are updated.

## What Desktop does

With `LUCIDITY_DESKTOP_HOST_WRITES=1`, a queued text message for a worktree or Main goes to the agent on this Mac first, relay up or down. The relay takes it instead when this Desktop does not hold control (its send is what takes control back), when no grant covers the conversation, or when the agent does not answer. With the relay up the attempt gets 200 ms to find the agent and 1 s to be answered, and anything that may have left is checked by receipt over the relay before it is sent again. Only a `denied` reply is a refusal: the message stays saved with Retry, and is not moved to the relay by itself. A 403 means the grant ended before anything was judged.

## After Desktop is reopened

Desktop holds its offers in memory, so quitting it ends them. `LUCIDITY_DESKTOP_KEEP_HOST_WRITES=1`, on top of `LUCIDITY_DESKTOP_HOST_WRITES=1`, also saves them in `host-write.enc` in Desktop's data folder, encrypted with Electron safeStorage as the sign-in is. With it off nothing is written and an earlier file is removed at startup. If safeStorage is unavailable or the file can't be read, the file is removed. There is no plain copy.

A saved offer ends when it would have anyway, 24 hours after it was first made. A restart doesn't extend that. A clock set more than a minute behind the last save drops it, and its age also counts from how long the Mac has been up. Offers are tied to the sign-in, the Desktop build, this Mac's pairing and the agent's version and protocol. Sign-out, another account, unpairing or pairing again, a refusal and expiry remove them. A file that expires while Desktop is closed is removed at the next start.

The agent is still the judge and keeps its grants in memory only, so restarting the agent or the Mac while offline ends sending, and nothing Desktop saved brings it back. After reopening, Desktop asks the agent whether it still holds an offer before it says messages go straight to this Mac. Listing the chats after a cold start still needs same-Mac offline reads.

## Live output

While the relay is down, Desktop reads the output of unfinished turns from the agent with `/output` on the same socket: up to 16 turns of one granted worktree or Main, each from the last frame Desktop has. It only reads frames the agent saved, so it runs nothing and can be repeated. It asks every 200 ms while frames arrive, slowing to 2 s when the turn is quiet and 5 s when the agent does not answer, and schedules nothing when no turn is unfinished. A turn started elsewhere (another agent, an automation) shows up when the conversation's history is read, and queue changes arrive as frames of the turns Desktop follows.

## Stop, steer, queue actions and approvals

`/action` carries `cancel`, `steer`, `permission` and `queue-control` requests to the agent's own handlers, so both routes behave the same. The door checks control as for a send, and every turn named must belong to the granted conversation. A 403 or 503 means nothing happened and the relay takes it. An attempt that may have arrived is never sent again: it is checked through history the way a lost relay reply is (Stop alone repeats, since stopping twice is harmless). Terminal input, stopping a run command, editing or reordering queued messages and model settings stay on the relay. Terminal input has no request ID the agent can deduplicate, so repeating it would type twice.

## Adding a transport

The transport authenticates its caller and holds the grant. Add its switch to the `directWrites` condition in `apps/daemon/src/index.ts` and pass `directWrites` to whatever serves it.

```ts
// When issuing a grant, only for the device that holds control now.
const holder = door.holder();
if (holder?.accountId !== accountId || holder.deviceId !== deviceId) return;
const grant: DirectGrant = { accountId, computerId, deviceId, protocol, version,
  pairingGeneration, controllerGeneration: holder.generation, expiresAt, worktrees };

// For each authenticated request. Read the grant live so that revoking it takes effect mid-send.
const live = () => stillPaired() ? grants.get(token) : undefined;
door.access(live(), { repoId, workerId });
await door.send('lan', live, { id, repoId, workerId, revision, body, digest });
await door.receipt('lan', live, { id, repoId, workerId, revision, body, digest });
```

`deviceId` is the ID the relay uses for the device when it holds control (the installation group). `pairingGeneration` is any string that changes when the pairing does. `body` is the exact JSON of the queued request and `digest` its SHA-256, as `freezeCodeSend` makes them. A grant covers Main only if it also lists the repository in `checkouts`, which only the same-Mac grant does.
