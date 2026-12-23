# Changelog

## [0.7.0]

### Added

- Anthropic's extra usage (pay-as-you-go credits) shows as a meter when it is
  on: the dollars spent of the monthly limit in its label (e.g.
  `Extra usage · $13.86 of $100.00`), its percent used, rate-limited at the
  cap. `used_credits` / `monthly_limit` are read as cents (`decimal_places`,
  2 by default), or from the `spend` block of `amount_minor` / `exponent`
  when present; an unbounded pool (limit 0) is left out.


## [0.6.0]

### Changed

- Usage sources live per place: each kind is seeded once at Pi, and a person
  at Editor of a project or session may add one next to that place's login
  (`make`, `override`: one per place; the nearest applies there and below).
- A source looks for its model provider's sign-in from its own workspace
  upwards, the nearest one winning, and holds the provider where its row
  lives.
- The composer pill picks the usage source that reads the chosen model's
  login — the one closest below that login before the next deeper login of
  the kind — instead of the first match, and matches an Ollama Cloud source
  only to a compatible endpoint named for Ollama.


## [0.5.0]

### Added

- Anthropic (`sagmans.usage.anthropic`) usage source, seeded in Pi: holds
  the Anthropic model provider signed in with a Claude Pro/Max subscription
  and calls `https://api.anthropic.com/api/oauth/usage` with its OAuth access
  token and the `oauth-2025-04-20` beta header. The 5-hour and weekly windows
  (plus any per-model weekly window) show as meters from `five_hour` /
  `seven_day` or the newer `limits` list. An API key has no usage endpoint.


## [0.4.0]

### Added

- Ollama Cloud (`sagmans.usage.ollama-cloud`) usage source, seeded in Pi:
  reads the compatible endpoint whose name holds "ollama" (such as the
  `models.json` entry `ollama-cloud`) and calls
  `https://ollama.com/api/balance`. Legacy plans show their session and weekly
  limits as percent used; current plans show the included balance as one
  monthly meter. A configured compatible endpoint refuses `authorize({})`
  (`needs-model`), so its key is the entry's `apiKey` value — a literal,
  `$NAME` or `!command` — read from the config reader's `models.json` state
  and resolved per refresh, never stored, shown or logged.
- This fork of sagmans/pi-roam-usage publishes as `Maladus/pi-roam-usage`.


## [0.3.1]

### Changed

- README.md now documents GitHub installation with a pinned release tag,
  Node 26.15.1, the participation policy and the license; corrected the Z.AI
  meter summary to 5-hour and weekly token limits plus monthly MCP tool-call
  allowance.
- AGENTS.md now maps the source files, mise validation gates, credential and
  error-safety boundaries, and GitHub-only release process.
- `npm run check` verifies release metadata (package, plugin, lockfile,
  changelog, README install pins and the usage user agent); the package is
  marked private so distribution stays on GitHub.
- Provider error detail is capped, made single-line and scrubbed of the key
  by a shared sanitizer before it reaches `UsageFetchError` or a snapshot.

## [0.3.0]

### Added

- Z.AI (`sagmans.usage.zai`) and Z.AI Coding CN
  (`sagmans.usage.zai-coding-cn`) usage sources, seeded in Pi: each reads the
  matching built-in model provider's sign-in and shows the GLM Coding Plan
  5-hour and weekly token limits and the monthly MCP tool-call allowance.
  Failures keep the last good meters and never include the key.
- The composer footer's usage pill and popover, showing the chosen provider's
  meters (OpenCode Go or Z.AI) on hover or press with a link to the Settings
  face.

### Changed

- Plugin id renamed to `sagmans.usage` (package `sagmans-pi-roam-usage`); kind
  names are now `sagmans.usage.usage-source`, `sagmans.usage.opencode-go`,
  `sagmans.usage.zai` and `sagmans.usage.zai-coding-cn`. The repository folder
  stays `pi-roam-usage`.

## [0.2.0]

### Changed

- The OpenCode Go usage source reads usage with the sign-in of the OpenCode Go
  model provider at Global (held through the providers plugin's
  `pi.providers.model-provider` interface, as the server) instead of keeping
  its own key. The API key rows and sheet are gone, and the usage source
  stores only its last snapshot.
- Usage source interface version 2: `hasKey`, `setKey` and `removeKey` are
  replaced by `linked` (a sign-in it can read usage with is there) and
  `refresh`. The OpenCode Go kind moves to version 2, its stored snapshot kept.

## [0.1.0]

### Added

- The usage source interface (`dev.usage.usage-source`): a provider account's
  usage meters, the key kept in Secrets, Read for people and Manage (Admin)
  for refresh and the key.
- OpenCode Go (`dev.usage.opencode-go`), seeded in Pi: its 5-hour, weekly and
  monthly meters from `https://opencode.ai/inference/go/v1/usage`, a Settings
  panel with a capsule meter and percentage each, an API key row opening its
  sheet, and a status line.
- A failed check keeps the last good meters and says why.
