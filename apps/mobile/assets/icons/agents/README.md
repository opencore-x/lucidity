# Comment agent marks

Claude uses the existing bundled `assets/images/claude-logo.png`.
Codex uses the [LobeHub Codex logo](https://lobehub.com/icons/codex), alongside
the visible “via Codex” attribution.

The SVG and unmodified 640px PNGs are vendored from `lobehub/lobe-icons` commit
[`2e76c48721e91b9aaa40803a0fa2eb8aca7399c4`](https://github.com/lobehub/lobe-icons/tree/2e76c48721e91b9aaa40803a0fa2eb8aca7399c4):

- `codex.svg`: `packages/static-svg/icons/codex.svg`
- `codex-black.png`: `packages/static-png/light/codex.png`
- `codex-white.png`: `packages/static-png/dark/codex.png`

LobeHub's MIT notice is included in `LICENSE.lobehub`. Android Expo UI's native
Icon and iOS's native Image display the PNGs at 20dp/pt without cropping the
Codex silhouette. Theme-specific variants preserve contrast. Unknown providers
use native sparkles.
