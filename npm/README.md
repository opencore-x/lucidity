# Lucidity

Lucidity's local personal agent, CLI, and MCP server. Manage tasks, projects,
milestones, comments, and local markdown notes from an MCP client, or run Lucid
on your machine for scheduled briefings and interactive chat.

Visit [lucidity.build](https://lucidity.build/) to learn about Lucidity.

## Install

Requires Node.js 22 or newer.

```sh
npm install -g @opencorelabs/lucidity
lucidity setup
```

The package includes the CLI, daemon, MCP server, and their internal libraries.
It also provides the `lucidity-daemon` and `lucidity-mcp` commands.

## MCP server

After connecting your account with `lucidity setup`, select **Use Lucidity in
Claude Code** and/or **Use Lucidity in Codex** to add the tools automatically.
You can select both; each client keeps its own account and subscription.
For an already configured computer, run `lucidity setup` again for the app choices,
or run `lucidity setup-mcp` to connect detected clients. No token copying is needed.
Open a new client session afterward and approve any tool permissions it requests.
See [automatic setup and recovery](https://github.com/opencore-x/lucidity/blob/main/docs/automatic-client-mcp.md).

### Manual setup for other MCP clients

Generate an API key in the Lucidity app under **Settings → API Key**. Configure
your MCP client to launch `lucidity mcp` with that key in `LUCIDITY_API_KEY`.
For clients using JSON configuration:

```json
{
  "mcpServers": {
    "lucidity": {
      "command": "npx",
      "args": ["-y", "@opencorelabs/lucidity", "mcp"],
      "env": {
        "LUCIDITY_API_KEY": "luc_your_api_key_here",
        "LUCIDITY_API_URL": "https://api.lucidity.build"
      }
    }
  }
}
```

Optional environment variables:

- `LUCIDITY_NOTES_PATH`: an absolute path to your markdown notes directory.
- `LUCIDITY_VAULT_PATH`: an absolute path to Lucid's memory directory.

The MCP server itself does not require Claude Code. Keep credentials in your
personal client configuration rather than your repository.

## Connect a computer

A computer is optional. The phone can manage tasks, projects, collaboration, and
journal storage without it. Connecting this agent adds AI conversations and any
local capabilities you explicitly enable.

The package installs exact Claude Agent SDK and Codex runtime versions, including
the native binaries for your operating system. Do not omit optional dependencies.
A separate global provider CLI is only needed to establish or refresh its login;
it does not choose the runtime used by Lucidity.

Authenticate the provider you intend to use on the same computer/account:

- Claude: sign in with Claude Code using a supported Claude subscription.
- Codex: run `codex login` using ChatGPT authentication.

On Windows, install Git for Windows (including Git Bash) for Claude and local
coding tools. The initial Windows pilot runs the agent in a terminal; automatic
background installation, `status`, and `uninstall` currently support macOS only.
Closing the terminal or sleeping the computer makes its AI features unavailable.
Core mobile data remains available through the hosted API.

Run `lucidity setup` to open the guided page. Sign in on the
[computer pairing page](https://lucidity.build/connect-computer) and approve
this computer, then select an authenticated provider. If you use both Claude and
Codex, keep both provider logins on the computer; Lucid uses the provider selected
for each conversation. The optional client checkboxes can connect Lucidity's MCP
tools to both apps regardless of that default.

Review task access and scheduled work, which start off, then finish setup to start
the foreground agent. No API key or JSON editing is needed. The connection is saved
under your user profile in `.lucidity/config.json`; keep it private.

Keep the terminal open on Windows. Use Ctrl+C to stop the agent and
`lucidity --deliver stdout` to start it again. On the phone, use the same Lucidity
account and open **Connect a computer** to see the computer and provider status.
AI uses the selected provider's subscription allowance; Lucidity does not switch
providers or fall back to API billing automatically.

Existing configured users can run `lucidity setup-mcp claude codex` to register both
clients without pairing again or starting another daemon. Manual configuration for
advanced or self-hosted setups remains in the daemon guide.

On macOS, `lucidity install` registers and starts a background agent at login.
Use `lucidity status`, `lucidity chat`, and `lucidity uninstall` to manage it.
See the [daemon guide](https://github.com/opencore-x/lucidity/tree/main/apps/daemon)
for permissions, schedules, repositories, and provider configuration.

## Source and license

The agent and bundled Lucidity libraries use the Lucidity Commercial License
in `LICENSE`. New packages omit original Lucidity TypeScript/Swift source,
declarations and source maps. Third-party dependencies retain their own licenses and notices. Previously published versions, including 0.9.6,
retain their original AGPL licensing and included source. Compiled JavaScript
remains inspectable; this packaging policy does not encrypt executable code.

## Building a release

From the repository root, install workspace dependencies and run:

```sh
# On Apple Silicon macOS, build speech support for the public release first:
npm run build:speech --prefix apps/daemon
npm run pack:npm
npm run verify:npm
npm run verify:npm -- --local
```

This builds the agent and its workspace dependencies, vendors the internal
libraries as local file dependencies with a private Zod 3 copy for MCP, writes the publishable archive to `dist/npm/`, and verifies the CLI
and MCP server from isolated global and local installations. Use the GitHub
publishing command below for approved releases. Its OIDC authentication runs
automatically and does not depend on a local npm login.
The private workspace packages do not need separate npm publications. Packing now generates a version-3 `npm-shrinkwrap.json` from the clean staging package with scripts disabled and optional dependencies included. That exact lock travels inside the archive; managed installations use `npm ci` against it.

For local managed-update acceptance, `npm run pack:npm -- --managed` writes a separate candidate to `dist/npm-managed/` and adds the protocol-1 managed runtime declaration. The ordinary publication workflow does not select that directory or enable managed installation. This candidate still needs bootstrap, packaged update/rollback and platform acceptance before a release can enroll computers.

Managed candidates expose `lucidity updates prepare|setup|install|run|status CONFIG`. Preparation takes an absolute path to a bootstrap seed containing trusted public keys, the signed catalog's HTTPS address, an exact initial artifact, a private installation directory and the absolute `npm-cli.js` path. The schema is in `apps/daemon/src/updates/bootstrapConfig.ts`; no production seed or signing key is bundled yet. Preparation verifies the catalog before and after installing dependencies, saves `bootstrap.json` inside the chosen directory and leaves the current agent running. Retrying preparation and installing the service both require fresh signed policy.

`updates setup CONFIG` prepares the runtime and opens guided account/provider setup. After saving preferences, the page offers an explicit Enable background startup action. It installs the prepared service without also starting a foreground daemon. Failures preserve pairing and preferences; reopening the same command on a configured computer offers the background step directly. This command supplies the installer callback locally; the browser cannot choose executable paths, bootstrap files or commands. A production desktop installer still needs to bundle a verified bootstrap runtime/seed and invoke this entry point; this command alone does not add that payload to desktop packages.

Alternatively, after pairing through ordinary setup, finish active computer work and stop the old agent before using `updates install` with the prepared `bootstrap.json`. Installation refuses an active daemon, a loaded legacy macOS agent or a different service definition. It registers a per-user LaunchAgent on macOS, a Task Scheduler job on Windows or a systemd user service on Linux. Windows background startup uses the signed-in user's interactive session; keep the PC awake, online and signed in. A partial registration that already created an OS service may require recovery rather than blind retry. Native lifecycle, real-provider and managed upgrade acceptance remain required before rollout.

The background service pins its updater executable to a prepared runtime. Retain that runtime even after newer daemons are installed. Routine daemon updates do not modify the supervisor, Node or npm. macOS and Windows managed packages now expose `updates upgrade-bootstrap REQUEST` and `updates rollback-bootstrap RECEIPT` for explicit, stopped-service migration using operator-provisioned Node/npm. They preserve the journal and do not start or stop services. See [the migration runbook](../docs/daemon-updates.md#explicit-supervisor-and-toolchain-migration) for request fields, trust boundaries and native acceptance requirements. The Linux adapter, updater-protocol changes and automatic supervisor replacement remain open. `updates status` prints the last diagnostic status and does not prove that the service is currently connected.

Run `npm run verify:managed` after packing a managed candidate. It installs the archive's own updater and resolves dependencies on the build machine, prepares three complete versioned fixtures from that archive and exercises actual daemon startup, replacement and failed-start rollback against a local relay. A child-only JavaScript home override isolates the daemon's files without changing `HOME`; by default work admission stays paused, so the check makes no provider requests. Synthetic version increments verify the replacement mechanism, not compatibility between historical releases. Add `-- --active-work` to exercise a real shell command through the packaged workspace relay: replacement waits for it to finish, admission rejects a new command during the switch, and replaying its ID returns the persisted receipt after both update and rollback without executing twice. This mode uses isolated provider configuration and submits no AI prompts. It does not establish durable AI queue retention or historical client compatibility.

For explicitly authorized real-provider acceptance, set `TEST_CODEX_AUTH_FILE` to an existing Codex `auth.json` and run `npm run verify:managed -- --active-ai`. This mode uses two small real Codex turns and subscription allowance. It copies authentication into a disposable provider home, without copying provider configuration or MCP servers, and removes that copy during cleanup even if the test fails. The first turn drains before replacement; its accepted follow-up resumes the same provider session afterward. Both completion receipts must replay unchanged after replacement and broken-start rollback. Failed fixtures retain diagnostics with the authentication copy removed. This mode uses a local relay and synthetic versions, not the installed account profile, historical releases or a machine reboot. Add `--connection-loss` to either active mode to drop the relay during the active turn and again after replacement. The AI mode pulls saved receipts after reconnect without resubmitting either prompt; it requires the first turn to remain active until update drain begins.

The release workflow's manual `managed=true` input runs the default paused-work check on Windows, macOS and Linux, alongside the existing global/local install matrix. It rejects `managed=true` with `publish=true`. Real-provider acceptance remains an explicit local opt-in. This is a check-only candidate path until real released-client fixtures, service installation acceptance and production signing/enrollment are ready.

To exercise Claude instead, set `TEST_AI_PROVIDER=claude` and `TEST_CLAUDE_AUTH_FILE` to a fresh Claude `.credentials.json`, then use the same `--active-ai` command (optionally with `--connection-loss`). Preflight requires at least 30 minutes of remaining access-token lifetime before creating a fixture or installing anything. It copies only the subscription OAuth metadata and access token, omitting the refresh token and unrelated credentials, so the fixture cannot rotate a copied refresh token and leave the original login stale. Provider settings, integrations and the live account profile are not copied. It uses subscription allowance and removes the credential copy on success or failure. The default remains Codex. Native Mac and Windows Claude queue continuation, relay loss, update and rollback passed on the same `d4e7c7c5` archive. A later Windows cold-restart rerun stopped at authentication with expired saved credentials, before AI dispatch; refresh the original login before repeating it. Mac subscription/model discovery also passed with the access-only fixture credentials. Run `node --test scripts/managed-ai-auth.test.mjs` for the credential-isolation checks.

Add `--cold-restart` to reopen the saved journal and create fresh supervisor/host
objects after successful replacement and broken-start rollback. It checks that
the healthy runtime, accepted catalog/client state and failed-version exclusion
survive recreation. Active modes also replay their saved work receipts from the
new daemon process. This does not reboot the OS or test login-time service startup.

With `--active-ai`, add `--control-loss` to disconnect the packaged daemon's
inherited supervisor IPC while its first turn is running. A competing host must
fail to acquire the daemon lock; the orphan must finish its active turn without
starting the queued continuation, then exit. A fresh host resumes that saved
continuation in the same provider session. Receipt replay is checked again after
replacement and rollback. This injects IPC loss while the test parent remains
alive; it does not terminate the OS supervisor or replace an installed service.

After building the daemon, `npm run sign:updates -- CATALOG KEYS KEY_ID PRIVATE_KEY ARTIFACT_PATHS OUTPUT [PREVIOUS_ENVELOPE]` signs a local catalog without uploading it. `CATALOG` follows the version-2 shared schema; `KEYS` maps trusted key IDs to public PEM strings; `ARTIFACT_PATHS` maps each newly declared daemon version to its tested source archive's local path, plus `VERSION:PLATFORM` entries for every `runtimeArchives` artifact. Managed clients download these complete platform archives without invoking npm; see [complete runtime packaging](../docs/daemon-updates.md#complete-daemon-update-archives-25-november-2026). The signer checks archive bytes and SHA-512, key identity, sequence advancement, expiry and immutable prior declarations. Sequence 1 is the only allowed starting point without a predecessor. An authentic expired predecessor can still establish history, but the new catalog must be fresh. The output must be a new file. Keep the private PEM outside the checkout and never include it in a bootstrap seed or release artifact. These checks do not prove client compatibility or replace the install/rollback acceptance matrix.

Set `LUCIDITY_NPM_VERIFY_CACHE` to an absolute directory to reuse package downloads between verification runs. Each run still installs into a fresh temporary prefix, refreshes registry metadata and checks package integrity. The cache must be outside that temporary installation and is retained after verification. Without this variable, each run uses its own disposable cache.

Before activating a coding runtime update, run `node scripts/check-agent-messaging-package.mjs /path/to/node_modules/@opencorelabs/lucidity`. This checks the installed MCP and daemon together using a disposable SQLite ledger, fake accounts and no provider inference: scoped await discovery, timeout, completion, failure/cancellation, reconnect and access checks. A passing package check still requires a subsequent real Code turn to verify live tool availability.

For legacy idle checks, `python3 scripts/daemon_idle.py ~/.lucidity/turns/runtime.sqlite` reads one consistent ledger snapshot. Held follow-ups awaiting review remain saved and do not count as executing work; active/queued turns, automations, shells and unknown unfinished runs still block. Counts may include both a run and its queue record. This diagnostic is not an admission fence or restart authorization; retain the installer's activation guards. Check it with `python3 scripts/test_daemon_idle.py`.

```sh
LUCIDITY_NPM_VERIFY_CACHE="$PWD/.context/npm-verify-cache" npm run verify:npm
LUCIDITY_NPM_VERIFY_CACHE="$PWD/.context/npm-verify-cache" npm run verify:npm -- --local
```

When the speech helper has been built, the archive includes its executable,
third-party FluidAudio notices and dependency license texts. Lucidity Swift
source and build manifests are not included.
The helper runs only on Apple Silicon macOS; other platforms retain the regular CLI
and MCP experience. The install verifier checks its startup without downloading models.

The `npm release checks` workflow runs when an `npm-v*` tag is pushed, or when manually started for a release candidate. Ordinary pull requests and branch pushes do not start the cross-platform matrix. To check a candidate on `main` before tagging it:

```sh
gh workflow run npm-package.yml --ref main
```

Select the candidate branch or tag with `--ref` when it is elsewhere, and confirm the run's commit matches the source being released. Pushing a release tag already starts a run, so no additional manual dispatch is needed for that tag. Review the complete matrix result before publishing the release archive.

To publish an approved stable version from `main`, set its exact version explicitly:

```sh
gh workflow run npm-package.yml --ref main -f publish=true -f version=0.9.6
```

Replace the example version with the new version in `npm/package.json`. Publication builds on the local Apple Silicon Mac mini (`self-hosted`, `macOS`, `ARM64`, `lucidity-mac-mini`) so the archive includes speech support, checks global and local installs on all three platforms, then publishes that same archive from a separate job. The job rejects mismatched versions, changed archive bytes and missing speech files. Ordinary check runs and tag pushes do not publish. Merging the workflow does not release anything.

**Routine authentication is automatic:** the publish job runs on GitHub-hosted
Ubuntu with `id-token: write` and npm 11.21.0. Do not make local `npm login`,
`npm whoami` or `npm trust list` prerequisites for dispatching an approved release.
A local 401 concerns that local account session, not the workflow's OIDC identity.
[0.9.6 already published through OIDC](https://github.com/opencore-x/lucidity/actions/runs/44813903538/job/136780207097).
Release authorization and the full install matrix remain required.

**One-time npm setup:** [trusted publishing](https://docs.npmjs.com/trusted-publishers/) authenticates the GitHub job using OIDC. In the package settings, trust `opencore-x/lucidity`, workflow `npm-package.yml`, with direct publishing allowed and no environment name. No npm token is needed in GitHub. The equivalent [npm CLI setup](https://docs.npmjs.com/cli/v12/commands/npm-trust/) requires npm 11.15+ and an authenticated account with package write access and 2FA:

```sh
npm trust list @opencorelabs/lucidity
npm trust github @opencorelabs/lucidity --repo opencore-x/lucidity --file npm-package.yml --allow-publish
```

This account-authenticated setup is only for initial configuration or a confirmed
trust repair. Inspect existing trust before adding another; preserve validated
and unrelated publishers. npm's two-day expiry applies to a new registration
that has not completed its first successful publish. That first success validates
the registration; it is not a requirement to log in or recreate trust every two
days. GitHub-hosted runners must also be available; an Actions billing block
prevents both verification and publication. A local login or dry run does not
validate OIDC.

If an actual workflow publish fails authentication, inspect that job's error and
verify the npm version, GitHub-hosted runner, `id-token: write`, package repository
and exact trusted workflow filename before requesting account access. Inspect
package settings only when needed to diagnose or repair that trust, including
its direct-publish permission and any environment restriction. Local browser
login alone does not repair OIDC. See the [recorded trust-expiry recovery](../docs/release-automation-handoff.md#21-november-2026-npm-096-published-and-verified).

Run `node --test scripts/check-npm-release.test.mjs` to check the archive guards without publishing.

The workflow globally and locally installs the same archive on Windows, the local Mac mini, and Linux using
Node.js 22. It verifies CLI/imports, platform-specific provider binaries (and absence
of foreign-platform binaries), Codex
app-server initialization, and both MCP entry points without running inference.
This is distinct from authenticated physical-device acceptance.
