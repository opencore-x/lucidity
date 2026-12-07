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

## Round 2, 7 December 2026

`v2.html` (`?s=s1` to `s6`) follows the owner's feedback on the first round. Confirmed by the owner for this feature:

- The summary in chat (B) comes first, and pressing its button opens the card (A).
- A read more action opens the full task to read in detail.
- There is a way to skip one.
- The input box takes any other decision.
- A close button on the cards is welcome.
- Changes apply at the end.

Everything else in `v2.html` is still a proposal: Skip as a middle button, typed text proposing a change that still needs "Use this", the "About #376" chip, the resume bar with Apply, and the list view behind the card header.

## Round 3, 7 December 2026

`v3.html` (`?s=t1` to `t5`) was checked against `docs/taste.md`, `docs/design.md`, `docs/ui-audit.md`, `docs/ui-review-lessons.md` and the native captures. The owner then confirmed that the list button stays and that a typed question tucks the card away.

Changes that came from those documents: DM Sans, glass surfaces, the real composer and both themes; floating buttons over the read more text instead of a solid footer; 44-point list and hide buttons; no tag inside the composer, so typing never changes its height.

Proposals added because closing a task needs oversight: the list arrives with nothing ticked and has no close-all, and a task that is only partly built says what is missing on the card. This replaces the pre-ticked checklist in round 1.

The floating worktree and menu buttons on the Code screen sit where the card goes, so they would hide while cards are open.

## Built, 7 December 2026

The owner said to build and to decide the open questions from the taste notes. Chosen that way, not confirmed: marked choices can be applied before the end, but only from the review, which shows what will change first; and the list arrives with nothing ticked.

How it works: an agent in a coding chat calls the `present_decisions` MCP tool (`packages/mcp-server/src/tools/decisions.ts`). The format and the marking rules are in `packages/shared/src/decisions.ts`, shared by every client. The daemon carries the set like an attachment, each client keeps the marks on the device, and Apply is the only step that changes a task. What Apply and Undo do is in `packages/shared/src/decisionApply.ts`, so it is the same everywhere. iOS is in `apps/mobile/components/native/decisions.tsx`, desktop in `apps/desktop/renderer/Decision*.tsx`.

Not built yet: swiping the card, Android, a typed message that changes a card, and anything other than completing tasks as an effect. To reuse the cards elsewhere, add an effect to the shared format and its apply step on each client.

Desktop has the same flow, with keys 1 to 3, S, U and L while the card has focus. Its review covers every group in the set, while the phone reviews one group at a time. It is dark only, like the rest of the desktop app.

Nothing has been seen running on a phone or simulator. Desktop was checked in a browser against fixtures (`apps/desktop/scripts/decision-check.mjs`), not in the installed app.

## Round 4, 8 December 2026

Testing the built cards on a phone, the owner called the design thinking "very amateurish": some actions looked like buttons and some like text, the names did not make sense, and the UI had grown complicated. They asked for less UI, better UX and thinking from the user's side.

The worst part was behind the screen. Apply only completed tasks, so a Yes or No never reached the agent unless the person found "Add report to message" and sent it.

`v4/` is a static SwiftUI study of a smaller flow, rendered on an iPhone 14 Pro simulator with `v4/render.sh`. It is a proposal. Nothing in it is approved or in the app.

- `1-entry.png`: one button in the reply, Answer.
- `2-question.png` and `5-task.png`: back, a position button that opens the list, details when there is more to read, close, and the three equal choices. Every action looks like a button.
- `3-asking.png`: no Ask button. Typing keeps the question quoted above the composer.
- `6-back.png`: one button back to the question after the reply.
- `4-answers.png`: one Send that returns the answers to the agent and closes only the tasks it names.

It drops Review, Resume, Read more, Ask about this, Undo last, Apply, Add report to message and the review sheet.

## Built again, 8 December 2026

The owner said the study "looks better", so `v4/SPEC.md` was built for iPhone and desktop. It replaces everything above about the review sheet, Apply, the resume bar, the separate list and the desktop U and L keys. Desktop keeps 1 to 3, S and Escape.

The iPhone screens were walked in a simulator with `apps/mobile/scripts/decision-preview`: the reply block, questions with and without details, long choice labels, asking and the way back, the answers, Send, Reopen and the details sheet. Dark appearance only, on an iPhone 14 Pro size. That walk found a ticked "Close task" breaking onto two lines, now fixed. Desktop was walked in a browser (`apps/desktop/scripts/decision-check.mjs`). Neither has been used on the owner's phone or in the installed desktop app.

Two limits remain. A report the computer later refuses still counts as sent, and the agent is not told when someone reopens a task.

