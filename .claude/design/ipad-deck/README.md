# A wider Deck

29 October 2026. The iPad screenshot showed one oversized card with empty space on both sides. I explored two horizontal rows of smaller 3:4 cards, keeping actions inside each card and the compact bottom navigation.

Open `index.html` directly in a browser. It works offline, including its bundled DM Sans fonts. The controls compare Shelves (separate cards with a glimpse of the next column) and Stacked (slightly overlapping, tilted edges). Both have light/dark appearances and landscape, portrait and phone previews. Shelves is my preferred starting point because its boundaries and controls are clearer. Neither direction has owner approval yet.

The large landscape study shows eight complete cards and part of the next column. The smaller landscape study fits ten smaller cards; portrait shows four plus the next column. The phone study retains one horizontal row. The two rows scroll together, in column order. Their size follows the available height, with smaller internal spacing on short iPad windows. A native implementation would still need to establish minimum readable card sizes and accessibility behavior; it should use compact card layouts, not scale the existing rendered phone view.

All card values, graphs and copy are samples, including the screenshot's overdue count reused as a fixture. Mark today toggles sample state and supports undo; information buttons open a dialog. Other actions show a preview acknowledgment. Nothing reads an account, starts a timer or writes to Lucidity. The colors, compact typography, range control and approximate glass/navigation are design proposals, not changes to the native app. The existing app's flip/edit states, card ordering and shortcut sections still need native integration work if this direction is selected.

Browser checks passed at 1366×1024, 1194×834, 834×1194 and 393×852, including 3:4 card geometry, chart/action and pager clearance, no page-level horizontal overflow, theme/direction/size changes, browsing, dialog dismissal, sample habit undo and Reduced Motion. The small iPad check caught and corrected a chart overlapping its action. Captures were inspected in both appearances; these are HTML screenshots, not simulator or physical-device acceptance. Screen readers, enlarged text and native touch interactions are unverified.

The source includes the font files and their OFL license. The delivered standalone HTML embeds those same fonts for opening without sibling files. Retained screenshots are `shelves-dark.png`, `stacked-dark.png` and `shelves-light.png`.
