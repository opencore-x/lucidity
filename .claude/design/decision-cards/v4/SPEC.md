# Decision cards: what to build

The owner saw the rendered study in this folder on 8 December 2026 and said it "looks better". Build that. `CardMock.swift` shows the intended composition and spacing; the six images show the states.

Their feedback it answers: give every action one consistent button treatment (no text-link actions), use names a person understands without learning the feature, and remove controls before adding them.

Rules shared by every client are in `packages/shared/src/decisions.ts` (`decisionEntries`, `nextOpenEntry`, `decisionAnswer`, `answeredCount`, `decisionSendLabel`, `pendingChanges`, `markDecision`, `decisionReport`) and `decisionApply.ts`.

## In the reply

One block per set, not one row per group: "N questions for you" (N counts every item), "Nothing changes until you send your answers.", and one full-width prominent button. It reads **Answer** with nothing answered, **Continue** with some answered, and **See answers** once sent.

After a send that closed tasks, the second line reads "Answers sent. N tasks closed." and a second button, **Reopen N tasks**, puts them back with `revertDecisionChange`.

## Question card

One at a time above the composer, as wide as the composer. Every group is one numbered run.

Header: back (absent on the first), a position button "2 of 14" with a chevron that opens the answers card, space, an info button only when the item has a `taskId` or `detail`, and close.

Then the title (bold) and the reason and warning, never cut off; scroll only when very long. No "Suggested:" prefix, group title, "Marked:" label or Undo.

Choices: the group's choices with Skip between them as equal buttons (with three choices, a row of three and Skip below). The suggested one is prominent while the item is unanswered. On an answered item the chosen one is prominent and has a checkmark. Choosing moves to the next unanswered item; with none left, show the answers card.

Close removes the card completely. The button in the reply is the way back.

## Answers card

Titled "Your answers", with close. It is also what the position button opens, so there is no separate list. Every item, scrolling: title (one line), the answer or "Not answered", answers that will close a task in the accent colour, and a chevron. A row opens that question. Nothing can be marked in bulk and nothing arrives marked.

One prominent button at the bottom with `decisionSendLabel`, disabled while nothing is answered. It first completes the pending tasks with `applyDecisionChange`, recording each. If any fail, show why on their rows, keep the card open and send nothing. When all succeed, send `decisionReport(set, state)` as a normal chat message through the composer's send path, close the card and remember the set was sent. A second tap while it runs must do nothing.

## Asking about a question

There is no Ask button. While a card is open the composer placeholder reads "Ask about this question". On the phone, once the keyboard is up the card gives way to a quote above the composer: an accent bar, "Asking about", the title (two lines) and a close button that drops the card so the message goes unquoted. Typed messages keep using `aboutDecision`.

After asking, one button sits above the composer, "Back to question 2 of 14" with an up chevron, beside a close button.

## Details

The info button opens the existing detail view (task description, comments, open full task) with the same choices. Its actions are buttons too.

## Gone

The Review sheet and its Apply, "Add report to message", "Resume", "Review", "Read more", "Ask about this", "Undo last", group rows with their own buttons, and the list with tick circles.
