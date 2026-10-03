# Goals model trial

This opt-in script runs the existing Goals job against the real API routes and a disposable local database. It uses synthetic tasks and a temporary notes vault under `.context/goals/`, and the provider/model already configured in `~/.lucidity/config.json`. It calls the configured subscription model, so it consumes model usage. It does not start the daemon scheduler or touch production goals, tasks or notes.

After building the shared, database, notes and runtime packages, create a disposable PostgreSQL database ending in `_goals_live_test`, then run from the repository root:

```sh
RUN_GOALS_LIVE_TRIAL=1 \
TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/lucidity_goals_live_test \
  pnpm --filter @lucidity/daemon exec tsx scripts/goals-live-trial.ts
```

The script resets that database. It refuses remote hosts and other database names. Both the database name and the explicit opt-in are checked before loading authentication or calling the model.

The trial exercises automatic task/note discovery, one daily observation, a concrete draft proposal, approval, saving its result and deduplication across subsequent runs. It approves only its own synthetic proposal through the local test API. Every model call must be tool-free, and the trial permits at most six successful calls. No live trial runs as part of the default test command or CI.

Inspect `.context/goals/live-trial-turns.json`, `live-trial-result.json` and the temporary vault named in that result. Mechanical assertions verify source IDs, approval boundaries and saved output, not the truth or usefulness of every generated sentence. Draft quality still needs human review; the trial can fail if the model declines to offer a proposal.

Two runs passed on 3 October 2026 with the configured Claude subscription, four model calls each. The first exposed redundant approval instructions and source IDs in proposal prose; the second verified the corrected prompts. No production action was approved or executed.
