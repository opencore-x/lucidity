# Handle setup checks

Run `node scripts/handle-preview/logic-check.mjs` from `apps/mobile`. This mounts the production picker hooks, React Query cache and persisted prompt store. Only the social API, SecureStore and AppState event source are synthetic. It checks suggestions, late availability results, invalid/taken handles, failed availability recovery, claim conflicts, account-specific dismissals and a handle claimed on another client.

This is a logic check, not native visual acceptance. Before release, open the production handle sheet on iOS and Android in light/dark appearance, with the keyboard and enlarged text. Check the identity preview, typing before suggestions arrive, availability errors and retry, Save, Set up later, returning to Messages, and switching accounts while a request is pending. Both platforms keep scrolling available when the keyboard or enlarged text reduces space; iOS can expand to a large sheet.

The November 21 checkout check passed TypeScript and the synthetic flow. This computer had no installed iPhone simulator client or Android emulator available, so native mobile appearance and keyboard acceptance remain pending. Desktop has separate native Electron coverage in `apps/desktop/scripts/handle-check.mjs`.
