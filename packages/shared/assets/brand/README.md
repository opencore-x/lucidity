# Lucidity artwork

These are vector exports of the owner's Lucidity artwork, not a recreated logo.

- [Original boards](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=434-166)
- [Production artwork and colour studies](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=438-166)

The source boards remain intact. The production copies normalize the slightly
varying dark fills to midnight `#020626` and turn the star and the filled counter
inside the letter “d” into transparent cut-outs using their existing curves.
No lettering has been retyped, and no paths have been redrawn or simplified.

| Asset               | Ink node  | Chalk node | SVG viewBox   |
| ------------------- | --------- | ---------- | ------------- |
| Full lockup         | `438:167` | `442:166`  | `0 0 298 103` |
| Head/star mark      | `438:198` | `442:179`  | `0 0 75 74`   |
| Wordmark with arrow | `438:203` | `442:181`  | `0 0 203 82`  |

Use the `-ink.svg` assets on light surfaces and `-chalk.svg` (`#F8F6EF`) on dark
surfaces. Every asset has a transparent background. Figma exports are configured
for SVG and PNG at 2×. The SVGs are appropriate for scaling; preserve their aspect
ratios and leave clear space around the artwork. Prefer the mark alone when the
full lockup would make its lettering too small. Keep the arrow with the wordmark.
Do not stretch, add effects to, or crop parts of the logo.

For the website and npm README, use the head/star mark and wordmark in separate
placements, following the [confirmed public brand guidance](../../../../docs/design.md#public-brand-artwork).
Keep the arrow with the lettering. The full lockup remains a source asset, not
the preferred composition for these public surfaces.

`node scripts/sync-brand-artwork.mjs` generates `src/brandArtwork.ts` from the ink
SVGs. That adapter changes only colour handling, SVG accessibility attributes, and
the favicon theme. Paths and viewBoxes remain those exported from Figma. It embeds
assets so the local setup and hosted approval pages need no external asset server.
