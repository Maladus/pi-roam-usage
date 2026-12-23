# Usage

Shows subscription usage limits for the model providers you're signed in to:
OpenCode Go's 5-hour, weekly and monthly meters, Z.AI's 5-hour and weekly
token limits and monthly MCP tool-call allowance, Ollama Cloud's session
and weekly limits, and Anthropic's Claude Pro/Max 5-hour and weekly limits.

This is a fork of [sagmans/pi-roam-usage](https://github.com/sagmans/pi-roam-usage)
that adds the Ollama Cloud usage source.

## Install

Requires Pi Roam `^1.10.0` and `git` on the machine running Pi Roam.
No npm package is published; install the pinned GitHub release (omit
`@v0.7.0` to follow `main`):

```sh
pi-roam plugin install git:github.com/Maladus/pi-roam-usage@v0.7.0 --yes
```

The same source can be added on the Plugins page.

## What it adds

- **Usage source interface** (`sagmans.usage.usage-source`): a provider
  account's usage meters, read with the sign-in of the model provider it
  belongs to, with no key of its own. Read lets people see the meters and
  whether the source is linked to a sign-in; Manage (Admin) lets a person
  refresh them.
- **OpenCode Go** (`sagmans.usage.opencode-go`), seeded in Pi: its Settings
  face shows the meters in a panel and a Refresh button. Refresh holds the
  OpenCode Go model provider at Global through the providers plugin's
  `pi.providers.model-provider` interface, as the server (which is granted
  every tick, `authorize` included), takes the key its sign-in gives, and
  reads `https://opencode.ai/inference/go/v1/usage`.
- **Z.AI** (`sagmans.usage.zai`) and **Z.AI Coding CN**
  (`sagmans.usage.zai-coding-cn`), seeded in Pi: each reads its own model
  provider's sign-in (`zai` or `zai-coding-cn`), then calls the GLM Coding
  Plan quota endpoint
  (`https://api.z.ai/api/monitor/usage/quota/limit` or
  `https://open.bigmodel.cn/api/monitor/usage/quota/limit`). The 5-hour and
  weekly token budgets and the monthly MCP tool-call allowance show as meters.
  The key stays with the providers plugin: the usage source stores only the
  last snapshot.
- **Ollama Cloud** (`sagmans.usage.ollama-cloud`), seeded in Pi: it reads the
  compatible endpoint whose name holds "ollama" (such as the `models.json`
  entry `ollama-cloud` with `https://ollama.com/v1`), then calls
  `https://ollama.com/api/balance`. Legacy plans show their session and weekly
  limits (the percent used of each); current plans show the included balance
  as one monthly meter. A compatible endpoint asks for a model with
  `authorize({})`, so its key is read from the entry's `apiKey` value in
  `models.json` instead — a literal, `$NAME` or `!command`, resolved on each
  Refresh, never stored, shown or logged. A compatible endpoint made in
  Settings rather than `models.json` has no readable key and says so.
- **Anthropic** (`sagmans.usage.anthropic`), seeded in Pi: it holds the
  Anthropic model provider's sign-in through `pi.providers.model-provider`
  (as the server) and calls `https://api.anthropic.com/api/oauth/usage` with
  its OAuth access token and the `oauth-2025-04-20` beta header. The 5-hour
  window and the weekly window (and any per-model weekly window) show as
  meters from `five_hour` / `seven_day` or from the newer `limits` list. When
  the account's extra usage credits are on, another meter shows the dollars
  spent of the monthly limit, e.g. `Extra usage · $13.86 of $100.00` (from
  `extra_usage.used_credits` / `monthly_limit` in cents, or its `spend` block
  of `amount_minor` / `exponent`; an unbounded pool is left out). It needs a
  Claude Pro or Max subscription sign-in: an Anthropic API key has no usage
  endpoint.
- **A source per place** (Pi, a project, a session): each kind is seeded once
  at Pi, and a person at Editor of a project or session may add another next
  to that place's login (`+ New` there). A source looks for its provider's
  sign-in from its own place upwards, the nearest one winning, so a login in
  a project shows its usage only there and below. One source per place and
  kind applies (the nearest; the ones from above are overridden there).
- **Composer footer pill**: while a supported provider's model is chosen, a
  button beside the composer opens the same meters on hover or press, with a
  link to the Settings face. It picks the source that reads the chosen
  model's login (the one closest to that login's place), so two logins of one
  kind on the path keep their own numbers.
- Other providers can be added later as kinds implementing
  `sagmans.usage.usage-source` (such as OpenRouter), each with its own Settings
  face and the same meters.

## Use

1. In Settings, `+ New` a Model provider and sign in to OpenCode Go, Z.AI or
   Z.AI Coding CN (with that provider's API key), and to Anthropic with your
   Claude Pro/Max subscription (Sign in). For Ollama Cloud, add a
   compatible endpoint named `ollama-cloud` to the Pi's `models.json`: address
   `https://ollama.com/v1`, API `openai-completions`, your key as `apiKey` and
   its models.
2. Open Pi → Settings and choose the usage source's name. With that provider
   at or above the source's place the panel is linked; choose **Refresh** to
   check. For a login that lives in a project or session, add the source
   there: in that place, `+ New` the source (Anthropic, Ollama Cloud, …).
3. **Refresh** checks again with the same sign-in. A failed check keeps the
   last good meters and shows why. If the provider is removed or needs a
   sign-in again, the panel says so.

## Develop

Tools are pinned in `mise.toml`. Run the checks through mise so they use Node
26.15.1. Run `scripts/setup-hooks` once after cloning to enable the Git hooks.

```sh
mise install
npm install --ignore-scripts
mise exec -- npm run format
mise exec -- npm run check
mise exec -- npm test
mise exec -- npm run test:page
```

## Contributing

Public bug reports are welcome; external contributions are not accepted. See
[CONTRIBUTING.md](CONTRIBUTING.md). Report security issues privately per
[SECURITY.md](SECURITY.md).

## License

MIT No-Claude License (MIT-NC), see [LICENSE](LICENSE).
