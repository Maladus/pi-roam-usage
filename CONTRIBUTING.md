# Participation policy

This project accepts public bug reports and does not accept external
contributions. External pull requests, feature requests, support requests, and
implementation proposals are not accepted. Unsolicited pull requests will be
closed.

## Report a bug

Use the repository's issue tracker and include:

- the affected version or commit,
- the operating system, Node.js version, Pi Roam version, and browser (when
  relevant),
- minimal reproduction steps,
- expected and actual behavior,
- synthetic or redacted diagnostic evidence.

Search existing issues before filing a bug report. Never include credentials,
private prompts, personal paths, or other sensitive data.

## Security reports

Do not report vulnerabilities publicly. Follow the private process in
[`SECURITY.md`](SECURITY.md).

## Custom behavior

Fork the repository and maintain the fork for features, integrations, or
policy changes outside this project's scope. The maintainer cannot provide
design, implementation, review, release, or support services for forks.

## Git hooks

Checks run in tracked local Git hooks instead of push/PR CI. Run
`scripts/setup-hooks` once after cloning; it points this clone's
`core.hooksPath` at `.githooks`. Each hook runs the generic checks first
(sign-off and commit message format, a gitleaks secret scan, and signed,
signed-off commits on push), then this repository's checks in
`.githooks/<hook>.d/` in name order. Install
[gitleaks](https://github.com/gitleaks/gitleaks) first. Every check must pass
before you push; never use `--no-verify`. Pre-push checks test exactly each
pushed commit: in place only when it is the clean, unmodified checkout,
otherwise in a temporary worktree of that commit.

This repository's checks:

- `pre-commit`: staged whitespace and conflict-marker check, then Biome on the
  staged files, and `shellcheck` + `shfmt` when shell scripts change.
- `pre-push`: `npm run check` (TypeScript, Biome and `pi-roam plugin check`),
  `npm test`, `npm run test:page`, shell lint, `npm ls --all --package-lock-only`,
  `npm audit --audit-level=high`, `npm audit signatures`, and a pack dry-run.
