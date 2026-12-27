## Release process

1. When you are ready to declare a change (feature, bugfix, etc.), run: `pnpm changeset`
  * It will ask you which packages to bump.
  * It will ask for a summary (this goes into the CHANGELOG).
  * This creates a markdown file in `.changeset/`. Commit this file with your code and open a PR as usual.

2. Once the changeset-carrying PR merges to `main`, `.github/workflows/publish.yml` runs automatically:
  * The `validate` job runs the full CI suite (`.github/workflows/reusable-ci.yml`: lint, build, typecheck, test, codegen-verify) against the exact merge commit SHA.
  * The `release` job (`needs: validate`, so it only starts once `validate` has passed for that SHA) targets the `production` environment. Nobody is asked to approve it: it starts as soon as `validate` passes.
  * The job checks out that same SHA, builds, and runs `changeset publish` (`pnpm run ci:publish`). If any `.changeset/*.md` files are pending, this opens/updates a "chore: version packages" PR instead of publishing (changesets' version-then-publish two-step). If package versions have already been bumped and there are no pending changesets, it publishes to npm with provenance (`NPM_CONFIG_PROVENANCE: true`) via OIDC trusted publishing.

3. Merging the "chore: version packages" PR pushes a new commit to `main`, which re-triggers the same workflow (validate -> publish) and performs the actual npm publish.

### The `production` environment

The `production` GitHub environment has no required reviewers, so merging the "chore: version packages" PR is the decision to release. The environment accepts deployments only from `main`.

On npm, each package's trusted publisher names this repository, `publish.yml` and the `production` environment, and npm refuses a trusted publish that does not match all three. Set the same three for a new package. If the environment is renamed, change every package's trusted publisher to match, or its releases fail.

### Recovery from an interrupted publish

`changeset publish` (`ci:publish`) is safe to re-run: it walks each workspace package, compares its `package.json` version against what's already on npm, and only publishes versions that aren't there yet. If the `release` job fails or is cancelled partway through a multi-package publish (e.g. network blip after package A publishes but before package B does), simply re-running the workflow (re-push, or `gh workflow run publish.yml`) picks up where it left off - already-published versions are skipped, not re-published or errored on.

If the failure happened before `changeset publish` ran (build/install/typecheck failure), nothing was published; fix the underlying issue and re-run - `validate` re-runs from scratch since there is no partial-success state to preserve.

If the failure happened *during* `changesets/action`'s version-PR step (rare - it only opens/updates a PR, no publish), the version-PR branch changesets maintains is idempotent to regenerate; delete the stray branch/PR if it's in a bad state and let the next `main` push recreate it.

There is no manual-tag release path anymore (the old `git tag`-based flow this doc previously described does not match `publish.yml`); do not hand-push tags to trigger a release.
