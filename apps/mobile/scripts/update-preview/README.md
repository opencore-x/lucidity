# Computer update banner preview

Run `node scripts/update-preview/metro.config.cjs` from `apps/mobile`, then launch an isolated development client with `-RCT_jsLocation 127.0.0.1:4261`. The production status banner reads synthetic update state; no authentication, computer, API or release feed is contacted. Buttons cover each phase and a lost update connection while the AI daemon stays offline. Check both appearances, larger text, failure presentation and the quiet current state.

This isolates the banner. Full tab-shell placement, real release enrollment, packaged updates and physical-phone acceptance need separate checks.

Verified on an isolated iPhone 17 Pro simulator, iOS 26.5, on 28 October 2026: progress while the AI daemon is offline, lost update connection, manual-recovery failure, dark/light appearance and accessibility-large text. Use Toggle appearance inside the fixture because the development app defaults to dark regardless of the simulator setting. The larger-text check caught and fixed the production banner's unconstrained SwiftUI Host width.
