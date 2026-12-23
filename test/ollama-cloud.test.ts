// Ollama Cloud's usage adapter: the balance answers (legacy session and weekly limits, and a current included balance)
// parse into meters, malformed answers fail, and the request sends the bearer key and turns HTTP failures into safe
// messages.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	fetchOllamaCloudUsage,
	OLLAMA_CLOUD_BALANCE_URL,
	parseOllamaCloudBalance,
	UsageFetchError,
} from "../ollama-cloud.ts";

const LEGACY = {
	included: {
		session: { remaining_percent: 68.16, resets_at: "2026-12-24T01:00:00Z" },
		weekly: { remaining_percent: 83.83, resets_at: "2026-12-28T00:00:00Z" },
	},
	purchased: { balance_usd: 0 },
};

const CURRENT = {
	included: {
		balance_usd: 72.5,
		allowance_usd: 100,
		period: { from: "2026-09-15T09:30:00Z", until: "2026-10-15T09:30:00Z" },
	},
	purchased: { balance_usd: 25 },
};

describe("parseOllamaCloudBalance", () => {
	it("parses a legacy plan's session and weekly limits as the percent used", () => {
		assert.deepEqual(parseOllamaCloudBalance(LEGACY), [
			{
				id: "session",
				label: "Session limit",
				status: "ok",
				percent: 32,
				resetsAt: "2026-12-24T01:00:00Z",
			},
			{
				id: "weekly",
				label: "Weekly limit",
				status: "ok",
				percent: 16,
				resetsAt: "2026-12-28T00:00:00Z",
			},
		]);
	});

	it("parses a current plan's included balance as one monthly meter", () => {
		assert.deepEqual(parseOllamaCloudBalance(CURRENT), [
			{
				id: "monthly",
				label: "Monthly limit",
				status: "ok",
				percent: 28,
				resetsAt: "2026-10-15T09:30:00Z",
			},
		]);
	});

	it("marks an exhausted limit as rate-limited and clamps percents", () => {
		const meters = parseOllamaCloudBalance({
			included: {
				session: { remaining_percent: 0, resets_at: "2026-12-24T01:00:00Z" },
				weekly: { remaining_percent: 120, resets_at: "2026-12-28T00:00:00Z" },
			},
		});
		assert.deepEqual(
			meters.map((meter) => [meter.id, meter.percent, meter.status]),
			[
				["session", 100, "rate-limited"],
				["weekly", 0, "ok"],
			],
		);
	});

	it("refuses an answer with no usable meter", () => {
		assert.throws(() => parseOllamaCloudBalance({}), UsageFetchError);
		assert.throws(() => parseOllamaCloudBalance({ included: {} }), UsageFetchError);
		assert.throws(() => parseOllamaCloudBalance({ included: { balance_usd: 5, allowance_usd: 0 } }), UsageFetchError);
	});
});

describe("fetchOllamaCloudUsage", () => {
	it("sends the bearer key to the balance endpoint and returns its meters", async () => {
		const original = globalThis.fetch;
		const calls: { url: string; init: RequestInit | undefined }[] = [];
		globalThis.fetch = async (input, init) => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify(LEGACY), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};
		try {
			const meters = await fetchOllamaCloudUsage("sk-test");
			assert.equal(meters.length, 2);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, OLLAMA_CLOUD_BALANCE_URL);
			const headers = new Headers(calls[0]?.init?.headers);
			assert.equal(headers.get("authorization"), "Bearer sk-test");
			assert.equal(headers.get("accept"), "application/json");
		} finally {
			globalThis.fetch = original;
		}
	});

	it("turns 401, 403, 429 and server failures into safe messages without the key", async () => {
		const original = globalThis.fetch;
		try {
			globalThis.fetch = async () => new Response("{}", { status: 401 });
			await assert.rejects(fetchOllamaCloudUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /rejected your API key/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "key sk-secret cannot read usage" }), {
					status: 403,
					headers: { "content-type": "application/json" },
				});
			await assert.rejects(fetchOllamaCloudUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /can't read Ollama Cloud usage/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () => new Response("{}", { status: 429 });
			await assert.rejects(fetchOllamaCloudUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /limiting usage checks/);
				return true;
			});

			globalThis.fetch = async () => new Response("{}", { status: 503 });
			await assert.rejects(fetchOllamaCloudUsage("sk-secret"), (error: unknown) => {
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
			await assert.rejects(fetchOllamaCloudUsage("sk-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /Couldn't reach Ollama Cloud/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});
		} finally {
			globalThis.fetch = original;
		}
	});
});
