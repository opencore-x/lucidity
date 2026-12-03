# Lucidity brand direction

This document preserves an earlier colour study and setup-page implementation.
For the website and npm README, the [3 December 2026 confirmed preference](taste.md#npm-branding-follow-up-3-december-2026)
supersedes its combined-header lockup: place the head/star mark and wordmark
separately. Follow [current public brand guidance](design.md#public-brand-artwork)
when applying the original assets to those surfaces.

Keep the original head, star, lettering and arrow. The head gives the identity a
recognizable silhouette; the star suggests clarity, and the arrow contributes a
human, playful accent. The useful next step is consistent application and a small
set of reliable exports.

The [new Figma page](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=438-166)
contains production artwork and three editable colour-study boards. The original
boards are preserved. [Exported SVGs and usage notes](../packages/shared/assets/brand/README.md)
are shared source assets for future surfaces.

## Preferred: midnight and paper

![Midnight and paper](images/brand/midnight-paper.png)

Use midnight `#020626` for the logo and strong text, warm paper `#F5F3ED` for the
canvas, near-white `#FFFEFA` for content, cobalt `#325DE8` for primary actions, and
sky `#E7EDFF` for selected or highlighted surfaces. This keeps the source navy
identity and the calm setup layout. Cobalt has a specific job: indicate action.

The setup UI's dark counterpart uses a midnight canvas (`#0C1022`), a slightly
lighter content surface (`#14192D`), chalk artwork/text (`#F8F6EF`), and a lighter
blue action (`#91AAFF`). Keep status colours separate from branding colours.

## Alternative: forest and oat

![Forest and oat](images/brand/forest-oat.png)

Forest `#173C32`, oat `#F3EFE4`, fern `#2B6E55`, and sage `#DDEBD9`. This feels
warmer and more grounded. Keep it as a comparison, not an additional simultaneous
product theme.

## Alternative: plum and blush

![Plum and blush](images/brand/plum-blush.png)

Plum `#35223E`, porcelain `#F7F1F3`, iris `#794C88`, and blush `#EBDDED`. This is
more expressive while retaining readable, dark foundations.

## Implementation

The preferred direction is applied to the draft guided setup and account-approval
pages: full vector lockup in the header, head/star mark in the computer illustration,
and the actual mark as the light/dark favicon. Artwork keeps its exported aspect
ratio, and the header has an accessible Lucidity label. The browser UI still uses
the platform UI font; the logo lettering itself is vector artwork.

The full lockup displays at 174 × 60.141 px on desktop and 145 × 50.117 px on narrow
screens. The illustration mark is 36 × 35.52 px. These preserve the exported SVG
boxes, including their fractional-edge export padding. Browser verification covers
320 px and 390 px narrow layouts, desktop, both themes and the setup flow.

This is a branding update in draft PR #329, not a mobile/store-icon or production
release. Existing app icons are not regenerated as part of this change. Native icon
variants should use these masters and be checked in their actual platform masks
and at small sizes before the next release.
