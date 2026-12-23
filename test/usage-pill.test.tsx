// The composer footer's usage pill on page stand-ins: nothing for another provider's model, the meters in its popover
// while an OpenCode Go model is chosen (on hover or a press), the connect note without a sign-in, Refresh only for a
// manager, and the way to the Settings face.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { ThingListRow } from "@earendil-works/pi-roam/v1";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ids, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	type StandInValue,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { AnthropicKind, OpenCodeGoKind, type UsageState, ZaiKind } from "../contract.ts";
import { ANTHROPIC_SOURCE } from "../sources.ts";
import { sourceReading, UsagePill } from "../usage-pill.tsx";
import usageWeb from "../web.tsx";

const pi = ids.workspace("pi");
const session = ids.session("session1");
const usageThing = ids.thing("usage1", OpenCodeGoKind);

/** The built-in OpenCode Go model provider kind (the one a chosen model's provider is). */
const MAYBE_PROVIDER = builtInKindOf("opencode-go");
if (MAYBE_PROVIDER === undefined) throw new Error("pi-ai has no opencode-go provider");
const PROVIDER = MAYBE_PROVIDER;
const providerThing = ids.thing("provider1", PROVIDER);

/** A model of the OpenCode Go provider, and one of a provider that isn't it. */
const MODEL: ModelChoice = { provider: providerThing, model: ids.model("grok-code-fast-1"), thinking: "medium" };
const OTHER_MODEL: ModelChoice = {
	provider: ids.thing("provider2", PROVIDER),
	model: ids.model("another"),
	thinking: "low",
};

/** The built-in Z.AI model provider kind and a model of it. */
const MAYBE_ZAI = builtInKindOf("zai");
if (MAYBE_ZAI === undefined) throw new Error("pi-ai has no zai provider");
const ZAI_PROVIDER = MAYBE_ZAI;
const zaiUsageThing = ids.thing("usage-zai", ZaiKind);
const zaiProviderThing = ids.thing("provider-zai", ZAI_PROVIDER);
const ZAI_MODEL: ModelChoice = { provider: zaiProviderThing, model: ids.model("glm-4.6"), thinking: "medium" };

const ZAI_SNAPSHOT: UsageState = {
	checkedAt: 1_790_000_000_000,
	error: null,
	meters: [
		{ id: "rolling", label: "5-hour limit", status: "ok", percent: 1, resetsAt: "2030-01-01T15:00:00.000Z" },
		{ id: "weekly", label: "Weekly limit", status: "ok", percent: 24, resetsAt: "2030-01-07T00:00:00.000Z" },
		{ id: "mcp", label: "MCP calls", status: "ok", percent: 28, resetsAt: "2030-02-01T00:00:00.000Z" },
	],
};

const SNAPSHOT: UsageState = {
	checkedAt: 1_790_000_000_000,
	error: null,
	meters: [
		{ id: "rolling", label: "5-hour limit", status: "ok", percent: 30, resetsAt: "2030-01-01T15:00:00.000Z" },
		{
			id: "weekly",
			label: "Weekly limit",
			status: "rate-limited",
			percent: 100,
			resetsAt: "2030-01-07T00:00:00.000Z",
		},
		{ id: "monthly", label: "Monthly limit", status: "ok", percent: 50, resetsAt: "2030-02-01T00:00:00.000Z" },
	],
};

// Assertions here compare booleans and strings, never a DOM node: a failed assertion on a jsdom node makes Node
// format its whole tree, which can exhaust the heap when a poll retries. Null checks throw a short message instead.
let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

// Testing Library's wait stops retrying on this page once the pill's tree changes (its timers never run again), so
// the tests poll with real timers instead.
/** Waits until `check` answers true, or fails after `timeout` ms. */
async function until(check: () => boolean, timeout = 2000): Promise<void> {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > timeout) throw new Error("timed out waiting for the page");
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

type Calls = { refresh: number };

/** Opens the stand-in page with the pill's things and choice, and renders the pill in a session's composer. */
async function opened({
	model = MODEL as ModelChoice | null,
	linked = true,
	snapshot = SNAPSHOT as UsageState | null,
	ticks = ["read", "manage"],
}: {
	readonly model?: ModelChoice | null;
	readonly linked?: boolean;
	readonly snapshot?: UsageState | null;
	readonly ticks?: readonly string[];
} = {}): Promise<{ calls: Calls; choice: StandInValue<ModelChoice | null> }> {
	const choice = standInValue<ModelChoice | null>(model);
	const isLinked = standInValue<boolean>(linked);
	const state = standInValue<UsageState | null>(snapshot);
	const calls: Calls = { refresh: 0 };
	// The conversation's choice, as the transcript holds it: the model the picker shows.
	const conversationChoice: StandIn = {
		serve: (host) => {
			host.serve(
				ConversationChoice,
				(_params, _principal, _admitted, self) => ({
					model: choice.watch(self),
					name: constant(null),
					archived: constant(false),
				}),
				{ admit: () => constant(allow({})) },
			);
		},
	};
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: usageThing, kind: OpenCodeGoKind.name, name: "OpenCode Go", ticks: [...ticks] },
					{ thing: providerThing, kind: PROVIDER.name, name: "OpenCode Go", ticks: ["read"] },
				],
			},
			serve: [
				conversationChoice,
				standIn(OpenCodeGoKind, ({ self }) => ({
					snapshot: () => state.watch(self),
					linked: () => isLinked.watch(self),
					refresh: async () => {
						calls.refresh++;
						return null;
					},
				})),
			],
			facets: [{ name: "sagmans.usage", facet: usageWeb }],
		},
		context,
	);
	page.render(
		<UsagePill
			where={{ workspace: pi, session, conversation: ROOT_CONVERSATION }}
			insert={() => {}}
			focus={() => {}}
		/>,
	);
	return { calls, choice };
}

/** Opens the stand-in page with a Z.AI provider and the Z.AI usage source, and renders the pill in a session. */
async function openedZai({
	linked = true,
	snapshot = ZAI_SNAPSHOT as UsageState | null,
	ticks = ["read", "manage"],
}: {
	readonly linked?: boolean;
	readonly snapshot?: UsageState | null;
	readonly ticks?: readonly string[];
} = {}): Promise<void> {
	const choice = standInValue<ModelChoice | null>(ZAI_MODEL);
	const isLinked = standInValue<boolean>(linked);
	const state = standInValue<UsageState | null>(snapshot);
	const conversationChoice: StandIn = {
		serve: (host) => {
			host.serve(
				ConversationChoice,
				(_params, _principal, _admitted, self) => ({
					model: choice.watch(self),
					name: constant(null),
					archived: constant(false),
				}),
				{ admit: () => constant(allow({})) },
			);
		},
	};
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [
					{ thing: zaiUsageThing, kind: ZaiKind.name, name: "Z.AI", ticks: [...ticks] },
					{ thing: zaiProviderThing, kind: ZAI_PROVIDER.name, name: "Z.AI", ticks: ["read"] },
				],
			},
			serve: [
				conversationChoice,
				standIn(ZaiKind, ({ self }) => ({
					snapshot: () => state.watch(self),
					linked: () => isLinked.watch(self),
					refresh: async () => null,
				})),
			],
			facets: [{ name: "sagmans.usage", facet: usageWeb }],
		},
		context,
	);
	page.render(
		<UsagePill
			where={{ workspace: pi, session, conversation: ROOT_CONVERSATION }}
			insert={() => {}}
			focus={() => {}}
		/>,
	);
}

/** The pill, once it shows. */
async function pill(): Promise<HTMLElement> {
	await until(() => document.querySelector("[data-usage-pill]") !== null);
	const found = document.querySelector<HTMLElement>("[data-usage-pill]");
	if (found === null) throw new Error("the pill shows");
	return found;
}

/** The popover's text, once it opens and says `text`. */
async function popoverText(text: RegExp): Promise<string> {
	let said = "";
	await until(() => {
		said = document.querySelector("[data-usage-popover]")?.textContent ?? "";
		return text.test(said);
	});
	return said;
}

describe("the composer's usage pill", () => {
	it("shows the meters on hover while an OpenCode Go model is chosen", async () => {
		await opened();
		await page!.user.hover(await pill());
		const shown = await popoverText(/5-hour limit/);
		assert.match(shown, /30%/);
		assert.match(shown, /Weekly limit/);
		assert.deepEqual(page!.errors, []);
	});

	it("toggles on a press, for a touch screen", async () => {
		await opened();
		const trigger = await pill();
		await page!.user.click(trigger);
		await popoverText(/5-hour limit/);
		await page!.user.click(trigger);
		await until(() => trigger.getAttribute("aria-expanded") === "false");
	});

	it("draws nothing for another provider's model, and comes back for OpenCode Go's", async () => {
		const { choice } = await opened();
		await pill();
		choice.set(OTHER_MODEL);
		await until(() => document.querySelector("[data-usage-pill]") === null);
		choice.set(MODEL);
		await pill();
	});

	it("refreshes from the popover for a manager", async () => {
		const { calls } = await opened();
		await page!.user.click(await pill());
		await popoverText(/5-hour limit/);
		const refresh = document.querySelector<HTMLElement>("[data-usage-refresh]");
		if (refresh === null) throw new Error("the Refresh button shows");
		await page!.user.click(refresh);
		await until(() => calls.refresh === 1);
	});

	it("shows the meters to a reader without Manage, with no Refresh", async () => {
		await opened({ ticks: ["read"] });
		await page!.user.click(await pill());
		await popoverText(/5-hour limit/);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
	});

	it("asks to connect OpenCode Go when no sign-in is there", async () => {
		await opened({ linked: false, snapshot: null });
		await page!.user.click(await pill());
		await popoverText(/Connect OpenCode Go/);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
	});

	it("shows Z.AI's meters and title while a Z.AI model is chosen", async () => {
		await openedZai();
		const trigger = await pill();
		assert.match(trigger.getAttribute("aria-label") ?? "", /Z\.AI usage/);
		await page!.user.click(trigger);
		const shown = await popoverText(/MCP calls/);
		assert.match(shown, /Z\.AI usage/);
		assert.match(shown, /5-hour limit/);
		assert.match(shown, /28%/);
		assert.deepEqual(page!.errors, []);
	});
});

/** A bare list row of `kind` at `level`, for the source-reading rule. */
function row(thing: string, kind: string, name: string, level: number): ThingListRow {
	return { thing, kind, name, level, letIn: true, hidden: false } as unknown as ThingListRow;
}

describe("sourceReading", () => {
	const ANTHROPIC_PROVIDER = builtInKindOf("anthropic");
	if (ANTHROPIC_PROVIDER === undefined) throw new Error("pi-ai has no anthropic provider");
	const piProvider = row("p-pi", ANTHROPIC_PROVIDER.name, "Anthropic", 0);
	const piSource = row("s-pi", AnthropicKind.name, "Anthropic", 0);
	const projectProvider = row("p-proj", ANTHROPIC_PROVIDER.name, "Anthropic", 2);
	const projectSource = row("s-proj", AnthropicKind.name, "Anthropic", 2);
	const all = [piProvider, piSource, projectProvider, projectSource];

	it("picks the source that reads the chosen login, not merely the nearest one", () => {
		// The Pi login is read by the Pi source even where a project has its own source and login.
		assert.equal(sourceReading(piProvider, ANTHROPIC_SOURCE, all), piSource);
		// The project login is read by the project source next to it.
		assert.equal(sourceReading(projectProvider, ANTHROPIC_SOURCE, all), projectSource);
	});

	it("shows a project source for a Pi login when no project login is in its way", () => {
		// With override the Pi source is hidden in the project: the visible project source reads the Pi login.
		const rows = [piProvider, projectSource];
		assert.equal(sourceReading(piProvider, ANTHROPIC_SOURCE, rows), projectSource);
	});

	it("shows nothing when the visible source belongs to another login", () => {
		// Only the project source is visible, and a project login sits between it and the chosen Pi login.
		const rows = [piProvider, projectSource, projectProvider];
		assert.equal(sourceReading(piProvider, ANTHROPIC_SOURCE, rows), undefined);
	});

	it("leaves out hidden and other-kind sources", () => {
		const hidden = { ...projectSource, thing: "s-hidden", hidden: true } as unknown as ThingListRow;
		const other = row("s-zai", ZaiKind.name, "Z.AI", 2);
		assert.equal(sourceReading(projectProvider, ANTHROPIC_SOURCE, [piSource, hidden, other]), undefined);
	});
});
