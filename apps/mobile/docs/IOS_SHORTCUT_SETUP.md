# Add tasks with Siri and Shortcuts

The native **Add Task** action requires a Lucidity iOS build containing native quick capture and a deployed API with its migration. See [release status](QUICK_CAPTURE_STATUS.md).

## Native setup

1. Open Lucidity and sign in normally with Google, Apple or email while online.
2. Open Apple's **Shortcuts** app and find **Lucidity → Add Task**.
3. Run the action and enter or dictate the task title. It saves to your personal Inbox.

No API token, imported shortcut, Toolbox Pro or other helper app is required. You can use the action in a custom shortcut or assign that shortcut to an available iOS Lock Screen or Action Button control.

For voice capture, say **“Siri, add a task in Lucidity.”** Siri asks what to add. The action confirms after the server has saved it.

## If something needs attention

- **Open Lucidity and sign in:** open the app online to complete sign-in/enrollment, then retry.
- **Unlock your iPhone once:** after restarting the phone, unlock it once before trying capture.
- **Couldn't connect:** restore connectivity and retry. This version does not save an offline queue.
- **Couldn't confirm whether the task was saved:** check your Inbox before starting a new capture; the response may have been lost after saving.
- **Action is missing:** this requires a new native app build. A JavaScript update or Metro reload cannot add it to an older installation.

## Existing manual shortcuts

Your existing “Lucidity Add Task” shortcut can keep using `POST /api/tasks` with its manually supplied API key. Native capture does not rotate or remove that key. You can replace the manual HTTP action with Lucidity's built-in **Add Task** action when the new build is installed.
