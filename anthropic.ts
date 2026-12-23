// Anthropic's Claude Pro/Max usage endpoint (undocumented: the one Claude Code's /usage reads):
// GET https://api.anthropic.com/api/oauth/usage with the OAuth access token of the Anthropic subscription sign-in at Pi
// (the model provider's `authorize` answers it as its key) and the OAuth beta header. The answer carries the 5-hour
// window under `five_hour` and the weekly one under `seven_day` (with `utilization`, the percent already used, and
// `resets_at`), optional per-model weekly windows, or a `limits` list naming them (`session`, `weekly_all`,
// `weekly_scoped`), and the optional pay-as-you-go pool under `extra_usage` (`is_enabled`, `used_credits` and
// `monthly_limit` in cents — minor units, `decimal_places` 2, or a `spend` block of `amount_minor` / `exponent` — and
// `utilization`). API keys (`sk-ant-api…`) cannot read it; errors become safe, person-facing messages here, never
// including the token.

import type { UsageMeter } from "./contract.ts";
import { cleanDetail, UsageFetchError } from "./fetch-error.ts";
import { USAGE_USER_AGENT } from "./http.ts";

export { UsageFetchError };

/** Anthropic's OAuth usage endpoint. */
export const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

/** The OAuth beta header the endpoint expects. */
export const ANTHROPIC_OAUTH_BETA = "oauth-2025-04-20";

/** The request's deadline, from its start. */
const TIMEOUT_MS = 15_000;

/** A JSON object from an untrusted value. */
type Json = Readonly<Record<string, unknown>>;

/** An object from an untrusted value, or undefined. */
function record(value: unknown): Json | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

/** A finite number from an untrusted value. */
function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A non-empty string from an untrusted value. */
function text(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/** Uses of a limit, rounded and held between 0 and 100. */
function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, Math.round(value)));
}

/** One meter from a percent used (0 to 100) and a reset time; undefined when the percent is missing. */
function meterOf(id: string, label: string, used: unknown, resetsAt: unknown): UsageMeter | undefined {
	const value = num(used);
	if (value === undefined) return undefined;
	const percent = clampPercent(value);
	return {
		id,
		label,
		status: percent >= 100 ? "rate-limited" : "ok",
		percent,
		resetsAt: text(resetsAt) ?? "",
	};
}

/** The old window objects, in the order shown with the label each has in Pi. */
const WINDOWS: readonly (readonly [key: string, id: string, label: string])[] = [
	["five_hour", "rolling", "5-hour limit"],
	["seven_day", "weekly", "Weekly limit"],
	["seven_day_opus", "weekly-opus", "Weekly limit (Opus)"],
	["seven_day_sonnet", "weekly-sonnet", "Weekly limit (Sonnet)"],
];

/** A model name as a meter id part: lower case, runs of other characters as one dash. */
function slugOf(name: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug === "" ? "model" : slug;
}

/** Cents (minor units) to dollars: `value` divided by 10 to the `decimals` power (2 unless the answer says otherwise). */
function major(value: number, decimals: unknown): number {
	const places = num(decimals) ?? 2;
	return value / 10 ** places;
}

/** One side (used or limit) of the `spend` block: its `amount_minor` over 10 to its `exponent`. */
function spendAmount(part: unknown): number | undefined {
	const object = record(part);
	const minor = object === undefined ? undefined : num(object.amount_minor);
	if (minor === undefined) return undefined;
	return major(minor, object?.exponent);
}

/** A dollar amount as people write it: `$13.86` for USD, `EUR 13.86` for another currency. */
function money(amount: number, currency: string): string {
	return currency === "USD" ? `$${amount.toFixed(2)}` : `${currency} ${amount.toFixed(2)}`;
}

/**
 * The extra usage (pay-as-you-go credits) meter, from `extra_usage` (and the `spend` block inside it or at the top):
 * the dollars spent of the monthly limit, as the percent used, named in its label. None when it is off or has no
 * limit (an unbounded pool has no percent to show).
 */
function extraUsageMeter(extra: unknown, top: Json): UsageMeter | undefined {
	const usage = record(extra);
	if (usage === undefined || usage.is_enabled !== true) return undefined;
	const spend = record(usage.spend) ?? record(top.spend);
	const rawUsed = num(usage.used_credits);
	const rawLimit = num(usage.monthly_limit);
	const used = spendAmount(spend?.used) ?? (rawUsed === undefined ? undefined : major(rawUsed, usage.decimal_places));
	const limit =
		spendAmount(spend?.limit) ?? (rawLimit === undefined ? undefined : major(rawLimit, usage.decimal_places));
	if (used === undefined || limit === undefined || limit <= 0) return undefined;
	const percent = clampPercent(num(usage.utilization) ?? (used / limit) * 100);
	const currency = text(usage.currency) ?? "USD";
	return {
		id: "extra",
		label: `Extra usage · ${money(used, currency)} of ${money(limit, currency)}`,
		status: percent >= 100 ? "rate-limited" : "ok",
		percent,
		resetsAt: "",
	};
}

/** Parses Anthropic's usage answer into meters; throws `UsageFetchError` when it carries no usable window. */
export function parseAnthropicUsage(body: unknown): UsageMeter[] {
	const root = record(body);
	if (root === undefined) throw new UsageFetchError("Anthropic returned an unexpected usage response.");
	const meters: UsageMeter[] = [];
	// The newer `limits` list, when it carries any: each entry names its window (and a scoped model).
	const limits = root.limits;
	if (Array.isArray(limits)) {
		for (const raw of limits) {
			const each = record(raw);
			if (each === undefined) continue;
			const kind = text(each.kind);
			if (kind === "session") {
				const meter = meterOf("rolling", "5-hour limit", each.percent, each.resets_at);
				if (meter !== undefined && !meters.some((one) => one.id === meter.id)) meters.push(meter);
			} else if (kind === "weekly_all") {
				const meter = meterOf("weekly", "Weekly limit", each.percent, each.resets_at);
				if (meter !== undefined && !meters.some((one) => one.id === meter.id)) meters.push(meter);
			} else if (kind === "weekly_scoped") {
				const model = text(record(record(each.scope)?.model)?.display_name);
				if (model === undefined) continue;
				const meter = meterOf(`weekly-${slugOf(model)}`, `Weekly limit (${model})`, each.percent, each.resets_at);
				if (meter !== undefined && !meters.some((one) => one.id === meter.id)) meters.push(meter);
			}
		}
	}
	// The window objects, for an answer without the list (or with only some of its entries).
	for (const [key, id, label] of WINDOWS) {
		if (meters.some((one) => one.id === id)) continue;
		const window = record(root[key]);
		if (window === undefined) continue;
		const meter = meterOf(id, label, window.utilization, window.resets_at);
		if (meter !== undefined) meters.push(meter);
	}
	// The pay-as-you-go credits, when the account has them on: the dollars spent of the monthly limit.
	const extra = extraUsageMeter(root.extra_usage, root);
	if (extra !== undefined) meters.push(extra);
	if (meters.length === 0) throw new UsageFetchError("Anthropic returned an unexpected usage response.");
	return meters;
}

/** The detail text an Anthropic error body carries (`{ error: { message } }` or `{ error }`), if any. */
function errorDetail(body: unknown): string | undefined {
	const outer = record(body);
	if (outer === undefined) return undefined;
	const nested = record(outer.error);
	return text(nested?.message) ?? text(outer.error) ?? text(outer.message);
}

/** A safe failure for an API error code, mapping auth, rate-limit and server failures to fixed words. */
function apiFailure(status: number, detail: string | undefined, key: string): UsageFetchError {
	if (status === 401) {
		return new UsageFetchError("Anthropic rejected your sign-in. Sign in to Anthropic again under Settings.");
	}
	if (status === 403) {
		const cleaned = cleanDetail(detail, key);
		return new UsageFetchError(
			cleaned === undefined
				? "This Anthropic sign-in can't read usage. It needs a Claude Pro or Max subscription sign-in."
				: `This Anthropic sign-in can't read usage: ${cleaned}`,
		);
	}
	if (status === 429) return new UsageFetchError("Anthropic is limiting usage checks. Try again in a moment.");
	if (status >= 500) return new UsageFetchError("Anthropic is having trouble right now. Try again in a moment.");
	const cleaned = cleanDetail(detail, key);
	return new UsageFetchError(
		cleaned === undefined ? `Anthropic returned an error (${status}).` : `Anthropic: ${cleaned}`,
	);
}

/**
 * Fetches Anthropic's usage meters with the OAuth access token `key`. `signal` is the caller's (an aborted caller gets
 * its abort error back, never a stored failure); the request also has its own deadline.
 */
export async function fetchAnthropicUsage(key: string, signal?: AbortSignal): Promise<UsageMeter[]> {
	const deadline = AbortSignal.timeout(TIMEOUT_MS);
	const requestSignal = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
	let response: Response;
	try {
		response = await fetch(ANTHROPIC_USAGE_URL, {
			headers: {
				accept: "application/json",
				authorization: `Bearer ${key}`,
				"anthropic-beta": ANTHROPIC_OAUTH_BETA,
				"user-agent": USAGE_USER_AGENT,
			},
			signal: requestSignal,
		});
	} catch (error) {
		if (signal?.aborted === true) throw error;
		throw new UsageFetchError(
			error instanceof Error && error.name === "TimeoutError"
				? "Anthropic didn't answer in time. Try again."
				: "Couldn't reach Anthropic. Check your connection and try again.",
		);
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch (error) {
		if (signal?.aborted === true) throw error;
		if (error instanceof Error && error.name === "TimeoutError") {
			throw new UsageFetchError("Anthropic didn't answer in time. Try again.");
		}
		if (!response.ok) throw apiFailure(response.status, undefined, key);
		throw new UsageFetchError("Anthropic returned an unexpected usage response.");
	}
	if (!response.ok) throw apiFailure(response.status, errorDetail(body), key);
	return parseAnthropicUsage(body);
}
