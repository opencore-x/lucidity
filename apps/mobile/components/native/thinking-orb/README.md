# ThinkingOrb (native port)

A React Native port of [thinking-orbs](https://orbs.jakubantalik.com) — the
dotted "thought orb" loading indicators for AI/agent UIs. Six tuned states
(`working` / `searching` / `solving` / `listening` / `composing` / `shaping`),
two sizes (64 / 20). MIT — see `ATTRIBUTION.md`.

```tsx
import { ThinkingOrb } from '@/components/native/thinking-orb';

<ThinkingOrb state="listening" size={64} theme="dark" />;
```

## How the port works

The upstream package draws to a DOM `<canvas>`, which RN doesn't have. The
animation **engine** in `@lucidity/shared/thinking-orb` (`packages/shared/src/thinking-orb/`) is vendored verbatim — it's
pure math that emits a z-sorted cloud of grayscale dots and pushes them
through one `paint()` that touches only `fillStyle` / `beginPath` / `arc` /
`fill`. We:

1. retype that ~6-method surface as the shared `Ctx2D` interface,
2. back it with Skia in `skiaCtx.ts` (`arc`+`fill` → `SkCanvas.drawCircle`),
3. replace the web's `<canvas>`+rAF wrapper with `ThinkingOrb.tsx`, which
   records a fresh Skia `Picture` per frame and updates a Reanimated shared value.

Skia observes that value directly, so animation frames no longer trigger React
commits. The painter still runs on JS; Room health reports its cost as `orb draw ms`
and diagnostics include `orb.record.ms`. Animation stops while the app is inactive
or backgrounded, and `paused` keeps a representative still frame.

So the visuals are identical to the web; only the rasterizer changed.

## Usage in the app

`WorkingGlyph` in `lucidChat.tsx` and `lucidChat.android.tsx` renders the orb
during live chat turns. The iOS version hosts the React Native view inside its
SwiftUI layout. The Settings gallery and its hidden unlock gesture have been
retired; the shared component remains in use by chat.

Skia is a native dependency already included in the mobile development build.
Use a chat turn to inspect the indicator in its actual layout.
