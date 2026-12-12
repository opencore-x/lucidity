<a href="https://lucidity.build/?utm_source=npm&amp;utm_medium=readme&amp;utm_campaign=desktop">
  <img src="https://github.com/opencore-x/lucidity-releases/releases/download/npm-assets/lucidity-mark.png" alt="Lucidity" width="72" height="72">
</a>

# Lucidity

Plan the work. Build with context. Lucidity brings tasks, projects, notes and AI coding into one workspace, with Claude and Codex working alongside your plans and repositories.

**[Download Lucidity Build](https://lucidity.build/?utm_source=npm&utm_medium=readme&utm_campaign=desktop)** for the desktop experience. This npm package provides the standalone daemon, command-line tools and MCP server.

[![Lucidity Build showing a project, Git worktrees and an AI coding conversation](https://lucidity.build/assets/website/desktop-app.png)](https://lucidity.build/?utm_source=npm&utm_medium=readme&utm_campaign=desktop#desktop-downloads)

*Actual desktop interface with a demo project.*

- **Plan:** keep tasks, projects and notes together.
- **Build:** work with Claude or Codex in separate Git worktrees.
- **Review:** inspect changes and continue the conversation alongside your files.

## Start with the desktop app

Lucidity Build is meant to carry the daemon and its runtime, so you can set up a computer without Node.js or this package: open the app, sign in and choose **Set up this computer**. Mac 0.4.0 and 0.5.0 shipped without it. If the app says "This build does not include computer setup yet", install this package and run `lucidity setup` instead.

[Download for Mac](https://lucidity.build/?utm_source=npm&utm_medium=readme&utm_campaign=desktop#desktop-downloads) · [Windows preview](https://github.com/opencore-x/lucidity-releases/releases/tag/windows-tester)

Windows is currently an unsigned preview with separate local daemon setup. Follow its release notes for installation details; the Mac bundled-setup instructions above do not apply to that preview.

The daemon is the part of Lucidity that runs on your computer. It connects Claude and Codex to your repositories, runs scheduled work and makes local tools available to your connected devices. Once background startup is enabled, it can keep running when you close the desktop window. Your computer must stay awake and online for that work.

AI features use your authenticated Claude or ChatGPT account and its subscription allowance. You choose the provider; Lucidity does not silently switch providers or fall back to API billing.

If you already use the bundled Mac daemon, you do not need a second npm daemon. Use the app's setup flow for that computer. The npm package is useful for standalone CLI use, Linux computers and MCP clients.

iPhone, iPad, Android and Apple Watch are coming soon. [Join the early preview](https://lucidity.build/?utm_source=npm&utm_medium=readme&utm_campaign=mobile-preview#preview) with your email and device choices for TestFlight or Android testing invitations as places become available.

## Standalone daemon and CLI

Requires Node.js **22.13.0 or newer**. Install the package with optional dependencies enabled so the provider binaries for your platform are included:

```sh
npm install -g @opencorelabs/lucidity
lucidity setup
```

The package includes the daemon, CLI, MCP server and their internal libraries. It also provides the `lucidity-daemon` and `lucidity-mcp` commands. It does not install the desktop app or enroll a standalone installation in desktop-managed daemon updates.

Before setup, authenticate the provider you want to use on the same computer and OS account:

- Claude: sign in with Claude Code using a supported Claude subscription.
- Codex: run `codex login` using ChatGPT authentication.

Lucidity installs pinned Claude Agent SDK and Codex runtimes. A separate provider CLI is only needed to establish or refresh its login; it does not select the runtime Lucidity uses. On Windows, install Git for Windows, including Git Bash, for Claude and local coding tools.

`lucidity setup` opens the guided page. Sign in on the [computer pairing page](https://lucidity.build/connect-computer), approve this computer and select an authenticated provider. Review task access and scheduled work, which start off. The connection is saved in `.lucidity/config.json` under your user profile; keep it private. No API key or JSON editing is needed for guided setup.

Standalone setup starts the daemon in the foreground. Keep the terminal open, use Ctrl+C to stop it, and run `lucidity --deliver stdout` to start it again. The standalone `lucidity install`, `lucidity status` and `lucidity uninstall` commands support macOS; `lucidity install` registers background startup at login. These commands are separate from the desktop app's managed setup.

## Use Lucidity from Claude Code or Codex

Lucidity's MCP tools let you work with tasks, projects, milestones, comments and local Markdown notes from your AI client.

During standalone `lucidity setup`, select **Use Lucidity in Claude Code** and/or **Use Lucidity in Codex** to register the tools. You can select both; each client keeps its own account and subscription.

For an already configured computer, register the clients without pairing again or starting another daemon:

```sh
lucidity setup-mcp claude codex
```

Run this with the standalone CLI installed. Desktop coding sessions already receive Lucidity's tools automatically. Open a new external client session after registration and approve any tool permissions it requests.

### Other MCP clients

Generate an API key in Lucidity under **Settings → API Key**. For clients using JSON configuration:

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

- `LUCIDITY_NOTES_PATH`: an absolute path to your Markdown notes directory.
- `LUCIDITY_VAULT_PATH`: an absolute path to Lucid's memory directory.

This MCP connection does not require a running daemon or a Claude Code subscription. Keep credentials in your personal client configuration, outside your repository.

---

<a href="https://lucidity.build/?utm_source=npm&amp;utm_medium=readme&amp;utm_campaign=desktop">
  <img src="https://unpkg.com/@opencorelabs/lucidity@latest/assets/lucidity-wordmark.png" alt="Lucidity" width="243" height="114">
</a>

**[Bring your projects to Lucidity Build →](https://lucidity.build/?utm_source=npm&utm_medium=readme&utm_campaign=desktop#desktop-downloads)**

Tasks, projects, notes and AI coding, together on your desktop.

## Source and license

The daemon and bundled Lucidity libraries use the Lucidity Commercial License in `LICENSE`. Current packages omit original Lucidity TypeScript/Swift source, declarations and source maps. Third-party dependencies retain their own licenses and notices. Previously published versions, including 0.9.6, retain their original AGPL licensing and included source. Compiled JavaScript remains inspectable.

## Building a release

Maintainers with repository access can find packaging, verification and trusted publishing instructions in the [npm release runbook](https://github.com/opencore-x/lucidity/blob/main/docs/npm-release.md).
