# AGENTS.md

Guidance for coding agents in this repository. Keep [README.md](README.md)
true when behavior changes.

| Path | Purpose |
| --- | --- |
| `plugin.ts` | Pi Roam plugin entry. |
| `contract.ts` | Usage source kinds and snapshot types. |
| `server.ts` | Worker facet serving usage sources. |
| `sources.ts` | Usage source registry and helpers. |
| `opencode-go.ts` | OpenCode Go usage client. |
| `zai.ts` | Z.AI and Z.AI Coding CN usage clients. |
| `http.ts` | Shared request timeout and headers. |
| `usage-pill.tsx` | Composer footer pill and popover. |
| `usage-settings.tsx` | Settings face for usage sources. |
| `web.tsx` | Web facet registration. |
| `test/` | Server, client and page tests. |

## Checks

Run `scripts/setup-hooks` once after cloning. Never use `--no-verify`.
`pre-commit` runs staged Biome and shell lint; `pre-push` runs
`npm run check`, `npm test`, `npm run test:page` and the lockfile, audit,
signature and pack gates plus the shared secret, dependency, SAST, complexity
and duplication scanners.
`npm run check` needs Node 26.15.1 or newer. Commit with
`git commit -s -S -m "<subject>" -m "<why>"` and follow
`.githooks/GIT_CONVENTION.md`.
