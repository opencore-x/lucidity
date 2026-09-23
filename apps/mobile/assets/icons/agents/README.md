# Comment agent marks

Claude uses the existing bundled `assets/images/claude-logo.png`.
Codex uses the terminal glyph from the [official Codex documentation](https://developers.openai.com/images/codex/icons/terminal.svg), alongside the visible “via Codex” attribution. It is a provider indicator, not an endorsement or Lucidity branding.

`codex.svg` preserves the source artwork. The 96px PNG variants replace
`currentColor` with black/white and are rasterized with Sharp; Android Expo UI's
native Icon and iOS's native Image render these at 20dp/pt. The theme-specific
variants retain contrast in both themes. Unknown providers use native sparkles.
