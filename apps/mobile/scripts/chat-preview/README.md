# Assignment chat preview

From `apps/mobile`, run `EXPO_PUBLIC_API_URL=http://127.0.0.1:4220 node scripts/chat-preview/metro.config.cjs`. The preview serves Metro on 4221. Launch a compatible simulator debug client with `-RCT_jsLocation 127.0.0.1:4221` after `/status` returns `packager-status:running`.

This uses the production chat route, composer, settings menu, assignment card and task sheet store. People, messages, API responses, voice input and mutations are synthetic. Profile and Privacy settings navigate to a screen displaying the requested route and parameters; the task sheet destination is a minimal modal that shows the fetched task title. It never connects to a real account or computer room. Appearance controls stay on the preview menu.

Choose **Chat with navigation** to mount the production conversation route inside
a Messages stack with the real `LucidTabBar` and the tab shell's safe-area contexts.
The conversation list and other tab destinations are placeholders. This checks
composer clearance, tab switching and back navigation without an authenticated
session; **Open chat** retains the standalone composer preview.

For composer keyboard checks, tap empty glass beside the field and in the control
row, away from Send. Both should open the software keyboard. Enter a draft, drag
down from empty transcript space, and inspect intermediate frames as well as the
settled state: the composer must follow the keyboard and retain the draft. Repeat
with **Chat with navigation**, then Send and confirm the field clears. Start the
drag outside a message so its long-press menu cannot dismiss the keyboard instead.

On 30 October, the direct SwiftUI composer layout passed blank-area focus,
software-keyboard scroll dismissal, draft retention and sample Send/clear on the
existing iPad Pro 13-inch / iOS 26.5 simulator. An inspected recording confirmed
the composer follows intermediate keyboard positions. With the real navigation
bar, Send returned to 11 points above it after dismissal. The keyboard-open Send
position matched the standalone route. Physical iPhone interaction, Android-native
interaction and live message delivery were not rerun for this iOS change.

On 28 October 2026, iPhone 17 Pro and iPad Pro 11-inch simulators (iOS 26.5,
debug client 2399) showed Send 11 points above the compact and expanded bars.
The iPhone check covered typing, drag dismissal with the draft retained, switching
tabs and returning to the same draft, reselecting Messages to return to its list,
and the header back button. Light, dark and a live accessibility-large change
kept Send clear of navigation. The iPad check covered the default portrait layout
and text entry with a hardware keyboard, not software-keyboard avoidance.
The route tests separately verify unchanged `/chat/:id` links and the Messages
back destination for iOS and Android. These checks do not establish physical-device,
Android-native or live-message acceptance.

On 24 October 2026, the iPhone 17 Pro simulator (iOS 26.5, existing debug client 1455) verified the handle menu, Privacy settings navigation with the correct peer, and the task link opening the returned task. Dark/light screenshots and accessibility trees confirmed a 44-point handle and task link, readable wrapped task text, and no top-right privacy icon. An accessibility-large pass checked the task link remains reachable. Those results did not establish Android or physical-phone acceptance. The missing Android `TaskReminderRows` export was fixed on 28 October; the parity checker now passes.

The API integration suite separately exercises real PostgreSQL transactions, assignment creation/reassignment, chat reuse, unread receipts, access checks, blocks/restrictions, offline retries, rollback and moderation. The native preview does not establish live socket delivery or hosted migration status.

The fixture also includes short and multiline incoming ordinary messages and an
outgoing reply for #511. Check both incoming texts are visible in light/dark and
large text, then long-press an incoming bubble and choose Report message. The
destination must name that message and the peer. This is a layout/menu check,
not a live delivery or physical-device acceptance test.

On 28 October, Android API 36.1 emulator client 0.2.6 (1338) verified short and
multiline incoming text in light/dark, the ordinary-message report target, and
the assignment task link and report target. The task link initially failed because
the Android MenuView intercepted its touch; the corrected route keeps assignment
controls outside that wrapper. Text at font scale 1.5 remained readable and the
task link opened the synthetic task. See `docs/android-release-readiness-2026-10-28.md`
for the remaining signed-candidate and live-workflow gates.
