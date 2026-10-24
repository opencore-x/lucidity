# Comment mention preview

From `apps/mobile`, run:

```sh
EXPO_PUBLIC_API_URL=http://127.0.0.1:4220 EXPO_PUBLIC_TASK_SYNC_ENABLED=0 node scripts/mentions-preview/metro.config.cjs
```

Metro listens on 4221. After `/status` returns `packager-status:running`, launch a compatible simulator debug client with `-RCT_jsLocation 127.0.0.1:4221`. Stop this server before running the assignment chat preview, which uses the same port.

This fixture mounts the production chat and Activity routes, full task sheet, mention picker, comment renderer, query hooks and sheet store. API responses, people, messages, authentication, voice and notification registration are synthetic. It reuses the task preview's fallback API and Clerk stub. Profile navigation displays the requested route; it does not fetch a real profile. No real account, push service or computer room is contacted. Keep task sync disabled as above.

The separate preview menu controls appearance and these cases:

- **Open chat / Open Activity:** tap the linked notice to open the real sheet. Close and reopen it to check cached data. Activity should offer Mark unread after the linked comment becomes visible; merely visiting Activity must leave it unread.
- **Linked comment:** a comment in the middle of a 35-comment discussion. The sheet scrolls to and highlights it. Task details returns to the ordinary task view; Reply opens the existing composer.
- **Older comment:** the list response contains only the five most recent comments. The separately fetched older anchor must still appear.
- **Deleted comment:** the exact-comment request returns 404. The stale target is omitted and an explanation appears above the remaining discussion.
- **Offline comment:** both comment requests fail. Retry stays available without marking the notification read.
- **Inspect actions:** view the synthetic mutation log. Selecting Himanshu after typing `@hi` and sending `please check` should submit `@himanshu please check` once, with a retry-safe comment ID.

On 24 October 2026, the iPhone 17 Pro simulator (iOS 26.5, 1206×2622, native debug client 1455) verified these paths, first and cached chat/Activity openings, the profile destination `/profile/himanshu`, read/unread changes, and native composer selection/submission. The suggestion and send controls measured 44 points; sheet actions measured 48. Returning to Task details also restored the normal timeline with a readable inline mention. Light and dark appearances and live Dynamic Type changes between default `large` and `accessibility-large` were inspected. The source is `e74013ff` with the text-size correction in `672236b9`; captures were taken at 08:24–08:30 IST. See the [native reference](../../../../docs/design-references/lucidity-ui.md). Originals remain in `.context/mentions-2026-10-24`.

Native input used the simulator's attached hardware keyboard. Software-keyboard avoidance, physical phones and Android native interactions remain unverified. Both native JavaScript exports and the mobile type check passed. The existing Android parity check still reports missing `TaskReminderRows` in `TaskRecurrenceSection.android.tsx`, unrelated to this work.

Backend verification uses a separate disposable PostgreSQL database and an injected push transport: 43 integration tests cover mentions, assignments, messaging safety, retry and reminder delivery. Eleven focused mobile tests and three shared parser tests also passed. Push tests check one queued alert per device, exact comment routing, access/block/account changes, and cancellation after reading or deleting the comment. They do not establish live Expo/APNs/FCM delivery. The application deduplicates its queue; provider transport retries retain the existing at-least-once behavior.

Hosted rollout requires migrations `0069_chat_task_links`, `0070_comment_mentions` and `0071_mention_push_delivery` plus the API/mobile changes. Mention pushes use the existing `REMINDER_PUSH_ENABLED` worker and registered devices with notification permission. No deployment, production migration or live push was performed during this review.
