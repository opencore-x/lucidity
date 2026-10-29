# Empty coding conversations

Run from the repository root with `LUCIDITY_PORT=4380 node apps/mobile/scripts/code-empty-preview/metro.config.cjs`, then launch an installed compatible simulator client with `xcrun simctl launch --terminate-running-process UDID com.lucidity.app.dev -RCT_jsLocation localhost:4381`.

The menu opens Main, Worktree and a setup failure; Appearance switches light/dark. It renders the production chat surface, composer and empty state. Sending adds a synthetic local message; Retry setup changes to the ready worktree. Services, model choices and floating session controls are synthetic. Bottom navigation is omitted, with its normal space reserved. No live messages or worktrees are created. The font endpoint uses port 4381.

On 29 October 2026, the layout was inspected on iPhone 17 Pro and iPad Pro 13-inch simulators running iOS 26.5. Capture details and remaining checks are recorded alongside the review images in `.context/empty-chat/`.
