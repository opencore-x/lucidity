# Semantic retrieval decision, 29 October 2026

**Defer this candidate for production.** Keep SQLite FTS5 as the default. The bounded spike is complete; enabling vectors is not required to deliver recall.

The candidate uses Apple's [Natural Language sentence embedding](https://developer.apple.com/documentation/naturallanguage/nlembedding/sentenceembedding(for:)), English revision 1, 512 dimensions, serialized inference on this Mac. Vectors are Float32 blobs in a temporary SQLite database, keyed by source ID, source revision and model version. No private conversations or remote embedding API were used. The model was available outside the execution sandbox; a sandboxed lookup returned unavailable.

We ran the existing frozen `synthetic-v1` corpus: 12 sources and 12 questions covering decisions, proposals, corrections, exact task IDs, names, omissions, paraphrases, a negative query and similarly named repositories. This is a small diagnostic fixture, not a representative accuracy estimate. See the [lexical baseline](recall-lexical-baseline-2026-10-29.json), [tuned lexical result](recall-lexical-tuned-2026-10-29.json) and [complete candidate measurements](recall-semantic-spike-2026-10-29.json).

| Retrieval | Macro recall@5 | Macro precision@5 | Observation |
| --- | ---: | ---: | --- |
| Tuned lexical | 0.8333 | 0.7361 | Missed both paraphrases; negative query returned nothing |
| Hybrid, initial fixed cosine threshold 0.5 | 0.8333 | 0.7361 | Same retrieval quality, additional inference/storage |
| Hybrid, diagnostic threshold 0.3 | 0.9167 | 0.5569 | Recovered the architecture paraphrase; added irrelevant evidence; still missed undo-archiving |

Hybrid combines the top five results from each leg using reciprocal rank fusion with `k=60`. The initial threshold was fixed before inspecting results. The later 0.1–0.4 sweep is tuning on the same cases, **not held-out validation**. At 0.1 and 0.2 the negative query gained false positives. Retrieval metrics do not establish answer faithfulness: a returned source can contain a superseded proposal or no reason at all. Provider answer evaluation is separate.

The measured query-embedding median was approximately 8.5 ms in a warm, serialized batch. The initial run loaded the model in approximately 93 ms and completed the 24-text subprocess in approximately 472 ms; each recorded run contains its own timings. The 12 stored vectors used a 61,440-byte SQLite file, excluding the preinstalled system model. Per-case retrieval time and context characters are recorded in JSON. No inference fee was incurred. These are tiny-corpus Mac measurements, not phone, Linux, production-size or multilingual performance claims. Licensing, model distribution and cross-platform maintenance would need a separate decision before adoption.

The spike deliberately checks current canonical source availability before accepting any vector. Executable guards cover nonempty semantic candidates, repository scope, another account, edited revisions, deleted/forgotten/revoked sources and an obsolete model version. Stale vectors cannot grant access or resurrect a source. Production still uses the canonical lexical index and its durable invalidation; the spike does not install a second index into the user's database.

Revisit with a larger consented, redacted evaluation set and held-out paraphrases. A candidate must improve useful recall without materially worsening irrelevant context or negative-query abstention, retain exact-ID/name matching, and pass the same correction/deletion/scope guards. If adopted later, version model, chunking and normalization together, rebuild derived vectors from canonical sources, and delete invalidated vectors transactionally. No hosted vector database is needed for the approach tested here.

Reproduce on a Mac with the English system sentence embedding available:

```sh
swiftc -module-cache-path .context/swift-cache apps/daemon/scripts/recall-embedding-spike.swift -o .context/recall-embedding-spike
node --import ./apps/daemon/node_modules/tsx/dist/loader.mjs apps/daemon/src/recall/semanticEvaluation.ts .context/recall-embedding-spike .context/semantic-result.json
```

The executable accepts only the supplied synthetic strings. Its source has no network client. Run outside an OS sandbox if that sandbox cannot read the installed Natural Language model.
