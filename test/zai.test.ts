// Z.AI's usage adapter: the quota answer parses into the rolling, weekly and MCP meters, malformed answers fail, and
// the request tries the raw key then Bearer before turning failures into safe messages.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UsageFetchError } from "../fetch-error.ts";
import { fetchZaiUsage, parseZaiUsage, ZAI_CODING_CN_USAGE_URL, ZAI_USAGE_URL } from "../zai.ts";

const ROLLING_RESET = Date.UTC(2026, 10, 21, 15, 0, 0);
const WEEKLY_RESET = Date.UTC(2026, 10, 23, 0, 0, 0);
const MCP_RESET = Date.UTC(2026, 11, 1, 0, 0, 0);

const SAMPLE = {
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
				currentValue: 28,
				remaining: 72,
				percentage: 28,
				nextResetTime: MCP_RESET,
			},
			{
				type: "TOKENS_LIMIT",
				unit: 3,
				number: 5,
				percentage: 1,
				nextResetTime: ROLLING_RESET,
			},
			{
				type: "TOKENS_LIMIT",
				unit: 6,
				number: 1,
				usage: 500000,
				currentValue: 120000,
				remaining: 380000,
				percentage: 24,
				nextResetTime: WEEKLY_RESET,
			},
		],
	},
};

describe("parseZaiUsage", () => {
	it("parses the 5-hour, weekly and MCP meters with their labels", () => {
		assert.deepEqual(parseZaiUsage(SAMPLE), [
			{
				id: "rolling",
				label: "5-hour limit",
				status: "ok",
				percent: 1,
				resetsAt: "2026-11-21T15:00:00.000Z",
			},
			{
				id: "weekly",
				label: "Weekly limit",
				status: "ok",
				percent: 24,
				resetsAt: "2026-11-23T00:00:00.000Z",
			},
			{
				id: "mcp",
				label: "MCP calls",
				status: "ok",
				percent: 28,
				resetsAt: "2026-12-01T00:00:00.000Z",
			},
		]);
	});

	it("derives percents from counts, clamps them, and marks a full meter limited", () => {
		const meters = parseZaiUsage({
			code: 200,
			success: true,
			data: {
				limits: [
					{ type: "TOKENS_LIMIT", unit: 6, usage: 1000, currentValue: 1000, nextResetTime: WEEKLY_RESET },
					{
						type: "TOKENS_LIMIT",
						unit: 3,
						number: 5,
						currentValue: 40,
						remaining: 60,
						nextResetTime: ROLLING_RESET,
					},
					{ type: "TOKENS_LIMIT", unit: 5, number: 1, percentage: 150, nextResetTime: MCP_RESET },
					{ type: "TIME_LIMIT", usage: 200, currentValue: 10 },
					{ type: "SOMETHING_ELSE", percentage: 50 },
					"not a row",
				],
			},
		});
		assert.deepEqual(
			meters.map((meter) => [meter.id, meter.label, meter.status, meter.percent, meter.resetsAt]),
			[
				["rolling", "5-hour limit", "ok", 40, "2026-11-21T15:00:00.000Z"],
				["weekly", "Weekly limit", "rate-limited", 100, "2026-11-23T00:00:00.000Z"],
				["monthly", "Monthly limit", "rate-limited", 100, "2026-12-01T00:00:00.000Z"],
				["mcp", "MCP calls", "ok", 5, ""],
			],
		);
	});

	it("refuses envelopes and answers with no usable meter", () => {
		assert.throws(() => parseZaiUsage(null), UsageFetchError);
		assert.throws(() => parseZaiUsage({ code: 200, success: true, data: { limits: [] } }), /no Coding Plan usage/);
		assert.throws(() => parseZaiUsage({ code: 200, success: true, data: {} }), /unexpected usage response/);
		assert.throws(
			() => parseZaiUsage({ code: 200, success: true, data: { limits: [{ type: "TOKENS_LIMIT", unit: 6 }] } }),
			/unexpected usage response/,
		);
		assert.throws(
			() => parseZaiUsage({ code: 401, success: false, msg: "token expired or incorrect" }),
			/rejected your key/,
		);
		assert.throws(
			() => parseZaiUsage({ code: 403, success: false, msg: "no subscription" }),
			/can't read Z\.AI usage: no subscription/,
		);
		assert.throws(() => parseZaiUsage({ code: 403, success: false }), /doesn't include a Coding Plan subscription/);
		assert.throws(
			() => parseZaiUsage({ code: 500, success: false, msg: "Internal service error" }),
			/having trouble/,
		);
	});

	it("scrubs the key from a provider detail that repeats it", () => {
		assert.throws(
			() => parseZaiUsage({ code: 400, success: false, msg: "bad request for sk-secret" }, "Z.AI", "sk-secret"),
			(error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /\[redacted\]/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			},
		);
	});
});

describe("fetchZaiUsage", () => {
	it("documents the two regional endpoints", () => {
		assert.equal(ZAI_USAGE_URL, "https://api.z.ai/api/monitor/usage/quota/limit");
		assert.equal(ZAI_CODING_CN_USAGE_URL, "https://open.bigmodel.cn/api/monitor/usage/quota/limit");
	});

	it("sends the raw key to the endpoint and returns its meters", async () => {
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
			const meters = await fetchZaiUsage("sk-test", ZAI_USAGE_URL);
			assert.equal(meters.length, 3);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, ZAI_USAGE_URL);
			const headers = new Headers(calls[0]?.init?.headers);
			assert.equal(headers.get("authorization"), "sk-test");
			assert.equal(headers.get("accept"), "application/json");
		} finally {
			globalThis.fetch = original;
		}
	});

	it("retries once with Bearer when the raw key gets 401", async () => {
		const original = globalThis.fetch;
		const seen: (string | null)[] = [];
		globalThis.fetch = async (_input, init) => {
			const auth = new Headers(init?.headers).get("authorization");
			seen.push(auth);
			if (seen.length === 1) {
				return new Response(JSON.stringify({ code: 401 }), {
					status: 401,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify(SAMPLE), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};
		try {
			const meters = await fetchZaiUsage("sk-secret", ZAI_USAGE_URL);
			assert.equal(meters.length, 3);
			assert.deepEqual(seen, ["sk-secret", "Bearer sk-secret"]);
		} finally {
			globalThis.fetch = original;
		}
	});

	it("turns 401, 403, 429 and server failures into safe messages without the key", async () => {
		const original = globalThis.fetch;
		try {
			globalThis.fetch = async () => new Response(JSON.stringify({ code: 401 }), { status: 401 });
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /rejected your key/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ code: 403, msg: "key sk-secret has no plan" }), { status: 403 });
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /can't read Z\.AI usage/);
				assert.match(error.message, /\[redacted\]/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ code: 10000, msg: "unauthorized token" }), { status: 401 });
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), /rejected your key/);

			globalThis.fetch = async () => new Response("{}", { status: 429 });
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), /limiting usage checks/);

			globalThis.fetch = async () => new Response("{}", { status: 503 });
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), /having trouble/);
		} finally {
			globalThis.fetch = original;
		}
	});

	it("maps network, timeout and caller abort failures", async () => {
		const original = globalThis.fetch;
		try {
			globalThis.fetch = async () => {
				throw new TypeError("fetch failed");
			};
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /Couldn't reach Z\.AI/);
				assert.ok(!error.message.includes("sk-secret"));
				return true;
			});

			globalThis.fetch = async () => {
				throw new DOMException("timed out", "TimeoutError");
			};
			await assert.rejects(fetchZaiUsage("sk-secret", ZAI_USAGE_URL), /didn't answer in time/);

			const controller = new AbortController();
			controller.abort();
			const abort = new DOMException("aborted", "AbortError");
			globalThis.fetch = async () => {
				throw abort;
			};
			await assert.rejects(
				fetchZaiUsage("sk-secret", ZAI_USAGE_URL, "Z.AI", controller.signal),
				(error: unknown) => error === abort,
			);
		} finally {
			globalThis.fetch = original;
		}
	});
});
