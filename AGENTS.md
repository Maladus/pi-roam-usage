# AGENTS.md

Guidance for coding agents in this repository. [README.md](README.md) is the
user-facing source of truth for behavior and installation; keep it true when
behavior changes.

`sagmans.usage` (package `sagmans-pi-roam-usage`) shows OpenCode Go, Z.AI,
Ollama Cloud and Anthropic subscription usage meters in Settings and the
composer footer. It
supports Pi Roam `^1.10.0`, needs Node `>=26.15.1`, and is installed from
GitHub (this fork: `Maladus/pi-roam-usage`); no npm package is published.

| Path | Purpose |
| --- | --- |
| `plugin.ts` | Pi Roam plugin entry and name maker (`sagmans.usage`). |
| `contract.ts` | Usage source interface, kinds and snapshot schemas. |
| `server.ts` | Server facet serving sources and refresh. |
| `sources.ts` | Source definitions shared by server and page. |
| `opencode-go.ts` | OpenCode Go usage client and parser. |
| `zai.ts` | Z.AI and Z.AI Coding CN clients and parser. |
| `ollama-cloud.ts` | Ollama Cloud balance client and parser. |
| `anthropic.ts` | Anthropic OAuth usage client and parser. |
| `http.ts`, `fetch-error.ts` | Shared user agent, safe error type and error-detail sanitizer. |
| `usage-pill.tsx` | Composer footer pill and popover. |
| `usage-settings.tsx` | Settings face and status line. |
| `usage.module.css` | Styles for the composer pill and Settings face. |
| `web.tsx`, `messages.ts` | Facet registration and UI copy. |
| `test/` | Client, server and page tests. |
| `mise.toml` | Node 26.15.1 pin for local checks. |
| `scripts/setup-hooks` | Enables the tracked Git hooks on a clone. |
| `scripts/check-release.mjs` | Verifies package, plugin, lockfile, changelog, README and user-agent release metadata. |

## Checks

- Install locked dependencies with `npm install --ignore-scripts` (or
  `npm ci --ignore-scripts` on a fresh clone).
- Use mise so tests and checks run on Node 26.15.1:
  `mise exec -- npm run check`, `mise exec -- npm test`,
  `mise exec -- npm run test:page`.
- `npm run check` runs TypeScript, Biome, `pi-roam plugin check` and the
  release metadata check (`scripts/check-release.mjs`).
- Run `scripts/setup-hooks` once after cloning. Never use `--no-verify`.
  `pre-commit` runs staged Biome and shell lint; `pre-push` runs
  `npm run check`, `npm test`, `npm run test:page`, shell lint, lockfile,
  audit, signature and pack gates plus the shared secret, dependency, SAST,
  complexity and duplication scanners.
- Commit with `git commit -s -S -m "<subject>" -m "<why>"` and follow
  `.githooks/GIT_CONVENTION.md`.

## Boundaries

- Never store, log or return provider keys. Read credentials from the model
  provider sign-in through the providers plugin's `ModelProvider` interface;
  a configured provider refuses `authorize({})` with `needs-model`, so the
  Ollama Cloud source reads its models.json entry's `apiKey` value through the
  config reader's state and resolves it per refresh (literal, `$NAME` or
  `!command`), never keeping it; snapshots contain only meters, `checkedAt`
  and a person-facing error.
- Keep every failure message safe for people: cap provider error detail and
  scrub the provider key before putting either in `UsageFetchError` or a
  stored snapshot.
- Keep `USAGE_USER_AGENT` in `http.ts` in sync with the package version.
- Preserve the kind/interface versions and migrations in `contract.ts`;
  existing sources keep their stored snapshots across upgrades.
- Sources live per place (Pi, a project, a session): read model providers from
  the source's own workspace upwards with the things list (nearest last,
  iterated backwards, nearest wins); the kinds declare `make` and `override`.
- Keep source definitions in `sources.ts` shared by server and page so both
  agree on kind names, provider types and message keys.
- Never track `.npmrc`: Pi Roam refuses a plugin source that carries one at
  its install top. Keep the local `min-release-age` guard ignored.
- Do not change the MIT-NC license or attribution.

## Releases

GitHub is the only distribution channel; do not publish to npm. Before
committing a release, keep `package.json`, `plugin.json`, `package-lock.json`
and `http.ts` versions equal, update the README install pins, and add a
versioned entry to `CHANGELOG.md`. The release metadata check in
`npm run check` verifies these stay in sync. After pushing to `main`, create a
signed annotated tag (`git tag -s vX.Y.Z -m "..."`), verify it with
`git tag -v`, push only the tag, then publish a GitHub Release with the
changelog notes and pinned install command. Never rewrite a pushed tag.
