# Troubleshooting

Find the area where the symptom appears, then check the current code and the
runbook linked there. Version-specific incidents document the conditions under
which the behavior was observed.

| Symptom area | Guide |
| --- | --- |
| CI, npm packaging, Expo builds or store submission | [Build and release](build-and-release.md) |
| Worktree ports, Metro, config or stale development sessions | [Local development](local-development.md) |
| React Native, SwiftUI, routes or UI verification | [Mobile UI](mobile-ui.md) |
| Native build tools, emulators, crashes or speech modules | [Mobile native tooling](mobile-native.md) |
| API, database migrations, shared schemas or Clerk | [API, data and auth](data-and-auth.md) |
| Daemon version, relay traffic, Code sessions, voice diagnostics or Desktop | [Daemon and Desktop](runtime-and-desktop.md) |

Add findings to the relevant guide. Include what failed, the cause, the
correction and how to verify it. Keep release procedures in the
[development workflow](../development-workflow.md) and its linked runbooks.
