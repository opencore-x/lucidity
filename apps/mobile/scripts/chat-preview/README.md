# Assignment chat preview

From `apps/mobile`, run `EXPO_PUBLIC_API_URL=http://127.0.0.1:4220 node scripts/chat-preview/metro.config.cjs`. The preview serves Metro on 4221. Launch a compatible simulator debug client with `-RCT_jsLocation 127.0.0.1:4221` after `/status` returns `packager-status:running`.

This uses the production chat route, composer, settings menu, assignment card and task sheet store. People, messages, API responses, voice input and mutations are synthetic. Profile and Privacy settings navigate to a screen displaying the requested route and parameters; the task sheet destination is a minimal modal that shows the fetched task title. It never connects to a real account or computer room. Appearance controls stay on the preview menu.

On 24 October 2026, the iPhone 17 Pro simulator (iOS 26.5, existing debug client 1455) verified the handle menu, Privacy settings navigation with the correct peer, and the task link opening the returned task. Dark/light screenshots and accessibility trees confirmed a 44-point handle and task link, readable wrapped task text, and no top-right privacy icon. An accessibility-large pass checked the task link remains reachable. Android native interaction and physical-phone checks remain unverified; both mobile JavaScript exports and the mobile type check passed. The existing Android parity checker fails because `TaskRecurrenceSection.android.tsx` lacks `TaskReminderRows`, unrelated to this change.

The API integration suite separately exercises real PostgreSQL transactions, assignment creation/reassignment, chat reuse, unread receipts, access checks, blocks/restrictions, offline retries, rollback and moderation. The native preview does not establish live socket delivery or hosted migration status.

The fixture also includes short and multiline incoming ordinary messages and an
outgoing reply for #511. Check both incoming texts are visible in light/dark and
large text, then long-press an incoming bubble and choose Report message. The
destination must name that message and the peer. This is a layout/menu check,
not a live delivery or physical-device acceptance test.
