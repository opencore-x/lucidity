# Native Markdown table preview

The preview renders the production `MarkdownView` and its Android twin with a
synthetic eight-row table, surrounding paragraphs, inline formatting, escaped
pipes, empty cells and aligned columns. It has no account or provider connection.
The toolbar switches appearance and fixtures.

From `apps/mobile`, run:

```sh
LUCIDITY_PORT=4460 node scripts/markdown-preview/metro.config.cjs
node --import tsx --test scripts/markdown-rendering.test.mjs
```

Use an existing compatible iOS development client with
`-RCT_jsLocation 127.0.0.1:4461`. The fonts use that same isolated server. Android
requires `adb reverse tcp:4461 tcp:4461` and a packager host of `10.0.2.2:4461`.
Stop the preview app and its server after testing; retain installed app data.

Generate the iOS test runner with
`ruby scripts/markdown-preview/create-ui-tests.rb OUTPUT_DIRECTORY` (requires
`xcodeproj`). Run its `MarkdownUITests` scheme on the existing iPhone simulator.
It verifies all row labels, horizontal scrolling, the reachable paragraph after
the final row, escaped pipes, and both appearances. Captures are XCTest
attachments. Repeat with larger system text, restoring the original setting.

The ten Node regressions execute both real renderers and the real Markdown parser
with native host views stubbed. They cover saved and streamed content, nested
tables, alignment, empty cells and fenced code. They do not establish native
layout, link opening, or screen-reader behavior.

Verified on 11 November 2026: all ten regressions and mobile TypeScript passed.
The iPhone 17 Pro simulator (iOS 26.5) passed the native scenario in light and
dark appearances at normal and largest accessibility text sizes. Screenshots
confirmed wrapped rows and the final paragraph; a subsequent normal-size pass
also verified the corrected centered cell text. Android's production renderer
bundled and passed its regressions, but was not run in an Android emulator.
Focused lint had no errors and retained the existing renderer ref-cache warnings.
