// The Anthropic usage source on a real test server: the seeded thing starts unlinked, the Anthropic model provider
// signed in at Pi links it, a refresh reads https://api.anthropic.com/api/oauth/usage with that provider's key,
// keeps the last good meters after a failure, and a missing sign-in is reported instead of calling the network.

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
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ANTHROPIC_OAUTH_BETA, ANTHROPIC_USAGE_URL } from "../anthropic.ts";
import { AnthropicKind, type UsageSnapshot } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The built-in Anthropic model provider kind (its sign-in is the credential usage is read with). */
const MAYBE_PROVIDER = builtInKindOf("anthropic");
if (MAYBE_PROVIDER === undefined) throw new Error("pi-ai has no anthropic provider");
const PROVIDER = MAYBE_PROVIDER;

const SAMPLE = {
	five_hour: { utilization: 6.4, resets_at: "2026-04-08T18:59:59Z" },
	seven_day: { utilization: 35.0, resets_at: "2026-04-14T16:59:59Z" },
};

const CHECKED = (value: UsageSnapshot | null): boolean =>
	value !== null && value.meters.length === 2 && value.error === null;

const FAILED = (value: UsageSnapshot | null): boolean => value !== null && value.error !== null;

type Ref = Reference<typeof AnthropicKind.contract>;

let t: TestServer;
let copy: string;
let owner: PagePerson;
let pi: WorkspaceId;
let usage: ThingId;

beforeEach(async () => {
	copy = await mkdtemp(join(tmpdir(), "pi-roam-usage-anthropic-under-test-"));
	await cp(ROOT, copy, { recursive: true, filter: (source) => !source.includes("node_modules") });
	t = await testServer({ plugins: [copy] }, context);
	owner = await machineOwner(t, context);
	({ pi, usage } = await asServer(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		// The built-in vault must hold its key before provider sign-ins are stored; the Anthropic source seeds with
		// the server.
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		await until(vault.thing, (id) => id !== "", within("the file vault", ctx));
		const one = await ctx.get(OneThing, { kind: AnthropicKind.name });
		await until(one.thing, (id) => id !== "", within("the Anthropic usage thing", ctx));
		return { pi: workspace, usage: one.thing.value as ThingId };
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

/** Holds a usage thing (the seeded one in Pi by default) as `who`, running `fn` with its reference and context. */
async function holding<T>(
	who: PagePerson,
	fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
	where: { readonly workspace: WorkspaceId; readonly thing: ThingId } = { workspace: pi, thing: usage },
): Promise<T> {
	const host = await t.client(who, context);
	return host.root(async (ctx) => {
		const ref = await ctx.get(AnthropicKind.contract, { workspace: where.workspace, thing: where.thing });
		return fn(ref, ctx);
	}, context);
}

/** Signs in to Anthropic with `key` by API key and makes the Anthropic model provider thing in `workspace` (Pi by default), as Settings does. */
async function connect(key: string, workspace: WorkspaceId = pi): Promise<ThingId> {
	const host = await t.client(owner, context);
	const attempt: AttemptId = await host.root(async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		await signIn.start({ flow: flowOf(PROVIDER), method: "api_key" }, ctx);
		await until(
			signIn.attempt,
			(current) =>
				current !== null &&
				(current.status !== "working" || (current.status === "working" && current.prompt !== null)),
			within("the Anthropic sign-in", ctx),
		);
		const asked = signIn.attempt.value;
		assert.ok(asked !== null);
		assert.notEqual(asked.status, "ended");
		if (asked.status === "working") {
			assert.ok(asked.prompt !== null);
			await signIn.answer({ prompt: asked.prompt.prompt, value: key }, ctx);
		}
		await until(
			signIn.attempt,
			(current) => current !== null && current.status === "done",
			within("the finished Anthropic sign-in", ctx),
		);
		const done = signIn.attempt.value;
		assert.ok(done !== null && done.status === "done");
		return done.attempt;
	}, context);
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { thing } = await makeThing(
			things,
			PROVIDER,
			{
				workspace,
				name: "Anthropic",
				input: { attempt },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return thing;
	});
}

describe("the Anthropic usage source", () => {
	it("is seeded in Pi, starts unlinked and reports a missing Anthropic sign-in", async () => {
		await holding(owner, async (ref, ctx) => {
			await until(ref.linked!, (value) => value === false, within("no Anthropic sign-in", context));
			await until(ref.snapshot!, (value) => value === null, within("no snapshot", context));
			assert.equal(typeof ref.refresh, "function");
			assert.equal((ref as Record<string, unknown>).setKey, undefined, "the source keeps no key of its own");
			await ref.refresh!({}, ctx);
			await until(ref.snapshot!, FAILED, within("the missing sign-in", context));
			const snapshot = ref.snapshot!.value as UsageSnapshot;
			assert.match(snapshot.error ?? "", /No Anthropic sign-in was found/);
			assert.equal(snapshot.meters.length, 0);
		});
	});

	it("links with the Anthropic provider and refreshes against the OAuth usage endpoint with its key", async () => {
		await connect("sk-ant-oat-test");
		const calls: { url: string; auth: string | null; beta: string | null }[] = [];
		await withFetch(
			async (input, init) => {
				const headers = new Headers(init?.headers);
				calls.push({
					url: String(input),
					auth: headers.get("authorization"),
					beta: headers.get("anthropic-beta"),
				});
				return json(200, SAMPLE);
			},
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Anthropic source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.deepEqual(
						snapshot.meters.map((meter) => [meter.id, meter.label, meter.status, meter.percent]),
						[
							["rolling", "5-hour limit", "ok", 6],
							["weekly", "Weekly limit", "ok", 35],
						],
					);
					assert.ok(snapshot.checkedAt > 0);
					assert.ok(!JSON.stringify(snapshot).includes("sk-ant-oat-test"), "the key is not in the snapshot");
				});
			},
		);
		assert.deepEqual(calls, [
			{ url: ANTHROPIC_USAGE_URL, auth: "Bearer sk-ant-oat-test", beta: ANTHROPIC_OAUTH_BETA },
		]);
	});

	it("reads the project's login from a source in a project, the nearest one winning", async () => {
		// A login at Pi, and a project under it with its own login and its own Anthropic usage source next to it.
		await connect("sk-ant-pi");
		const project = await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{
					workspace: pi,
					name: "Konplan",
					input: { folder: t.home as never, model: null },
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
			return workspace;
		});
		await connect("sk-ant-project", project);
		const projectUsage = await asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { thing } = await makeThing(
				things,
				AnthropicKind,
				{
					workspace: project,
					name: "Anthropic",
					input: {},
					by: { kind: "person", person: owner.person },
				},
				ctx,
			);
			return thing as ThingId;
		});
		const auth: (string | null)[] = [];
		await withFetch(
			async (_input, init) => {
				auth.push(new Headers(init?.headers).get("authorization"));
				return json(200, SAMPLE);
			},
			async () => {
				await holding(
					owner,
					async (ref, ctx) => {
						await until(ref.linked!, (value) => value === true, within("the project source", context));
						await ref.refresh!({}, ctx);
						await until(ref.snapshot!, CHECKED, within("the project snapshot", context));
					},
					{ workspace: project, thing: projectUsage },
				);
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the Pi source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the Pi snapshot", context));
				});
			},
		);
		// The source in the project reads the project's login; the seeded one at Pi keeps reading Pi's.
		assert.deepEqual(auth, ["Bearer sk-ant-project", "Bearer sk-ant-pi"]);
	});

	it("keeps the last good meters when a refresh fails", async () => {
		await connect("sk-ant-oat-test");
		let status = 200;
		await withFetch(
			async () => (status === 200 ? json(200, SAMPLE) : json(status, { error: { message: "bad token" } })),
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Anthropic source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					status = 401;
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, FAILED, within("the failure", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.match(snapshot.error ?? "", /rejected your sign-in/);
					assert.ok(!(snapshot.error ?? "").includes("sk-ant-oat-test"));
					assert.equal(snapshot.meters.length, 2, "the last good meters stay");
					assert.equal(snapshot.meters[0]?.percent, 6);
				});
			},
		);
	});
});
