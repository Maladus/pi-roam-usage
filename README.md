# Usage

Shows subscription usage limits for the model providers you're signed in to:
OpenCode Go's 5-hour, weekly and monthly meters, and Z.AI's 5-hour, weekly and
monthly MCP tool-call limits.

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
- **Composer footer pill**: while a supported provider's model is chosen, a
  button beside the composer opens the same meters on hover or press, with a
  link to the Settings face.
- Other providers can be added later as kinds implementing
  `sagmans.usage.usage-source` (OpenRouter, say), each with its own Settings
  face and the same meters.

## Use

1. In Settings, `+ New` a Model provider and sign in to OpenCode Go, Z.AI or
   Z.AI Coding CN (with that provider's API key).
2. Open Pi → Settings → the usage source's name. With that provider there the
   panel is linked; choose **Refresh** to check.
3. **Refresh** checks again with the same sign-in. A failed check keeps the
   last good meters and shows why. If the provider is removed or needs a
   sign-in again, the panel says so.

## Develop

Tools are pinned in `mise.toml`. Run the checks through mise so they use Node
26.15.1:

```sh
mise install
npm install --ignore-scripts
mise exec -- npm run format
mise exec -- npm run check
mise exec -- npm test
mise exec -- npm run test:page
```

## License

MIT-NC, see [LICENSE](LICENSE).
