# Lucidity design guidance

Read [taste](taste.md) for confirmed aesthetic preferences and the dated
[mobile handoff](mobile-task-handoff.md) for product context. Check live tasks
for current status rather than treating a handoff as a current release report.

## Start here for UI work

| Document | What belongs there |
| --- | --- |
| [Taste](taste.md) | Confirmed owner choices, their platform/surface scope, dated corrections and source links. |
| This guide | Product constraints and the workflow for applying those choices. |
| [UI audit](ui-audit.md) | A repeatable review across screens and interaction states, with findings tied to evidence. |
| [UI review lessons](ui-review-lessons.md) | Repeatable implementation mistakes, reusable components and regression checks. |
| [Visual references](design-references/lucidity-ui.md) | Dated rendered captures with source revision, platform, state and coverage limits. |
| [Reference index](design-references/README.md) | Saved pins and examples, observed details, intended scope and approval status. |

Before changing a surface, read its applicable taste sections, inspect the actual
screen and use the audit guide. Read the relevant headings in the review lessons;
do not assume the existing implementation is already a good example. Explicit
new feedback supersedes older guidance for the same scope. Keep proposals and
implementation choices labeled; a passing automated check is not taste approval.

After a correction, update the relevant existing section with the source and
scope, identify what it supersedes, and add a repeatable lesson/check when useful.
Keep this knowledge in reviewed repository commits so every updated checkout can
use it. Avoid parallel preference lists in private agent memory.

## From a reference to a reusable pattern

Use the [reference index](design-references/README.md) to retain small details such as buttons, card composition, gradients and typography. Record the source and the owner's specific feedback before proposing an adaptation. Show one example in the intended Lucidity surface with realistic content, narrow layouts and relevant interaction states. A static pin does not establish motion or accessible behavior.

Once the owner approves the adaptation, put the scoped choice in taste.md, link the implementation and evidence here, and update the existing component or token source. Website presentation values currently live in [website styles](../apps/api/assets/website/styles.css); mobile has its own [theme](../apps/mobile/lib/theme.ts). Reuse the appropriate source rather than creating a parallel global token file from every pin. Do not carry a website preference into native UI without an explicit scope decision.

Keep the entry points in AGENTS.md and CLAUDE.md pointing here. Reference status and approved preferences belong in reviewed repository commits so other worktrees receive them after integration into dev.

## Public brand artwork

Follow the [confirmed website and npm preference](taste.md#npm-branding-follow-up-3-december-2026):
place the head/star mark and the “lucidity + tick” wordmark separately. The website
uses the head in navigation and the wordmark in its footer. In the npm README,
use the head at the opening and the wordmark beside its closing desktop download link.
These are separate uses of the identity, not a combined logo lockup.

Reuse the [original artwork](../packages/shared/assets/brand/README.md), preserving
its geometry, proportions and the tick/arrow attached to the lettering. Use chalk
on dark surfaces and ink on light ones. For third-party pages with uncontrolled
themes, provide a contrasting backing, descriptive alt text and a public image
URL. Check the result at narrow and wide widths in light and dark themes.

The wordmark queued for the next npm release at `npm/assets/lucidity-wordmark.png` places the existing
`apps/mobile/assets/images/lucidity-wordmark.png` export on a `#111315` canvas:
729 × 342 pixels, with the unscaled 609 × 246 artwork at (60, 48). It displays at
243 × 114 pixels. This is a presentation export, not a new drawing of the logo.
See the [npm release runbook](npm-release.md) for publication of the bundled image.

For public signup pages, reuse the [shared preview form](../apps/api/assets/website/preview-form.html) so the homepage and dedicated page retain the same validation and consent language. Put optional choices before the submit action, retain input after errors, and reserve room for save status. The [early-access captures](design-references/early-access.md) record the implemented layout and its verification limits; they are not a new global component-style approval.

### Public account forms

The computer setup page mounts Clerk's prebuilt sign-in and sign-up components
directly into the document. Keep both routes under `/connect-computer` and apply
one `Clerk.load` appearance configuration. Let Clerk own the form heading and
authentication steps; avoid a second page heading repeating the same instruction.
Keep reload recovery available in a disclosure without dominating the normal form.

Use the website's dark surfaces, Geist typography and mint actions. Give inputs
and social buttons visible borders, 48px targets and a distinct focus outline.
Scope any CSS overrides to `#sign-in` and Clerk's documented stable classes,
never generated `cl-internal-*` classes. Check the rendered SDK: appearance
settings alone do not prove that its cascade preserves a border. Keep validation,
verification and MFA states visible when customizing presentation.

When removing Clerk's card border and padding, also reset its negative card
margin. The default card extends one pixel past each side of its clipped wrapper,
which cuts off input and button borders. Keep the card wrapper overflow visible
for focus outlines. Check control bounds against clipping ancestors in the real
sign-in and sign-up widgets, not just their computed border styles.

Check the real signed-out widgets at narrow and wide widths alongside the local
auth-state fixtures. Cover sign-in/sign-up navigation, recovery, field focus and
equal-width mobile downloads. Preserve pairing codes when switching forms and
keep them out of OAuth redirect URLs. Use Clerk's virtual routing on this surface:
its default hash routing can rewrite the pairing-code fragment. Clerk also
normalizes fragments in navigation links, so form-switch links carry only a
`pairing=1` marker and recover the code from session storage. A rendered form
check does not establish
that an account creation, OAuth or MFA round trip has passed.

## Teach through the next action

The first view should help someone understand what the screen does, what is
already set up, and where to start. Show real status and the main action. Use a
short, concrete example beside an action when its value is hard to infer.
Reveal fields and advanced choices when someone starts the task. Keep warnings
and recovery actions visible when they are needed.

In AI accounts, show the Claude and Codex accounts and mark their defaults.
Make it clear that each provider can have multiple accounts. An assignment
action can show how work and personal repositories can use different accounts.
Open the relevant form from that action and keep edits inside account management.

## References and platform context

Before extending the app's visual design, inspect the [native UI reference](design-references/lucidity-ui.md) and relevant source components. Preserve useful native screenshots with their date, source and capture context using that guide. HTML studies are retained as concepts; the daily planning screen should adapt the selected structure to Expo UI and Lucidity's existing typography, adaptive surfaces and native Liquid Glass controls on iOS.

For native implementation and review, read [UI review lessons](ui-review-lessons.md). It records mistakes caught in real reviews, the existing components to reuse, and how to verify interactions and capture reliable evidence. Add new lessons there with their source; keep confirmed visual preferences in `taste.md`.

For Lucidity Build desktop work, inspect the [Conductor screenshot reference](design-references/conductor.md) alongside the running Lucidity app. It records the minimal UI direction and dated examples of navigation, files, conversations and secondary controls. Keep observed patterns separate from approved preferences and verify the actual interactions after adapting them.

## Dashboard Deck

- Lucidity is a LifeOS: new concepts may cover hobbies, relationships, learning,
  wellbeing, home, food, culture, money, travel or everyday logistics. Choose a
  useful piece of information or action for each card instead of using one timer
  template for every topic. The owner has explicitly granted topic freedom.
- Cards have a 3:4 portrait aspect ratio (width:height) and page horizontally with pagination outside the card.
- Keep card actions and the information affordance inside each card.
- Retain Glance/Act flipping, state preservation, and Reduced Motion behavior.
- Card Studio has one gallery. Browsing does not change the user's installed
  cards or saved style. Add, remove, style selection, and undo must remain clear.
- Use native typography, respect large text, keep accessible touch targets,
  and check both iOS and Android as well as both themes.
- Designs must include meaningful content, empty/loading/error states where
  relevant, and realistic information density. Never invent live user data.
- A Figma proposal is a design artifact. New working cards require implementation,
  testing, and release before they appear in Card Studio.

## Agent workflow

### Current habit refinement

The owner requested simple habit creation and automatically randomised graph
colours after approving the three LifeOS concepts. Assign a colour once at
creation and persist it across visits, edits and devices. A readable curated
palette is preferable to arbitrary RGB values; randomness need not make every
habit's colour unique. The user's reference is linked in `docs/taste.md`.

Use a multi-month contribution grid, with seven weekday rows and week columns,
rather than a monthly numbered calendar. Present honest logging statistics with
their period stated. Existing habits store binary check-ins; do not imply that
cell intensity measures a quantity which has not been recorded. Unlogged days
are not evidence of failure. Future days and days before creation are unavailable.

The 21 September refinement explicitly reuses the existing coded GitHub front:
small habit icon/name header, prominent lifetime count and start date, a 13-week
range, the same roomy rounded contribution squares, and selected-day detail.
Remove completion rate and longest streak from this face. Keep binary logged /
not-logged colours; GitHub's activity intensity is not habit data.

The first creation form should need only a name, with an optional goal. Logging
today should offer an undo after success. Reuse the Deck footer's compact primary
capsule, separate horizontal flip icon and circled info icon, with accessible
44–48 point targets. The owner permits coloured actions rather than mandatory black.
Flipping retains the current editor in the same card: name, optional goal, colour
picker and an optional habit icon picker. A manual colour or icon choice takes
effect only when saved. Keep unsaved drafts across flips; do not silently discard edits.
Accessible history should support day-level review; tiny visualisation cells
must not be the only way to interact.
App implementation is now authorized and lives in the separate Habit contributions
Card Studio choice. Keep the existing Daily rhythm card alongside it, sharing the
same habits and check-ins. Preserve the earlier Figma studies as design history.

### General workflow

Before UI work, read this file and `taste.md`. Preserve the Deck's geometry,
navigation, action semantics and accessibility requirements. Existing components
are reuse candidates; their current colours, surfaces and compositions are not a
mandatory visual template for new card explorations. Custom visual treatments of
charts, controls and surfaces must retain understandable states and usable targets.

Use editable Figma frames, auto layout, variables and components. Create dated
exploration pages in the configured file and retain earlier proposals for comparison.
Start with one focused style study and inspect its screenshot against the specific
reference cues before spending the run budget on many variants. Expand states and
theme coverage after the direction is useful; record missing coverage explicitly.
Reserve time and tool calls to return real node links and a complete result.

The original LifeOS exploration compared three main card faces; the owner has
approved that set. Follow the current habit refinement above for the next run.
Explicitly record deferred Act faces, alternate themes and secondary states.
Preserve 3:4 dimensions and in-card actions; concept approval alone does not make
a proposal ready for implementation. An automated visual check is evidence,
never owner approval.

Store run-specific feedback and links in Lucidity's automation history. Confirmed
guidance edits are reviewed in git and committed so other checkouts can use them.
Implementation runs use a dedicated branch and draft PR; publishing and merging
are separate actions.
