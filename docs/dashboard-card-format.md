# Dashboard card styling

Both scheduled briefings and on-demand attention cards use the same authoring
instructions in `packages/runtime/src/prompts/briefing.ts`. The AI chooses emphasis
and icons while the mobile app owns font sizes, colors, wrapping, and actions.

```text
[SHIPPING]
[TASK: exact-id-from-supplied-targets]
Your [icon:arrow] **next release** is close. Review the **dashboard cards** today.
```

Use one or two short `**emphasized phrases**`; surrounding words become muted.
Place at most two `[icon:name]` markers before related words. Supported names live
in the shared `CARD_SYMBOL_NAMES` list. Icons are decorative and must not replace
words. Task links still require an exact ID from the supplied targets.

The runtime parses this limited syntax into plain `text` plus optional `segments`
(text with an emphasis flag, or a named symbol). It does not render arbitrary
Markdown or HTML. The plain sentence remains available to older clients,
accessibility, and fallback rendering. Notification briefings stay plain text.

Shared validation limits cards to 64 segments and two icons, and verifies that
their text exactly matches the plain sentence. Push, pull, and cached mobile cards
discard invalid styling while retaining the text and task action. Adding an icon
requires updating the shared names and both-platform glyph map in `cardTokens.ts`.

Newly composed cards use the format after the updated runtime and mobile app are
running. Existing plain cards remain readable; pull to refresh to recompose them.
