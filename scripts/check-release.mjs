// Keeps release metadata, README install pins and the usage user agent in sync.
// Run by `npm run check` so drift fails before a commit can become a release.

import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);

/** Reads a repository file relative to the repo root; throws if missing. */
function read(name) {
	return readFileSync(new URL(name, root), "utf8");
}

/** Parses a repository JSON file. */
function readJson(name) {
	return JSON.parse(read(name));
}

const fail = [];
/** Records a failed invariant; reported together before exiting non-zero. */
function expect(condition, message) {
	if (!condition) fail.push(message);
}

const pkg = readJson("package.json");
const version = pkg.version;
const pinned = `@v${version}`;

expect(pkg.private === true, "package.json must stay private; distribution is GitHub-only");
expect(readJson("plugin.json").version === version, `plugin.json version must be ${version}`);

const lock = readJson("package-lock.json");
expect(lock.version === version, `package-lock.json version must be ${version}`);
expect(lock.packages?.[""]?.version === version, `package-lock.json root package version must be ${version}`);

const changelog = read("CHANGELOG.md");
const latest = changelog.match(/^## \[([^\]]+)\]/m)?.[1];
expect(latest === version, `CHANGELOG.md newest entry must be ${version}`);

const repoSlug =
	pkg.repository?.url
		?.replace(/^git\+/, "")
		.replace(/\.git$/, "")
		.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)$/)?.[1] ?? "";
expect(repoSlug !== "", "package.json repository.url must identify the GitHub repository");
const installSource = `git:github.com/${repoSlug}`;

const readme = read("README.md");
const pins = [...readme.matchAll(/@v\d+\.\d+\.\d+/g)].map(([tag]) => tag);
expect(pins.length > 0, "README.md must pin the release tag");
for (const pin of pins) expect(pin === pinned, `README.md pin ${pin} must be ${pinned}`);
const sources = [...readme.matchAll(/git:github\.com\/[^@\s`]+/g)].map(([source]) => source);
expect(sources.length > 0, `README.md must install from ${installSource}`);
for (const source of sources) {
	expect(source === installSource, `README.md install source ${source} must be ${installSource}`);
}

const userAgent = read("http.ts").match(/USAGE_USER_AGENT\s*=\s*["']([^"']+)["']/)?.[1];
expect(
	userAgent === `sagmans-pi-roam-usage/${version}`,
	`http.ts USAGE_USER_AGENT must be sagmans-pi-roam-usage/${version}`,
);

if (fail.length > 0) {
	console.error(`Release metadata is out of sync for ${version}:`);
	for (const message of fail) console.error(`- ${message}`);
	process.exit(1);
}

console.log(`Release metadata matches ${version}.`);
