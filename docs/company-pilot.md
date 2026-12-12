# Lucidity company pilot

For the first small group of teammates, checked **12 September 2026**. Use
**mobile 0.2.0 (1180)** and, if you want AI, **computer agent 0.3.0**.

Start with disposable personal projects. Authentication still uses a development
environment, and several Android collaboration controls are unfinished. Keep your
existing company task tracker authoritative during this pilot. The
[readiness checklist](pilot-readiness.md) explains the remaining work and the
tests already completed.

## Install on your phone

| Device        | Installation                                                                                                                                           | Requirements                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Android       | Join Google Play internal testing using the opt-in link from the pilot owner, then install 0.2.0 (1181) from Play Store. The internal release is live. | Use the Google account enrolled in the test. Physical-device compatibility still needs checking.  |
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

Skip this section if you only want the core mobile app. The pilot owner should
help the first Windows tester: installation and client registration passed Windows
CI, but a physical Windows-to-Android AI conversation still needs verification.

Install Node.js 22 or newer, then run in your terminal:

```sh
node --version
npm install -g @opencorelabs/lucidity@0.3.0
lucidity --version
lucidity setup
```

The version command should print `0.3.0`. Keep npm's optional dependencies enabled;
they contain the provider binaries for your computer. On Windows, install Git for
Windows, including Git Bash, for Claude and local coding tools.

1. Sign in at `lucidity.my` using the same Lucidity account as the phone and approve
   your computer. Setup saves a separate computer credential without copying a key.
2. Setup moves on to **Setting up** by itself. The Claude and Codex rows tick when
   that provider is already signed in on the computer (your own Claude Code
   subscription login, or `codex login` with ChatGPT authentication). Lucid uses a
   signed-in one for chat and coding; you can keep both and choose per conversation.
3. Setup also turns on task access, memory and automations,
   and adds Lucidity's tools to every Claude Code and Codex install it finds. The
   8am briefing and weekly review stay off. Each part can be changed in Settings.
4. Open a new session in Claude Code or Codex and review its tool permissions.
5. Keep the agent's terminal open. On the phone, open **Connect a computer**, confirm
   the name and provider status, and send a short greeting.

For an existing connection, `lucidity setup` opens the client choices without pairing
again or starting another daemon. `lucidity setup-mcp claude codex` registers both
clients directly. See [setup and recovery](automatic-client-mcp.md) for conflicts.

AI consumes your chosen provider's allowance. Lucidity does not automatically switch
providers or fall back to API billing. Use Ctrl+C to stop the foreground agent and
`lucidity --deliver stdout` to restart it. Windows currently needs this terminal;
automatic background startup and the `install`, `status`, and `uninstall` commands
support macOS only. On Mac, stop the foreground process before using
`lucidity install` to start at login. Sleeping either computer makes its AI unavailable.

Advanced/manual configuration remains in the [daemon guide](../apps/daemon/README.md).
Keep the saved connection file private; do not paste it into a shared repository.

## If something does not work

| What you see                                   | What to check                                                                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Core tasks cannot load or save                 | Phone internet connection and hosted API availability. Starting the computer will not fix this.                                         |
| Computer is offline                            | Wake it and start `lucidity --deliver stdout`; confirm phone and computer use the same Lucidity account.                                |
| Provider needs attention                       | Refresh the chosen provider's login on the computer and check its allowance. A successful login alone does not prove allowance remains. |
| Computer disappears after replacing an API key | Update `config.json` with the new key and restart the agent.                                                                            |
| A feature requires an update                   | Confirm mobile 0.2.0 (1180) and `lucidity --version` 0.3.0.                                                                             |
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
