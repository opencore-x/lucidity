# Habit contribution cards

Implements the owner-approved [A little, often board](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=615-215), approved designer run `01a0bff4-9b0e-7238-aad1-2f1a4f14fd40`, direction A, with the owner's 21 September refinement: use the existing coded GitHub front and retain the habit edit back, adding selectable icons. The feature branch also includes the Automations branch for the combined phone build.

## Product contract

- **Keep Daily rhythm.** `habits` remains the existing card and management screen. `habit-contributions` is an independently added/removed Card Studio choice; neither is automatically added to the dashboard.
- Both read the same habits and daily check-ins. The contribution option expands into one page per active habit, with an empty-state creation action when there are none. Info opens the existing habit manager for creation, dated check-ins, archive and restore.
- Front: the GitHub card's neutral surface, small icon/name header, prominent lifetime check-in count and start date, 13 Monday–Sunday columns of weeks and a stated month range. Both cards share the same roomy grid geometry. Tap a square to inspect its date and logging state; today is selected initially. Before-start and future days are unavailable. The front no longer shows completion rate or longest streak. Earlier dated edits remain available through Info → Daily rhythm.
- Footer: **Mark today** with a checkmark, changing to **Marked today** when checked. Tapping again clears that day's check-in. Keep the separate flip icon and circled Info icon; pagination remains outside the 3:4 card.
- Back: name, optional goal, six colour choices and 12 habit icons. Flipping preserves the unsaved draft; Save changes persists and returns to the graph. Existing clean drafts follow edits made on another device; dirty drafts submit only their changed fields.
- A colour is randomly assigned once by the database when a habit is created. Migration 0042 also assigns existing habits once. Renames, app restarts and archive/restore do not reroll it. A saved override is shared across devices.
- Migration 0043 defaults new and existing habits to the checkmark icon without changing colours or check-ins. Icon input is a fixed set of supported symbols. Older caches render the checkmark; older clients' partial updates preserve saved icons.
- Light/dark palettes, readable filled cells, 44×48-point icon targets, labelled colour selection, native text scaling and an interior scroll view. At large text sizes primary labels shorten to “Save”, “Mark” or “Marked”; accessible names retain the full action. The existing flipper honours Reduced Motion.

## Persistence and compatibility

The original `days` field remains the last 90 days, preserving Daily rhythm's contract. New `history` data returns 91 recent days and a compact prefix (earliest older check-in, count, longest streak and streak ending immediately before the window). This keeps the response bounded while allowing exact lifetime totals and optimistic undo through the existing durable outbox. The API currently scans that user's historical check-ins to compute the prefix; it does not return an unbounded lifetime date array.

Completion includes today and begins on the local creation day, or the earliest real backdated check-in if Daily rhythm already recorded an earlier day. Empty history has zero repetitions and one eligible creation day. Legacy caches without full history show unknown lifetime statistics until refreshed.

The new client advertises `habitContributions=1` on snapshot and sync requests. Older clients receive their known card IDs on reads, writes and replayed receipts. These response projections never remove the contribution card from the account's canonical preferences. Add/remove remains opt-in and account-scoped.

Creation, rename, colour and icon changes retain the existing server-confirmed mutation contract. A failed edit keeps its draft. Daily check-ins and deck membership retain the existing durable offline outbox. This change also fixes creation's default goal being applied to partial edits, which previously erased the goal when only another field was changed.

## Validation

- Shared date/history tests: streaks crossing the 91-day boundary, idempotent undo, duplicates, future days, DST, leap days, year boundaries, old cache parsing and independent deck membership.
- Mobile store tests: both habit views see the same check-in and undo across a simulated process restart; colours and per-habit flip state survive.
- Real PostgreSQL integration tests run the repository migrations, backfill an existing habit, verify colour/icon stability and overrides, complete history, ownership and older-client compatibility.
- Native iPhone fixture exercises the actual card, SwiftUI host, flipper and card store with synthetic data. API requests are substituted only in this preview. It checks light/dark rendering, date selection without logging, logging/undo, unsaved draft retention, saving colour/icon changes and the original card reading the same edited habit. This is not a signed-in production end-to-end test.
- Full Android bundle export verifies platform resolution. Android device interaction testing remains part of release QA.
- All 35 focused logic/store/API tests pass after the icon refinement, plus the two native interaction scenarios (normal and largest accessibility text). Shared/DB/API/mobile type checks and focused mobile ESLint pass. The existing Android twin audit still reports the unrelated `icloud` symbol and 26 pre-existing modules; the new card includes its Android twin.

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

The user explicitly approved applying the shared hosted database migrations on 21 September after reporting failed colour/icon saves. Migrations `0041_private_journal`, `0042_habit_contribution_colors` and `0043_habit_icons` are now applied and their ledger entries verified. No Journal entries were moved or deleted. The local API was rebuilt and restarted with file watching; its authenticated habit PATCH and subsequent GET successfully persisted colour/icon changes and preserved them through a partial edit. Verification used a temporary archived habit that was removed afterward; existing habits were not edited.

The phone's local API can now save these fields. The updated hosted API and mobile release are still separate deployment steps. After release, open **Card Studio → Habit contributions → Add to deck**. Daily rhythm remains separately selectable. The broader habit-detection, quantified-goal and journal-backfill tasks remain outside this implementation.
