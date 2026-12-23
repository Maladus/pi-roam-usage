// The OpenCode Go usage source on the server, on a real test server with the built-in providers plugin: the seeded
// thing starts unlinked, signing in to OpenCode Go as a model provider links it, a refresh reads usage with that
// provider's key (through the ModelProvider interface, as the server; the usage source keeps no key), a failed refresh
// keeps the last good meters, a missing sign-in is reported, and a Viewer reads the meters without the refresh method.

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
	person,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { OpenCodeGoKind, type UsageSnapshot } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The built-in OpenCode Go model provider kind (its sign-in is the credential usage is read with). */
const MAYBE_PROVIDER = builtInKindOf("opencode-go");
if (MAYBE_PROVIDER === undefined) throw new Error("pi-ai has no opencode-go provider");
const PROVIDER = MAYBE_PROVIDER;

type Ref = Reference<typeof OpenCodeGoKind.contract>;

const SAMPLE = {
	usage: {
		rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
		weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
		monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
	},
} as const;

const CHECKED = (value: UsageSnapshot | null): boolean =>
	value !== null && value.meters.length === 3 && value.error === null;

const FAILED = (value: UsageSnapshot | null): boolean => value !== null && value.error !== null;

let t: TestServer;
let copy: string;
let owner: PagePerson;
let pi: WorkspaceId;
let usage: ThingId;

beforeEach(async () => {
	// A test server loads plugins from folders that hold no node_modules (a plugin folder with an install inside
	// overlaps the built-in plugins it contains), so the plugin is copied beside them without its dependencies.
	copy = await mkdtemp(join(tmpdir(), "pi-roam-usage-under-test-"));
	await cp(ROOT, copy, { recursive: true, filter: (source) => !source.includes("node_modules") });
	t = await testServer({ plugins: [copy] }, context);
	owner = await machineOwner(t, context);
	({ pi, usage } = await asServer(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		// Both seeds come up with the server: the built-in file vault must exist (and hold its key) before a secret is
		// put (the providers plugin stores its sign-in there), and the usage source before it is held.
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		await until(vault.thing, (id) => id !== "", within("the file vault", ctx));
		const one = await ctx.get(OneThing, { kind: OpenCodeGoKind.name });
		await until(one.thing, (id) => id !== "", within("the usage thing", ctx));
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
function json(status: number, body: unknown = SAMPLE): Response {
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

/** Holds the usage thing as `who` in Pi, running `fn` with its reference and context. */
async function holding<T>(who: PagePerson, fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	// A client link signs in as the person, as their page does.
	const host = await t.client(who, context);
	return host.root(async (ctx) => {
		const ref = await ctx.get(OpenCodeGoKind.contract, { workspace: pi, thing: usage });
		return fn(ref, ctx);
	}, context);
}

/** Signs in to OpenCode Go as `owner` by API key (as Settings does) and answers the finished attempt's id. */
async function signIn(key: string): Promise<AttemptId> {
	const host = await t.client(owner, context);
	return host.root(async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		await signIn.start({ flow: flowOf(PROVIDER), method: "api_key" }, ctx);
		await until(
			signIn.attempt,
			(attempt) =>
				attempt !== null &&
				(attempt.status !== "working" || (attempt.status === "working" && attempt.prompt !== null)),
			within("the OpenCode Go sign-in", ctx),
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
			within("the finished OpenCode Go sign-in", ctx),
		);
		const done = signIn.attempt.value;
		assert.ok(done !== null && done.status === "done");
		return done.attempt;
	}, context);
}

/** Signs in to OpenCode Go with `key` and makes the OpenCode Go model provider thing at Pi, as Settings does. */
async function connectOpenCodeGo(key: string): Promise<ThingId> {
	const attempt = await signIn(key);
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const { thing } = await makeThing(
			things,
			PROVIDER,
			{
				workspace: pi,
				name: "OpenCode Go",
				input: { attempt },
				by: { kind: "person", person: owner.person },
			},
			ctx,
		);
		return thing;
	});
}

describe("the OpenCode Go usage source", () => {
	it("is seeded in Pi, starts unlinked and has no snapshot", async () => {
		await holding(owner, async (ref) => {
			await until(ref.linked!, (value) => value === false, within("no OpenCode Go sign-in", context));
			await until(ref.snapshot!, (value) => value === null, within("no snapshot", context));
			assert.equal(typeof ref.refresh, "function");
			assert.equal((ref as Record<string, unknown>).setKey, undefined, "the source keeps no key of its own");
			assert.equal((ref as Record<string, unknown>).removeKey, undefined);
		});
	});

	it("links with the OpenCode Go provider, refreshes with its sign-in and keeps no key of its own", async () => {
		await holding(owner, async (ref) => {
			await until(ref.linked!, (value) => value === false, within("no OpenCode Go sign-in", context));
		});
		await connectOpenCodeGo("sk-provider");
		const auth: (string | null)[] = [];
		await withFetch(
			async (_input, init) => {
				auth.push(new Headers(init?.headers).get("authorization"));
				return json(200);
			},
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.deepEqual(
						snapshot.meters.map((meter) => [meter.id, meter.label, meter.status, meter.percent]),
						[
							["rolling", "5-hour limit", "ok", 30],
							["weekly", "Weekly limit", "rate-limited", 100],
							["monthly", "Monthly limit", "ok", 50],
						],
					);
					assert.ok(snapshot.checkedAt > 0);
					assert.ok(!JSON.stringify(snapshot).includes("sk-provider"), "the key is not in the snapshot");

					// A second refresh checks again with the same provider sign-in.
					await ref.refresh!({}, ctx);
				});
			},
		);
		assert.deepEqual(auth, ["Bearer sk-provider", "Bearer sk-provider"]);
	});

	it("keeps the last good meters when a refresh fails", async () => {
		await connectOpenCodeGo("sk-provider");
		let status = 200;
		await withFetch(
			async () => (status === 200 ? json(200) : json(status, {})),
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					status = 401;
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, FAILED, within("the failure", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.match(snapshot.error ?? "", /rejected your OpenCode Go key/);
					assert.equal(snapshot.meters.length, 3, "the last good meters stay");
					assert.equal(snapshot.meters[0]?.percent, 30);
				});
			},
		);
	});

	it("reports a missing OpenCode Go sign-in on refresh", async () => {
		await holding(owner, async (ref, ctx) => {
			await ref.refresh!({}, ctx);
			await until(ref.snapshot!, FAILED, within("the missing sign-in", context));
			const snapshot = ref.snapshot!.value as UsageSnapshot;
			assert.match(snapshot.error ?? "", /No OpenCode Go sign-in was found/);
			assert.equal(snapshot.meters.length, 0);
		});
	});

	it("lets a Viewer read without the refresh method", async () => {
		await connectOpenCodeGo("sk-provider");
		const ann = await person(t, { name: "Ann", in: [pi], role: "viewer" }, context);
		await holding(ann, async (ref) => {
			await until(ref.linked!, (value) => value === true, within("the linked source", context));
			await until(ref.snapshot!, (value) => value === null, within("the snapshot", context));
			assert.equal(ref.refresh, undefined);
		});
	});
});
