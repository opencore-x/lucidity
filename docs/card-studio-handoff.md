# Card Studio: AI handoff

Saved **16 September 2026** for continuing from Lucidity on mobile.

## Resume here

Continue **PR [#346](https://github.com/opencore-x/lucidity/pull/346)** on
`feat/card-studio`. The implementation and its validation are already pushed.
The PR is open as a draft while Ankit tests the app and refines the UX.

On this Mac, work in **`/private/tmp/lucidity-card-studio`**. The main checkout at
`/Users/ankitsejwal/Projects/opencore/lucidity` is on
`ui/mobile-polish-and-durable-queue` and contains other agents' changes. Preserve
that checkout; edits there will not reach the running Card Studio Metro server.
On another machine, fetch and check out `feat/card-studio` from the same repository.

Read [card-studio.md](card-studio.md) for behavior, validation, and release order.
The mobile-feedback changes below are now implemented locally. See the validation
notes before treating the native device interactions as verified.

## Mobile feedback implemented — 16 September

1. Removed the standalone **“Card Studio · choose your cards”** button.
2. Moved pagination below the cards into a compact capsule. It uses native
   Liquid Glass when available and a tonal Android/older-iOS fallback. Both
   pagers share tap selection and screen-reader adjustment controls.
3. Moved **“Explore Card Studio”** near the top of `/card-info`; metadata and
   management actions remain available. Loading and failed settings reads
   now have explicit text and a retry action.
4. Corrected the likely cause of empty info sheets: `StudioScreen` now renders
   its `ScrollView` directly under the native screen, allowing native sheet
   sizing instead of a collapsing flex wrapper.
5. Kept **“Add cards” in the empty-deck state**. Card actions now use the normal
   bottom inset, and gallery previews no longer show fake pagination dots.
6. Reworked Discover into a swipeable gallery of all six Glance/Act variants.
   The next preview peeks in; card-type shortcuts and Previous/Next buttons
   offer alternatives to swiping. Interactive example data remains available.
7. Added a fixed selection footer with the visible card/style and Add, Use,
   or Using state. Browsing does not save preferences. Saved styles are marked
   “In your deck”; Your deck includes a shortcut to compare another style.
8. Followed up on the iPhone screenshot showing half a preview and a blank
   band above the footer. The horizontal viewport now explicitly matches the
   card height and cannot shrink; its label sits outside the swipe area.
   The fixed footer overlays the full-height page scroll view, with its measured
   height reserved in the scroll content so the last actions remain reachable.
9. The next device screenshot still showed the cutoff. Replaced the solid footer
   with a compact, rounded blur panel floating above the bottom safe area. The
   pushed gallery now owns a bounded container for the page and overlay; info
   sheets retain their direct child ScrollView. Android uses an explicit blur
   target and the SDK-31-plus method, with a translucent older-device fallback.
   Info icons also now have a modestly stronger outline on both platforms.

Next: confirm info sheets on several card types, switching pages via the dots,
gallery swiping and the fixed selection footer, and removal/restoration on the
device, then continue with Ankit's feedback.

### Native layout fix verified — 17 September

The logged-in iPhone 17 Pro Max simulator reproduced the mostly blank gallery
after opening **Dashboard → information icon → Explore Card Studio**. React
reported a 956-point page, but the native scroll viewport was only 277 points;
the Discover control started at y=699. iOS sheet frame correction was reaching
the gallery scroll view through the flattened container.

`StudioScreen` now keeps its gallery wrapper with `collapsable={false}`. An A/B
check through the same navigation path reproduced y=699 without the guard and
y≈190 with it. Native checks passed in light and dark mode, including Your deck /
Discover switching, vertical scrolling to the preview action above the floating
footer, and a horizontal swipe from Glance to Act with the footer following the
selection. No account preferences were changed during these checks. Mobile
TypeScript and changed-file lint passed; temporary layout logging was removed.

Screenshots: [dark](images/card-studio-ios-dark.png) ·
[light](images/card-studio-ios-light.png). These verify this iOS navigation/layout
fix; Android native acceptance and the broader checks below still remain.

The simulator is signed in and left on Card Studio in its original dark theme.
API 3001 and Metro 8081 remain running from this worktree.

Keep the two upper card corners as designed. Card actions and the information
icon stay inside each card; pagination now sits outside it.
Check light and dark themes, text/icon alignment, accessible tap targets, and
large text on both platforms when changing the layout.

Earlier design direction: Ankit liked option 2 and approved all three new card
types with both Glance and Act styles. This is a **free curated gallery**, with
no paid publishing. The requested design references were
[better-ui](https://www.skills.sh/jakubkrehel/skills/better-ui) and
[emil-design-eng](https://www.skills.sh/emilkowalski/skills/emil-design-eng).
Apply those skills when doing the next design pass, alongside the repository's
native UI guidance.

## Gallery simplification — 17 September

The gallery now has one screen; Discover / Your Deck tabs and the separate ordering
list are removed. Added cards use a green check badge with explicit text in both
themes, available cards have a plus/Add to deck action, and every installed card
has a separate minus/Remove action. Alternate style previews name the currently
saved style and offer a style switch; they never imply a second card was added.
Essentials have the same controls. Undo is in the floating footer, reachable even
when scrolled; it restores the card at its previous position. Simulator checks
passed for Daily rhythm remove/Undo, alternate-style status without saving, and
Attention remove/Undo while scrolled in light mode. Test removals were undone.
Both themes and accessibility-large text were inspected. Mobile TypeScript and
changed-file lint passed; Android native behavior remains unverified.

**Lucidity #447** (task `01a0ada4-f3d0-7309-bbe9-ea7de6a48277`, child of #320)
tracks rearranging cards from a control above the Dashboard deck. It is pending;
do not rebuild a Your Deck tab or implement the ordering UI in this polish pass.

### Native header checks

After reloading the current Metro bundle, Card Studio's native heading collapses
from y=116 / h≈50 to y≈71 / h≈25 with real content scrolling. Daily rhythm, Focus,
and Week in view also collapse to the native centered title. The shorter pages
were tested with iOS accessibility-large text to ensure actual overflow, then the
simulator text size was restored to large. No custom heading or scroll animation
was added. Keep the native scroll view first and the gallery's non-flattened
container: the preceding layout fix already resolves the observed gallery path.
Other reported screens are not yet identified; do not claim an app-wide audit.

## Instant card interactions — 17 September

The flip and durable Card Studio sync implementation is now local and validated.
Lucidity **#449** tracks this slice under **#25**; keep the parent open for other
features and return to it with results. Read [mobile-sync-design.md](mobile-sync-design.md).

Flips start locally, preserve mounted card state, and remember the viewed face on
the device. Gallery style remains the explicit account default. Preferences and
habit check-ins update immediately and persist atomically with an outbox in SQLite.
One account provider owns hydration and synchronization. The server commits each
operation and receipt together; old retries do not undo newer accepted edits.
Migration `0039_card_sync_receipts.sql` is applied to the configured Neon database.

Native runtime is **3**. SQLite requires a new development/store build. Local simulator and signed iPhone builds succeeded. Both were installed, including
the paired iPhone 14 Pro, without uninstalling the existing app. Android JavaScript
export passes with development configuration. Keep API 3001 and Metro 8081 running from this worktree.

Validation: 12 mobile sync tests, 8 real PostgreSQL integration tests, mobile/API
TypeScript, and changed-file lint pass. The simulator verified local cache import,
gallery style selection, both Focus flip directions with the API paused, and
Remove/Undo persisting through termination/relaunch offline and synchronizing
when the API resumed. Exact original account preferences were restored.
The Android twin audit reports 27 existing routes/modules outside these edits;
Android native acceptance is outstanding. Reduced motion remains implemented,
with earlier code review; an actual OS-toggle check is still outstanding.

Focus session commands and habit creation/editing remain server-confirmed. Their
responses update the local view immediately; these features need separate offline
contracts before durable replay. The sender is sequential for this first slice;
parallel sending/coalescing across feature entities remains parent follow-up.

## What is implemented

- Gallery discovery, interactive previews, removal, restoration,
  Undo, and account-synced preferences.
- Daily rhythm: habits, check-ins, history, archive/restore.
- Focus: 25/50-minute sessions, optional task context, pause/resume, history,
  and recovery from server timestamps after backgrounding.
- Week in view: previous complete Monday–Sunday week in the device timezone,
  totals, and paginated completed tasks.
- Bottom-right card information with author, data source, refresh time, and
  management actions. Attention supports dismissing an individual update as
  well as removing its card type. Unknown generating models are not invented.
- Existing Today, Attention, and GitHub cards remain available. Removing a card
  preserves its data and connections; the GitHub connection is already working.
- Cached reads remain available offline. Preferences/check-ins persist locally and
  retry in the background; permanent failures have retry/discard controls.

## Files to start with

| Area | File |
| --- | --- |
| Dashboard gallery button and empty state | `apps/mobile/app/(tabs)/(dashboard)/index.tsx` |
| Info sheet and existing gallery action | `apps/mobile/app/card-info.tsx` |
| Gallery | `apps/mobile/app/card-studio.tsx` |
| Swipeable variant previews | `apps/mobile/components/card-studio/variant-carousel.tsx` |
| Shared controls and card content | `apps/mobile/components/card-studio/controls.tsx`, `StudioCard.tsx` |
| Native card shells/info control | `apps/mobile/components/native/deck/CardShell.tsx`, `CardShell.android.tsx`, `CardInfoContext.tsx` |
| Pager and control spacing | `apps/mobile/components/native/deck/Deck.tsx`, `Deck.android.tsx`, `deckLayout.ts` |
| Theme | `apps/mobile/components/native/deck/useCardColors.ts`, `cardTokens.ts` |
| Queries, cache, and mutations | `apps/mobile/hooks/useCardStudio.ts` |
| Catalog and preference contracts | `packages/shared/src/cardStudio.ts` |
| API | `apps/api/src/routes/cardStudio.ts` |

## Running development environment

**Leave both servers running.** Verified at handoff:

- API on **3001**, `GET /` returns `{"status":"ok"}`.
- Metro on **8081**, `/status` returns `packager-status:running`.
- Both run from the Card Studio worktree. The mobile API URL is
  `http://mac-mini.local:3001`.
- The iPhone development app was built locally with Xcode, installed, and
  launched successfully. Metro served the iOS bundle. No EAS build was used.
- The app initially opened at sign-in; Ankit is continuing testing on mobile.

Only if a server has stopped, restart it from the worktree in a separate terminal:

```sh
cd /private/tmp/lucidity-card-studio
PORT=3001 corepack pnpm dev:api
```

```sh
cd /private/tmp/lucidity-card-studio
APP_ENV=development corepack pnpm --filter @lucidity/mobile exec expo start --dev-client --host lan --port 8081
```

Use `corepack pnpm` to honor the repository's pinned version. JavaScript UX
edits can use Metro/Fast Refresh. The native build is already installed; rebuild
only if native dependencies or configuration change. This app has no
`expo-dev-launcher`; if a later launch points at an old Metro address, the
repository's `-RCT_jsLocation host:port` device launch approach was verified.

Root `.env` and `.env.local` were copied privately into the worktree and remain
ignored. Do not commit them. The Mac had about **2.5 GB free after the build**;
recheck before another native build and clean only disposable build artifacts.

## Database and release status

Migration **`0038_card_studio.sql` has been applied** to the configured **shared
Neon database**. The four tables were verified: `card_preferences`, `habits`,
`habit_check_ins`, and `focus_sessions`. The configured database hostname matches
the production configuration, so do not reset it or use it for integration tests.
Use the migration journal and normal migration runner for future migrations.

The local API includes `/api/card-studio`. A hosted API deployment is still needed
before distributing this mobile feature. This Card Studio work has not published
a TestFlight or Android store build. The current request is to push into #346 and
leave local servers available for continued UX work.

## Validation and remaining checks

At implementation commit `fe8eb9d`, all remote CI checks passed. Locally:

- 187 mobile, 56 shared, and 185 API tests passed; integration tests used a
  disposable PostgreSQL database. API files run serially because their fixtures
  reset the same test database.
- Mobile/API type checks and local iOS/Android Hermes exports passed.
- Shared-component light/dark previews and interactions were checked. See
  `docs/images/card-studio-light.png` and `card-studio-dark.png`.
- Local iPhone Xcode build succeeded with zero errors, followed by successful
  installation, launch, and Metro bundling.

Still check the actual device UX: native sheets and hosting, swiping after
removal/reordering, restoration after removing every card, large text,
background/resume, Android behavior, and syncing the same account across devices.
The successful build/launch does not complete those interaction checks.

The mobile-feedback patch passed mobile TypeScript, changed-file lint (only
the existing Dashboard refresh-hook warning), and the Android twin audit with
no new findings. Both platform development bundles compiled through Metro.
Shared light/dark previews verified footer spacing, first/last-dot taps,
habit toggling, and 50-minute focus pause/resume. The iPhone debugger was no
longer connected during verification; the blank-sheet fix and native glass
still need confirmation in the app. API and Metro were left running.

The swipeable-gallery follow-up passed TypeScript and changed-file lint with
no warnings, both Metro platform bundles, and the unchanged Android twin
audit. Browser checks at 320, 393, and 768 px in light/dark verified all six
variants, direct navigation and scroll selection, add/style changes without
duplicates, failed-save retry, browsing during a save, returning from Your
deck, and keeping the selected variant after resizing. Native swipe physics,
large text, and the fixed footer's safe-area behavior still need device checks.

The clipping follow-up passed mobile TypeScript, changed-file lint, and iOS/
Android Metro bundles. The six-variant interaction checks still pass. Additional
browser checks cover complete carousel/card bounds and scrolling to the bottom
actions with a large header, short/landscape screens, and simulated larger text.
These checks do not reproduce UIKit's inset handling: the phone debugger was
disconnected, so confirm the reported clipping and blank band on the iPhone.

The floating-blur revision passes TypeScript, changed-file lint, the unchanged
Android audit, and both complete Metro bundles (the new footer code was verified
inside each bundle). Browser checks verify that the footer does not shrink the
page viewport, each card's full bottom can scroll above it, and selection/save
flows still work at small, landscape, and simulated large-text sizes in both
themes. These remain browser checks, not native acceptance. Both the inspector
and Metro's live-update peer list were empty during this work. Fully reload the
development app before testing; navigating away and back may retain old code.

For the next UX-only change, run appropriate type/lint checks and verify the
affected flows on the running app. Use a disposable database if API integration
tests become necessary. Commit completed work locally; the current coding
workflow requires an explicit user request before pushing.
