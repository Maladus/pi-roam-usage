// The usage sources on the server: each one's last snapshot as a thing value, and the refresh that reads its provider's
// usage endpoint with the key of a model provider. A source lives at Pi or in a project or session next to a login
// (`override`: one per place); it looks for its provider's sign-in from its own workspace upwards, the nearest one
// winning (the things list of its workspace: farthest above first, nearest last). That provider is held through the
// providers plugin's `ModelProvider` interface, as the server (which is granted every tick of a kind, `authorize`
// included), so the usage sources keep no key of their own. A built-in kind's sign-in answers `authorize({})`; a
// configured provider (a compatible endpoint, such as Ollama Cloud) refuses it with `needs-model`, so the Ollama Cloud
// source reads the `apiKey` of its models.json entry instead (resolved per refresh, never stored).

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import {
	type Ctx,
	defineFacet,
	idOf,
	type KindName,
	type PiRoamPrincipal,
	PluginError,
	type Self,
	type ThingListRow,
	ThingsList,
	type ThingValueAt,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	type ConfigFileDef,
	ConfigFiles,
	ServerRuntime,
	thingAs,
	thingInterface,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { fetchAnthropicUsage } from "./anthropic.ts";
import {
	AnthropicKind,
	OllamaCloudKind,
	OpenCodeGoKind,
	type UsageMeter,
	UsageSnapshot,
	UsageSource,
	type UsageState,
	ZaiCnKind,
	ZaiKind,
} from "./contract.ts";
import { UsageFetchError } from "./fetch-error.ts";
import { fetchOllamaCloudUsage } from "./ollama-cloud.ts";
import { fetchOpenCodeGoUsage } from "./opencode-go.ts";
import { usagePlugin } from "./plugin.ts";
import {
	ANTHROPIC_SOURCE,
	OLLAMA_CLOUD_SOURCE,
	OPENCODE_GO_SOURCE,
	type SourceFace,
	ZAI_CN_SOURCE,
	ZAI_SOURCE,
} from "./sources.ts";
import { fetchZaiUsage, ZAI_CODING_CN_USAGE_URL, ZAI_USAGE_URL } from "./zai.ts";

/** No snapshot yet: no successful check, no failure. */
const EMPTY: UsageSnapshot = { checkedAt: 0, meters: [], error: null };

/** How one usage source reads its provider's key and checks its usage. */
interface SourceConfig {
	/** The source's kind, provider kind and name. */
	readonly face: SourceFace;
	/** The provider's name in this source's safe server messages. */
	readonly name: string;
	/** Reads the provider's usage meters with `key`. */
	readonly fetchUsage: (key: string, signal?: AbortSignal) => Promise<UsageMeter[]>;
	/**
	 * Whether the provider is a configured one whose `authorize({})` refuses `needs-model` (a compatible endpoint): its
	 * key is then the `apiKey` of its models.json entry, resolved per refresh.
	 */
	readonly modelsFileKey?: boolean;
}

/** What a refresh read of the provider's credential: its key, none there, or why not. */
type KeyRead =
	| { readonly kind: "key"; readonly key: string }
	| { readonly kind: "none" }
	| { readonly kind: "problem"; readonly message: string };

/** models.json's shape as this reads it: the providers map, each entry holding its own fields. */
type ModelsFileValue = { readonly providers?: Readonly<Record<string, unknown>> };

/** The deadline of a models.json `!command` key value, as pi gives it. */
const KEY_COMMAND_TIMEOUT_MS = 10_000;

const run = promisify(execFile);

/** Whether `value` is still the empty snapshot (shown as no snapshot). */
function isEmptySnapshot(value: UsageSnapshot): boolean {
	return value.checkedAt === 0 && value.meters.length === 0 && value.error === null;
}

/** The last check's snapshot: no meters, no time and no error until one is stored. */
const OpenCodeGoSnapshot = usagePlugin.thingValue(OpenCodeGoKind, "snapshot", {
	version: 1,
	schema: UsageSnapshot,
	empty: EMPTY,
});

/** The Z.AI source's last snapshot. */
const ZaiSnapshot = usagePlugin.thingValue(ZaiKind, "zai-snapshot", {
	version: 1,
	schema: UsageSnapshot,
	empty: EMPTY,
});

/** The Z.AI Coding CN source's last snapshot. */
const ZaiCnSnapshot = usagePlugin.thingValue(ZaiCnKind, "zai-cn-snapshot", {
	version: 1,
	schema: UsageSnapshot,
	empty: EMPTY,
});

/** The Ollama Cloud source's last snapshot. */
const OllamaCloudSnapshot = usagePlugin.thingValue(OllamaCloudKind, "ollama-cloud-snapshot", {
	version: 1,
	schema: UsageSnapshot,
	empty: EMPTY,
});

/** The Anthropic source's last snapshot. */
const AnthropicSnapshot = usagePlugin.thingValue(AnthropicKind, "anthropic-snapshot", {
	version: 1,
	schema: UsageSnapshot,
	empty: EMPTY,
});

/** A safe message for a refusal of the providers plugin reading the provider's sign-in. */
function signInProblem(error: unknown, name: string): string | undefined {
	if (!(error instanceof PluginError)) return undefined;
	const code = error.code;
	if (code === "pi.providers.sign-in-again") return `${name} needs a sign-in. Sign in under Settings, then refresh.`;
	if (code === "pi.providers.needs-model") {
		return `${name} has a custom configuration, so Pi can't use its sign-in for usage.`;
	}
	if (code === "pi.providers.kept-pending") return `${name}'s sign-in isn't ready yet. Try again in a moment.`;
	if (code === "pi.providers.address-changed") return `${name}'s address changed. Sign in again under Settings.`;
	return undefined;
}

/**
 * The `apiKey` value models.json's provider entry `name` declares, read from the config reader's current state of
 * models.json (the providers plugin's declared file, taken by its name from the `ConfigFiles` registry as the server
 * reads it). `undefined` when there is no such entry or it declares no key. The value is never shown, logged or kept:
 * the caller resolves it per refresh.
 */
function modelsFileKeyValue(
	candidates: ReadonlyMap<string, readonly { readonly token: unknown }[]>,
	runtime: ServerRuntime,
	name: string,
): unknown {
	const declared = candidates.get("models.json");
	const token = declared?.[0]?.token;
	if (token === undefined) return undefined;
	const state = runtime.config.state(token as unknown as ConfigFileDef<ModelsFileValue, unknown>);
	const layer = state?.layers.pi;
	if (layer?.kind !== "read") return undefined;
	const entry = layer.value.providers?.[name];
	if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return undefined;
	return (entry as Record<string, unknown>).apiKey;
}

/**
 * Resolves a models.json key value to its key: a literal, `$NAME` / `${NAME}` (the server's environment; pi's own
 * variables come from the login shell), or `!command` (its output, run in the server user's home folder, at most 10 s).
 * `undefined` when it resolves to nothing. The key is never logged or returned to a page.
 */
export async function resolveModelsKeyValue(value: string): Promise<string | undefined> {
	const text = value.trim();
	if (text === "") return undefined;
	if (text.startsWith("!")) {
		const command = text.slice(1).trim();
		if (command === "") return undefined;
		try {
			const { stdout } =
				process.platform === "win32"
					? await run(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", command], {
							cwd: homedir(),
							timeout: KEY_COMMAND_TIMEOUT_MS,
							windowsHide: true,
						})
					: await run("/bin/sh", ["-c", command], { cwd: homedir(), timeout: KEY_COMMAND_TIMEOUT_MS });
			const key = String(stdout).trim();
			return key === "" ? undefined : key;
		} catch {
			return undefined;
		}
	}
	const variable = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec(text);
	if (variable !== null) {
		const name = variable[1] ?? variable[2];
		const key = name === undefined ? undefined : process.env[name];
		return key === undefined || key === "" ? undefined : key;
	}
	return text;
}

/**
 * Serves one usage source's thing: its linked watch and refresh method. `config.fetchUsage` produces the safe meters,
 * so each provider's adapter owns its endpoint and response parsing while the sign-in and snapshot lifecycle stay
 * shared.
 */
function serveSource(
	self: Self<PiRoamPrincipal>,
	stored: ThingValueAt<UsageSnapshot>,
	config: SourceConfig,
	workspace: WorkspaceId,
) {
	const { face, name } = config;
	const providerKind = face.providerKind as KindName;
	const noProvider = `No ${name} sign-in was found. Connect ${name} in Settings, then refresh.`;
	const unreadable = `Couldn't read the ${name} sign-in. Check it in Settings and try again.`;
	const asProvider = thingAs(self, ModelProvider);
	// The provider's kind is held through the things list of the source's own workspace as a watch: "linked" flips with
	// the presence of a matching provider at or above it.
	const listed = self.get(ThingsList, { workspace, kind: providerKind, from: "" });
	const linkedNow = self.writable(false);
	self.on(listed.list, ({ value }) => {
		linkedNow.set(
			value.rows.some((row) => !row.hidden && row.letIn && (face.matches === undefined || face.matches(row))),
		);
	});
	const runtime = self.registry(ServerRuntime);
	const files = self.registry(ConfigFiles);
	/** A configured provider's key from its models.json entry (only for a source with `modelsFileKey`). */
	const modelsFileKey =
		config.modelsFileKey === true
			? async (providerName: string): Promise<string | undefined> => {
					const declared = modelsFileKeyValue(files.value, runtime.value, providerName);
					return typeof declared === "string" ? await resolveModelsKeyValue(declared) : undefined;
				}
			: undefined;

	/** The key of the nearest model provider at or above the source's workspace, read as the server; or why none. */
	const readKey = async (root: Ctx<PiRoamPrincipal>): Promise<KeyRead> => {
		const list = await root.get(ThingsList, { workspace, kind: providerKind, from: "" });
		let rows: readonly ThingListRow[];
		try {
			// The list is sent only while followed: one look, then let go.
			const watched = await list.list.watch(root);
			try {
				rows = watched.value.rows;
			} finally {
				await watched.stop();
			}
		} finally {
			list.release();
		}
		let problem: string | undefined;
		// Nearest last: the list read backwards, the nearest provider of this kind signed in wins.
		for (const row of rows.toReversed()) {
			if (row.hidden || !row.letIn) continue;
			if (face.matches !== undefined && !face.matches(row)) continue;
			const id = idOf(ModelProvider, row);
			if (id === undefined) continue;
			let provider: Awaited<ReturnType<typeof asProvider>>;
			try {
				// The provider lives where its row comes from: here (no `from`), or the workspace above on the path.
				provider = await asProvider({ workspace: row.from ?? workspace, thing: id }, root);
			} catch {
				// A kind not installed here or a thing denied meanwhile: try the others.
				problem ??= unreadable;
				continue;
			}
			try {
				if (provider.info.value.providerType !== face.providerType) continue;
				if (provider.info.value.status !== "signedIn") {
					problem ??= `${name} needs a sign-in. Sign in under Settings, then refresh.`;
					continue;
				}
				const authorize = provider.authorize;
				if (authorize === undefined) {
					problem ??= unreadable;
					continue;
				}
				try {
					const { auth } = await authorize({}, root);
					if (auth.apiKey !== undefined && auth.apiKey !== "") return { kind: "key", key: auth.apiKey };
					problem ??= unreadable;
				} catch (error) {
					// A configured provider (a compatible endpoint, app-made or kept in models.json) refuses
					// `authorize({})` with `needs-model`: a kept one's key is the `apiKey` of its models.json entry.
					if (
						error instanceof PluginError &&
						error.code === "pi.providers.needs-model" &&
						modelsFileKey !== undefined
					) {
						const key = await modelsFileKey(row.name);
						if (key !== undefined && key !== "") return { kind: "key", key };
					}
					problem ??= signInProblem(error, name) ?? unreadable;
				}
			} finally {
				provider.release();
			}
		}
		return problem === undefined ? { kind: "none" } : { kind: "problem", message: problem };
	};

	/** Checks usage with the provider's key now, storing its meters or the failure keeping the last good ones. */
	const refreshNow = async (ctx: Ctx<PiRoamPrincipal>): Promise<null> => {
		try {
			const read = await runtime.value.host.root((root) => readKey(root), ctx);
			if (read.kind !== "key") {
				const error = read.kind === "none" ? noProvider : read.message;
				await stored.update((last) => ({ ...last, error }), ctx);
				return null;
			}
			let meters: UsageMeter[];
			try {
				meters = await config.fetchUsage(read.key, ctx.abortSignal);
			} catch (error) {
				// A caller that left gets its own abort, never a stored failure.
				if (ctx.abortSignal?.aborted === true) throw error;
				const message =
					error instanceof UsageFetchError ? error.message : `Couldn't check ${name} usage. Try again.`;
				await stored.update((last) => ({ ...last, error: message }), ctx);
				return null;
			}
			await stored.update(() => ({ checkedAt: Date.now(), meters, error: null }), ctx);
		} catch (error) {
			// A caller that left gets its own abort, never a stored failure.
			if (ctx.abortSignal?.aborted === true) throw error;
			await stored.update((last) => ({ ...last, error: unreadable }), ctx);
		}
		return null;
	};

	return {
		snapshot: () => self.derive([stored.value], ([value]): UsageState => (isEmptySnapshot(value) ? null : value)),
		linked: () => self.derive([linkedNow], ([value]) => value),
		refresh: (_args: Record<string, never>, ctx: Ctx<PiRoamPrincipal>) => refreshNow(ctx),
	};
}

/** The OpenCode Go source reads `https://opencode.ai/inference/go/v1/usage`. */
const OPENCODE_GO_CONFIG: SourceConfig = {
	face: OPENCODE_GO_SOURCE,
	name: "OpenCode Go",
	fetchUsage: (key, signal) => fetchOpenCodeGoUsage(key, signal),
};

/** The Z.AI source reads the international monitor endpoint. */
const ZAI_CONFIG: SourceConfig = {
	face: ZAI_SOURCE,
	name: "Z.AI",
	fetchUsage: (key, signal) => fetchZaiUsage(key, ZAI_USAGE_URL, "Z.AI", signal),
};

/** The Z.AI Coding CN source reads the BigModel monitor endpoint. */
const ZAI_CN_CONFIG: SourceConfig = {
	face: ZAI_CN_SOURCE,
	name: "Z.AI Coding CN",
	fetchUsage: (key, signal) => fetchZaiUsage(key, ZAI_CODING_CN_USAGE_URL, "Z.AI Coding CN", signal),
};

/** The Ollama Cloud source reads `https://ollama.com/api/balance` with the compatible endpoint named for Ollama. */
const OLLAMA_CLOUD_CONFIG: SourceConfig = {
	face: OLLAMA_CLOUD_SOURCE,
	name: "Ollama Cloud",
	fetchUsage: (key, signal) => fetchOllamaCloudUsage(key, signal),
	modelsFileKey: true,
};

/** The Anthropic source reads `https://api.anthropic.com/api/oauth/usage` with the Claude Pro/Max sign-in. */
const ANTHROPIC_CONFIG: SourceConfig = {
	face: ANTHROPIC_SOURCE,
	name: "Anthropic",
	fetchUsage: (key, signal) => fetchAnthropicUsage(key, signal),
};

export default defineFacet((host) => {
	thingInterface(host, UsageSource);
	thingServer(host, OpenCodeGoKind, {
		values: [OpenCodeGoSnapshot],
		implement: ({ thing, self, workspace }) =>
			serveSource(self, OpenCodeGoSnapshot.at(self, thing), OPENCODE_GO_CONFIG, workspace),
	});
	thingServer(host, ZaiKind, {
		values: [ZaiSnapshot],
		implement: ({ thing, self, workspace }) => serveSource(self, ZaiSnapshot.at(self, thing), ZAI_CONFIG, workspace),
	});
	thingServer(host, ZaiCnKind, {
		values: [ZaiCnSnapshot],
		implement: ({ thing, self, workspace }) =>
			serveSource(self, ZaiCnSnapshot.at(self, thing), ZAI_CN_CONFIG, workspace),
	});
	thingServer(host, OllamaCloudKind, {
		values: [OllamaCloudSnapshot],
		implement: ({ thing, self, workspace }) =>
			serveSource(self, OllamaCloudSnapshot.at(self, thing), OLLAMA_CLOUD_CONFIG, workspace),
	});
	thingServer(host, AnthropicKind, {
		values: [AnthropicSnapshot],
		implement: ({ thing, self, workspace }) =>
			serveSource(self, AnthropicSnapshot.at(self, thing), ANTHROPIC_CONFIG, workspace),
	});
});
