# Live Desktop catalog rehearsal

**Desktop live catalog rehearsal** is a manually approved job on the exact reviewed tip of protected `dev`. It exercises the isolated Worker against real R2 with synthetic signed catalogs before promotion. The PR fixtures cover the same scenario in workerd with simulated R2 and separately exercise the Caddy routes against a loopback origin.

Provision a separate Worker serving `https://catalog-rehearsal.lucidity.build` with `infra/daemon-updates/catalog-worker.mjs`. Bind `CATALOG` only to the empty `lucidity-desktop-catalog-rehearsal` bucket. Confirm that the bucket has neither an R2 development URL nor a custom domain and that the Worker has only its dedicated endpoint. Verify the account, binding and Worker source in Cloudflare before approving. The job checks the binding by reading its newly created signed fixture through HTTPS before sending any activation request. The job itself performs no provisioning or DNS changes.

Generate a separate Ed25519 fixture key and random 32-byte fixture token. Set the Worker's `CATALOG_PUBLIC_KEYS` to a JSON object with the fixture public PEM under `fixture` and set `CATALOG_WRITE_TOKEN` to the hex fixture token. Configure a dedicated GitHub `desktop-catalog-rehearsal` environment with protected `dev` as its only deployment branch, the release owner as its sole required reviewer, and administrator bypass disabled. Give this job only the following environment settings.

| Setting | Value |
| --- | --- |
| Variable `CATALOG_REHEARSAL_OWNER` | Required reviewer's GitHub login |
| Variable `CATALOG_REHEARSAL_R2_ACCOUNT_ID` | Verified fixture bucket account ID |
| Variable `CATALOG_REHEARSAL_KEY_SHA256` | SHA-256 hex digest of the fixture public SPKI PEM, including its final newline |
| Secret `CATALOG_REHEARSAL_PRIVATE_KEY` | Matching fixture Ed25519 PKCS#8 PEM |
| Secret `CATALOG_REHEARSAL_WRITE_TOKEN` | Same 64-character lowercase hex fixture token as the Worker |
| Secrets `CATALOG_REHEARSAL_R2_ACCESS_KEY_ID` and `CATALOG_REHEARSAL_R2_SECRET_ACCESS_KEY` | R2 Object Read & Write token restricted to the fixture bucket |

Once the workflow is on `dev`, dispatch `desktop-catalog-live-rehearsal.yml` with `--ref dev` and the reviewed full `commit` input. Review the resource isolation and exact revision before approving the first attempt. The job stops if `dev` advances or loses protection. A successful job reports the predecessor, winning and final fixture SHA-256 digests. It requires one winning write under contention, rejects stale predecessors and corrupt backups, verifies readback after a simulated lost response, and checks public GET and HEAD cannot expose backups.

Every direct fixture write is create-only. The job leaves its fixture objects for inspection, including the intentional corrupt backup. Before another fresh dispatch, verify the previous run and empty only the dedicated fixture bucket under separate authorization. The live result covers the isolated Worker and bucket. Both production API routes require their own cutover verification.

Review the successful fixture evidence before promoting a candidate that uses the R2 catalog path. Production distribution, catalog activation and native acceptance still run on the exact approved `main` candidate through their own gates.
