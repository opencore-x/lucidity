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
This handoff records the next work; **the UX changes below are not implemented yet**.

## Next UX work requested by Ankit

1. Improve the Card Studio experience using his forthcoming mobile feedback.
2. Remove the standalone **“Card Studio · choose your cards”** button below the
   Dashboard deck.
3. Make the card's **bottom-right information icon** the entry point to Card
   Studio. It currently opens `/card-info`, which already includes **“Explore
   Card Studio.”** Refine that existing action and its prominence without
   introducing a duplicate gallery route or losing the card metadata/actions.
4. Keep **“Add cards” in the empty-deck state** so a user who removes every card
   can still restore cards without an information icon to tap.

Keep the two upper card corners as designed. Preserve the bottom control area:
card actions and the information icon must remain clear of pagination dots.
Check light and dark themes, text/icon alignment, accessible tap targets, and
large text on both platforms when changing the layout.

Earlier design direction: Ankit liked option 2 and approved all three new card
types with both Glance and Act styles. This is a **free curated gallery**, with
no paid publishing. The requested design references were
[better-ui](https://www.skills.sh/jakubkrehel/skills/better-ui) and
[emil-design-eng](https://www.skills.sh/emilkowalski/skills/emil-design-eng).
Apply those skills when doing the next design pass, alongside the repository's
native UI guidance.

## What is implemented

- Gallery discovery, interactive previews, card ordering, removal, restoration,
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
- Cached reads remain available offline. Failed writes show an error and retain
  the previous state.

## Files to start with

| Area | File |
| --- | --- |
| Dashboard gallery button and empty state | `apps/mobile/app/(tabs)/(dashboard)/index.tsx` |
| Info sheet and existing gallery action | `apps/mobile/app/card-info.tsx` |
| Gallery | `apps/mobile/app/card-studio.tsx` |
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

For the next UX-only change, run appropriate type/lint checks and verify the
affected flows on the running app. Use a disposable database if API integration
tests become necessary. Commit and push subsequent work to the existing PR.
