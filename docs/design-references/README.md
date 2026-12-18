# Design references

Start here when a brief includes a saved pin, screenshot or small UI detail. [Design guidance](../design.md) explains how to apply references; [taste](../taste.md) records confirmed owner preferences. A saved reference alone does not approve a palette, component or global redesign.

| Reference | Useful for | Status |
| --- | --- | --- |
| [Desktop mint review](desktop-mint.md) | Desktop navigation, selection, action and focus colors | Synthetic browser and Electron comparisons from 18 December 2026. Owner review pending. |
| [Editorial About section and cards](pinterest-about-cards.md) | Section composition, card groups, typography and small accents | Reference supplied 3 December 2026. The preferred details and target surface are still to be discussed. |
| [Early-access website](early-access.md) | Shared public signup, responsive form hierarchy and brand placement | Local implementation captures from 3 December 2026; see recorded verification limits. |
| [Lucidity native captures](lucidity-ui.md) | Existing app composition and capture requirements | Implementation evidence; check each capture's date and coverage. |
| [Daily planning HTML study](../../.claude/design/day-planning/README.md) | Retained planning concepts | See the scoped choices and later corrections in taste.md before adapting. |
| [Conductor](conductor.md) | Desktop layout and navigation | Follow the scoped desktop choices in taste.md. |

For a new reference, record the original link, a viewable capture when available, the date inspected, what can actually be seen, the owner's exact feedback and the intended Lucidity surface. Keep observations, proposals, approvals and rejections separate. Mark an inaccessible source as unread; do not infer its appearance from its title. If attribution is available, retain it. Reference images are for design study, not assets to ship in the product.

Suggested Pinterest sections are Buttons and controls, Cards and containers, Typography, Colour and surfaces, Motion, and Complete screens. These are browsing categories, not instructions to copy a whole pin. One example may be relevant to several categories.

A useful request is: “Study this pin for the card composition. Record the source and what I like in the reference index, then show one Lucidity adaptation with real content and its interaction states. Keep it a proposal until I approve it.” Name the part you like when possible: the pressed state, spacing, border, image crop or gradient placement.

After approval, update the relevant scoped entry in taste.md and link the actual component, screenshots and checks from design.md. Record reusable values in the existing code tokens for that surface. A card's composition belongs in component guidance; colour, radius, spacing and motion values can become tokens when they have a demonstrated reusable role. Keep speculative values out of the approved token set.

New agents should read only the references relevant to their task, then inspect the current implementation. A broad board sample is not a complete review of a board, and an automation's inference does not supersede explicit feedback. The [designer workflow](../deck-designer.md) explains saved runs, review and implementation.

The public Pinterest RSS collector samples up to 25 recent pins and attempts their available images in batches. Private boards require authenticated access. Keep the collection small and annotated, and retain the sampling limits with any findings.
