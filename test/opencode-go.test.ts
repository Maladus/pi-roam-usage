// OpenCode Go's usage adapter: the documented answer parses into three meters, malformed answers fail, and the
// request sends the bearer key and turns HTTP failures into safe messages.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchOpenCodeGoUsage, OPENCODE_GO_USAGE_URL, parseOpenCodeGoUsage, UsageFetchError } from "../opencode-go.ts";

const SAMPLE = {
	usage: {
		rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
		weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
		monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
	},
};

describe("parseOpenCodeGoUsage", () => {
	it("parses rolling, weekly and monthly meters with their labels", () => {
		assert.deepEqual(parseOpenCodeGoUsage(SAMPLE), [
			{
				id: "rolling",
				label: "5-hour limit",
				status: "ok",
				percent: 30,
				resetsAt: "2026-11-21T15:00:00.000Z",
			},
			{
				id: "weekly",
				label: "Weekly limit",
				status: "rate-limited",
				percent: 100,
				resetsAt: "2026-11-23T00:00:00.000Z",
			},
			{
				id: "monthly",
				label: "Monthly limit",
				status: "ok",
				percent: 50,
				resetsAt: "2026-12-01T00:00:00.000Z",
			},
		]);
	});

	it("leaves out malformed meters and clamps percents", () => {
		const meters = parseOpenCodeGoUsage({
			usage: {
				rolling: { status: "ok", percent: 130, resetsAt: "2026-11-21T15:00:00.000Z" },
				weekly: { status: "ok", percent: "half", resetsAt: "2026-11-23T00:00:00.000Z" },
			},
		});
		assert.equal(meters.length, 1);
		assert.equal(meters[0]?.id, "rolling");
		assert.equal(meters[0]?.percent, 100);
	});

	it("refuses an answer with no usable meter", () => {
		assert.throws(() => parseOpenCodeGoUsage({}), UsageFetchError);
		assert.throws(() => parseOpenCodeGoUsage({ usage: {} }), UsageFetchError);
	});
});

describe("fetchOpenCodeGoUsage", () => {
	it("sends the bearer key to the usage endpoint and returns its meters", async () => {
		const original = globalThis.fetch;
		const calls: { url: string; init: RequestInit | undefined }[] = [];
		globalThis.fetch = async (input, init) => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify(SAMPLE), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};
		try {
			const meters = await fetchOpenCodeGoUsage("sk-test");
			assert.equal(meters.length, 3);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, OPENCODE_GO_USAGE_URL);
			const headers = new Headers(calls[0]?.init?.headers);
			assert.equal(headers.get("authorization"), "Bearer sk-test");
			assert.equal(headers.get("accept"), "application/json");
		} finally {
			globalThis.fetch = original;
		}
	});

	it("turns 401, 403 and server failures into safe messages without the key", async () => {
		const original = globalThis.fetch;
		try {
			globalThis.fetch = async () => new Response("{}", { status: 401 });
			await assert.rejects(fetchOpenCodeGoUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /rejected your OpenCode Go key/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						type: "error",
						error: { type: "EntitlementError", message: "OpenCode Go subscription required." },
					}),
					{ status: 403, headers: { "content-type": "application/json" } },
				);
			await assert.rejects(fetchOpenCodeGoUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /OpenCode Go subscription required/);
				return true;
			});

			globalThis.fetch = async () => new Response("{}", { status: 503 });
			await assert.rejects(fetchOpenCodeGoUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /having trouble/);
				return true;
			});
		} finally {
			globalThis.fetch = original;
		}
	});

	it("turns a network failure into a safe message", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = async () => {
			throw new TypeError("fetch failed");
		};
		try {
			await assert.rejects(fetchOpenCodeGoUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /Couldn't reach OpenCode/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});
		} finally {
			globalThis.fetch = original;
		}
	});
});
