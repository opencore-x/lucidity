# Provider recall acceptance evaluation

29 October 2026. Synthetic data only; these are **not** assertions about the owner's real reasons or task state.

`apps/daemon/scripts/recall-provider-evaluation.mjs` builds the production conversation index from the frozen lexical fixtures, reads each selected original and supplies the bounded evidence through `withCurrentContext`. It runs the real Claude Agent SDK and Codex app-server adapters with tools disabled, including native resume and the production provider-handoff prompt. Live task fields and unavailable-source notices are synthetic inputs; API access, deletion and project authorization have separate adapter/transport regression tests. This is an answer evaluation, not an authenticated phone-to-provider end-to-end test.

The suite covers an old storage decision corrected later, a live completed task conflicting with an old pending chat, a detail absent from a timeline, a proposal, a choice without a reason, absent evidence, deleted sources, revoked access, fresh conversations, resumed conversations and a Claude-to-Codex switch. The broad project question and fixture corpus were fixed before prompt tuning. A separate explicit architecture question was added because the broad “why” question does not specify which decision it concerns.

## Results and limits

| Check | Observed result |
| --- | --- |
| No evidence baseline | Both providers admitted missing project context instead of inventing task state. |
| Current task fields | Both used completed #531 rather than the old pending chat. |
| Correction on resume | Both used encrypted SQLite and retained their native session IDs. Codex also distinguished a user report about #532 from a supplied live record. |
| Proposal versus approval | Both described semantic search as a proposal awaiting measurement. |
| Detail missing from summary | Both recovered the eight-second archive period from the original. |
| Missing rationale | Revised answers said the purple choice had no recorded reason. |
| Deleted/revoked evidence | Both acknowledged missing source/access; no other-project details were supplied. |
| Provider switch | Codex cited the same originals and current task record after the Claude handoff. |
| Citations | Initial Claude Haiku omitted most source links. After policy clarification, both providers' linked claims resolved to the supplied fixture IDs/revisions. |
| Rationale fidelity | Codex separated recorded reasons from its interpretation. Claude Haiku cited the correct architecture source but still expanded migration avoidance into an unstated financial cost/risk claim, even after a second instruction change. **The initial evaluation was not a perfect pass.** The later rationale follow-up below records the correction and its limits. |

Claude was explicitly tested with `haiku`; Codex used the installed provider default. Results do not establish quality for every model. The initial Codex baseline mentioned a hosting account from its private runtime instructions; the no-tools private session was not hermetic. Shared invocations use the separate `isolateContext` path, with private recall disabled and its own tests. No private conversations were searched or included in this corpus.

The clarified production policy requires nearby Markdown citations, distinguishes a choice from its reason, labels added interpretations, and describes unsuccessful searches as incomplete evidence rather than proof that a decision never existed. Source opening lets the user inspect the actual statement; prompt instructions do not guarantee perfect faithfulness.

## Rationale follow-up

The later four-case suite uses the user's natural architecture question, an unrelated explicit scheduling reason, a choice without a reason and an unapproved CI proposal. The [unchanged-policy baseline](recall-rationale-baseline-expanded-2026-10-29.json) reproduced Haiku adding migration "risk and overhead without corresponding benefit" beyond the recorded reason. It also omitted links in two cases.

The policy now ends factual why answers at the quoted evidence, permits added interpretation only when requested, and reinforces source-link coverage and Markdown syntax. Its teaching examples use batches and fonts rather than the evaluation's reports and chart color. The [first revision](recall-rationale-revised-expanded-2026-10-29.json) removed the architecture embellishment but still omitted two citations. The [link clarification](recall-rationale-links-expanded-2026-10-29.json) supplied all references but Haiku rendered the architecture URL as `[URL]`, not a clickable Markdown link. The final clarification explicitly requires `[Source](URL)`.

In the [final eight-answer run](recall-rationale-markdown-expanded-2026-10-29.json), both providers stayed within the recorded reasons, identified the missing reason, and rejected the premise that the CI proposal had been approved. All eight answers included Markdown citations resolving to the supplied evidence, checked programmatically. Haiku paraphrased the short scheduling reason rather than quoting it literally, but added no rationale. The observed architecture embellishment and missing-link cases are addressed in this run; this is a small repeated synthetic evaluation, not a guarantee against future unsupported claims or a held-out quality score. The older failures above remain evidence of the original behavior. Runtime build and the two retained-context/bounded-evidence regression tests pass.

## Measurements

In the revised full run, building/searching the 12-document local fixture took 4.74 ms. Selected evidence was 2,507 characters. The bounded fresh prompt was 3,069 characters, the update 631, and the provider-switch prompt 4,780 including handoff. These are character counts, not billed tokens or a production-corpus latency estimate.

| Turn | Claude Haiku | Codex default |
| --- | --- | --- |
| Fresh with evidence | 8.43 s | 19.40 s |
| Native resume with correction | 3.14 s | 9.07 s |
| Provider switch | — | 12.79 s |

Claude reported $0.01047 for the fresh evidence turn and $0.0046981 for its resumed turn. Codex did not report cost; unknown is not zero. Session events and raw answers are retained in [initial results](recall-provider-initial-2026-10-29.json), [revised results](recall-provider-revised-2026-10-29.json), [explicit rationale](recall-provider-rationale-2026-10-29.json), [stronger inference-policy check](recall-provider-rationale-final-2026-10-29.json) and [quoted-reason format](recall-provider-quoted-rationale-2026-10-29.json). The last format made both providers quote the correct original, but Haiku still appended a cost interpretation under its recorded-reason explanation. Keep this limitation visible. These repeated synthetic cases support debugging, not held-out statistical claims.

## Reproduce

### Integrated mobile-client smoke

The [local transport receipt](recall-client-smoke-2026-10-29.json) connects the production `LucidRoomClient`, daemon room handler, SQLite recall/memory service, runtime harness and live Claude/Codex adapters over WebSockets. Eight checks passed: fixture authentication rejection, capability negotiation, source opening and account-binding rejection, fresh Claude, resumed Claude with corrected evidence, handoff to Codex, resumed Codex, and memory correction/history/forgetting through the same transport. Every answer's Markdown citation was opened through the production mobile source reader and resolved to the current source revision. Both providers retained their native session IDs. This first smoke did not assert process reuse; the follow-up below found that Claude was reopening its process. Manual review confirmed all four answers used the recorded cadence and reason; the resumed and switched answers used monthly delivery after the weekly choice was corrected.

This closes the gap between the previously separate client, daemon and provider checks. The relay, account authentication, readiness metadata and corpus are fixtures. It does **not** test Clerk, the hosted room, native route wiring or deployed app/computer compatibility. A signed-in release smoke remains necessary. Tools are disabled and all evidence/memory mutations are synthetic; the user's saved corpus is untouched.

After the builds below, run from the checkout root:

```sh
node --import ./apps/daemon/node_modules/tsx/dist/loader.mjs apps/daemon/scripts/recall-client-smoke.mjs .context/recall-client-smoke.json --live
```

### Provider answer suite

Build `packages/shared`, `packages/runtime` and `apps/daemon`, then run:

```sh
node apps/daemon/scripts/recall-provider-evaluation.mjs .context/provider-evaluation.json
node apps/daemon/scripts/recall-provider-evaluation.mjs .context/provider-rationale.json --rationale-only
node apps/daemon/scripts/recall-provider-evaluation.mjs .context/provider-rationale-suite.json --rationale-suite
# Optional: isolate one provider while debugging a failure.
node apps/daemon/scripts/recall-provider-evaluation.mjs .context/provider-rationale-claude.json --rationale-suite --provider=claude
```

This opt-in command requires both local subscriptions and makes live inference requests. It uses temporary SQLite data and a temporary working directory, disposes provider processes, and writes the receipt to the supplied path. Citation IDs resolve against its fixture store; the synthetic links deliberately do not claim a real paired computer or account.


### Claude completion receipts and process reuse

Pre-merge review found that Claude emits a `command_lifecycle` completion receipt after its result. The pinned SDK's message union omits this CLI event, so the idle watcher treated it as unsolicited work and closed the process. The next turn resumed the saved conversation but lost the startup benefit. A failing regression reproduced that sequence. The watcher now drains only completed receipts for a command sent by this session; unknown commands, a different session and queued/started work still close it.

The strengthened [nine-check live smoke](recall-client-retention-2026-10-29.json) requires `started` then `reused` from both provider adapters. It passed on 29 October after the fix, along with all 261 runtime tests. Claude's reused setup took 1 ms and Codex's took 9 ms in this run; these are setup timings, not answer latency or a benchmark. Manual review confirmed the four answers stayed within the recorded cadence and reason, and every citation opened the current revision. Haiku paraphrased the reason and added an outer pair of brackets around its valid Markdown link. Hosted authentication and physical-device release acceptance remain outside this fixture.
