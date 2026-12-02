# Lucidity website study

3 December 2026. Revised direction for lucidity.build. The user approved the dark direction and requested a real desktop hero, separate head and wordmark, product-specific copy, and matching public pages. The homepage is a local design study, not a deployed website. The request emphasizes a dark design, distinctive typography and text animation, Mac and Windows downloads, and email signup for upcoming iOS, iPadOS, Android and Apple Watch previews.

Open `index.html` in a browser from this checkout. It uses the original shared SVG artwork and the desktop app's existing Geist and Geist Mono files. No dependency installation or build is needed. The HTML is the complete responsive design; the [editable Figma board](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=653-167) records typography and art direction only. The Figma board records the first study and is not the current copy or a complete page layout.

The palette is charcoal `#101211`, chalk `#F3F4EE`, and soft mint `#C3E5CB`. Geist carries the headlines and body; Geist Mono is confined to small editorial labels. The original vector geometry remains unchanged. The head stands alone in the header; the “lucidity + tick” wordmark stands separately in the footer, following the user’s correction. The green website accent is an exploration, not a change to the desktop application's violet branding.

The opening promise is “Plan the work. Build with context.” Tasks and projects lead the story, alongside Claude/Codex development and review. Four sections cover planning, building, reviewing and returning to saved context. Mobile platforms remain coming soon. The phone and watch are labeled concepts; the desktop hero is now an actual renderer capture with synthetic demo content.

The headline enters once, line by line, over 900ms with a 130ms offset; supporting content fades in. Reduced Motion disables animation and smooth scrolling. All content stays visible without JavaScript. There is no repeating typewriter, scroll hijacking, or animation-dependent navigation.

## Reference review

[Linear](https://linear.app/) supplies a useful reference for product-led storytelling, compact navigation and a dark neutral foundation. Its page content places substantial product demonstrations around planning and building. [Intercom](https://www.intercom.com/) uses a large centered headline, contrasting type treatments and photography at the edges, followed by product demonstrations. [Render](https://render.com/) offers a dark foundation and a compact technical navigation structure. These are reference observations, not permission to reproduce their artwork or copy.

Review included live HTML and fully rendered desktop browser captures of all three homepages. Linear uses a large left-aligned headline above a detailed workspace; Render places its infrastructure diagram beneath oversized type; Intercom combines its centered headline with editorial images. Initial captures needed longer loading with motion enabled. These still captures do not establish exact animation timing. The Lucidity composition and motion timings above are original proposals.

## Assets and inputs to finish

| Needed | Useful specification | Purpose |
| --- | --- | --- |
| Product recording | 15–25 seconds showing one idea becoming a reviewed result, plus a still poster; no notifications or private content | Demonstrate the product instead of relying on decorative motion |
| Mobile captures | One clean screen each for iPhone, iPad, Android and Apple Watch, preferably the same workflow | Replace device illustrations and support the coming-soon story |
| Preview operations | Confirm invitation owner and collection destination; collect email and selected platforms, record consent, deduplicate, rate-limit and support removal | Turn the designed form into a reliable invitation queue |

The logo, fonts and desktop hero are already available; stock photography and AI-generated product screens are unnecessary. A paid font is optional, not a prerequisite.

All three installer URLs now match the live homepage and pairing page, fetched on 3 December 2026: Mac Apple Silicon and Intel 0.3.0, plus the unsigned Windows x64 preview. The user reported verifying the two Mac installers. This revision independently checked the page destinations, not the binaries. The API’s existing `LUCIDITY_MAC_DOWNLOADS_ENABLED` gate remains intact.

## Product evidence and capture

The copy was checked against the desktop renderer and services, rather than the older root README roadmap:

- `apps/desktop/renderer/Tasks.tsx`: projects, milestones, tasks, subtasks, status, due dates and Today.
- `apps/desktop/renderer/DesktopShell.tsx`: Code, Tasks and Chat are available modes. Desktop Notes is not promoted as an available mode.
- `apps/desktop/src/workbench.ts` and `apps/desktop/README.md`: Claude/Codex, repositories, worktrees, saved turns, files, diffs and terminal; paired-computer execution continues when the desktop window closes.
- Mobile/watch availability follows the user’s coming-soon requirement, not unfinished screens or old roadmap entries.

`desktop-app.png` is the actual desktop React renderer from source base `4b6d3019`, captured on macOS in Chrome at 1440 × 900 CSS pixels, 2× density, dark theme and 100% zoom. The synthetic Fieldnotes repository, account, filenames and saved conversation are fixture data. The capture does not verify a live agent execution or native Electron window; no product UI was rebuilt or overpainted for it. `apps/desktop/scripts/website-capture.mjs` reproduces the capture after building the renderer. It uses an isolated browser profile and never opens the installed app’s personal data.

The form demonstrates email validity, device selection and a clear preview response. It never sends or stores the address and never claims an invitation was sent. Production should only show a successful request after durable server acceptance, retain input on failure, explain retry, and distinguish a request from an actual TestFlight or Google Play invitation. Apple Watch access should be coordinated with the iPhone/TestFlight distribution path. Review the published privacy notice against the final collection behavior before enabling it.

## Verification

Headless Chrome on this Mac, 3 December 2026: images and local font loading; no horizontal overflow at 320, 390, 768 and 1440 CSS pixels; invalid email handling; missing and multiple platform selection; honest form response; three live download destinations; skip-link focus; reduced-motion behavior. Full-page desktop and phone captures were visually inspected. This is browser verification of a design prototype, not native app, screen-reader, live signup, installer or production-release acceptance.

![Desktop design](desktop.png)

![Phone design](mobile.png)


## Matching public pages

The API source now applies the same charcoal/mint palette, Geist typography,
standalone head and separate footer wordmark to `/about`, `/privacy`, `/terms`,
`/connect-computer` (including return/sign-out), invitation landings and task/comment
links. Privacy and terms text is unchanged. Local daemon setup keeps its existing
system theme. Hosted pages load the licensed Geist file from `/assets/geist.woff2`;
`apps/api/assets` is included by the existing API release archive.

The pairing page leads with desktop installation and puts the optional CLI
instructions in a disclosure. Download destinations and the Mac release gate are
unchanged. Account switching, code handling and approval logic retain their
existing behavior. Clerk receives the website color/font variables.

Verification on 3 December 2026: shared/API TypeScript builds; 23 focused API tests
covering account switching, late responses, return/sign-out, pairing expiration,
recovery, download gating, analytics, font delivery, escaped invitation content
and exact task/comment deep links. Browser fixtures checked About, Privacy, Terms,
invitation/task pages, connected/empty/signed-out states, approval, expiry and
errors at 320, 390, 768 and 1440 CSS pixels. Font loading, CSP, horizontal overflow,
approval success and heading focus, transient failure/retry and Reduced Motion
passed. The captures below use synthetic accounts in the actual route HTML.
External Clerk authentication is mocked, so the live widget and OAuth flows still
need a staging check before release. These source changes have not been deployed.

![Pairing page on desktop](connect-desktop.png)

![Connection approval on phone](connect-mobile.png)

The mobile hero now scales the complete desktop image to the available width.
It no longer uses a 760px image in a narrow scrolling crop; the image remains a
link to the full-size capture. Image-container and page overflow checks pass at
320, 390, 768 and 1440 CSS pixels.


## Platform downloads

The hero and lower download section use explicit Apple and Windows icon buttons.
Mac opens one native modal with Apple Silicon and Intel downloads plus a short
About This Mac hint. Windows opens the existing x64 preview installer directly.
The same CSS and JavaScript in `apps/api/assets/desktop-downloads.*` enhance the
About and pairing routes, with their existing CSP nonces and Mac release gate.
Without JavaScript, the two direct Mac links remain available.

Browser checks cover both homepage triggers, native dialog keyboard containment,
returning focus to the opener, Escape, close and backdrop dismissal, all three
installer destinations, no-JavaScript fallback, and 320/390/768/1440px layouts.
The API build and 23 route tests pass. Local route fixtures verified the modal
under the About and pairing content security policies. These are Chrome checks,
not on-device Safari or live installer execution.

From the checkout root on this Mac:

```sh
node .claude/design/lucidity-build/check.mjs
node .claude/design/lucidity-build/bundle.mjs
node .claude/design/lucidity-build/check.mjs --standalone
```

The checks use an isolated Chrome profile and write captures to
`.context/website-design`. The bundle creates a self-contained HTML attachment
there, including the shared chooser assets. Nothing is published by these tools.

![Mac download chooser on mobile](mac-chooser.png)
