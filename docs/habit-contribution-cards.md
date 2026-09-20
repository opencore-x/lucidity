# Habit contribution cards

Implements the owner-approved [A little, often board](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=615-215), approved designer run `01a0bff4-9b0e-7238-aad1-2f1a4f14fd40`, direction A. The implementation is separate from the Automations draft PR.

## Product contract

- **Keep Daily rhythm.** `habits` remains the existing card and management screen. `habit-contributions` is an independently added/removed Card Studio choice; neither is automatically added to the dashboard.
- Both read the same habits and daily check-ins. The contribution option expands into one page per active habit, with an empty-state creation action when there are none. Info opens the existing habit manager for creation, dated check-ins, archive and restore.
- Front: 13 Monday–Sunday columns of weeks, aligned month labels, one filled cell per logged day, today's outline, total repetitions, lifetime completion rate and longest consecutive daily streak. Before-start and future days are unavailable; unlogged days are not labelled failures.
- Footer: primary capsule, separate flip icon and circled Info icon. Pagination remains outside the 3:4 card.
- Back: name, optional goal, six optional colour choices. Flipping preserves the unsaved draft; Save changes persists and returns to the graph. Existing clean drafts follow edits made on another device; dirty drafts submit only their changed fields.
- A colour is randomly assigned once by the database when a habit is created. Migration 0042 also assigns existing habits once. Renames, app restarts and archive/restore do not reroll it. A saved override is shared across devices.
- Light/dark palettes, readable filled cells, 44×48-point icon targets, labelled colour selection, native text scaling and an interior scroll view. At large text sizes primary labels shorten to “Save”, “Log” or “Undo”; accessible names retain the full action. The existing flipper honours Reduced Motion.

## Persistence and compatibility

The original `days` field remains the last 90 days, preserving Daily rhythm's contract. New `history` data returns 91 recent days and a compact prefix (earliest older check-in, count, longest streak and streak ending immediately before the window). This keeps the response bounded while allowing exact lifetime totals and optimistic undo through the existing durable outbox. The API currently scans that user's historical check-ins to compute the prefix; it does not return an unbounded lifetime date array.

Completion includes today and begins on the local creation day, or the earliest real backdated check-in if Daily rhythm already recorded an earlier day. Empty history has zero repetitions and one eligible creation day. Legacy caches without full history show unknown lifetime statistics until refreshed.

The new client advertises `habitContributions=1` on snapshot and sync requests. Older clients receive their known card IDs on reads, writes and replayed receipts. These response projections never remove the contribution card from the account's canonical preferences. Add/remove remains opt-in and account-scoped.

Creation, rename and colour changes retain the existing server-confirmed mutation contract. A failed edit keeps its draft. Daily check-ins and deck membership retain the existing durable offline outbox. This change also fixes creation's default goal being applied to partial edits, which previously erased the goal when only another field was changed.

## Validation

- Shared date/history tests: streaks crossing the 91-day boundary, idempotent undo, duplicates, future days, DST, leap days, year boundaries, old cache parsing and independent deck membership.
- Mobile store tests: both habit views see the same check-in and undo across a simulated process restart; colours and per-habit flip state survive.
- Real PostgreSQL integration tests run the repository migrations, backfill an existing habit, verify colour stability/overrides, complete history, ownership and older-client compatibility.
- Native iPhone fixture exercises the actual card, SwiftUI host, flipper and card store with synthetic data. API requests are substituted only in this preview. It checks light/dark rendering, logging/undo, unsaved draft retention, saving a colour and the original card reading the same edited habit. This is not a signed-in production end-to-end test.
- Full Android bundle export verifies platform resolution. Android device interaction testing remains part of release QA.
- All 33 focused logic/store/API tests pass, plus the two native interaction scenarios (normal and largest accessibility text). Shared/DB/API/mobile type checks and focused mobile ESLint pass. The existing Android twin audit still reports the unrelated `icloud` symbol and 26 pre-existing modules; the new card includes its Android twin.

Native screenshots: [light](assets/habit-contributions/light.png), [dark](assets/habit-contributions/dark.png), [editor](assets/habit-contributions/editor.png).

Run the native fixture with an installed matching development client:

```sh
cd apps/mobile
EXPO_PUBLIC_API_URL=http://127.0.0.1:55439 \
EXPO_OVERRIDE_METRO_CONFIG=scripts/habit-preview/metro.config.cjs \
  npx expo start --localhost --port 8097
xcrun simctl launch booted com.lucidity.app -RCT_jsLocation localhost:8097
```

`scripts/habit-preview/create-ui-tests.rb` generates the standalone XCTest project (`xcodeproj` Ruby gem required). Run the standard interaction test at the standard text size and the large-text test with simulator content size `accessibility-extra-extra-extra-large`; restore the simulator setting afterward.

## Release boundary

This branch does not deploy or publish. Release requires migration `0042_habit_contribution_colors`, the updated API, then the mobile build/update. After release, open **Card Studio → Habit contributions → Add to deck**. Daily rhythm remains separately selectable. The broader habit-detection, quantified-goal and journal-backfill tasks remain outside this implementation.
