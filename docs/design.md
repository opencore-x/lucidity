# Lucidity design guidance

Read `docs/taste.md` for aesthetic preferences and `docs/mobile-task-handoff.md`
for current product decisions. The ongoing Deck parent is #320; the GitHub card
and Card Studio are already implemented.

## Dashboard Deck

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

Before UI work, read this file and `taste.md`. Preserve existing components and
interactions unless the brief explicitly changes them. Use editable Figma frames,
auto layout, variables and components. Create dated exploration pages in the
configured file and retain earlier proposals for comparison.

Store run-specific feedback and links in Lucidity's automation history. Confirmed
guidance edits are reviewed in git and committed so other checkouts can use them.
Implementation runs use a dedicated branch and draft PR; publishing and merging
are separate actions.
