# Guided computer setup

Task #441. The desired experience is **install → connect your account → choose AI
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
2. **Connect:** open the account approval page on the existing API host. A signed-in
   person confirms the computer name and matching code. Signing in never approves
   automatically. Keep the local page open and show waiting, expiration and retry.
3. **Choose AI:** check the actual pinned providers without inference. Reuse an
   existing subscription login; provide a specific next step when login is needed.
   Authentication is not proof of available inference allowance.
4. **Make it yours:** task access and scheduled work are explicit choices. Repository
   access remains off. Explain foreground lifetime on Windows before finishing.
5. **Ready:** distinguish saved configuration from a connected, running agent.

The first implementation is the browser-based connection and configuration slice,
including credential management and diagnostics. Phone-native QR approval, signed
installers, OS credential-vault migration, guided provider browser login, Windows
background installation and updates are subsequent increments. The existing
Electron auth spike will eventually host this experience; it must adopt the same
service rather than start another scheduler. This PR does not publish or activate
the new API or desktop package.

## Connection contract

Provider authentication and Lucidity account authorization are separate. Pairing
approval requires a Clerk-authenticated human, never an existing MCP/API key.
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

The local setup server binds only to loopback, validates Host and Origin, requires
a random session token on every operation, sets no-store and a restrictive CSP,
limits request bodies, and never puts credentials in logs or the UI. New setup
must not overwrite an existing configuration. Pending credentials are stored with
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
before ongoing company use. Keep the npm release at 0.2.0 until this source is
reviewed, packaged and validated; `setup` is not in the already published version.
