# Teslemetry TypeScript Monorepo

pnpm workspaces + changesets. `packages/api` is the `@teslemetry/api` SDK; the other packages except `n8n-nodes-teslemetry`, `zapier` and `pro` (`@teslemetry/pro`, its copy for the teslemetry.pro schema) depend on it via `workspace:*`. The ioBroker adapter lives in its own repo, [Teslemetry/ioBroker.teslemetry](https://github.com/Teslemetry/ioBroker.teslemetry).

## Development

```bash
pnpm install
pnpm build                                # or --filter <package> build
pnpm --filter <package> test              # tsx --test test/*.test.ts (Node's runner)
pnpm --filter @teslemetry/api client      # regenerate the OpenAPI client
pnpm --filter @teslemetry/api verify:client  # fail if the committed client calls a path the public spec lacks
pnpm lint                                 # oxlint, single root invocation (pnpm lint:fix to fix)
pnpm -r --no-bail tsc                     # typecheck every package
```

To make a change: branch, edit, `pnpm build`, `pnpm changeset`, commit (including `.changeset/`), open a PR. Release mechanics: `RELEASE.md`.

- A changeset names each package by the `name` in its `package.json` (`@teslemetry/node-red-contrib-teslemetry`, not the directory name). A wrong name fails Publish with `mapGetOrThrow`; `pnpm changeset status` shows it before merge.
- The Node-RED package bundles `@teslemetry/api` (a devDependency), so changesets never bumps it for an api change. An api change that Node-RED users need must also carry a `@teslemetry/node-red-contrib-teslemetry` changeset. `homebridge-teslemetry` depends on the api at runtime and is bumped automatically.
- **TypeScript 7.x**: no `baseUrl`, no `node`/`node10` `moduleResolution`, and `types` defaults to `[]` - a tsconfig needing Node types must set `"types": ["node"]`.
- tsdown's `rolldown-plugin-dts` (not tsdown) consumes the compiler API; it must support the installed `typescript` major or declaration emit breaks.
- Never hand-edit the generated clients (`packages/api/src/client/**`, `packages/pro/src/client/**`) and never add lint overrides for them.

## `@teslemetry/api` (core SDK)

- **Before assuming a capability gap**, grep `src/client/sdk.gen.ts`: the endpoint usually exists, and the work is a wrapper method in `TeslemetryVehicleApi.ts`/`TeslemetryEnergyApi.ts`.
- **Codegen source**: generate only from the live `https://api.teslemetry.com/openapi.yaml` (the public surface). Never generate from an OpenAPI document committed in the backend repository or from a dev server's spec - those are the internal surface and would publish routes production never serves. If a merged api change is not live yet, wait for the deploy (Cloudflare caches the spec 4h; bust with `?cachebust=<epoch>`). `packages/pro` generates from `https://api.teslemetry.pro/openapi.yaml` under the same rule.
- `packages/pro` is a hand-kept copy of `packages/api`. Fix a bug in their shared code in both packages in one PR, with a changeset naming both.
- `@hey-api/openapi-ts` is pinned to a `0.0.0-next-*` build because stable releases crash on `typescript@7.x`. Move to stable once `typescript` leaves a stable tag's dependency tree.
- **Credential leak**: send the access token only in the `Authorization` header. The generated client also offers `?token=...`, so keep the `auth` callback that refuses it. Any logging, error-reporting or telemetry code must still strip the whole query string before it reaches a consumer-wired `logger`.
- `tesla-fleet-api` is a devDependency on purpose: tsdown bundles devDependencies, so it is inlined with no runtime dependency. Import its subpaths (`tesla-fleet-api/tariff`, `/const`, `/types`), never the package root (it pulls in `@teslemetry/tesla-protocol`) or `dist/...` (blocked by its `exports` map), and check those subpaths before hand-maintaining a constant. Any new bundled devDependency needs a `deps.onlyBundle` entry in `tsdown.config.ts`.

## `@teslemetry/node-red-contrib-teslemetry`

- New backend telemetry fields need no code here (the signal node's dropdown comes from `getFields()`). New commands need no code either: both command nodes run every entry of `VEHICLE_COMMANDS`/`ENERGY_COMMANDS`, which `pnpm --filter @teslemetry/api client` regenerates. Keep a command not approved for the integrations in the generator's `NOT_OFFERED`. Only missing **streams** are real gaps. Do not reimplement threshold or transition logic that core `switch`/`change`/`function` nodes can compose.

## `@teslemetry/n8n-nodes-teslemetry`

- The package must pass n8n's community-node verification, so it never uses `@teslemetry/api`: every request goes through `teslemetryRequest()` in `nodes/shared.ts` (n8n's `httpRequestWithAuthentication`), with no timers, `events`, global `fetch` or `console`. Meet n8n's constraints in this package, never by changing the SDK. The licence stays MIT because verification requires it.
- `pnpm validate` (`n8n-node lint`) checks the source. After a build, `npx @n8n/scan-community-package .` in the package runs n8n's verification scan on the source and the built files; only its npm provenance check needs a published version.
- The Trigger node's Signal event covers any `getFields()` field, and the `vehicleData`/`getLiveStatus`/`getSiteInfo` operations cover vehicle and site state - add operations only for entries in `@teslemetry/api`'s `VEHICLE_COMMANDS`/`ENERGY_COMMANDS`.

## `@teslemetry/make`

- The package is the source of a Make custom app, sent to Make by `pnpm --filter @teslemetry/make upload`. Never edit the app on Make: the next upload overwrites it. Only a logo change is also made there by hand (`RELEASE.md`). Releases and Make's reviews: `RELEASE.md`.
- Once the app is public, Make never lets a module be deleted. Add one only when it is asked for.
- "Make an API call" sends only the commands listed in `src/allowed-calls.ts`. A new command stays refused until it is added there. Never add one that starts the vehicle, or sets a PIN, valet mode or parental controls, nor `time_of_use_settings` or the energy `command/` routes.

## `homebridge-teslemetry`

- **Never default a not-yet-received reading to "safe"**: either create the sensor lazily when its first signal arrives, or hold `StatusFault` at `GENERAL_FAULT` until the first real payload.
- **Contact-sensor polarity** (whole package): `CONTACT_DETECTED` = normal (closed, no fault, grid up); `CONTACT_NOT_DETECTED` = triggered/abnormal.
- **Signal choice**: check `packages/api/src/client/types.gen.ts` for whether a narrow boolean or a state enum is the true source (e.g. heating state comes from `HvacPower`, not `HvacACEnabled`).
- **No mapping is better than a wrong one**: leave distance/energy signals unwired rather than forcing them onto an unrelated HAP sensor type.
- **Testing**: use the fakes in `test/fake*.ts` with real hap-nodejs classes; drive characteristics via `handleSetRequest`/`handleGetRequest`, not `setValue`.

## `@teslemetry/zapier`

- A private Zapier Platform CLI integration, never published to npm. It does not use `@teslemetry/api`: every request goes through Zapier's `z.request`, which refreshes the sign-in and logs without secrets.
- Never offer a command in the generator's `DENY` or `NOT_OFFERED`, `time_of_use_settings`, raw energy commands, remote start, or PIN and valet settings. Read only cached state.
- Zapier keeps a customer's Zaps on a trigger or action by its `key` and its fields' keys: never rename or remove one in a released version.

## CI/CD

- `.github/workflows/reusable-ci.yml` is the one place for CI checks; `ci.yml` and `publish.yml`'s `validate` job both call it.
- The `main` ruleset requires the two "Build, Lint & Typecheck" checks on PRs, but admins bypass it, so `publish.yml`'s `release` job must keep `needs: validate` in the same run. Do not inline CI steps into `publish.yml` or drop that gate.
- `publish.yml` writes the "chore: version packages" PR with the release GitHub App token (`RELEASE_APP_ID`/`RELEASE_APP_PRIVATE_KEY`), because pushes made with `GITHUB_TOKEN` start no workflows and the PR would get no CI.
- A package name's first release needs an npm org owner to register npm trusted publishing for that name (or publish the first version by hand); otherwise `changeset publish` fails for it.
- `pnpm/action-setup` stays on v4 with no `version:`, so it reads `packageManager`. A drifted pin makes `changeset publish` fall back to `npm publish` and fail with `EUNKNOWNCONFIG`.
- `publish.yml` pins each outside action to a full commit, with its release in a comment, because a tag can be moved to other code. Nothing updates these pins: move them by hand.
- `publish.yml` publishes with the npm bundled in Node 24, never `npm@latest`. Trusted publishing needs npm 11.5.1 or later.

## Maintaining this file

Keep only what an agent cannot learn by reading the code: commands, rules that differ from normal practice, safety boundaries, and decisions with their reason. Prune before appending.
