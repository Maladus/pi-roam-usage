// The usage source interface (`sagmans.usage.usage-source`): a snapshot of usage meters for one provider account, read
// with the model provider's own credential (from the providers plugin's sign-in). Read lets people see the snapshot
// and whether the source is linked; Manage lets an Admin refresh the meters. Seeded kinds cover OpenCode Go
// (`sagmans.usage.opencode-go`), Z.AI's GLM Coding Plan (`sagmans.usage.zai`, `sagmans.usage.zai-coding-cn`),
// Ollama Cloud (`sagmans.usage.ollama-cloud`) and Anthropic's Claude Pro/Max sign-in (`sagmans.usage.anthropic`).
import {
	admin,
	arr,
	bool,
	editor,
	evolveInterface,
	int,
	method,
	nul,
	obj,
	oneOf,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { usagePlugin } from "./plugin.ts";

/** One meter of a usage source: a portion of a limit used, and when it resets. */
export const UsageMeter = obj({
	/** The provider's own meter id: "rolling", "weekly", "monthly" for OpenCode Go. */
	id: str(),
	/** The meter's name, shown to people. */
	label: str(),
	/** `rate-limited` once the limit is used up. */
	status: oneOf("ok", "rate-limited"),
	/** How much of the limit is used, 0 to 100. */
	percent: int({ min: 0, max: 100 }),
	/** When the limit resets, ISO 8601. */
	resetsAt: str(),
});

/** One usage meter (see `UsageMeter`). */
export type UsageMeter = Static<typeof UsageMeter>;

/** A usage source's last check: its meters, when they were fetched, and the last refresh's error if it failed. */
export const UsageSnapshot = obj({
	/** When the meters were last fetched, in epoch milliseconds (0: none). */
	checkedAt: int(),
	meters: arr(UsageMeter),
	/** A safe, person-facing error from the last refresh; the meters above stay the last good ones. */
	error: union([nul(), str()]),
});

/** A usage snapshot (see `UsageSnapshot`). */
export type UsageSnapshot = Static<typeof UsageSnapshot>;

/** A usage source's snapshot: none until its first check stored one or its first refresh failed. */
export const UsageState = union([nul(), UsageSnapshot]);

/** A usage source's snapshot (see `UsageState`). */
export type UsageState = Static<typeof UsageState>;

/**
 * Version 1 of the usage source: a source kept its own API key in Secrets (`hasKey`, `setKey`, `removeKey`). Kept
 * only as the history `UsageSource` (version 2) evolves from.
 */
const UsageSourceV1 = usagePlugin.interface("usage-source", {
	version: 1,
	state: { snapshot: UsageState, hasKey: bool() },
	methods: {
		refresh: method(obj({})),
		setKey: method(obj({ key: str({ min: 1, max: 4096 }) })),
		removeKey: method(obj({})),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["snapshot", "hasKey"], atLeast: viewer },
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			gives: ["read", "refresh", "setKey", "removeKey"],
			atLeast: admin,
		},
	},
});

/**
 * A usage source: a provider account's usage meters, read from the provider with the sign-in of the model provider it
 * belongs to (no key of its own). One kind implements it per provider. Read gives `snapshot` and `linked` (whether a
 * sign-in it can read usage with is there); Manage gives the refresh.
 */
export const UsageSource = evolveInterface(
	UsageSourceV1,
	(e) =>
		e
			.removeState("hasKey")
			.addState("linked", bool())
			.removeMethod("setKey")
			.removeMethod("removeKey")
			.changeTick("read", { label: messages.message("tickRead"), gives: ["snapshot", "linked"] })
			.changeTick("manage", { label: messages.message("tickManage"), gives: ["read", "refresh"] }),
	{
		1: {
			// Version 1 sources kept their own key; version 2 reads the model provider's sign-in.
			state: { hasKey: "refuse" },
			methods: { setKey: "refuse", removeKey: "refuse" },
		},
	},
);

/** Version 1 of the OpenCode Go kind: it kept its own key in Secrets. Kept as the history the kind evolves from. */
const OpenCodeGoKindV1 = usagePlugin.thing("opencode-go", {
	implements: UsageSourceV1,
	version: 1,
	// A person at Editor of a project or a session may add one next to that place's login; the seeded one stays at Pi.
	make: { atLeast: editor, for: "people" },
	// One per place: the nearest source applies there and below, hiding the ones from above.
	override: true,
	// None of its own: the interface's Read and Manage.
	ticks: {},
	input: obj({}),
	seed: { name: "OpenCode Go", input: {} },
});

/** OpenCode Go (`sagmans.usage.opencode-go`): the seeded usage source for an OpenCode Go subscription. */
export const OpenCodeGoKind = OpenCodeGoKindV1.evolve((e) => e, { implements: UsageSource });

/** Z.AI (`sagmans.usage.zai`): the seeded usage source for a Z.AI GLM Coding Plan subscription. */
export const ZaiKind = usagePlugin.thing("zai", {
	implements: UsageSource,
	version: 1,
	// A person at Editor of a project or a session may add one next to that place's login; the seeded one stays at Pi.
	make: { atLeast: editor, for: "people" },
	// One per place: the nearest source applies there and below, hiding the ones from above.
	override: true,
	// None of its own: the interface's Read and Manage.
	ticks: {},
	input: obj({}),
	seed: { name: "Z.AI", input: {} },
});

/** Z.AI Coding CN (`sagmans.usage.zai-coding-cn`): the seeded usage source for a BigModel GLM Coding Plan subscription. */
export const ZaiCnKind = usagePlugin.thing("zai-coding-cn", {
	implements: UsageSource,
	version: 1,
	// A person at Editor of a project or a session may add one next to that place's login; the seeded one stays at Pi.
	make: { atLeast: editor, for: "people" },
	// One per place: the nearest source applies there and below, hiding the ones from above.
	override: true,
	// None of its own: the interface's Read and Manage.
	ticks: {},
	input: obj({}),
	seed: { name: "Z.AI Coding CN", input: {} },
});

/**
 * Ollama Cloud (`sagmans.usage.ollama-cloud`): the seeded usage source for an Ollama Cloud account. Its model
 * provider is a compatible endpoint named for Ollama (its name holds "ollama", as the models.json entry
 * `ollama-cloud`), whose key comes from its sign-in, or, for a provider kept in models.json, its `apiKey` value.
 */
export const OllamaCloudKind = usagePlugin.thing("ollama-cloud", {
	implements: UsageSource,
	version: 1,
	// A person at Editor of a project or a session may add one next to that place's login; the seeded one stays at Pi.
	make: { atLeast: editor, for: "people" },
	// One per place: the nearest source applies there and below, hiding the ones from above.
	override: true,
	// None of its own: the interface's Read and Manage.
	ticks: {},
	input: obj({}),
	seed: { name: "Ollama Cloud", input: {} },
});

/**
 * Anthropic (`sagmans.usage.anthropic`): the seeded usage source for a Claude Pro or Max subscription signed in as the
 * Anthropic model provider (its OAuth sign-in; an API key has no usage endpoint).
 */
export const AnthropicKind = usagePlugin.thing("anthropic", {
	implements: UsageSource,
	version: 1,
	// A person at Editor of a project or a session may add one next to that place's login; the seeded one stays at Pi.
	make: { atLeast: editor, for: "people" },
	// One per place: the nearest source applies there and below, hiding the ones from above.
	override: true,
	// None of its own: the interface's Read and Manage.
	ticks: {},
	input: obj({}),
	seed: { name: "Anthropic", input: {} },
});
