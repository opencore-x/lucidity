# thinking-orb (native port)

The dot-cloud animation engine in `packages/shared/src/thinking-orb/engine/` and `presets.ts` is vendored
from **thinking-orbs** by Jakub Antalik & Alex Brinza and is used under the
MIT License.

- Upstream: https://github.com/Jakubantalik/thinking-orbs
- Site: https://orbs.jakubantalik.com

Only the rendering wrapper is ours: the web package draws to a DOM
`<canvas>`, which does not exist in React Native. `skiaCtx.ts` re-implements
the ~6-method slice of the Canvas 2D API the engine uses (the shared `Ctx2D` interface)
on top of `@shopify/react-native-skia`, and `ThinkingOrb.tsx` swaps the
web's `requestAnimationFrame` + `<canvas>` loop for a per-frame Skia
`Picture`. The engine math is unmodified except for retyping its context
parameter from `CanvasRenderingContext2D` to the local `Ctx2D`.

```
MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
