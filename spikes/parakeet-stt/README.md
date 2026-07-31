# Parakeet STT spike (Lucidity #351)

A throwaway iOS app that measures whether **Parakeet EOU 120M** via
[FluidAudio](https://github.com/FluidInference/FluidAudio) is good enough on an actual iPhone to
justify replacing `whisper.rn`. It is not a prototype of the integration — it answers the two
questions we can't answer by reading source, and nothing else.

**The questions.** Does streaming feel meaningfully better than tap-and-wait on an A16, and does
end-of-utterance detection fire at the right moment? Everything else about this migration was
settled by reading code; these two need a device and a human voice.

## Why this exists at all

Task #351 originally planned to run Moonshine on `react-native-executorch`. That turned out to be
impossible — executorch hardcodes `'whisper'` as the only architecture and dropped Moonshine in
Sept 2025 — and the plan had been written from the docs site and a HuggingFace repo that both
outlived the support they described. The replacement target is Parakeet via FluidAudio, and the
whole point of this spike is to not make that mistake twice: measure on the device before writing
a native module we'd own forever.

## Running it

Requires Xcode 26, an iPhone on iOS 17+, and a Hugging Face-reachable network for the first run.

```bash
open spikes/parakeet-stt/ParakeetSpike.xcodeproj
```

Select the iPhone, hit Run. **The first device build has to go through the Xcode GUI** — the
bundle id `my.lucidity.parakeetspike` has no provisioning profile yet, and there are currently no
profiles on this machine, so `xcodebuild` fails with "No Accounts". Xcode creates the profile
automatically on first run because it has the signed-in account; after that, CLI builds work:

```bash
xcodebuild -project ParakeetSpike.xcodeproj -scheme ParakeetSpike \
  -destination 'generic/platform=iOS' -allowProvisioningUpdates build
```

Simulator needs no signing and is useful for checking the download/load path, but **do not read
any latency or memory number off the simulator** — there is no ANE, so CoreML falls back and every
figure is meaningless. It is a wiring check, not a measurement.

To skip the tapping (handy for repeat runs and for the simulator):

```bash
xcrun simctl launch <udid> my.lucidity.parakeetspike --autoload eou320
```

Valid engine args: `eou160`, `eou320`, `eou1280`, `tdtCtc110m`.

## What to do, in order

Models download once and are cached under `Library/Application Support/FluidAudio/Models/`.

Measured for EOU 320 ms: **427 MB downloaded, but only ~214 MB of it is load-bearing.** FluidAudio
fetches both the compiled `.mlmodelc` (213 MB — the thing CoreML actually loads) and the
uncompiled `.mlpackage` (214 MB — never touched at runtime). Worth knowing for two reasons: the
real model is *less than half* the size of our current whisper-small (466 MB), not comparable to
it as I first assumed; and a shipping integration should prune the duplicate rather than carry it.

The first download is also slow (several minutes, worse on a simulator) and the reported
percentage is **not** linear in bytes — it read 48% with 420 of 427 MB already on disk. Don't read
a stall into it; check the directory size if you want the truth.

1. **EOU 320 ms + Jargon.** Load, Start, read the passage aloud, then **stop talking and don't
   touch the phone.** The model should end the turn by itself. This is the headline measurement.
2. **EOU 320 ms + Plain** — control, to separate "bad at our jargon" from "bad at English".
3. **EOU 160 ms** and **EOU 1280 ms**, same jargon passage — the latency/accuracy trade.
4. **TDT-CTC 110M + Jargon** — the batch fallback, and the honest comparison point for how it
   feels today.

Copy each report into task #351.

## Reading the report

- **first partial** — how long after you start speaking words appear. The number that decides
  whether this feels live. Published figures are ~340 ms, but those are M-series Macs.
- **retractions** — how often the model took back text it had already shown. A true streaming
  model should barely retract; a sliding-window-over-batch model churns. This is the number that
  separates the two architectures in practice, and it's what makes streaming captions feel calm
  or frantic.
- **EOU fired at / trailing silence** — whether the model ends the turn at a natural moment.
  Trailing silence near the 1280 ms debounce is expected; much longer means it hangs, much
  shorter means it will cut people off mid-thought.
- **WER** — scored by word-level Levenshtein against the exact passage, after lowercasing and
  punctuation stripping. There is no published WER for EOU anywhere, so this run is the only
  number we'll have. Compare against whisper-small on the same passage.
- **peak memory** — `phys_footprint`, which is what Jetsam kills you for. An A16 has far less
  headroom than an M-series Mac, and this is the figure most likely to disqualify a model that
  otherwise looks great.

## What "good" looks like

Worth building the native module if EOU gives first partials under ~500 ms with few retractions,
ends turns without being told, beats whisper-small on the jargon passage, and stays well clear of
the memory ceiling. If it fails only on accuracy, TDT-CTC-110M with sliding window is the fallback
before reconsidering Moonshine.

## Files

| File | Role |
| --- | --- |
| `Engines.swift` | thin actors over `StreamingEouAsrManager` and `AsrManager` |
| `AudioCapture.swift` | mic tap → `AsyncStream`, keeping inference off the audio thread |
| `SpikeViewModel.swift` | run orchestration and instrumentation |
| `Metrics.swift` | WER, retraction counting, memory probe, report rendering |
| `ReferenceScript.swift` | the two passages read aloud |

## Notes for whoever picks this up

- `StreamingEouAsrManager.process(audioBuffer:)` **always returns an empty string** — text arrives
  via the partial callback and `finish()`. Easy to misread as the model producing nothing.
- `TdtDecoderState` defaults to 2 decoder layers; the 110M hybrid needs **1**, which is why the
  code passes `manager.decoderLayerCount` rather than the default.
- FluidAudio's own docs are wrong in places for v0.15.5 — `transcribe(_:source:)`,
  `configure(models:)` and `resetState()` don't exist, and `AudioSource` has no `.file` case.
  Read `Sources/` rather than `Documentation/`.
- Both engines resample internally, so the mic's hardware format is handed over untouched.
