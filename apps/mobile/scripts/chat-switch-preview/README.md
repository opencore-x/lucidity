# Chat switch preview

From `apps/mobile`, run `node scripts/chat-switch-preview/metro.config.cjs`, then launch an isolated iOS development client with `-RCT_jsLocation 127.0.0.1:4251`.

This uses the production transition, native transcript and composer with 120 synthetic messages and a disconnected computer. Fonts and in-memory preferences reuse the attachment fixture. Nothing is sent or saved to a real conversation. The menu changes appearance; Switch alternates repository/worktree labels and includes an empty conversation every third switch. Check repeated switches, draft restoration, empty content and leaving during a switch. The slow-layout option holds the native ready callback for three seconds solely to inspect the animation; the normal option has no added delay.

Check both appearances, larger text, Reduce Motion and Reduce Transparency. These fixtures verify local rendering, not live history synchronization or physical-phone performance.

Verified on 24 October 2026 at `d84b8213`, using an isolated iPhone 17 Pro simulator, iOS 26.5 and the existing debug client 1455 (`com.lucidity.app`). Dark/default and light/accessibility-large captures show the frosted veil and the revealed transcript. Loading accessibility, empty conversations, interrupted switches and the newest message were checked. The three-second synthetic layout delay was enabled for the retained captures; a separate check passed with the unmodified native-ready timing. Reduce Motion/Transparency toggles, draft typing, Android and physical phones were not exercised. Type checking, the focused lifecycle test and mobile source lint passed (154 existing warnings, no errors).
