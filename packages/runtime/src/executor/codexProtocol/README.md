# Codex App Server protocol

Generated from the pinned `@openai/codex` **0.153.4** runtime (OpenAI Codex,
Apache-2.0). Source: https://github.com/openai/codex/tree/rust-v0.153.4

Run `node scripts/generate-codex-protocol.mjs` from `packages/runtime` after
installing dependencies. The script keeps the adapter's transitive type subset
and adds `.js` to relative imports for NodeNext. Do not edit generated types.

The adapter uses local stdio; it does not expose App Server to the network.
When upgrading, regenerate these types and re-run the live contract checks in
`docs/agent-provider-integration-plan.md` before changing the pin.
