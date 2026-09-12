# Lucidity company pilot

For the first small group of teammates, checked **12 September 2026**. Use
**mobile 0.2.0 (1180)** and, if you want AI, **computer agent 0.2.0**.

Start with disposable personal projects. Authentication still uses a development
environment, and several Android collaboration controls are unfinished. Keep your
existing company task tracker authoritative during this pilot. The
[readiness checklist](pilot-readiness.md) explains the remaining work and the
tests already completed.

## Install on your phone

| Device        | Installation                                                                                                                                           | Requirements                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Android       | Join Google Play internal testing using the opt-in link from the pilot owner, then install from Play Store. The first store release is being prepared. | Use the Google account enrolled in the test. Physical-device compatibility still needs checking.  |
| iPhone / iPad | Install **Lucidity 0.2.0 (1180)** through TestFlight after the pilot owner gives you tester access.                                                    | iOS / iPadOS 17+. Internal TestFlight testing is active; external tester access is still pending. |

Builds 1178 and 1179 are superseded. These are standalone apps: no Expo Go,
development server, or computer installation is needed. New Android testers should
wait for the Play opt-in link rather than install an APK. After joining with the
enrolled Google account, install and update Lucidity through Play Store. See the
[owner's Play setup guide](play-internal-testing.md) for release and tester setup.
There is no active Play opt-in link to distribute until the initial release is enabled.

1. Sign up with your own email account and finish email verification.
2. On **Your computer is optional**, choose **Use Lucidity now**.
3. Create a disposable project and task. Open the task, change its title or
   description, mark it completed, and save.
4. Close and reopen the app to check persistence, then delete the test task.
5. Try creating and reopening a journal entry; report any failure.

Tasks, projects, and journal storage use the hosted API, so they need a network
connection. Your computer can remain off. AI conversations require a connected
computer with a working provider login and available allowance.

Android's task editor currently supports title, description, status, and deletion.
It does not yet expose the full set of assignment, date, priority, recurrence,
milestone, or comment controls. Its project editor supports name and description,
but not invitations, visibility, or member management. Start with personal work;
shared-project testing will be guided separately.

## Optional: connect your Windows PC or Mac

For new teammates, prefer the upcoming guided-setup package release. Once it is
published, run `lucidity setup`, approve the computer at `lucidity.my`, choose a
provider, and optionally select automatic MCP registration for Claude Code/Codex.
Existing configured users can use `lucidity setup-mcp`. These commands are in the
repository but **not** in the currently published npm 0.2.0 package.

The manual instructions below remain valid for a supervised test using 0.2.0.

Skip this section if you only want the core mobile app. The pilot owner should
help the first Windows tester through this setup: installation passed Windows CI,
but a real Windows-to-Android AI conversation has not yet been verified.

Install Node.js 22 or newer, then run in your terminal:

```sh
node --version
npm install -g @opencorelabs/lucidity@0.2.0
lucidity --version
```

The last command should print `0.2.0`. Keep npm's optional dependencies enabled;
they contain the provider binaries for your computer.

Sign in to your chosen provider on that computer using your own subscription:
Claude Code for Claude, or `codex login` with ChatGPT authentication for Codex.
See [provider setup](../apps/daemon/README.md#providers-and-subscription-usage).
Windows users also need Git for Windows, including Git Bash, for Claude and local
coding tools.

In Lucidity, open **Settings → API Key** and copy your personal key. Reuse your
existing key if you already have one: generating a replacement revokes the old
one, including any computer or MCP client using it.

Create a `.lucidity` folder in your user home and save `config.json` inside it:

- Windows: `%USERPROFILE%\.lucidity\config.json` (ensure the filename does not end
  in `.txt`).
- Mac: `~/.lucidity/config.json`.

For Codex, paste this configuration and replace the placeholder with your key:

```json
{
  "apiKey": "luc_your_api_key_here",
  "apiUrl": "https://api.lucidity.my",
  "chatProvider": "codex",
  "codeProvider": "codex",
  "delivery": "stdout",
  "reflect": false,
  "weeklyReview": false
}
```

Use `"claude"` for both provider fields if you signed in with Claude instead.
Keep this file private. On Mac, run `chmod 600 ~/.lucidity/config.json`.

Start the computer agent:

```sh
lucidity --deliver stdout
```

Keep the terminal open. On the phone, signed into the account that owns the API
key, open **Connect a computer**. Confirm the computer name and provider status,
then send a short greeting. This configuration starts with chat; local repository
access and chat tool permissions require explicit setup in the
[daemon guide](../apps/daemon/README.md).

AI uses your provider allowance. The example disables reflection and the weekly
review, but **the daily briefing still runs at 08:00 while the agent is running**.
Stop the foreground agent with Ctrl+C after a test if you do not want scheduled
work. Lucidity does not automatically switch providers or fall back to API billing.

Windows currently needs this foreground terminal; automatic background startup
and the `install`, `status`, and `uninstall` commands support macOS only. On Mac,
stop the foreground process before using `lucidity install` to start the agent
at login. Use `lucidity status` to inspect it and `lucidity uninstall` to stop and
remove the background service. Sleeping either computer makes its AI unavailable.

## If something does not work

| What you see                                   | What to check                                                                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Core tasks cannot load or save                 | Phone internet connection and hosted API availability. Starting the computer will not fix this.                                         |
| Computer is offline                            | Wake it and start `lucidity --deliver stdout`; confirm phone and computer use the same Lucidity account.                                |
| Provider needs attention                       | Refresh the chosen provider's login on the computer and check its allowance. A successful login alone does not prove allowance remains. |
| Computer disappears after replacing an API key | Update `config.json` with the new key and restart the agent.                                                                            |
| A feature requires an update                   | Confirm mobile 0.2.0 (1180) and `lucidity --version` 0.2.0.                                                                             |
| A response stops during a network change       | Check saved history and the current turn before sending again; record any duplicate or lost response.                                   |

Send the pilot owner a short report with:

- Device model and OS version; app version and build; computer version if relevant.
- Steps, expected result, actual result, and approximate time with timezone.
- Whether the phone could load tasks and whether the computer/provider showed ready.
- A screenshot or error text with personal data removed. Never include passwords,
  API keys, provider tokens, or your full configuration file.

## End of the first session

Confirm that tasks still work after stopping the computer, that an unsent AI draft
stays editable, and that restarting the agent lets you explicitly send it. Delete
your disposable project when finished. If you stop testing, sign out on shared
devices and stop your computer agent.
