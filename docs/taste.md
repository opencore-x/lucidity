# Taste

Maintained from the owner's direct feedback in the dated sections below. The
initial 21 September 2026 calibration reviewed the first Figma proposals and a screenshot of the
[Cards board](https://in.pinterest.com/opencoreX/cards/).

The initial trial studied six images from a 25-pin public sample. The owner's
screenshot shows a broader visible mix. Neither establishes full-board coverage.
The earlier taste trial is an unapproved draft; its preference for quiet utility
and restrained accents must not override the explicit feedback below.

## Confirmed visual direction

- The owner rejected **Violet instrument** as generic "AI generated purple slop."
  A violet glow, gradient button and segmented chart did not make the composition
  compelling. Its automated visual check passed, but the owner did not approve it.
  Do not reuse that treatment as a successful example or infer a preference for
  purple from its presence in the board sample.
- The owner's three selected references emphasize a portrait filling a card with
  atmosphere and a soft coloured shadow, useful everyday-delivery cards with lime
  accents and tailored status controls, and varied photographic culture/community
  cards. Study their actual images. Photography, content hierarchy and composition
  matter as much as surface effects; do not replace them with a generic glow.
- Lucidity is a LifeOS. The designer has freedom to propose new card topics across
  life, rather than repeatedly redesigning the Focus timer. The owner specifically
  suggested a simple, visually satisfying hobby contribution graph inspired by
  HabitKit. Shareability is a design aspiration, not a prediction of virality.
- Explore cards with their own visual character. The first Quiet progress and
  Focus field proposals felt too similar to the existing app and missed what the
  owner likes about the references.
- Use expressive colour and thoughtful gradients, blur, translucency and depth
  where they support the composition. These treatments are part of the desired
  visual exploration, not details to automatically remove in favour of flat grey.
- Explore meaningful bars, charts, segmented indicators, switches and inventive
  button treatments. Their form should communicate data, state or action; avoid
  arbitrary charts or controls added only to decorate a card.
- Allow variety across the deck: dark instrument-like widgets with vivid accents,
  colourful graphic cards, soft layered surfaces and thoughtful light treatments.
  Choose a coherent direction for each proposal; every card need not use every effect.
- Strong hierarchy and mobile readability still matter. Native navigation and
  accessible interaction do not require every card to repeat the current neutral
  surface, purple accent, list rows and standard pill composition.

The screenshot shows useful visual examples: segmented progress bars on graphite,
orange/lime widget groups with small charts, glowing violet data panels, translucent
photo cards, and expressive colourful controls. These are reference observations.
No exact palette, font family, gradient recipe or blur strength has been approved.

## Confirmed project choices

- Use native navigation and platform-appropriate controls.
- Preserve the Deck's 3:4 portrait shape (width:height) and the existing card interactions.
- Keep the gallery simple: a single browsable collection and clear add/remove/style actions.
- Support the app's light and dark themes.

These are product choices recorded in the mobile handoff. They do not establish
a universal personal palette, font preference, or preferred illustration style.

## Habit contribution cards — 21 September 2026

The owner approved the three [Small things, well kept concepts](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=584-167)
(hobby, relationship reminder and delivery), then supplied a more specific
[habit reference](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=595-166).
This is a refinement of the habit concept, not a rejection of the other cards.

- **Latest refinement:** use the existing coded GitHub card as the habit front's
  reference. The owner prefers its information density, large contribution
  squares and icons. Reuse its simple count, stated date range, roomy grid and
  selected-day detail; the earlier completion-rate and longest-streak front
  statistics are superseded. This explicit reuse applies to the habit card,
  not every future LifeOS concept.
- Let people create a habit simply. Automatically choose its graph colour at
  creation and keep that colour with the habit; do not rerandomise it on visits.
- The owner liked the resulting habit-card bodies and requested the existing Deck
  footer style: a main action, a separate flip icon and a circled info icon. Keep
  that interaction grammar; the older black buttons do not require black here.
- For the habit action, use **Mark today / Marked today** with a checkmark. The owner
  rejected “Log today +”, “Undo today” and the undo-arrow icon. A second tap still
  clears today's mark; the checked state communicates completion.
- Keep the current editable back with the habit name, optional goal and colour
  picker. Add an icon picker, inspired by HabitKit. Automatic colour remains the
  default; saved icon and colour choices remain stable across visits and devices.
- The reference's pink graph is purposeful data colour. The earlier rejection
  of a generic violet glow does not rule out a pink or berry habit colour.
- Approval of a Figma concept does not mean its app implementation has shipped.

## Daily planning — 27 September 2026

- The preferred [HTML opening](../.claude/design/day-planning/README.md) is option two, “What matters today?”, with option one's full-width microphone action. Option one is also liked.
- Preserve all three HTML studies for future exploration. For the current app, adapt the selected structure using Expo UI, Lucidity's existing bold DM Sans card typography, adaptive surfaces and native Liquid Glass controls on iOS. The HTML colour palette and CSS styling are not a requirement to replace the app's current appearance.
- Inspect existing app screens before extending the design, and retain representative native screenshots with their capture context so future agents can use them. A concept image and a native app screenshot should be identified separately.

## Calibration

Study the configured Pinterest board and the existing Figma file. Read the current
UI to preserve behaviour and geometry; use the owner's confirmed reference direction
to explore the visual treatment. Describe specific visual cues with references,
separate hypotheses from explicit preferences, and note sample coverage honestly.

The first LifeOS calibration compared three distinct card concepts and the owner
approved the resulting set. For broad LifeOS exploration, changing only a headline
or tint remains insufficient. For the current habit implementation, the owner
explicitly chose the coded GitHub front and the existing habit back. Follow that
specific direction and show it in the actual rendered card.

Confirmed lasting feedback belongs here. Feedback on one proposal stays with
that run unless the owner asks to remember it across future work.

## Daily planning correction, 28 September 2026

The first native interpretation was rejected. For this feature, follow the selected HTML composition closely and replace green with the app's black/white light and dark palette. Keep the reference's proportions, hierarchy, spacing and action placement wherever native Expo UI permits. Merely retaining the heading and microphone while rearranging the rest is insufficient. Review complete flows in the simulator, including the navigation and keyboard, rather than approving a standalone opening screenshot.

Keep the existing Dashboard as the app's landing page. The Today icon opens daily planning; the previous due-date task list stays accessible from a quiet footer link on that page. Planning must not replace the Dashboard.

## Today greeting correction, 29 September 2026

Confirmed: remove the personal time-of-day greeting from Today. Keep the date and “What matters today?” question. Use a subtle content transition between planning steps.

## Chat attachments, 25 October 2026

Prefer compact attachment bubbles with a small thumbnail and Liquid Glass. The previous tall image, full caption and action row took too much room in the conversation. Keep the file easy to open and make the full caption and secondary actions available without expanding every attachment by default.

Keep Lucid's head mark in comment author rows small, like a normal chat avatar. It should sit beside the author name without dominating the row.

Use one Gallery picker for photos and videos, Files for documents and media, and keep Take Photo. Show Paste when a clipboard image is available.

## iPad navigation, 26 October 2026

Use bottom navigation on iPad, matching the iPhone's placement. Show all destinations directly when the window has room, without grouping them inside the last button. Keep the bar compact and centered, sized around its icons rather than stretched edge to edge. Use the compact bar for narrow Split View windows.

On wide iPad chat layouts, keep the composer and bottom navigation visible while scrolling. Place floating speaker/jump controls and session actions in the left and right margins, clear of the conversation. Preserve the phone layout and scroll behavior in compact windows.

## Code chat aurora, 27 October 2026

Keep all aurora variants full-width, naturally fading out around 80% of the chat area's height on phones and tablets, in both orientations. The 30 October correction extends work, archive and creation from the previous 70% reach. Size the light columns from the available height; do not mask off the existing width-based glow.

While the selected worktree is archiving, use a distinct aurora with red shades to identify the archive operation. Clear it when archiving finishes or fails; ordinary coding work keeps its existing colors.

On 28 October, the owner liked the archive aurora and requested a third distinct variant while a worktree is created. Keep it scoped to the selected worktree's creation and setup; clear it on completion or failure. The initial implementation uses gold shades; that palette has not yet been reviewed.

## Worktree overview, 28 October 2026

Keep the worktree label beneath the repository name. Replace the top-right plus with an overview button that opens a bottom sheet. The owner approved a short evolving conversation summary with meaningful topic changes connected by fine vertical lines; earlier topics can expand to show decisions. Keep the footer available for the composer. The Notes-style footer and tapping the subtitle were earlier ideas, superseded by the top-right button.

After testing on the phone, the owner requested a simpler overview icon and a circular outer glass surface instead of the initial oval. On seeing the information symbol, the owner asked for other icon options or a smaller “i”. The current refinement keeps the “i” at 17 points inside the same 44-point circle; that size still needs owner feedback.

Show visible feedback while AI refreshes the summary. The owner saw the previous summary appear idle before the latest turn suddenly appeared. Keep the saved summary readable and expose the update state immediately when the sheet opens.

## Empty coding conversations, 29 October 2026

Replace the empty chat's workspace explanation and prompt buttons with one subtle, translucent Lucid head centered in the chat area. Keep a single glass tip pill centered horizontally near the bottom, with generous space below the head. Main introduces worktrees; a worktree shows a different useful tip. Setup failures and other actionable errors still need their explanation and recovery control.

Keep tip copy to one line where space allows, with a small leading icon like the previous suggestions. Let larger accessibility text wrap when needed.

## Desktop branding, 8 November 2026

**18 December 2026 desktop update.** The desktop redesign brief relays Ankit's
preference for the green accents and subtle gradients on lucidity.build.
This supersedes the older violet accent guidance for the desktop interface
throughout this document. Keep the charcoal hierarchy, Lucidity mark and
existing navigation. See the [desktop review](design-references/desktop-mint.md)
for the implementation choices and outstanding checks. This change is scoped
to desktop and leaves the Deck and mobile direction intact.

Use Lucidity's original head-and-star mark in the desktop app and its violet palette in place of the tan accent. Give the desktop app icon rounded corners. This is explicit feedback for Lucidity Code, separate from the earlier Deck concept review.

On 29 November 2026, the owner confirmed **Lucidity Build** as the desktop product name. Use it for desktop display labels.


## Desktop layout, 8 November 2026

Use Conductor’s file tree on the right as the layout reference, with worktree
navigation on the left and the main work in the center. The owner explicitly
prefers that arrangement and its tidy appearance. Desktop labels follow mobile:
Repositories, Main, Worktrees and New worktree.

The owner also explicitly prefers Conductor's minimal UI and requested a screenshot library for future agents to simplify Lucidity Code. Read the [Conductor reference](design-references/conductor.md) before desktop layout work. Reduce repeated headings and always-visible secondary controls while keeping the conversation prominent. Keep Lucidity's head mark, violet accents, mobile terminology and mandatory sign-in.

The follow-up discussion approved neutral charcoal surfaces: the conversation/editor is darkest, with lighter sidebars and a distinct composer. Purple belongs in accents rather than the large background surfaces. Keep two persistent rows above the conversation, including the header. Larger text should come from removing repeated structure, not squeezing the controls. Conductor's 130% zoom was explicitly noticed; compare both apps at equivalent zoom.

Group opened coding work into repository accordions. Use short repository names once, then Main and human-readable worktree titles underneath. Full repository identifiers and branches belong in details or tooltips, with an organization label when names collide. Avoid listing every configured repository as a Main conversation. The transcript should omit repeated You/provider labels and visible timestamps, while keeping provider changes and important notices understandable. Give the composer a clear boundary and a compact model/effort row. A native frosted left sidebar is welcome where supported, with a solid accessible fallback. Keeping a composer in file views and changing terminal placement remain proposals.

The 20 November sidebar refinement makes Repositories a row with a leading icon, aligned with Requests. Main now shows its actual branch inline after a middle dot and branch icon, for example `Main · ⎇ dev`; truncate long branch names while keeping Main visible and the full branch in its tooltip. This supersedes the tooltip-only branch guidance for Main.

After trying the app, the owner requested a floating composer with conversation text scrolling behind it, preferably frosted. Loading and follow-up hints must not move the input. Reduce the header mark and let more of the native material show through the left sidebar by lightening its dark tint. Preserve the solid Reduce Transparency/high contrast fallback.

The 10 November refinement asks for a visibly frosted composer like the sidebar. Use a more translucent charcoal fill with soft surface highlights, keeping the text readable over scrolling content and retaining the solid accessibility fallback.

Desktop worktree creation should match mobile: one click on the repository's plus creates and opens the next automatically numbered Worktree, with no naming dialog. Use the paired computer's shared sequence. Main stays first within each opened repository and cannot be archived; collapsing a repository only hides its rows.

The 11 November sidebar refinement places Close immediately before plus inside the repository row, sharing its hover background. Show worktree Archive and repository Close on hover or keyboard focus. Main offers Close only when no worktrees are open in that repository. Closing a repository hides it locally and preserves its conversations, running work and drafts; Open repository brings it back.

Show the GitHub organization or owner's avatar beside each repository name, following the 11 November Conductor sidebar reference. Use the repository's actual GitHub remote, since configured repository labels can differ from the owner. Keep a folder fallback when no avatar is available.

Use mobile's thinking-orb animations and activity wording in desktop chat too. The owner explicitly asked to preserve the mobile performance fix: animation frames must not trigger React renders.

## Desktop typography, 10 November 2026

**13 November update:** use a neutral, boxy Code / Tasks switcher with a hairline border and segment divider, matching the computer control on the right. This supersedes the rounded violet switcher below. Hide Notes until it is ready; a saved Notes selection opens Code.

**11 November update:** replace the top-left header mark with an Affinity-inspired
rounded Code / Tasks / Notes switcher. This supersedes the header-mark preference
below, while retaining the application icon. Do not add Teams to desktop. Removing
Teams from mobile is a proposal, not approved implementation.

Use a distinctly darker inset background behind the mode buttons, following the Affinity reference. Keep an even inset and rounded outer and button corners. Add vertical three dots just outside the group for a dropdown that can grow with future options.

In macOS fullscreen, keep the Code / Tasks / Notes switcher at the left edge with the normal toolbar inset. Reserve space for the window controls only outside fullscreen.

Use Geist for the interface and Geist Mono for code, diffs, chat code and terminals. The owner approved this pair after comparing Conductor's live Geist Mono setting and its bundled Geist font. Brighten file-tree and tab labels and enlarge small supporting text while retaining charcoal surfaces, violet accents and the frosted sidebar. Compare both apps at 130% zoom before increasing overall sizes; keep the editor's 14px size and the compact header hierarchy. Bundle fonts locally, including real italics, so the appearance does not depend on installed fonts or an external font service.

**11 November settings:** offer DM Sans as another desktop interface font alongside Geist, with the choice beside themes in Appearance. Use Conductor's category sidebar and aligned settings rows for the full settings page, and expose the shared iPhone Computer settings through the same daemon configuration.

**11 November popup correction:** the owner rejected the old desktop import dialog's design and requested Conductor's popup treatment across Lucidity Code. Use the captured Conductor dialogs and menus as the reference for these secondary surfaces too. The shared implementation uses solid charcoal, quiet borders, compact headings and neutral actions, while keeping violet for focus and selection.

**11 November desktop aurora:** bring the mobile coding aurora to desktop for active work, archiving, and new-worktree creation/setup. Keep the mobile green/teal/indigo, red, and gold variants, scoped to the selected conversation and its actual operation state.

**11 November user messages:** use the supplied iOS chat screenshot as the desktop user-bubble reference. Remove the light left accent edge. Use left-aligned, rounded translucent bubbles with a quiet surrounding rim; short messages fit their text and longer messages wrap within the conversation width. Keep assistant replies unboxed and retain a solid accessibility fallback.

Queued follow-ups should retain normal conversation-sized text and contrast. The owner rejected the tiny, dim queue text and supplied Conductor's neutral bordered queue and subtle hover highlight as the reference. Keep the heading quiet. The first queued message retains the hover background, including when it is the only message. The later 11 November correction hides actions on every row until hover or keyboard focus, without moving the text or composer. Add a thin, subtle separator between messages, with no extra separator for a single message. Limit each message preview to two lines.

**11 November header simplification:** move both sidebar toggles to the right edge of the middle section's toolbar. The owner flagged the repository/worktree breadcrumb as clutter and asked whether it is needed. The implementation removes it from the top bar. The conversation tab now shows the repository and Main/worktree name whether the sidebar is open or hidden, with branch details in its tooltip. This replaces the unhelpful “Conversation” label and supersedes the earlier breadcrumb and header-toggle placement.

Use brighter, semibold conversation names to signal work or attention in the left sidebar, following Conductor's quieter treatment. Replace status dots and the inline attention badge with that text emphasis, including collapsed repository groups. Keep the exact run state available in tooltips and accessible labels.

Reserve header and tab highlights for actionable states. Routine execution should not show a “Working” label or yellow status dots in either header row; its progress already belongs in the conversation. Approval and failure indicators can remain, with a conversation-tab marker when that conversation is hidden behind a file.

User prompts should be easy to distinguish from assistant replies. The owner highlighted Conductor's tinted user-message surface as effective, but requested Lucidity's own treatment instead of the brown palette. Keep the conversation minimal and use a distinct prompt surface within Lucidity's charcoal and violet palette, without restoring repeated author labels.

## Task sheet footer, 10 November 2026

Use round glass icon buttons for Report and Delete at the end of the task bottom sheet's scrolling content, aligned right on a transparent row. These occasional actions should scroll out of view, not stay pinned in front of the user. This supersedes the earlier floating and fixed footer layouts. Keep the comment shortcut available, icon actions accessible by name, and existing read-only and editing restrictions.

**23 November iPhone comment shortcut correction:** float the comment icon on the
left over the scrolling content, with no static solid bottom section. Reveal it
when the Activity/comments section is reached and keep it available while
reading that section. This changes the comment shortcut only; Report and Delete
remain at the right end of the scrolling content. Source: the owner's task-sheet
screenshot and request, “keep this icon floating on the left” and “No need for a
static solid background section at bottom.”

## Desktop composer, 11 November 2026

Give queued follow-ups a pencil action so they can return to the composer for editing. Preserve existing drafts and the message's image attachments. Strengthen the floating composer's Liquid Glass feel with translucency, rounded edges and a subtle rim, keeping readable text and the solid accessibility fallback. Always use a send arrow, including for follow-ups. Show Stop only while an agent turn is active, not merely because messages are waiting in the queue.

While a turn is active, Enter queues a follow-up and Cmd+Enter steers the current turn, matching the iPad and Conductor behavior. Keep Shift+Enter for newlines and retain the draft when steering is rejected.

The first glass preview was still too opaque. Reduce the dark tint and heavy blur so conversation shapes and colors remain visible behind the input, and carry that translucency into the queued-message panel above it.

Use medium (500) Geist for composer input and queued-message text, one step heavier than regular, without increasing their sizes.

Keep the composer's quiet rim unchanged when the input is active. The 11 November correction removes the surrounding focus outline; individual toolbar controls retain their keyboard focus indicators.

Show attached screenshots as boxy chips inline at the cursor in the message text, following the 11 November Conductor screenshot. Use a file-image icon and the full filename, without thumbnails or filename truncation. Text can appear before and after each chip. Keep the model controls below; let chips wrap with the text inside the bounded input instead of adding a separate attachment row. Keep removal and keyboard editing accessible.

The 4 December composer screenshot and feedback supersede the full-filename display. Keep attachment names on one line and cap the visible label at 50 characters, including an ellipsis. Keep the full name available on hover.

Messages sent while the conversation is idle go straight into chat, without briefly appearing in Up next during delivery or startup. Keep the queue for follow-ups behind unfinished work and messages explicitly held by the computer.

## Desktop interruption recovery, 11 November 2026

Do not require a review popup or a special recovery instruction after a coding run is interrupted. Let the user send normally; attach the saved interruption context to the next turn and instruct the agent to check what already completed before acting. Keep one quiet history notice. Do not automatically replay the original request or release held follow-ups.

## Desktop onboarding, 21 November 2026

Prefer large square buttons with icons when onboarding offers two choices.

## Desktop and mobile refinements, 22–23 November 2026

These are scoped owner preferences from the UI refinement conversation. They
extend the desktop direction above; they do not turn every LifeOS card or native
mobile surface into a compact desktop transcript. Source links open the original
private Lucidity messages on the paired computer. The prose here preserves the
choice if that source is temporarily unavailable; do not invent a missing reason.

| Surface | Confirmed preference | Original feedback |
| --- | --- | --- |
| Desktop Code attachments, prompts and replies | Use compact inline file/image icons, filenames and sizes, retaining image hover previews. This supersedes the earlier separate-row text layout and large thumbnail chips for Code. It does not override the 25 October mobile Chat attachment treatment. | [Source](lucidity://recall/source?id=2fcf9730f92caca6cc9807138f5d7fdc0bd4ebb5fa3c1e1857156689b1094f83&revision=4ee1d04eff64889aa3fddba30434ab9881a2bc08fd1c6baa04ba1a7e9eda9388&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Desktop MCP connector | Put connected servers first and the remaining statuses below. While initial discovery runs, show a small orb in place of the connector icon; open the results when ready. | [Source](lucidity://recall/source?id=4c92a7f4682266a0f714e2d4853a5dc1995c435d5ff350889e25634721e205bf&revision=6ba98c6b1e0fa682f4eca52fcb0a0b6f633d37f74f5ac229c5ee998c2ecbdf93&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Desktop Settings navigation | Put Back at the left edge of the main content pane, rather than over in the category sidebar. | [Source](lucidity://recall/source?id=416a220e51f56ec3b908c5ed55b2be9767731584999c306c13ae19a73aedff0c&revision=a00f8bde23a9b782df49df334f8a0eade010e69ea0d04336e7163340121b23e2&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Devices introduction | Use one short introduction, consistent with the other Settings pages, instead of two explanatory paragraphs. | [Source](lucidity://recall/source?id=87713c1a3a03563238b3e396b6e94443f6f759d6c2a1b049486db7a5f56ab815&revision=7aa2473f1a9c70b7920b3c9395f90b30dec0bc79a078494f34859b017507fd08&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Desktop computer setup | Remove the recurring setup menu option; show setup during first-run onboarding of a new desktop device. | [Source](lucidity://recall/source?id=0328d92e2a607611419842f31b7a2df5b77d64e40812116c047cdcf7fa2d16cd&revision=271106cc69449d73bb9cbeb3e44ee2b032a848335eacadfe293c0796ca2628ed&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Mobile Repository requests | Use a back button without a visible label. | [Source](lucidity://recall/source?id=827d5ba908e568712d3c6fa13f6401bd461eb572e0468510b3e9050f5c7adb1c&revision=cb22131133445144e99f6d72a7ceeb99d6f0160802287e74b71a8cc033211598&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Desktop reply Tag | Keep the reply-link action associated with the reply, above tools, time and changed-line metadata. | [Source](lucidity://recall/source?id=79bf6772d41dae00815a7a69e90afbe054ba662602681d652a1de46a2e3ebe20&revision=5314b0a23c4f0690bc294585e3e45f375e0f4c8a908deaeb150b2412e8b0c51a&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |
| Desktop worktree labels | Use a two-second shimmer cycle. This supersedes the earlier 1.5-second request. | [Source](lucidity://recall/source?id=c92a0e07090e90ab62f1bb76815aa51bf7d659140154f317dff2410d343ae0ec&revision=06a0ed74a045673cbe5811f8f5a8242484a93160104e2ac0fd1af715951fe5d4&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8) |

Implementation guidance: short copy may wrap at narrow widths or large text;
icon-only controls still need accessible names and usable targets. Compact
presentation must retain offline/error explanations and recovery actions.
See the [audit guide](ui-audit.md) for how to check these requirements.

The full-width Plan evidence reveal, collapsed technical diagnostics and compact
mobile request header/empty state are implementation responses documented in
[UI review lessons](ui-review-lessons.md), not universal owner-approved visual
recipes. Compare the rendered result before applying them to another surface.

## Mobile navigation fan, 24 November 2026

Replace the compact bar's large overflow panel with a simple, modern fan inspired
by macOS Dock stacks. The owner supplied Dock fan references and asked, “Let’s
have these menu as Fan style option the way macOS does.” This applies to the
compact mobile navigation menu; it does not change the Deck or the tablet rail.
The shallow curve, upright labels and individual glass icon buttons are the
implementation's interpretation, pending review of the native result.

The owner called the native result “Nearly perfect” and corrected the fan to
curve toward the right edge like macOS. Keep its bottom item anchored above More,
with the higher items bending right and the labels upright.

On 24 December 2026 the owner asked for a dim backdrop behind the open fan, on
every screen it opens over, Code included, because bright Code replies competed
with the fan. After seeing a flat 45% scrim, the owner said the dark screen can
be dimmed further, light screens don't need dimming, and a bottom-to-top
gradient is preferred. In dark appearance the bar's dismiss backdrop now carries
a black gradient from the bottom edge: 74% at the bar, 66% at 35% of the height,
40% at 60%, and clear from 80% to the top. It follows the fan in (immediately
with reduced motion). In light appearance the backdrop stays clear and still
dismisses on tap. The fan, its labels and the bar draw above it at full
strength. The stops were tuned on a web render and still need review on a
device.

## Website direction (3 December 2026, confirmed scope)

The owner approved the dark website direction, then requested an actual desktop
app capture for the main hero, the head mark used separately from the
“lucidity + tick” wordmark, and copy based on the product’s real capabilities.
Tasks and projects must be prominent: the owner explicitly described Lucidity
as a project management tool with tasks and projects in one place. Carry the
website theme into existing public pages such as `/connect-computer`.
This feedback applies to the website; it does not replace native app branding.

### npm branding follow-up, 3 December 2026

The owner confirmed: “The current setup with logo and logo mark separately looks
better” and asked for this choice to be recorded for future agents. Apply it to
the website and npm README: use the original head/star mark and the original
“lucidity + tick” wordmark in separate placements. Keep the tick/arrow with the
lettering; do not join the head and wordmark into one lockup on these surfaces.
This supersedes the older combined-header treatment in [brand direction](brand-direction.md)
for these public surfaces, without changing native app icons or Deck guidance.

### Public account form follow-up, 3 December 2026

The owner requested “Join Mobile Preview” in the homepage's top-right action
because desktop downloads are already in the hero. On mobile computer setup,
make the Mac and Windows download buttons full width and equal size. Remove the
repeated sign-in heading, make input and button borders visible, and give sign-in
and sign-up the same website theme. These are scoped public-page corrections;
the embedded Clerk implementation and recovery disclosure are implementation
choices, not a new global card style.

**Later refinement:** the owner identified clipped left and right control edges,
asked for a mobile icon beside “Join Mobile Preview”, and requested slightly
heavier uppercase labels such as “LUCIDITY BUILD · TASKS, PROJECTS & AI” without
going bold. Use the website's variable Geist Mono at medium (500) for these
labels, preserving their size and spacing. Keep these changes scoped to the
public website. Brief mentions of durable memory, continuing tasks across
devices, automations and webhooks belong in the existing copy for now; dedicated
feature sections remain future work. Availability claims must match the released
feature, with coming-soon wording where implementation is not established.

## Decision cards in chat, 7 December 2026

These are the owner's choices for deciding a batch of suggestions from mobile chat, made while reviewing the [wireframes](../.claude/design/decision-cards/README.md). The cards were then built; no visual treatment has been approved.

- A summary in the conversation comes first. Its button opens one card at a time over the chat.
- Offer a read more action that opens the full task, a way to skip, and a close button for the cards.
- The input box takes any other decision. A typed question tucks the card away so the answer reads in chat.
- Changes apply at the end.
- Keep a list view for large groups. The owner's reason for reviewing each item: “deleting or completing each task is need an oversight in most teams as the tasks are super important sometimes”.

The owner expects more interactive chat UI like this, so design these pieces for reuse by other surfaces.

**8 December correction, after testing on the phone:** the owner rejected the built cards' design as “very amateurish”. “Some buttons are like buttons some are like text, the new button names doesn’t make a lot of sense. We are complicating the ui a lot, we should reduce the ui and just keep the focus on better UX. Be More thoughtful by stepping in the shoes of a user.” Give actions one consistent button treatment, use names a person understands without learning the feature, and remove controls before adding them. The owner then saw the [round 4 study](../.claude/design/decision-cards/README.md) and said it “looks better”. The built screens still await their review on the phone.

## Code agent messages, 19 December 2026

On iPhone, place the avatar and attribution above the yellow agent message
bubble. Desktop keeps attribution inside the card. [Source](lucidity://recall/source?id=dc17be70ba6e4001cebf24091a63f759e74c3b94738f10ae3d7dbe1da7b6eb4b&revision=6e53caf4ace5f3ce4d032fa5acd278770f922de7171af7c0b1c2122b90917d24&computer=c76a5c29-5b8e-41b5-ae23-5303a493d7e2&owner=7f8e3c2a16b08bb29712cce4f7be4c2709b566361129d93f0192d5a791a7cde8)
