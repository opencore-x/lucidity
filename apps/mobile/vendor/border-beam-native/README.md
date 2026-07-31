# border-beam-native (vendored)

Verbatim copy of `ports/react-native/border-beam-native/src` from
[Jakubantalik/border-beam](https://github.com/Jakubantalik/border-beam), MIT (see `LICENSE`).

- Upstream commit: `647d26e2a27f26587110fea5a8410c80deb5ac5e` (2026-07-28)
- Peer deps, both already ours: `@shopify/react-native-skia`, `react-native-reanimated`

**Why vendored rather than installed:** the React Native port is beta and is not published to
npm — https://beam.jakubantalik.com says to copy the directory. Swap this for a real dependency
the day it ships.

## Local patches

Keep this list empty if you can, and re-apply what's here after any resync.

- `rotateShader.ts` — `padTo` gained a `'worklet'` directive. Upstream targets Reanimated 3;
  on our 4.x (react-native-worklets 0.10) calling it from the `useDerivedValue` uniforms throws
  `Tried to synchronously call a Remote Function` and red-screens the app. Worth pushing upstream.

**Otherwise don't edit these files.** Any local change silently becomes a merge conflict with upstream and
there is no build step here to warn you. Wrap them instead — `components/native/ChatBeam.tsx` is
the one consumer. To resync, re-copy `src/` over this directory and re-read the diff.

Only the `line` family is used in the app; `RotateBeam`/`PulseBeam` are kept so this stays a
faithful copy that can be re-synced by overwriting.

Upstream caveats worth knowing: iOS-verified only (Android untested), and its `beam-spec.json`
is generated from the web library, so visual tuning belongs upstream, not here.
