# Lucidity UI audit

Use this guide to find problems before the owner has to point out each one.
It is a review method, not a completed app-wide audit or a new visual theme.
For a small change, review its affected flow and shared components. For an
app-wide audit, inventory the current routes and work through them in batches.

## Calibrate first

Read [design guidance](design.md), the applicable dated sections in
[taste](taste.md), and relevant [review lessons](ui-review-lessons.md).
Inspect the real screen and its components, then compare with the dated
[Lucidity references](design-references/lucidity-ui.md). Desktop Code also uses
the [Conductor reference](design-references/conductor.md).

Treat these as distinct kinds of evidence:

- **Confirmed preference:** an explicit owner choice with its source and scope.
  Later explicit corrections supersede older choices for the same surface.
- **Implemented pattern:** code and a rendered result. It can still have defects;
  the owner accepting one screen does not approve every similar screen.
- **Proposal:** an agent's interpretation or a reference-app observation. Label
  it, explain the visible issue it addresses, and keep it out of confirmed taste.

Desktop Code favors compact neutral chrome and a prominent conversation. Deck
cards retain their approved expressive, varied direction. A preference for an
inline desktop attachment does not mandate tiny mobile touch targets. Consult
the scoped choice before generalizing a rule across the app.

## Review questions

These are implementation checks derived from the documented reviews, not new
claims about the owner's taste.

| Check | Look for | Exercise |
| --- | --- | --- |
| Hierarchy | Repeated headings, large secondary buttons, raw technical reports dominating useful content | Identify the screen's main task and compare the weight of content, primary action and secondary details. |
| Ownership | Back in the wrong pane, reply actions below execution details, errors far from the triggering item | Follow each action to the content it controls; check placement before and after the action. |
| Disclosure | A tidy collapsed row revealing narrow, over-indented or clipped text | Open every accordion, menu and diagnostics section with long realistic content and unbroken identifiers. |
| First view | Forms before their purpose is clear, or useful actions hidden behind vague labels | Start with a fresh profile. Check that the overview shows what is possible and where to begin, then open the action and verify that it reveals the right controls. |
| Stable layout | New counts, loading hints or status text moving the composer or targets | Delay responses and observe idle → loading → loaded → failed → retry; inspect intermediate frames. |
| Density and copy | Multi-paragraph introductions, oversized thumbnails, unnecessary nested cards, unexplained internal terms | Compare sibling screens and use realistic filenames, names and message lengths. Let essential copy wrap. |
| Availability | Offline shown as unpaired, unavailable shown as empty, connected items buried among failures | Exercise offline, unknown, denied, empty and populated states separately; preserve useful recovery. |
| Interaction | Hover-only controls unreachable by keyboard/touch; a floating composer covering clickable actions | Move the pointer onto actions, tab through them, scroll under floating surfaces and verify focus restoration. |
| Native geometry | Double safe-area insets, route names in Back, content hidden by keyboard or navigation | Check actual phone/tablet/native desktop rendering, not only a standalone browser component. |
| Visual consistency | Competing focus borders, inconsistent typography, low-contrast secondary content | Compare siblings at matching zoom and theme; inspect focused, disabled and selected states too. |
| Motion | Flicker, wrong operation colors, animation continuing in hidden views | Check state changes, Reduced Motion and performance; use the documented timing for the specific animation. |

## Coverage and evidence

Start from the routes and navigation actually available in the checked-out build.
Include Code conversations/composer/queue/files/activity, Tasks, Chat, available
Notes flows, mobile Dashboard/Deck/Card Studio/Today, Settings/Devices, onboarding
and repository requests. Inspect overlays and details reached from those screens.
Mark hidden, unavailable or inaccessible surfaces explicitly; do not count them
as passed or expose an unfinished feature merely to audit it.

For each surface, record the relevant combinations:

- Platform and layout: macOS/Windows, iPhone/Android, iPad wide and Split View;
  desktop wide, narrow and short windows at normal and 130% native app zoom.
- Accessibility: light/dark themes where supported, large text, keyboard focus,
  touch targets, Reduced Motion and Reduce Transparency/solid fallbacks.
- State: empty/populated, pending/success/failure/retry, offline/reconnect,
  collapsed/expanded, hover/focus, permission changes and long content.
- Continuity: retained drafts and attachments, scrolling, navigation away/back,
  closing overlays and restoring the opener's focus.

Use synthetic accounts and realistic data for repeatable captures. Record source
commit, date, platform/build, viewport, zoom/text scale, theme and state beside
each image. Identify browser fixtures, native captures and concepts separately.
Keep references in the repository using the visual-reference guide; ignored
`.context` screenshots alone do not travel to another checkout. Keep private
production captures on private surfaces and avoid credentials or personal data.

Existing checks are starting points, not blanket acceptance:

| Flow | Existing check |
| --- | --- |
| Code composer, reply Tag and MCP loading | [composer-check.mjs](../apps/desktop/scripts/composer-check.mjs) |
| Attachment hover and errors | [attachment-ui-check.mjs](../apps/desktop/scripts/attachment-ui-check.mjs) |
| Plan evidence and keyboard disclosure | [plan-check.mjs](../apps/desktop/scripts/plan-check.mjs) |
| Sidebar states and shimmer | [sidebar-check.mjs](../apps/desktop/scripts/sidebar-check.mjs) |
| Settings and diagnostics | [settings-check.mjs](../apps/desktop/scripts/settings-check.mjs) |
| Onboarding | [onboarding-check.mjs](../apps/desktop/scripts/onboarding-check.mjs) |
| Tasks / Chat native flows | [tasks-check.mjs](../apps/desktop/scripts/tasks-check.mjs), [chat-check.mjs](../apps/desktop/scripts/chat-check.mjs) |
| Native keyboard and zoom | [keyboard-check.mjs](../apps/desktop/scripts/keyboard-check.mjs) |

Read each harness's setup and scope before running it. Rebuild when a harness
loads the built renderer. Browser geometry and interaction tests help catch
regressions; they do not establish installed-app, native-material or physical
device acceptance. Report unavailable environments and untested combinations.

## Findings and follow-through

Record each finding with: surface/platform/state, screenshot and reproduction,
the applicable taste source or lesson, expected versus observed behavior,
proposed correction, and the check that would verify it. Separate demonstrated
defects from optional visual proposals. Prioritize blocked actions, lost work and
accessibility failures, then confirmed-preference violations and recurring layout
problems, then polish. Summarize the most important findings with a coverage table
of reviewed / issue found / not reviewed; do not substitute an overall taste score.

Within an authorized implementation task, fix coherent groups in focused commits
and recheck the affected flow. An audit-only task produces findings, not an
unrequested redesign. Compare before/after at the same viewport and state, add
meaningful regression checks, and update the existing taste/lesson section rather
than creating duplicate rules. Keep explicit owner feedback distinct from an
agent's chosen fix. Follow the normal PR and release workflow; a design pass does
not authorize installation or publication.
