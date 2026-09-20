# Lucidity design guidance

Read `docs/taste.md` for aesthetic preferences and `docs/mobile-task-handoff.md`
for current product decisions. The ongoing Deck parent is #320; the GitHub card
and Card Studio are already implemented.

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

For the current LifeOS concept exploration, compare three main card faces first.
Defer Act faces, alternate themes and secondary states explicitly. Preserve the
3:4 dimensions and in-card actions; do not label this concept comparison ready for
implementation. An automated visual check is evidence, never owner approval.

Store run-specific feedback and links in Lucidity's automation history. Confirmed
guidance edits are reviewed in git and committed so other checkouts can use them.
Implementation runs use a dedicated branch and draft PR; publishing and merging
are separate actions.
