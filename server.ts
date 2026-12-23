// The usage sources on the server: each one's last snapshot as a thing value, and the refresh that reads its
// provider's usage endpoint with the key of the model provider signed in at Pi. That provider is held through the
// providers plugin's `ModelProvider` interface, as the server (which is granted every tick of a kind, `authorize`
// included), so the usage sources keep no key of their own.

import {
	type Ctx,
	defineFacet,
	idOf,
	type KindName,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	PluginError,
	type Self,
	type ThingListRow,
	ThingsList,
	type ThingValueAt,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingAs, thingInterface, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	OpenCodeGoKind,
	type UsageMeter,
	UsageSnapshot,
	UsageSource,
	type UsageState,
	ZaiCnKind,
	ZaiKind,
} from "./contract.ts";
import { UsageFetchError } from "./fetch-error.ts";
import { fetchOpenCodeGoUsage } from "./opencode-go.ts";
import { usagePlugin } from "./plugin.ts";
import { OPENCODE_GO_SOURCE, type SourceFace, ZAI_CN_SOURCE, ZAI_SOURCE } from "./sources.ts";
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
}

/** What a refresh read of the provider's credential: its key, none there, or why not. */
type KeyRead =
	| { readonly kind: "key"; readonly key: string }
	| { readonly kind: "none" }
	| { readonly kind: "problem"; readonly message: string };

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
 * Serves one usage source's thing: its linked watch and refresh method. `config.fetchUsage` produces the safe meters,
 * so each provider's adapter owns its endpoint and response parsing while the sign-in and snapshot lifecycle stay
 * shared.
 */
function serveSource(self: Self<PiRoamPrincipal>, stored: ThingValueAt<UsageSnapshot>, config: SourceConfig) {
	const { face, name } = config;
	const providerKind = face.providerKind as KindName;
	const noProvider = `No ${name} sign-in was found. Connect ${name} in Settings, then refresh.`;
	const unreadable = `Couldn't read the ${name} sign-in. Check it in Settings and try again.`;
	const asProvider = thingAs(self, ModelProvider);
	// The provider's kind is held through the things list as a watch: "linked" flips with its presence at Pi.
	const listed = self.get(ThingsList, { workspace: PI_WORKSPACE, kind: providerKind, from: "" });
	const linkedNow = self.writable(false);
	self.on(listed.list, ({ value }) => linkedNow.set(value.rows.some((row) => !row.hidden && row.letIn)));
	const runtime = self.registry(ServerRuntime);

	/** The key of the source's model provider signed in at Pi, read as the server; or why none was read. */
	const readKey = async (root: Ctx<PiRoamPrincipal>): Promise<KeyRead> => {
		const list = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: providerKind, from: "" });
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
		// Nearest last: the last provider of this kind signed in wins.
		for (const row of rows.toReversed()) {
			if (row.hidden || !row.letIn) continue;
			const id = idOf(ModelProvider, row);
			if (id === undefined) continue;
			let provider: Awaited<ReturnType<typeof asProvider>>;
			try {
				provider = await asProvider({ workspace: PI_WORKSPACE, thing: id }, root);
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

export default defineFacet((host) => {
	thingInterface(host, UsageSource);
	thingServer(host, OpenCodeGoKind, {
		values: [OpenCodeGoSnapshot],
		implement: ({ thing, self }) => serveSource(self, OpenCodeGoSnapshot.at(self, thing), OPENCODE_GO_CONFIG),
	});
	thingServer(host, ZaiKind, {
		values: [ZaiSnapshot],
		implement: ({ thing, self }) => serveSource(self, ZaiSnapshot.at(self, thing), ZAI_CONFIG),
	});
	thingServer(host, ZaiCnKind, {
		values: [ZaiCnSnapshot],
		implement: ({ thing, self }) => serveSource(self, ZaiCnSnapshot.at(self, thing), ZAI_CN_CONFIG),
	});
});
