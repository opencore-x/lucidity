# Decision cards preview

The production chat surface and composer with one sample set of decision cards. Tasks, comments and the paired computer are synthetic, so nothing real changes.

From the repository root run `LUCIDITY_PORT=4380 node apps/mobile/scripts/decision-preview/metro.config.cjs`, then launch an installed development client on a dedicated simulator with `xcrun simctl launch --terminate-running-process UDID com.lucidity.app.dev -RCT_jsLocation localhost:4381`.

Walk through Answer, a question, details, typing a question, the way back, the answers card and Send. The report that Send writes appears as a new message.
