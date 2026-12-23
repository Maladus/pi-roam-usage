// The Ollama Cloud usage source on a real test server with the built-in providers plugin: the seeded thing starts
// unlinked, a compatible endpoint named for Ollama kept in models.json links it, a refresh reads
// https://ollama.com/api/balance with the entry's `apiKey` (a literal, or a `!command` resolved per refresh), a failed
// refresh keeps the last good meters, and a missing provider is reported instead of calling the network.

import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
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
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	type TestServer,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { OllamaCloudKind, type UsageSnapshot } from "../contract.ts";
import { OLLAMA_CLOUD_BALANCE_URL } from "../ollama-cloud.ts";
import { resolveModelsKeyValue } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A legacy plan's balance answer: a session and a weekly limit, each as the percent still left. */
const SAMPLE = {
	included: {
		session: { remaining_percent: 68.16, resets_at: "2026-12-24T01:00:00Z" },
		weekly: { remaining_percent: 83.83, resets_at: "2026-12-28T00:00:00Z" },
	},
	purchased: { balance_usd: 0 },
};

const CHECKED = (value: UsageSnapshot | null): boolean =>
	value !== null && value.meters.length === 2 && value.error === null;

const FAILED = (value: UsageSnapshot | null): boolean => value !== null && value.error !== null;

type Ref = Reference<typeof OllamaCloudKind.contract>;

let t: TestServer;
let copy: string;
let owner: PagePerson;
let pi: WorkspaceId;
let usage: ThingId;

beforeEach(async () => {
	copy = await mkdtemp(join(tmpdir(), "pi-roam-usage-ollama-under-test-"));
	await cp(ROOT, copy, { recursive: true, filter: (source) => !source.includes("node_modules") });
	t = await testServer({ plugins: [copy] }, context);
	owner = await machineOwner(t, context);
	({ pi, usage } = await asServer(async (ctx) => {
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		// The built-in vault must exist before the providers plugin keeps its models.json providers, and the usage
		// source seeds with the server.
		const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
		await until(vault.thing, (id) => id !== "", within("the file vault", ctx));
		const one = await ctx.get(OneThing, { kind: OllamaCloudKind.name });
		await until(one.thing, (id) => id !== "", within("the Ollama Cloud usage thing", ctx));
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

/** Writes models.json in the test Pi's config folder with one ollama-cloud provider entry declaring `apiKey`. */
async function writeModels(apiKey: string): Promise<void> {
	const models = {
		providers: {
			"ollama-cloud": {
				baseUrl: "https://ollama.com/v1",
				api: "openai-completions",
				apiKey,
				models: [{ id: "gpt-oss:120b" }],
			},
		},
	};
	await writeFile(join(t.dataDir, "models.json"), JSON.stringify(models), { mode: 0o600 });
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

/** Holds the usage thing as `who` in Pi, running `fn` with its reference and context. */
async function holding<T>(who: PagePerson, fn: (ref: Ref, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const host = await t.client(who, context);
	return host.root(async (ctx) => {
		const ref = await ctx.get(OllamaCloudKind.contract, { workspace: pi, thing: usage });
		return fn(ref, ctx);
	}, context);
}

describe("resolveModelsKeyValue", () => {
	it("resolves literals, environment variables and !commands", async () => {
		assert.equal(await resolveModelsKeyValue("plain-key"), "plain-key");
		assert.equal(await resolveModelsKeyValue("  plain-key  "), "plain-key");
		assert.equal(await resolveModelsKeyValue("!echo command-key"), "command-key");
		assert.equal(await resolveModelsKeyValue("!printf 'a b\\n'"), "a b");
		assert.equal(await resolveModelsKeyValue("!exit 3"), undefined);
		assert.equal(await resolveModelsKeyValue("!"), undefined);
		assert.equal(await resolveModelsKeyValue(""), undefined);
		process.env.PI_ROAM_USAGE_TEST_KEY = "env-key";
		try {
			assert.equal(await resolveModelsKeyValue("$PI_ROAM_USAGE_TEST_KEY"), "env-key");
			assert.equal(await resolveModelsKeyValue(`$${"{PI_ROAM_USAGE_TEST_KEY}"}`), "env-key");
		} finally {
			delete process.env.PI_ROAM_USAGE_TEST_KEY;
		}
		assert.equal(await resolveModelsKeyValue("$PI_ROAM_USAGE_TEST_KEY"), undefined);
	});
});

describe("the Ollama Cloud usage source", () => {
	it("is seeded in Pi, starts unlinked and reports a missing Ollama Cloud provider", async () => {
		await holding(owner, async (ref, ctx) => {
			await until(ref.linked!, (value) => value === false, within("no Ollama Cloud provider", context));
			await until(ref.snapshot!, (value) => value === null, within("no snapshot", context));
			assert.equal(typeof ref.refresh, "function");
			assert.equal((ref as Record<string, unknown>).setKey, undefined, "the source keeps no key of its own");
			await ref.refresh!({}, ctx);
			await until(ref.snapshot!, FAILED, within("the missing provider", context));
			const snapshot = ref.snapshot!.value as UsageSnapshot;
			assert.match(snapshot.error ?? "", /No Ollama Cloud sign-in was found/);
			assert.equal(snapshot.meters.length, 0);
		});
	});

	it("links with the models.json provider and refreshes with the entry's apiKey", async () => {
		await writeModels("sk-ollama");
		const calls: { url: string; auth: string | null }[] = [];
		await withFetch(
			async (input, init) => {
				calls.push({
					url: String(input),
					auth: new Headers(init?.headers).get("authorization") ?? null,
				});
				return json(200, SAMPLE);
			},
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Ollama Cloud source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.deepEqual(
						snapshot.meters.map((meter) => [meter.id, meter.label, meter.status, meter.percent]),
						[
							["session", "Session limit", "ok", 32],
							["weekly", "Weekly limit", "ok", 16],
						],
					);
					assert.ok(snapshot.checkedAt > 0);
					assert.ok(!JSON.stringify(snapshot).includes("sk-ollama"), "the key is not in the snapshot");

					// A second refresh checks again with the same key, never kept by the source.
					await ref.refresh!({}, ctx);
				});
			},
		);
		assert.deepEqual(calls, [
			{ url: OLLAMA_CLOUD_BALANCE_URL, auth: "Bearer sk-ollama" },
			{ url: OLLAMA_CLOUD_BALANCE_URL, auth: "Bearer sk-ollama" },
		]);
	});

	it("resolves a !command apiKey per refresh and keeps the last good meters on failure", async () => {
		await writeModels("!echo sk-command");
		let status = 200;
		const auth: (string | null)[] = [];
		await withFetch(
			async (_input, init) => {
				auth.push(new Headers(init?.headers).get("authorization"));
				return status === 200 ? json(200, SAMPLE) : json(status, { error: "bad key" });
			},
			async () => {
				await holding(owner, async (ref, ctx) => {
					await until(ref.linked!, (value) => value === true, within("the linked Ollama Cloud source", context));
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, CHECKED, within("the checked snapshot", context));
					status = 401;
					await ref.refresh!({}, ctx);
					await until(ref.snapshot!, FAILED, within("the failure", context));
					const snapshot = ref.snapshot!.value as UsageSnapshot;
					assert.match(snapshot.error ?? "", /rejected your API key/);
					assert.equal(snapshot.meters.length, 2, "the last good meters stay");
					assert.equal(snapshot.meters[0]?.percent, 32);
				});
			},
		);
		assert.deepEqual(auth, ["Bearer sk-command", "Bearer sk-command"]);
	});
});
