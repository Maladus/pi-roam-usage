// Anthropic's usage adapter: the window objects (`five_hour`, `seven_day`, optional per-model weeks) and the newer
// `limits` list parse into meters, malformed answers fail, and the request sends the bearer token and OAuth beta
// header and turns HTTP failures into safe messages.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	ANTHROPIC_OAUTH_BETA,
	ANTHROPIC_USAGE_URL,
	fetchAnthropicUsage,
	parseAnthropicUsage,
	UsageFetchError,
} from "../anthropic.ts";

const WINDOWS = {
	five_hour: { utilization: 6.4, resets_at: "2026-04-08T18:59:59Z" },
	seven_day: { utilization: 35.0, resets_at: "2026-04-14T16:59:59Z" },
	seven_day_opus: { utilization: 12.0, resets_at: "2026-04-14T17:59:59Z" },
	seven_day_sonnet: { utilization: 21.0, resets_at: "2026-04-14T17:59:59Z" },
	extra_usage: {
		is_enabled: true,
		monthly_limit: 10000,
		used_credits: 1386,
		utilization: 13.86,
		decimal_places: 2,
		currency: "USD",
	},
};

const LIMITS = {
	limits: [
		{ kind: "session", percent: 45, resets_at: "2026-04-08T18:59:59Z" },
		{ kind: "weekly_all", percent: 12.8, resets_at: "2026-04-14T16:59:59Z" },
		{
			kind: "weekly_scoped",
			percent: 80,
			resets_at: "2026-04-14T17:59:59Z",
			scope: { model: { display_name: "Claude Opus 4.5" } },
		},
	],
};

describe("parseAnthropicUsage", () => {
	it("parses the window objects as the percent used", () => {
		assert.deepEqual(parseAnthropicUsage(WINDOWS), [
			{ id: "rolling", label: "5-hour limit", status: "ok", percent: 6, resetsAt: "2026-04-08T18:59:59Z" },
			{ id: "weekly", label: "Weekly limit", status: "ok", percent: 35, resetsAt: "2026-04-14T16:59:59Z" },
			{
				id: "weekly-opus",
				label: "Weekly limit (Opus)",
				status: "ok",
				percent: 12,
				resetsAt: "2026-04-14T17:59:59Z",
			},
			{
				id: "weekly-sonnet",
				label: "Weekly limit (Sonnet)",
				status: "ok",
				percent: 21,
				resetsAt: "2026-04-14T17:59:59Z",
			},
			{
				id: "extra",
				label: "Extra usage · $13.86 of $100.00",
				status: "ok",
				percent: 14,
				resetsAt: "",
			},
		]);
	});

	it("reads the extra usage dollars from the spend block (amount_minor over exponent)", () => {
		const meters = parseAnthropicUsage({
			five_hour: { utilization: 6, resets_at: "2026-04-08T18:59:59Z" },
			extra_usage: {
				is_enabled: true,
				spend: {
					used: { amount_minor: 66, exponent: 2 },
					limit: { amount_minor: 2000, exponent: 2 },
				},
			},
		});
		assert.deepEqual(meters[1], {
			id: "extra",
			label: "Extra usage · $0.66 of $20.00",
			status: "ok",
			percent: 3,
			resetsAt: "",
		});
	});

	it("leaves extra usage out when it is off or has no limit", () => {
		const off = parseAnthropicUsage({
			five_hour: { utilization: 6, resets_at: "2026-04-08T18:59:59Z" },
			extra_usage: { is_enabled: false, monthly_limit: 10000, used_credits: 1386 },
		});
		assert.equal(off.length, 1);
		const unbounded = parseAnthropicUsage({
			five_hour: { utilization: 6, resets_at: "2026-04-08T18:59:59Z" },
			extra_usage: { is_enabled: true, monthly_limit: 0, used_credits: 1386 },
		});
		assert.equal(unbounded.length, 1);
	});

	it("parses the limits list, naming a scoped weekly window after its model", () => {
		assert.deepEqual(parseAnthropicUsage(LIMITS), [
			{ id: "rolling", label: "5-hour limit", status: "ok", percent: 45, resetsAt: "2026-04-08T18:59:59Z" },
			{ id: "weekly", label: "Weekly limit", status: "ok", percent: 13, resetsAt: "2026-04-14T16:59:59Z" },
			{
				id: "weekly-claude-opus-4-5",
				label: "Weekly limit (Claude Opus 4.5)",
				status: "ok",
				percent: 80,
				resetsAt: "2026-04-14T17:59:59Z",
			},
		]);
	});

	it("marks a used-up extra usage as rate-limited", () => {
		const meters = parseAnthropicUsage({
			five_hour: { utilization: 6, resets_at: "2026-04-08T18:59:59Z" },
			extra_usage: { is_enabled: true, monthly_limit: 10000, used_credits: 10000, utilization: 100 },
		});
		assert.equal(meters[1]?.status, "rate-limited");
		assert.equal(meters[1]?.percent, 100);
	});

	it("marks a used-up window as rate-limited and clamps percents", () => {
		const meters = parseAnthropicUsage({
			five_hour: { utilization: 100, resets_at: "2026-04-08T18:59:59Z" },
			seven_day: { utilization: 130, resets_at: "2026-04-14T16:59:59Z" },
		});
		assert.deepEqual(
			meters.map((meter) => [meter.id, meter.percent, meter.status]),
			[
				["rolling", 100, "rate-limited"],
				["weekly", 100, "rate-limited"],
			],
		);
	});

	it("refuses an answer with no usable window", () => {
		assert.throws(() => parseAnthropicUsage({}), UsageFetchError);
		assert.throws(() => parseAnthropicUsage({ five_hour: {} }), UsageFetchError);
		assert.throws(() => parseAnthropicUsage({ limits: [] }), UsageFetchError);
	});
});

describe("fetchAnthropicUsage", () => {
	it("sends the bearer token and OAuth beta header to the usage endpoint", async () => {
		const original = globalThis.fetch;
		const calls: { url: string; init: RequestInit | undefined }[] = [];
		globalThis.fetch = async (input, init) => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify(WINDOWS), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		};
		try {
			const meters = await fetchAnthropicUsage("sk-ant-oat-test");
			assert.equal(meters.length, 5);
			assert.equal(calls.length, 1);
			assert.equal(calls[0]?.url, ANTHROPIC_USAGE_URL);
			const headers = new Headers(calls[0]?.init?.headers);
			assert.equal(headers.get("authorization"), "Bearer sk-ant-oat-test");
			assert.equal(headers.get("anthropic-beta"), ANTHROPIC_OAUTH_BETA);
			assert.equal(headers.get("accept"), "application/json");
		} finally {
			globalThis.fetch = original;
		}
	});

	it("turns 401, 403, 429 and server failures into safe messages without the token", async () => {
		const original = globalThis.fetch;
		try {
			globalThis.fetch = async () => new Response("{}", { status: 401 });
			await assert.rejects(fetchAnthropicUsage("sk-ant-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /rejected your sign-in/);
				assert.ok(!error.message.includes("sk-ant-secret"));
				return true;
			});

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: { type: "permission_error", message: "token sk-ant-secret" } }), {
					status: 403,
					headers: { "content-type": "application/json" },
				});
			await assert.rejects(fetchAnthropicUsage("sk-ant-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /can't read usage/);
				assert.ok(!error.message.includes("sk-ant-secret"));
				return true;
			});

			globalThis.fetch = async () => new Response("{}", { status: 429 });
			await assert.rejects(fetchAnthropicUsage("sk-ant-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /limiting usage checks/);
				return true;
			});

			globalThis.fetch = async () => new Response("{}", { status: 503 });
			await assert.rejects(fetchAnthropicUsage("sk-ant-secret"), (error: unknown) => {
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
			await assert.rejects(fetchAnthropicUsage("sk-ant-secret"), (error: unknown) => {
				assert.ok(error instanceof UsageFetchError);
				assert.match(error.message, /Couldn't reach Anthropic/);
				assert.ok(!error.message.includes("sk-ant-secret"));
				return true;
			});
		} finally {
			globalThis.fetch = original;
		}
	});
});
