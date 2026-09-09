# Codex App Server protocol

Generated from the pinned `@openai/codex` **0.153.4** runtime (OpenAI Codex,
Apache-2.0). Source: https://github.com/openai/codex/tree/rust-v0.153.4

Run `node scripts/generate-codex-protocol.mjs` from `packages/runtime` after
installing dependencies. The script keeps the adapter's transitive type subset
and adds `.js` to relative imports for NodeNext. `--check` regenerates into a temporary
directory and fails on changed, missing, or stale types without modifying the checkout.
CI runs it through `pnpm --filter @lucidity/runtime check-runtime-pins`. Do not edit generated types.

The adapter uses local stdio; it does not expose App Server to the network.
When upgrading, regenerate these types and re-run the live contract checks in
`docs/agent-provider-integration-plan.md` before changing the pin.
