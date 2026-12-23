// The Z.AI usage sources on a real test server: both the international and Coding CN things seed in Pi, each links
// only with its own model provider, refreshes against its own endpoint with that provider's key, keeps the last good
// meters after a failure, and a missing sign-in is reported instead of calling the network.

import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type Reference,
	type ThingId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type UsageSnapshot, ZaiCnKind, ZaiKind } from "../contract.ts";
import { ZAI_CODING_CN_USAGE_URL, ZAI_USAGE_URL } from "../zai.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The built-in Z.AI model provider kind. */
const MAYBE_ZAI = builtInKindOf("zai");
if (MAYBE_ZAI === undefined) throw new Error("pi-ai has no zai provider");
const ZAI_PROVIDER = MAYBE_ZAI;

/** The built-in Z.AI Coding CN model provider kind. */
const MAYBE_CN = builtInKindOf("zai-coding-cn");
if (MAYBE_CN === undefined) throw new Error("pi-ai has no zai-coding-cn provider");
const CN_PROVIDER = MAYBE_CN;

type Ref = Reference<typeof ZaiKind.contract>;
type SourceKind = typeof ZaiKind | typeof ZaiCnKind;

const ROLLING_RESET = Date.UTC(2026, 10, 21, 15, 0, 0);
const WEEKLY_RESET = Date.UTC(2026, 10, 23, 0, 0, 0);
const MCP_RESET = Date.UTC(2026, 11, 1, 0, 0, 0);

/** A Z.AI quota answer with the 5-hour, weekly and MCP limits. */
function sample(percentages: readonly [number, number, number]) {
	const [rolling, weekly, mcp] = percentages;
	return {
		code: 200,
		msg: "Success",
		success: true,
		data: {
			level: "pro",
			limits: [
				{
					type: "TIME_LIMIT",
					unit: 5,
					number: 1,
					usage: 100,
					currentValue: mcp,
					remaining: 100 - mcp,
					percentage: mcp,
					nextResetTime: MCP_RESET,
				},
				{
					type: "TOKENS_LIMIT",
					unit: 3,
					number: 5,
					percentage: rolling,
					nextResetTime: ROLLING_RESET,
				},
				{
					type: "TOKENS_LIMIT",
					unit: 6,
					number: 1,
					percentage: weekly,
					nextResetTime: WEEKLY_RESET,
				},
			],
		},
	};
}

const ZAI_SAMPLE = sample([1, 24, 28]);
const CN_SAMPLE = sample([2, 3, 7]);

const CHECKED = (value: UsageSnapshot | null): boolean =>
	value !== null && value.meters.length === 3 && value.error === null;

const FAILED = (value: UsageSnapshot | null): boolean => value !== null && value.error !== null;

let t: TestServer;
let copy: string;
let owner: PagePerson;
let pi: WorkspaceId;
let zai: ThingId;
let cn: ThingId;

beforeEach(async () => {
	copy = await mkdtemp(join(tmpdir(), "pi-roam-usage-zai-under-test-"));
	await cp(ROOT, copy, { recursive: true, filter: (source) => !source.includes("node_modules") });
	t = await testServer({ plugins: [copy] }, context);
	owner = await machineOwner(t, context);
	({ pi, zai, cn } = await asServer(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		// The built-in vault must hold its key before provider sign-ins are stored; both Z.AI sources seed with the server.
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		await until(vault.thing, (id) => id !== "", within("the file vault", ctx));
		const zaiOne = await ctx.get(OneThing, { kind: ZaiKind.name });
		await until(zaiOne.thing, (id) => id !== "", within("the Z.AI usage thing", ctx));
		const cnOne = await ctx.get(OneThing, { kind: ZaiCnKind.name });
		await until(cnOne.thing, (id) => id !== "", within("the Z.AI Coding CN usage thing", ctx));
		return { pi: workspace, zai: zaiOne.thing.value as ThingId, cn: cnOne.thing.value as ThingId };
	}));
});

afterEach(async () => {
	try {
		await t?.close(context);
	} finally {
		await rm(copy, { recursive: true, force: true });
	}
});

/** Runs `fn` as trusted server code. */
function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

/** A response with `body` as JSON. */
function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Runs `fn` with `globalThis.fetch` answering `answer`, restoring it after. */
async function withFetch<T>(
	answer: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
	fn: () => Promise<T>,
): Promise<T> {
	const original = globalThis.fetch;
	globalThis.fetch = answer as typeof fetch;
	try {
		return await fn();
	} finally {
		globalThis.fetch = original;
	}
}

/** Holds `kind`'s usage thing in Pi as `who`, running `fn` with its reference and context. */
async function holding(
	kind: SourceKind,
	thing: ThingId,
	who: PagePerson,
	fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
): Promise<void> {
	const host = await t.client(who, context);
	await host.root(async (ctx) => {
		const ref = await ctx.get(kind.contract as typeof ZaiKind.contract, { workspace: pi, thing });
		return fn(ref, ctx);
	}, context);
}

/** Signs in to `provider` by API key as `owner`, answering the finished attempt's id. */
async function signIn(provider: typeof ZAI_PROVIDER | typeof CN_PROVIDER, key: string): Promise<AttemptId> {
	const host = await t.client(owner, context);
	return host.root(async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		await signIn.start({ flow: flowOf(provider), method: "api_key" }, ctx);
		await until(
			signIn.attempt,
			(attempt) =>
				attempt !== null &&
				(attempt.status !== "working" || (attempt.status === "working" && attempt.prompt !== null)),
			within("the model sign-in", ctx),
		);
		const asked = signIn.attempt.value;
		assert.ok(asked !== null);
		assert.notEqual(
			asked.status,
			"ended",
			`the sign-in ended: ${JSON.stringify(asked.status === "ended" ? asked.failure : null)}`,
		);
		if (asked.status === "working") {
			assert.ok(asked.prompt !== null);
			await signIn.answer({ prompt: asked.prompt.prompt, value: key }, ctx);
		}
		await until(
			signIn.attempt,
			(attempt) => attempt !== null && attempt.status === "done",
			within("the finished model sign-in", ctx),
		);
		const done = signIn.attempt.value;
		assert.ok(done !== null && done.status === "done");
		return done.attempt;
	}, context);
}

/** Signs in to `provider` with `key` and makes its model provider thing at Pi, as Settings does. */
async function connect(
	provider: typeof ZAI_PROVIDER | typeof CN_PROVIDER,
	name: string,
	key: string,
): Promise<ThingId> {
	const attempt = await signIn(provider, key);
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { thing } = await makeThing(
			things,
			provider,
			{
				workspace: pi,
				name,
				input: { attempt },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return thing;
	});
}

describe("the Z.AI usage sources", () => {
	it("seeds both sources in Pi, each unlinked and without a snapshot or key of its own", async () => {
		await holding(ZaiKind, zai, owner, async (ref) => {
			await until(ref.linked!, (value) => value === false, within("no Z.AI sign-in", context));
			await until(ref.snapshot!, (value) => value === null, within("no Z.AI snapshot", context));
			assert.equal(typeof ref.refresh, "function");
			assert.equal((ref as Record<string, unknown>).setKey, undefined);
		});
		await holding(ZaiCnKind, cn, owner, async (ref) => {
			await until(ref.linked!, (value) => value === false, within("no Z.AI Coding CN sign-in", context));
			await until(ref.snapshot!, (value) => value === null, within("no Z.AI Coding CN snapshot", context));
			assert.equal(typeof ref.refresh, "function");
			assert.equal((ref as Record<string, unknown>).setKey, undefined);
		});
	});

	it("links each Z.AI provider separately and refreshes with its own endpoint and key", async () => {
		await connect(ZAI_PROVIDER, "Z.AI", "sk-zai");
		await connect(CN_PROVIDER, "Z.AI Coding CN", "sk-cn");
		const calls: { url: string; auth: string | null }[] = [];
		await withFetch(
			async (input, init) => {
				const url = String(input);
				const auth = new Headers(init?.headers).get("authorization") ?? null;
				calls.push({ url, auth });
				if (url === ZAI_CODING_CN_USAGE_URL) return json(200, CN_SAMPLE);
				if (url === ZAI_USAGE_URL) return json(200, ZAI_SAMPLE);
				return json(404, { code: 404 });
			},
			async () => {
				await holding(ZaiKind, zai, owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Z.AI source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked Z.AI snapshot", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.deepEqual(
						snapshot.meters.map((meter) => [meter.id, meter.label, meter.status, meter.percent]),
						[
							["rolling", "5-hour limit", "ok", 1],
							["weekly", "Weekly limit", "ok", 24],
							["mcp", "MCP calls", "ok", 28],
						],
					);
					assert.ok(snapshot.checkedAt > 0);
					assert.ok(!JSON.stringify(snapshot).includes("sk-zai"), "the key is not in the snapshot");
				});
				await holding(ZaiCnKind, cn, owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Z.AI Coding CN source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked Z.AI Coding CN snapshot", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.deepEqual(
						snapshot.meters.map((meter) => [meter.id, meter.percent]),
						[
							["rolling", 2],
							["weekly", 3],
							["mcp", 7],
						],
					);
					assert.ok(!JSON.stringify(snapshot).includes("sk-cn"), "the key is not in the snapshot");
				});
			},
		);
		assert.deepEqual(calls, [
			{ url: ZAI_USAGE_URL, auth: "sk-zai" },
			{ url: ZAI_CODING_CN_USAGE_URL, auth: "sk-cn" },
		]);
	});

	it("keeps the last good meters when a Z.AI refresh fails", async () => {
		await connect(ZAI_PROVIDER, "Z.AI", "sk-zai");
		let status = 200;
		await withFetch(
			async () => (status === 200 ? json(200, ZAI_SAMPLE) : json(status, { code: 401, msg: "token expired" })),
			async () => {
				await holding(ZaiKind, zai, owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Z.AI source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked Z.AI snapshot", context));
					status = 401;
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, FAILED, within("the Z.AI failure", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.match(snapshot.error ?? "", /rejected your key/);
					assert.ok(!(snapshot.error ?? "").includes("sk-zai"));
					assert.equal(snapshot.meters.length, 3, "the last good meters stay");
					assert.equal(snapshot.meters[2]?.percent, 28);
				});
			},
		);
	});

	it("reports a missing sign-in for the other region without using a different provider", async () => {
		await connect(ZAI_PROVIDER, "Z.AI", "sk-zai");
		let calls = 0;
		await withFetch(
			async () => {
				calls += 1;
				return json(500, {});
			},
			async () => {
				// The international source sees its provider; Coding CN must not borrow it.
				await holding(ZaiKind, zai, owner, async (ref) => {
					await until(ref.linked!, (value) => value === true, within("the linked Z.AI source", context));
				});
				await holding(ZaiCnKind, cn, owner, async (ref, ctx) => {
					await until(
						ref.linked!,
						(value) => value === false,
						within("the unlinked Z.AI Coding CN source", context),
					);
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, FAILED, within("the missing Z.AI Coding CN sign-in", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.match(snapshot.error ?? "", /No Z\.AI Coding CN sign-in was found/);
					assert.equal(snapshot.meters.length, 0);
				});
			},
		);
		assert.equal(calls, 0, "no network request is sent without a provider sign-in");
	});
});
