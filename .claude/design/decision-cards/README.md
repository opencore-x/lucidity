# Decision cards

Wireframes for deciding things from the phone, started 7 December 2026. This is a proposal for discussion. Nothing here is approved or built.

It came out of a task cleanup: 280 tasks sorted into a long Markdown file that was no use on the phone. The owner asked for a swipeable card, or keep and reject buttons, over the chat, designed so other parts of the app can use it later.

Open `index.html` for all six, or `index.html?s=a` (to `f`) for one.

- A: one card over the chat, for calls that need a look.
- B: a summary inside the conversation, the way into each group.
- C: a ticked checklist for bulk groups.
- D: the same card with named choices and a typed answer.
- E: confirm, then apply.
- F: the same card anatomy in other places. Its text is made up to show the shape.

## Proposed rules

Swiping or tapping only marks a choice. Changes happen on one Apply, can be undone, and saved choices survive leaving the screen.

Buttons name what happens ("Close task", "Keep open"). Swiping is a shortcut for those two buttons and is never the only way. The card is inset from the screen edges so it does not fight the iOS back swipe.

Each card says what it is, why it is suggested, and whether that was checked. A question without a defensible suggestion shows none.

Long uniform groups use the checklist. Cards are for the ones that need judgment.

## Reuse

A sender hands over a set of items, each with a title, a reason, evidence, named choices and optionally a suggested one. The answers go back to the sender, which applies them with its own permissions.

The app already has one queue for things waiting on a yes or no (`apps/mobile/app/review.tsx`, `packages/db/src/schema/proposals.ts`). Grow that idea instead of adding a second queue. Note that the table is personal by design and must not gain an organization column.

## Open questions

- Apply at the end, or on each swipe with undo?
- Which pieces are the first version? Suggested: B, C, A and E on this cleanup's closures.
- Does the card collapse to a small pill while typing, or stay?
