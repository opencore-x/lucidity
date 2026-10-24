# Learning from repository corrections (LUCI-517)

LUCI-517 depends on LUCI-516's repository router and versioned decision/correction event writer. Those are not in this checkout. The independent replay evaluator is implemented; live decision storage, verified associations, example retrieval and the grouped improvement-task review still require that contract. No model training, automatic prompt promotion or provider fine-tuning is enabled.

## Replay evaluator

`packages/decisions/src/repositoryReplay.ts` compares a baseline and proposed selector against the same labelled examples. Each contender records model, prompt, retrieval and ranking versions and receives only training examples when constructed. Held-out labels are never passed to its selection function. Related examples share a group and cannot straddle the training/held-out boundary. Fixture inputs are cloned so one contender cannot alter another contender's evidence.

Each case runs with original, reversed and rotated candidate order. The report separates training and held-out metrics: wrong selections, wrong initial starts, selections/starts outside the candidate allowlist, corrections, unresolved/failed requests, order-sensitive cases, p95 latency, known cost and cost coverage. A correction does not erase an earlier wrong start. Missing cost remains unknown. Confidence is not an accuracy measure and is not used in this report.

`assessRepositoryReplay` requires explicit limits for wrong starts, unresolved requests, latency and cost. It also rejects allowlist violations, candidate-order sensitivity, failed runs, regressions against the baseline and incomplete cost evidence. Passing means eligible for human review only; it never edits code, changes routing configuration, publishes a prompt or starts a worktree.

Contenders must be side-effect-free replay adapters. `startedRepositoryId` records the destination that a dry run would start, or the start from an imported historical observation. Synthetic replay metrics are not measured production accuracy. Production allowlist enforcement remains the router's responsibility and must be independent of these scores.

## Validation and integration boundary

Nine focused tests use synthetic cases with similarly named repositories, confirmed training mappings, a repository removed from the candidate list, a general question, wrong choices, corrections, failures, changed ordering, and unknown/over-budget cost. Abstaining from a request with a known expected repository counts as unresolved even if the contender reports success. Withdrawing a choice after reordering is distinct from keeping it without a correction. They verify the evaluation machinery, not a live Jev router's accuracy. The decisions package build passes.

Before integrating the rest of LUCI-517:

1. Land LUCI-516's writer with its router so its first decisions are not lost. Preserve durable decision/invocation/source IDs, scoped candidates, versions, scores, outcomes, latency and cost without copying private conversations by default.
2. Connect correction records to their original decisions. Keep agent assertions tentative until independently verified; confirmed user choices and verified execution outcomes have distinct provenance.
3. Add scoped, removable project mappings and retrieved examples, revalidating current authorization and repository metadata. Select only from the current allowlist.
4. Adapt the Fast AI review pattern to group repeated failures, retaining durable idempotency keys and excluding its own improvement tasks from review input. No live task messages were sent by this work.
5. Replay representative labelled history with held-out groups before a routing change is considered for promotion. Define promotion and rollback separately.
