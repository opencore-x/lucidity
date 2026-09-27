# API deployment

Render's `lucidity-api` service (`srv-d5tgaep4tr6s73b6jdag`) automatically deploys relevant changes on `main`. Its build filters are recorded in [infra/render-api-build-filter.json](../infra/render-api-build-filter.json). This is the payload for Render's [Update Service API](https://api-docs.render.com/reference/update-service), not a Blueprint. Editing the file does not update Render automatically; the same filter must be applied to the existing service.

The included package paths cover `pnpm --filter @lucidity/api... list --depth -1`: the API, database, decisions, shared types and TypeScript configuration. API changes and migrations still deploy. Documentation under `docs/`, README files, changelogs, agent instructions, and mobile-only source or version changes skip the API build and its pre-deploy migration command. Daemon, web and npm packaging changes also skip deployment unless they touch an included shared input.

Root dependency manifests, the shared lockfile, package-manager configuration, dependency patches and build/runtime configuration remain included. A mobile dependency update that changes `pnpm-lock.yaml` can therefore still deploy the API. Render filters compare paths, not lockfile contents. Ignoring the shared lockfile could miss API dependency changes.

When adding another workspace dependency or an external build input to the API, update this filter in the same change and apply it to Render. Documentation exclusions are deliberately limited to known documentation paths and filenames; a runtime Markdown prompt elsewhere would still trigger deployment. [Render's filter rules](https://render.com/docs/monorepo-support#filter-rules) give ignored paths precedence over included paths.

The repository root stays as the build directory because the API needs sibling packages. The service commands remain:

```sh
# Build
pnpm install --frozen-lockfile && pnpm --filter @lucidity/api... build
# Pre-deploy
pnpm --filter @lucidity/db db:migrate
# Start
node apps/api/dist/index.js
```

To apply the recorded filter with an authenticated Render CLI, from the repository root:

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const { buildFilter } = JSON.parse(readFileSync('infra/render-api-build-filter.json', 'utf8'));
execFileSync('render', [
  'services', 'update', 'srv-d5tgaep4tr6s73b6jdag',
  ...buildFilter.paths.flatMap(path => ['--build-filter-path', path]),
  ...buildFilter.ignoredPaths.flatMap(path => ['--build-filter-ignored-path', path]),
  '--confirm', '--output', 'json',
], { stdio: 'inherit' });
JS
```

After applying, verify the service's `buildFilter` with `render services --output json`. Updating this setting through the API does not itself deploy the app. Manual deployments bypass the filters and still run migrations.
