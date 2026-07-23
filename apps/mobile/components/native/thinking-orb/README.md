# ThinkingOrb (native port)

A React Native port of [thinking-orbs](https://orbs.jakubantalik.com) — the
dotted "thought orb" loading indicators for AI/agent UIs. Six tuned states
(`working` / `searching` / `solving` / `listening` / `composing` / `shaping`),
two sizes (64 / 20). MIT — see `ATTRIBUTION.md`.

```tsx
import { ThinkingOrb } from '@/components/native/thinking-orb';

<ThinkingOrb state="listening" size={64} theme="dark" />
```

## How the port works

The upstream package draws to a DOM `<canvas>`, which RN doesn't have. The
animation **engine** (`engine/`, `presets.ts`) is vendored verbatim — it's
pure math that emits a z-sorted cloud of grayscale dots and pushes them
through one `paint()` that touches only `fillStyle` / `beginPath` / `arc` /
`fill`. We:

1. retype that ~6-method surface as `engine/ctx.ts` (`Ctx2D`),
2. back it with Skia in `skiaCtx.ts` (`arc`+`fill` → `SkCanvas.drawCircle`),
3. replace the web's `<canvas>`+rAF wrapper with `ThinkingOrb.tsx`, which
   records a fresh Skia `Picture` per frame.

So the visuals are identical to the web; only the rasterizer changed.

## Running the prototype

`@shopify/react-native-skia` is a **native module**, so it needs a dev build:

```bash
npx expo install @shopify/react-native-skia   # from apps/mobile
pnpm ios:local                                 # dev build on device/sim
```

Then open the playground route **`/orbs-demo`** (`app/orbs-demo.tsx`) — all
six states, size toggle, speed control. Mirrors the web playground.

## Wiring into the real Lucid chat (decision needed)

The current thinking indicator is `WorkingGlyph` (an SF Symbol) at
`components/native/lucidChat.tsx:739-758`, rendered in the `working && !hasBody`
branch (`:921-931`), **inside an `@expo/ui/swift-ui` `Host` tree**. A Skia
`<Canvas>` is a plain RN view, so embedding it there needs the RN-host-view
pattern (same gotcha as the Whisper mic control), not a straight swap. Two
paths:

- **A — keep it native:** leave the in-bubble SF Symbol as is; use `ThinkingOrb`
  only in the plain-RN surfaces (e.g. a full-screen "Lucid is thinking" state,
  the voice overlay, or as an app-icon-scale accent) where no SwiftUI host is
  involved.
- **B — replace the glyph:** wrap `ThinkingOrb` in an `RNHostView` and drop it
  into the `HStack` beside the rotating `thinkingWord`. More work; matches the
  original design intent (orb + word).

State mapping is natural: `working`→orbits, `searching`→globe, `listening`→
voice/wave, etc. — `ThinkingOrb`'s `state` prop can follow the live turn state.

> Prototype note: the frame loop drives React state at ~60fps for a single
> small orb. Before shipping, hoist the clock to the UI thread (Skia `useClock`
> / a reanimated shared value) so the JS thread stays idle while it spins.
