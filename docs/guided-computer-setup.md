# Guided computer setup

Task #441. [Brand artwork and colour direction](brand-direction.md). The desired experience is **install → connect your account → choose AI
→ make it yours → ready**. Core mobile use remains independent of this flow.

## Interaction

`lucidity setup` opens a private page on this computer in the default browser.
An uncluttered two-column composition gives the left side to Lucidity's identity,
a small progress rail and a phone/computer illustration. The right side contains
one decision at a time. Use warm neutral surfaces, generous space, a restrained
blue accent, strong typography, clear focus rings, and light/dark themes. On a
phone or narrow window, the rail collapses above the content. Motion is decorative
and respects reduced-motion preferences.

1. **Welcome:** explain what connecting adds. No setup jargon or credentials.
2. **Connect:** open the account approval page at `lucidity.build`. A signed-in
   person confirms the computer name and matching code. Signing in never approves
   automatically. Keep the local page open and show waiting, expiration and retry.
3. **Setting up:** starts as soon as the computer is approved, with no questions.
   Claude and Codex each get a row that ticks when the pinned provider is already
   signed in, and gives a specific next step when it isn't; a missing sign-in never
   blocks setup. Authentication is not proof of available inference allowance.
   Task access, memory and automations turn on, Lucidity is added to every Claude
   Code and Codex install found, and the installer path starts the background
   service. Each row ticks as the work completes. Scheduled briefings and repository
   access stay off. The npm path says the agent runs only while its terminal is open.
4. **Ready:** distinguish saved configuration from a connected, running agent. From
   the installer, Lucidity Build brings itself to the front when setup exits, and an
   **Open Lucidity Build** button (`lucidity-build://open`) does the same if it
   didn't. From npm, the main action is **Download Lucidity Build**, with the same
   link for people who already have it.

### Computer setup in Lucidity Build

Sign in to the desktop app in the browser. This step only approves the desktop
session. Choosing an existing remote computer leaves the bundled runtime packed.
A new account must connect one computer before using Code. An established
workspace can stay open through temporary connection losses.

Choose **Use this computer** to set up locally. If a different computer is
already paired, review the two rows marked **Will disconnect** and **Will
connect**. **Cancel** keeps the current pairing. **Disconnect and switch**
changes remote access without moving files or repositories. The app checks
the previous computer ID and pairing time again before switching. If another
device changed the pairing or work is still running, review the current state
and retry once it is safe.

After a reinstall, a matching computer name alone still requires confirmation.
Lucidity can restore a verified local installation using its persistent
computer ID and a local credential belonging to the signed-in account. A
different account's configuration is never adopted. A previously verified
configuration can be reconnected after revocation if its recorded owner and
file digest still match.

The desktop main process starts the bundled `updates setup CONFIG --app`
only for local setup or verified local recovery. The child supplies a private
loopback session on stdout. It prepares the runtime before the desktop submits
a local pairing code, then finishes configuration and starts the service.
If the switch response is lost, the app checks approval and pairing state
before retrying. Setup waits for the paired daemon to connect. Closing the
desktop leaves the installed service running.

**Settings → Computer → Disconnect computer** removes the pairing without
choosing a replacement. Connect a computer before using Code again. A desktop
session issued before computer management was available may require signing
in again to authorize changes.

## Connection contract

Provider authentication and Lucidity account authorization are separate. Standalone pairing
approval requires a Clerk-authenticated human. Desktop-driven setup uses the
separately approved desktop session. An MCP key cannot approve a pairing.
The computer creates random credentials locally; only their hashes reach the
server. A short-lived pairing has an independent secret for polling and a public
verification code. The browser never receives the computer credential. Approval
atomically binds that credential to the signed-in account. Repeated approval,
expiration and polling with the wrong secret cannot change that binding.

Computer credentials live in a separate personal table. Existing single-key
Settings/MCP behavior remains compatible; adding or revoking a computer never
rotates that existing key. Credential revocation must close its live room socket.
The current relay still permits one controlling computer per account; additional
credentials do not promise simultaneous execution on multiple computers.

### Desktop computer management API

Desktop sign-in sends `desktop: true` with the existing
`POST /api/auth/computers/begin` payload. The usual browser approval binds that
desktop credential to the account. The desktop uses its approved `Bearer luc_pc_…`
on all three routes under `/api/computer-setup`. Existing unmarked credentials
receive `403 DESKTOP_SIGN_IN_REQUIRED` and need a new desktop sign-in. The API
cannot establish their original purpose from their device labels or roster.

The local daemon begins the pending connection with the same endpoint and the
existing `name`, `secretHash` and `keyHash` fields plus
`"setup": {"accountId": "the Lucidity user UUID", "computerId": "the daemon installation ID"}`.
It gives the desktop the returned 24-character code and keeps its polling secret
and raw key local. The setup code is single-use and can only be approved by a
desktop signed into the named account. The existing browser approval flow
handles unscoped codes.

- `GET /api/computer-setup` returns `{}` when unpaired, or
  `{computerId, pairedAt, sharedCredential, activeWork}` when paired. An offline
  recorded host still has an ID and pairing timestamp.
- `POST /api/computer-setup/switch` accepts JSON with `code`,
  `expectedComputerId` and `expectedPairedAt`. Send the exact ISO `pairedAt`
  from status or room presence for a paired computer. For first setup send
  `expectedComputerId: null` and omit `expectedPairedAt`. Success returns the
  new status. Replacing the same installation ID advances the pairing timestamp.
- `POST /api/computer-setup/disconnect` accepts JSON with `expectedComputerId` and
  `expectedPairedAt`. Success returns `{}` and leaves desktop/mobile sign-ins
  connected. The existing `POST /api/auth/computers/disconnect` still signs out
  the calling desktop credential.

An outdated ID or timestamp returns `409 COMPUTER_CHANGED`. Refresh status
before presenting a new confirmation. Known active relay work or a competing
setup change returns `409 COMPUTER_BUSY`. The relay has no visibility into an
offline host’s local jobs. Expired, consumed or account-mismatched codes return
`410 PAIRING_UNAVAILABLE`. A rejected request leaves the old binding intact.

Switch and disconnect close the old AI and updater host sockets. A previously
observed dedicated host key is revoked. Shared API keys remain usable by
integrations, while managed relay hosts must present the current installation ID
and the dedicated key issued for that pairing. A disconnected account needs
a fresh approval to admit another host. Older offline records can
lack a credential binding. Unlinking those records blocks their return as a
relay host and leaves any unverified historical sign-ins available for review.

After disconnecting or removing a host in Devices, standalone npm setup can
also recover through a newly approved browser code. The API reserves that exact
new credential until the daemon first connects with its installation ID.
Pairing status and room presence both report the account as unpaired until
that connection. Browser approval cannot replace a managed host that is still
paired, or authorize a previously revoked credential.

Deploy migration `0096_computer_setup_binding` with the updated API before
shipping desktop and daemon clients that use this contract.

The local setup server binds only to loopback, validates Host and Origin, requires
a random session token on every operation, sets no-store and a restrictive CSP,
limits request bodies, and never puts credentials in logs or the UI. Standalone setup
must not overwrite an existing configuration. Desktop reconnection checks the
configuration hash before replacing credentials and retains existing preferences. Pending credentials are stored with
restricted permissions so a lost browser response can be recovered. Setup expires
and can be cancelled. Production URLs require HTTPS; explicit loopback URLs are
allowed for development.

## Validation and release

Exercise real routes against disposable Postgres for expiration, concurrent/repeated
approval, authentication, revocation and isolation from the existing API key.
Test the local server's origin/host/token checks, config preservation and retry.
Inspect rendered UI at desktop/mobile sizes, in both themes, with keyboard-only
navigation and reduced motion. Distinguish fixture-driven browser tests from real
Clerk/provider and physical Windows/Android acceptance.

Apply the additive migration and deploy the API approval page before distributing
the CLI that uses it. Configure Clerk for the API-hosted approval origin and test
ordinary signup, OAuth redirects and MFA there. Complete production Clerk migration
before ongoing company use. Guided setup and automatic client registration are
included in the 0.3.0 package; the earlier 0.2.0 package does not contain `setup`.

## Initial implementation evidence

The initial slice is implemented in `feat/guided-computer-setup`. These are actual
browser captures; the account and provider responses in the local flow are fixtures.

![Desktop welcome](images/guided-setup/welcome-desktop.png)

[Mobile layout](images/guided-setup/welcome-mobile.png) ·
[Dark theme](images/guided-setup/welcome-dark.png) ·
[Choose AI](images/guided-setup/providers.png) ·
[Permissions](images/guided-setup/preferences.png)

Validated on macOS with Node 22:

- Repository type checks and lint pass (91 existing mobile warnings, no errors).
  All 705 tests pass, including the API integration suite against disposable local
  Postgres; no API tests were skipped.
- Pairing tests cover human authentication, account isolation, concurrent approval,
  expiration, cancellation, and preservation of the legacy API key. Real WebSocket
  tests check immediate daemon messages, targeted revocation, and revocation during
  authentication, without making unrelated live clients disconnect.
- The local setup tests cover Host/Origin/session-token checks, an exclusive setup
  lock, resumption, approval before config creation, preservation of existing config,
  and refusal to overwrite a pending setup for a different API origin. Legacy
  scheduled work stays enabled; new setup honors an explicit opt-out.
- Isolated Chrome completed welcome → connection → provider → preferences → saved
  config against the real local server with fixture account/provider responses.
  Checked 1440×1000 and 390×844 layouts, no horizontal overflow, light/dark themes,
  reduced motion, keyboard activation of the primary action, and refusal to continue
  with an unavailable provider. No browser script errors occurred.
- The actual Clerk sign-in component loaded in Chrome using the configured public
  development key. This is **not** a completed live login/approval check. Both actual
  pinned Claude and Codex providers reported authenticated on the developer's Mac;
  these checks did not run inference.
- A clean global npm install of the unpublished archive passed on macOS, including
  the installed setup page, CLI commands, provider binaries, and both MCP entry
  points (32 tools each). CI runs this
  on Windows, macOS, and Linux with both global and local npm installs.

Still required before release: real Clerk signup/login, OAuth redirects and MFA on
the approval host, approval/revocation through that live session, then physical
Windows + Android and Mac + iPhone/iPad acceptance. Mobile-sized Chrome coverage is
not physical device coverage. No mobile binaries are included in this slice.

## Hosted API activation — 12 September 2026

PR #329 merged as `fb7a38b7`. Production migration `0034_red_sinister_six`
was applied through Drizzle after all 34 previous migration hashes and timestamps
were verified. The resulting 35 journal entries match the source migrations.
Render deployed the API through its existing `main` branch integration. The owner
chose the light appearance for the hosted approval page, including on devices that
prefer dark mode.

[Connect a computer](https://lucidity.build/connect-computer) loads the real
Clerk sign-in form on desktop and mobile, without browser errors or mobile overflow.
Live checks verify request creation, secret-protected polling/cancellation, and
rejection of unauthenticated approval and unapproved credentials. An oversized
request exposed a 500 response during activation; the follow-up regression covers
JSON 413 responses for both fixed-length and streamed bodies.

The owner completed a live sign-in on the original API host and approved a temporary pairing. Its credential
authenticated successfully, then proof-based cancellation revoked it and the API
rejected it with 401. The installed daemon was not replaced. Clerk remains in
development mode; separate signup, OAuth/MFA and management-screen revocation
acceptance remain pending. npm `0.3.0` includes `setup`; users of the earlier
`0.2.0` package need to upgrade. The API deployment does not update an installed
daemon or mobile app.

### Public domain

The setup UI uses `https://lucidity.build/connect-computer`. The old
`lucidity.my` and `api.lucidity.my` approval addresses redirect to it, with browsers
preserving the pairing code in the fragment. New setups save `https://api.lucidity.build`.
Configurations saved by daemons up to 0.13 keep `https://api.lucidity.my`, which reaches
the same API and relay and stays served.
Explicit development or custom API origins use their own approval page.

Both domains point to the existing Render service. For Cloudflare DNS, use a
DNS-only CNAME for `@` pointing to `lucidity-r6p0.onrender.com`, plus `www` with
the same target for Render's automatic redirect to the apex. Verify DNS and TLS
on Render before deploying the canonical redirect. `/` on the API host retains
its JSON health response. The domain change needs no database migration.

## Preview and rollout notes

Build the source with `corepack pnpm --filter @lucidity/daemon... build` and run
`node npm/bin/lucidity.js setup`. The preview requires a fresh configuration
location: setup intentionally refuses to replace an existing `~/.lucidity/config.json`.
Developers can use the exported `createSetupServer({directory, apiUrl})` with a
disposable directory and a local API for isolated acceptance, without changing
home-directory settings. Test-only fetch/provider injection never applies in the CLI.

The first release still requires Node 22+ and an npm installation. Missing provider
sign-in is explained with an official CLI login next step; starting that browser
login automatically is a subsequent increment. Setup saves the separate computer
credential locally, builds the normal daemon config, and uses the existing internal
MCP wiring. Optional registration for independent Claude Code/Codex sessions is now part of
local setup; see [automatic client MCP setup](automatic-client-mcp.md).

New setup writes task access and scheduled work off unless selected. Folder/repo
access stays off. `scheduledWork` is a master config switch in this slice; the mobile
settings editor does not yet expose it. Existing config defaults preserve previous
schedules. Credentials currently use restricted-permission local files; migration to
OS credential vaults and Windows ACL acceptance remain on the delivery task.

After finishing, the CLI starts the existing daemon in the foreground. The final
screen says that Lucidity is starting and asks the user to confirm readiness on the
phone; it does not equate saved config with a live connection. Windows background
startup and signed installers remain necessary for the intended everyday experience.
