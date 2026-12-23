// The OpenCode Go usage Settings part on page stand-ins: without an OpenCode Go sign-in it asks to connect one, with
// one it checks on Refresh and shows the meters, a refresh failure keeps the last meters with an error, and a reader
// without Manage sees the meters and no controls. No API key rows or sheet exist.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import { OpenCodeGoKind, type UsageState, ZaiCnKind, ZaiKind } from "../contract.ts";
import {
	USAGE_READ,
	UsageSettings,
	UsageStatus,
	ZaiCnSettings,
	ZaiCnStatus,
	ZaiSettings,
	ZaiStatus,
} from "../usage-settings.tsx";
import usageWeb from "../web.tsx";

const pi = ids.workspace("pi");
const thing = ids.thing("usage1", OpenCodeGoKind);
const zaiThing = ids.thing("usage-zai", ZaiKind);
const zaiCnThing = ids.thing("usage-zai-cn", ZaiCnKind);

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

// Testing Library's wait stops retrying when the page's timers stall, so these tests poll with real timers instead.
/** Waits until `check` answers true, or fails after `timeout` ms. */
async function until(check: () => boolean, timeout = 2000): Promise<void> {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > timeout) throw new Error("timed out waiting for the page");
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

/** The Settings part held as the page holds it, and its status line. */
function Settings() {
	const hold = useThing(OpenCodeGoKind, pi, thing, USAGE_READ);
	if (hold.kind !== "ready") return null;
	const shared = {
		held: hold.held,
		kept: null,
		readOnly: false,
		route: { value: undefined, inner: [], go: () => {}, replace: () => {} },
		thing,
		workspace: pi,
	};
	return (
		<>
			<UsageStatus {...shared} />
			<UsageSettings {...shared} />
		</>
	);
}

type Calls = { refresh: number };

/** Opens the stand-in page with the given starting values and ticks. */
async function opened({
	linked = true,
	snapshot = null as UsageState,
	ticks = ["read", "manage"],
	failNextRefresh = false,
}: {
	readonly linked?: boolean;
	readonly snapshot?: UsageState;
	readonly ticks?: readonly string[];
	readonly failNextRefresh?: boolean;
} = {}): Promise<Calls> {
	const isLinked = standInValue<boolean>(linked);
	const state = standInValue<UsageState | null>(snapshot);
	const calls: Calls = { refresh: 0 };
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing, kind: OpenCodeGoKind.name, name: "OpenCode Go", ticks: [...ticks] }],
			},
			serve: [
				standIn(OpenCodeGoKind, ({ self }) => ({
					snapshot: () => state.watch(self),
					linked: () => isLinked.watch(self),
					refresh: async () => {
						calls.refresh++;
						if (failNextRefresh) {
							const last = state.value ?? SNAPSHOT!;
							state.set({ ...last, error: "Couldn't reach OpenCode. Check your connection and try again." });
						} else {
							state.set(SNAPSHOT);
						}
						return null;
					},
				})),
			],
			facets: [{ name: "sagmans.usage", facet: usageWeb }],
		},
		context,
	);
	page.render(<Settings />);
	return calls;
}

describe("the OpenCode Go usage Settings part", () => {
	it("asks to connect OpenCode Go when no sign-in is there, with no Refresh button", async () => {
		await opened({ linked: false });
		await until(() => document.querySelector('[data-usage-empty="provider"]') !== null);
		assert.match(document.querySelector("[data-usage-empty]")?.textContent ?? "", /Connect OpenCode Go/);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
		assert.equal(document.querySelector("input") === null, true, "no key field anywhere");
		assert.match(document.querySelector("[data-usage-settings]")?.textContent ?? "", /No separate API key/);
		// The status line under the thing's name says it is not connected.
		assert.match(document.querySelector('[data-usage-status="idle"]')?.textContent ?? "", /isn't connected/);
		assert.deepEqual(page!.errors, []);
	});

	it("refreshes with the signed-in provider and shows the meters", async () => {
		const calls = await opened();
		await until(() => document.querySelector('[data-usage-empty="check"]') !== null);
		await until(() => document.querySelector("[data-usage-refresh]") !== null);
		await page!.user.click(document.querySelector<HTMLElement>("[data-usage-refresh]")!);
		await until(() => calls.refresh === 1);
		await until(() => document.querySelector('[data-usage-meter="rolling"]') !== null);
		assert.match(document.querySelector('[data-usage-meter="rolling"]')?.textContent ?? "", /30/);
		assert.match(document.querySelector('[data-usage-meter="weekly"]')?.textContent ?? "", /Limit reached/);
		assert.equal(document.querySelectorAll("[data-usage-meter]").length, 3);
		assert.match(document.querySelector("[data-usage-panel]")?.textContent ?? "", /Limit reached/);
		assert.deepEqual(page!.errors, []);
	});

	it("refreshes and keeps the last meters with a failure banner", async () => {
		const calls = await opened({ snapshot: SNAPSHOT, failNextRefresh: true });
		await until(() => document.querySelector("[data-usage-refresh]") !== null);
		await page!.user.click(document.querySelector<HTMLElement>("[data-usage-refresh]")!);
		await until(() => calls.refresh === 1);
		await until(() => document.querySelector("[data-usage-error]") !== null);
		assert.match(document.querySelector("[data-usage-error]")?.textContent ?? "", /Couldn't reach OpenCode/);
		assert.match(document.querySelector("[data-usage-error]")?.textContent ?? "", /last successful check/);
		assert.equal(document.querySelectorAll("[data-usage-meter]").length, 3);
		assert.deepEqual(page!.errors, []);
	});

	it("shows the meters to a reader without Manage, with no controls", async () => {
		await opened({ snapshot: SNAPSHOT, ticks: ["read"] });
		await until(() => document.querySelectorAll("[data-usage-meter]").length === 3);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
		assert.deepEqual(page!.errors, []);
	});
});

const ZAI_SNAPSHOT: UsageState = {
	checkedAt: 1_790_000_000_000,
	error: null,
	meters: [
		{ id: "rolling", label: "5-hour limit", status: "ok", percent: 1, resetsAt: "2030-01-01T15:00:00.000Z" },
		{ id: "weekly", label: "Weekly limit", status: "ok", percent: 24, resetsAt: "2030-01-07T00:00:00.000Z" },
		{ id: "mcp", label: "MCP calls", status: "ok", percent: 28, resetsAt: "2030-02-01T00:00:00.000Z" },
	],
};

/** The Z.AI Settings part held as the page holds it, and its status line. */
function ZaiSettingsHost() {
	const hold = useThing(ZaiKind, pi, zaiThing, USAGE_READ);
	if (hold.kind !== "ready") return null;
	const shared = {
		held: hold.held,
		kept: null,
		readOnly: false,
		route: { value: undefined, inner: [], go: () => {}, replace: () => {} },
		thing: zaiThing,
		workspace: pi,
	};
	return (
		<>
			<ZaiStatus {...shared} />
			<ZaiSettings {...shared} />
		</>
	);
}

/** The Z.AI Coding CN Settings part held as the page holds it, and its status line. */
function ZaiCnSettingsHost() {
	const hold = useThing(ZaiCnKind, pi, zaiCnThing, USAGE_READ);
	if (hold.kind !== "ready") return null;
	const shared = {
		held: hold.held,
		kept: null,
		readOnly: false,
		route: { value: undefined, inner: [], go: () => {}, replace: () => {} },
		thing: zaiCnThing,
		workspace: pi,
	};
	return (
		<>
			<ZaiCnStatus {...shared} />
			<ZaiCnSettings {...shared} />
		</>
	);
}

/** Opens the stand-in page for Z.AI's source, with the given starting values. */
async function openedZai({
	linked = true,
	snapshot = null as UsageState,
}: {
	readonly linked?: boolean;
	readonly snapshot?: UsageState;
} = {}): Promise<Calls> {
	const isLinked = standInValue<boolean>(linked);
	const state = standInValue<UsageState | null>(snapshot);
	const calls: Calls = { refresh: 0 };
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: zaiThing, kind: ZaiKind.name, name: "Z.AI", ticks: ["read", "manage"] }],
			},
			serve: [
				standIn(ZaiKind, ({ self }) => ({
					snapshot: () => state.watch(self),
					linked: () => isLinked.watch(self),
					refresh: async () => {
						calls.refresh++;
						state.set(ZAI_SNAPSHOT);
						return null;
					},
				})),
			],
			facets: [{ name: "sagmans.usage", facet: usageWeb }],
		},
		context,
	);
	page.render(<ZaiSettingsHost />);
	return calls;
}

/** Opens the stand-in page for Z.AI Coding CN's source with no sign-in. */
async function openedZaiCn(): Promise<void> {
	const isLinked = standInValue<boolean>(false);
	const state = standInValue<UsageState | null>(null);
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: zaiCnThing, kind: ZaiCnKind.name, name: "Z.AI Coding CN", ticks: ["read", "manage"] }],
			},
			serve: [
				standIn(ZaiCnKind, ({ self }) => ({
					snapshot: () => state.watch(self),
					linked: () => isLinked.watch(self),
					refresh: async () => null,
				})),
			],
			facets: [{ name: "sagmans.usage", facet: usageWeb }],
		},
		context,
	);
	page.render(<ZaiCnSettingsHost />);
}

describe("the Z.AI usage Settings part", () => {
	it("checks on Refresh and shows Z.AI's three meters", async () => {
		const calls = await openedZai();
		await until(() => document.querySelector("[data-usage-refresh]") !== null);
		const before = document.querySelector("[data-usage-settings]")?.textContent ?? "";
		assert.match(before, /Z\.AI/);
		assert.match(before, /Choose Refresh to check your Z\.AI limits/);
		assert.match(before, /Uses the Z\.AI provider/);
		assert.equal(document.querySelector("input") === null, true, "no key field anywhere");
		await page!.user.click(document.querySelector<HTMLElement>("[data-usage-refresh]")!);
		await until(() => calls.refresh === 1);
		await until(() => document.querySelector('[data-usage-meter="mcp"]') !== null);
		assert.equal(document.querySelectorAll("[data-usage-meter]").length, 3);
		assert.match(document.querySelector('[data-usage-meter="mcp"]')?.textContent ?? "", /MCP calls/);
		assert.match(document.querySelector('[data-usage-meter="mcp"]')?.textContent ?? "", /28%/);
		assert.deepEqual(page!.errors, []);
	});

	it("asks to connect Z.AI when no sign-in is there, with no Refresh button", async () => {
		await openedZai({ linked: false });
		await until(() => document.querySelector('[data-usage-empty="provider"]') !== null);
		const text = document.querySelector("[data-usage-settings]")?.textContent ?? "";
		assert.match(text, /Connect Z\.AI to see your usage/);
		assert.match(text, /Uses the Z\.AI provider/);
		assert.match(document.querySelector('[data-usage-status="idle"]')?.textContent ?? "", /Z\.AI isn't connected/);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
		assert.equal(document.querySelector("input") === null, true, "no key field anywhere");
		assert.deepEqual(page!.errors, []);
	});

	it("shows the Z.AI Coding CN source under its own name", async () => {
		await openedZaiCn();
		await until(() => document.querySelector('[data-usage-empty="provider"]') !== null);
		const text = document.querySelector("[data-usage-settings]")?.textContent ?? "";
		assert.match(text, /Z\.AI Coding CN/);
		assert.match(text, /Connect Z\.AI Coding CN to see your usage/);
		assert.match(
			document.querySelector('[data-usage-status="idle"]')?.textContent ?? "",
			/Z\.AI Coding CN isn't connected/,
		);
		assert.equal(document.querySelector("[data-usage-refresh]") === null, true);
		assert.deepEqual(page!.errors, []);
	});
});
